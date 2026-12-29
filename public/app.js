(function () {
  'use strict';

  const state = {
    meta: null,
    loggedIn: false,
    guest: false,
    ffmpeg: false,
    qr: null,
    qrTimer: null,
    qrStatus: { text: '', cls: '' },
    job: null,
    jobTimer: null,
  };

  const $ = (id) => document.getElementById(id);
  const startBtn = $('start-crawl');
  const progressPanel = $('progress-panel');
  const loginBody = $('login-body');
  const uidInput = $('uid-input');
  const zipInput = $('zip-input');

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }
  function formatCount(value) {
    const n = Number(value) || 0;
    if (n >= 100000000) return (n / 100000000).toFixed(n >= 1000000000 ? 0 : 1).replace(/\.0$/, '') + '亿';
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + '万';
    return String(n);
  }
  function formatBytes(value) {
    const n = Number(value) || 0;
    if (n < 1024) return n + ' B';
    const units = ['KB', 'MB', 'GB', 'TB'];
    let v = n / 1024;
    let i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i += 1; }
    return v.toFixed(v >= 100 ? 0 : v >= 10 ? 1 : 2) + ' ' + units[i];
  }
  function formatDate(value) {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }
  function formatClock(value) {
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    $('toast-root').appendChild(el);
    setTimeout(() => el.remove(), 2800);
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    let data = {};
    try { data = await res.json(); } catch (error) { /* ignore */ }
    if (!res.ok) {
      const error = new Error(data.error || `请求失败（${res.status}）`);
      error.status = res.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function setQrStatus(text, cls = '') {
    state.qrStatus = { text, cls };
    const el = $('qr-status');
    if (el) {
      el.textContent = text;
      el.className = 'qr-status' + (cls ? ' ' + cls : '');
    }
  }

  function stopQr() {
    if (state.qrTimer) {
      clearInterval(state.qrTimer);
      state.qrTimer = null;
    }
  }

  function updateQrDom() {
    const frame = $('qr-frame');
    if (!frame) return;
    if (state.qr && state.qr.qrDataUrl) {
      frame.innerHTML = `<img id="qr-image" src="${state.qr.qrDataUrl}" alt="B 站登录二维码">`;
      frame.classList.remove('expired');
    } else {
      frame.innerHTML = '<div class="qr-placeholder">正在生成二维码…</div>';
    }
    setQrStatus(state.qrStatus.text || '请使用 B 站 App 扫码', state.qrStatus.cls || '');
  }

  async function pollQr() {
    if (!state.qr || !state.qr.key) return;
    try {
      const data = await api('/api/auth/qr/poll?key=' + encodeURIComponent(state.qr.key));
      if (data.status === 'success') {
        stopQr();
        state.guest = false;
        state.qr = null;
        state.qrStatus = { text: '', cls: '' };
        toast('登录成功');
        await loadMeta();
        return;
      }
      if (data.status === 'scanned') {
        setQrStatus(data.message || '已扫码，请在手机上确认登录', '');
        return;
      }
      if (data.status === 'expired') {
        stopQr();
        state.qr = null;
        setQrStatus(data.message || '二维码已过期，请刷新', 'error');
        const frame = $('qr-frame');
        if (frame) {
          frame.classList.add('expired');
          frame.innerHTML = '<div class="qr-placeholder">二维码已过期<br>点击“刷新二维码”重新生成</div>';
        }
        return;
      }
      if (data.status === 'waiting') {
        setQrStatus(data.message || '请使用 B 站 App 扫码', '');
        return;
      }
      if (data.status === 'error') {
        setQrStatus(data.message || '查询扫码状态失败', 'error');
      }
    } catch (error) {
      if (error.status === 404) {
        stopQr();
        state.qr = null;
        setQrStatus('二维码已过期，请刷新', 'error');
        return;
      }
      setQrStatus('网络波动，正在重试…', 'error');
    }
  }

  async function startQr() {
    stopQr();
    state.qr = null;
    state.qrStatus = { text: '正在生成二维码…', cls: '' };
    updateQrDom();
    try {
      const data = await api('/api/auth/qr');
      state.qr = data;
      state.qrStatus = { text: '请使用 B 站 App 扫码', cls: '' };
      updateQrDom();
      state.qrTimer = setInterval(pollQr, 2000);
    } catch (error) {
      state.qrStatus = { text: error.message || '生成二维码失败', cls: 'error' };
      updateQrDom();
    }
  }

  function renderHeaderPills() {
    const ff = $('ffmpeg-pill');
    if (ff) {
      ff.textContent = state.ffmpeg ? 'ffmpeg 可用' : 'ffmpeg 不可用 · 使用 MP4';
      ff.className = 'pill ' + (state.ffmpeg ? 'pill-green' : 'pill-warn');
    }
    const login = $('login-pill');
    if (login) {
      if (state.loggedIn && state.meta?.user) {
        login.textContent = '已登录 · ' + state.meta.user.name;
        login.className = 'pill pill-green';
      } else if (state.guest) {
        login.textContent = '游客模式';
        login.className = 'pill pill-blue';
      } else {
        login.textContent = '未登录';
        login.className = 'pill pill-pink';
      }
    }
  }

  function guestBannerHTML() {
    if (!state.guest || state.loggedIn) return '';
    return '<div class="guest-banner"><span>当前为游客模式，仅抓取公开内容</span><button type="button" data-action="exit-guest">退出游客模式</button></div>';
  }

  function renderLogin() {
    if (!loginBody) return;
    if (state.loggedIn && state.meta?.user) {
      stopQr();
      state.qr = null;
      const user = state.meta.user;
      loginBody.innerHTML = `<div class="user-card">
          <img class="user-avatar" src="${esc(user.face)}" alt="">
          <div class="user-name">${esc(user.name)}</div>
          <div class="user-meta"><span>UID ${esc(user.mid)}</span><span class="pill pill-pink">LV${esc(user.level)}</span>${user.vip ? `<span class="pill pill-soft">${esc(user.vip)}</span>` : ''}</div>
          <div class="user-ok"><i></i>已登录，Cookie 仅保存在本机</div>
        </div>
        <div class="login-footer"><small>登录后可抓取更完整的资料、动态和评论。</small><button class="btn btn-sm" type="button" data-action="logout">退出登录</button></div>`;
      return;
    }
    loginBody.innerHTML = `<div class="qr-wrap">
        <div class="qr-frame" id="qr-frame"><div class="qr-placeholder">正在生成二维码…</div></div>
        <div id="qr-status" class="qr-status">正在生成二维码…</div>
        <div class="qr-actions">
          <button class="btn btn-sm" type="button" data-action="refresh-qr">刷新二维码</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="guest-mode">以游客身份继续</button>
        </div>
        ${guestBannerHTML()}
      </div>
      <div class="login-footer"><small>使用 B 站 App 扫描二维码，确认后自动登录。</small><span class="pill pill-soft">二维码 3 分钟有效</span></div>`;
    updateQrDom();
    if (!state.qrTimer) startQr();
  }

  function renderCrawlHint() {
    const hint = $('crawl-hint');
    if (!hint) return;
    if (state.job && ['running', 'queued'].includes(state.job.status)) {
      hint.textContent = '复刻任务正在运行，完成后可在下方打开离线镜像。';
      hint.className = 'hint';
    } else if (state.loggedIn) {
      hint.textContent = '已登录：将使用你的账号身份抓取，数据更完整。';
      hint.className = 'hint';
    } else if (state.guest) {
      hint.textContent = '游客模式：只抓取公开内容，部分接口可能被风控或返回不完整。';
      hint.className = 'hint warn';
    } else {
      hint.textContent = '请先扫码登录，或点击左侧“以游客身份继续”。';
      hint.className = 'hint warn';
    }
  }

  function updateCrawlAvailability() {
    if (!startBtn) return;
    const running = Boolean(state.job && ['running', 'queued'].includes(state.job.status));
    startBtn.disabled = running || (!state.loggedIn && !state.guest);
    if (running) startBtn.textContent = '正在复刻…';
    else if (!state.loggedIn && !state.guest) startBtn.textContent = '请先登录或使用游客模式';
    else if (state.guest && !state.loggedIn) startBtn.textContent = '游客模式开始复刻';
    else startBtn.textContent = '开始复刻';
  }

  function getOptions() {
    const commentMode = $('opt-comment-mode')?.value || 'all';
    let commentLimit = Number($('opt-comment-limit')?.value);
    if (!Number.isFinite(commentLimit) || commentLimit < 0) commentLimit = 2000;
    commentLimit = Math.floor(commentLimit);
    if (commentMode === 'none') commentLimit = 0;
    if (commentMode === 'hot') commentLimit = Math.min(100, commentLimit || 100);
    return {
      cacheVideos: Boolean($('opt-cache-videos')?.checked),
      quality: Number($('opt-quality')?.value || 64),
      commentMode,
      commentLimit,
      fullReplies: true,
      includeDynamics: Boolean($('opt-dynamics')?.checked),
      includeArticles: Boolean($('opt-articles')?.checked),
      includeCollections: Boolean($('opt-collections')?.checked),
      maxVideos: Math.max(0, Number($('opt-max-videos')?.value) || 0),
      maxDynamics: Math.max(0, Number($('opt-max-dynamics')?.value) || 0),
      guest: state.guest && !state.loggedIn,
    };
  }

  async function startCrawl(resume = false, resumeMid = '') {
    const mid = String(resume ? resumeMid : (uidInput?.value || '')).trim();
    if (!/^\d{1,20}$/.test(mid)) {
      toast('请输入正确的 UID（纯数字）');
      uidInput?.focus();
      return;
    }
    if (!state.loggedIn && !state.guest) {
      toast('请先扫码登录，或使用游客模式');
      return;
    }
    if (state.job && ['running', 'queued'].includes(state.job.status)) {
      toast('已有任务正在运行');
      return;
    }
    startBtn.disabled = true;
    startBtn.textContent = '正在创建任务…';
    try {
      const data = await api('/api/crawl', {
        method: 'POST',
        body: JSON.stringify({ mid, resume, ...getOptions() }),
      });
      state.job = data.job;
      showProgress(true);
      pollJob(data.jobId);
    } catch (error) {
      if (error.status === 409 && error.data?.job) {
        state.job = error.data.job;
        showProgress(true);
        pollJob(state.job.id);
        toast('已有任务正在运行，已切换到该任务');
      } else if (error.status === 401) {
        toast('请先扫码登录，或使用游客模式');
      } else {
        toast(error.message || '创建任务失败');
      }
    } finally {
      updateCrawlAvailability();
    }
  }

  function stopJobPoll() {
    if (state.jobTimer) {
      clearTimeout(state.jobTimer);
      state.jobTimer = null;
    }
  }

  function renderProgress(job) {
    if (!job) return;
    const statusMap = {
      queued: { text: '排队中', cls: 'pill-soft' },
      running: { text: '运行中', cls: 'pill-pink' },
      complete: { text: '已完成', cls: 'pill-green' },
      error: { text: '失败', cls: 'pill-warn' },
      cancelled: { text: '已取消', cls: 'pill-soft' },
    };
    const st = statusMap[job.status] || statusMap.queued;
    const title = job.status === 'complete' ? (job.resume ? '增量复刻完成' : '复刻完成') : job.status === 'error' ? (job.resume ? '继续复刻失败' : '复刻失败') : job.status === 'cancelled' ? '任务已取消' : `${job.resume ? '正在继续复刻' : '正在复刻'} UID ${job.mid}`;
    const titleEl = $('progress-title');
    if (titleEl) titleEl.textContent = title;
    const statusEl = $('progress-status');
    if (statusEl) {
      statusEl.textContent = st.text;
      statusEl.className = 'pill ' + st.cls;
    }
    const pct = Math.max(0, Math.min(100, Number(job.progress) || 0));
    const pctText = pct.toFixed(2);
    const bar = $('progress-bar');
    if (bar) bar.style.width = pctText + '%';
    const percent = $('progress-percent');
    if (percent) percent.textContent = pctText + '%';
    const message = $('progress-message');
    if (message) message.textContent = job.message || '';
    const liveEl = $('progress-live');
    if (liveEl) {
      if (job.livePath && ['running', 'queued'].includes(job.status)) {
        liveEl.classList.remove('hidden');
        liveEl.innerHTML = `<a class="btn btn-sm btn-blue" href="${esc(job.livePath)}?live=1" target="_blank" rel="noopener">边抓边看</a><span class="hint">镜像会随抓取进度更新，刷新页面即可查看最新内容。</span>`;
      } else {
        liveEl.classList.add('hidden');
        liveEl.innerHTML = '';
      }
    }
    const countsEl = $('progress-counts');
    if (countsEl) {
      const c = job.counts || {};
      const cards = [
        { label: '投稿', value: c.videos || 0 },
        { label: '动态', value: c.dynamics || 0 },
        { label: '专栏', value: c.articles || 0 },
        { label: '评论', value: c.comments || 0 },
        { label: '缓存视频', value: c.cachedVideos || 0, cls: 'hot' },
        { label: '首帧截图', value: c.frames || 0 },
        { label: '弹幕', value: c.danmaku || 0 },
        { label: '图片资源', value: c.assets || 0 },
        { label: '失败项', value: c.failures || 0, cls: c.failures ? 'warn' : '' },
      ];
      countsEl.innerHTML = cards.map((card) => `<div class="count-card ${card.cls || ''}"><b>${formatCount(card.value)}</b><span>${card.label}</span></div>`).join('');
    }
    const logsEl = $('progress-logs');
    if (logsEl) {
      const logs = (job.logs || []).slice(-8);
      logsEl.innerHTML = logs.length
        ? logs.map((entry) => `<div class="${esc(entry.level || 'info')}"><time>${esc(formatClock(entry.time))}</time><span>${esc(entry.message)}</span></div>`).join('')
        : '<div><time>--:--:--</time><span>等待日志…</span></div>';
      logsEl.scrollTop = logsEl.scrollHeight;
    }
    const resultEl = $('progress-result');
    if (resultEl) {
      if (job.status === 'complete' && job.result) {
        const meta = job.result.meta || {};
        resultEl.classList.remove('hidden');
        resultEl.innerHTML = `<div><strong>离线镜像已生成</strong><small>${esc(meta.name || '')} · ${esc(formatBytes(meta.sizeBytes || 0))} · ${esc(formatDate(meta.capturedAt))}</small></div>
          <a class="btn btn-primary btn-sm" href="${esc(job.result.path || ('/mirror/' + job.mid + '/'))}" target="_blank" rel="noopener">打开离线镜像</a>
          <a class="btn btn-sm" href="/api/snapshots/${esc(job.mid)}/zip">下载 ZIP</a>`;
      } else {
        resultEl.classList.add('hidden');
        resultEl.innerHTML = '';
      }
    }
    const cancelBtn = $('cancel-job');
    if (cancelBtn) cancelBtn.disabled = !['running', 'queued'].includes(job.status);
  }

  function showProgress(scroll) {
    if (!progressPanel) return;
    progressPanel.classList.remove('hidden');
    renderProgress(state.job);
    if (scroll) {
      progressPanel.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  async function pollJob(jobId) {
    stopJobPoll();
    const tick = async () => {
      try {
        const job = await api('/api/jobs/' + encodeURIComponent(jobId));
        state.job = job;
        showProgress(false);
        if (['complete', 'error', 'cancelled'].includes(job.status)) {
          stopJobPoll();
          updateCrawlAvailability();
          renderCrawlHint();
          if (job.status === 'complete') {
            toast('复刻完成，离线镜像已生成');
            await loadMeta();
          } else if (job.status === 'error') {
            toast('复刻失败：' + (job.error || '未知错误'));
          }
          return;
        }
        state.jobTimer = setTimeout(tick, 800);
      } catch (error) {
        state.jobTimer = setTimeout(tick, 2000);
      }
    };
    tick();
  }

  async function cancelJob() {
    if (!state.job || !['running', 'queued'].includes(state.job.status)) return;
    try {
      const data = await api('/api/jobs/' + encodeURIComponent(state.job.id) + '/cancel', { method: 'POST' });
      if (data.job) {
        state.job = data.job;
        renderProgress(state.job);
      }
      toast('已请求取消任务');
    } catch (error) {
      toast(error.message || '取消失败');
    }
  }

  function renderSnapshots(snapshots) {
    const grid = $('snapshot-grid');
    const count = $('library-count');
    if (count) count.textContent = `${snapshots.length} 个`;
    if (!grid) return;
    if (!snapshots.length) {
      grid.innerHTML = '<div class="empty-library"><b>还没有离线镜像</b>登录后输入 UID 开始第一次复刻，生成的镜像会出现在这里。</div>';
      return;
    }
    grid.innerHTML = snapshots.map((item) => {
      const base = '/mirror/' + item.mid + '/';
      const banner = item.banner ? base + item.banner : '';
      const face = item.face ? base + item.face : '';
      const c = item.counts || {};
      return `<article class="snapshot-card">
        <div class="snapshot-banner">${banner ? `<img src="${esc(banner)}" alt="" loading="lazy">` : ''}</div>
        <div class="snapshot-body">
          <img class="snapshot-avatar" src="${esc(face || '/favicon.svg')}" alt="" loading="lazy">
          <h3 class="snapshot-name">${esc(item.name || '未命名')}<small>UID ${esc(item.mid)}</small></h3>
          <p class="snapshot-sign">${esc(item.sign || '')}</p>
          <div class="snapshot-stats">
            <span><b>${formatCount(c.videos || 0)}</b> 投稿</span>
            <span><b>${formatCount(c.dynamics || 0)}</b> 动态</span>
            <span><b>${formatCount(c.comments || 0)}</b> 评论</span>
            <span><b>${formatCount(c.cachedVideos || 0)}</b> 视频缓存</span>
          </div>
          <div class="snapshot-stats"><span>${esc(formatDate(item.capturedAt))}</span><span>${esc(formatBytes(item.sizeBytes || 0))}</span></div>
          <div class="snapshot-foot">
            <a class="btn btn-primary btn-sm" href="${esc(base)}" target="_blank" rel="noopener">打开镜像</a>
            <button class="btn btn-sm btn-blue" type="button" data-action="resume-snapshot" data-mid="${esc(item.mid)}" data-name="${esc(item.name || '')}">继续复刻</button>
            <a class="btn btn-sm" href="/api/snapshots/${esc(item.mid)}/zip">下载 ZIP</a>
            <button class="btn btn-sm btn-danger" type="button" data-action="delete-snapshot" data-mid="${esc(item.mid)}" data-name="${esc(item.name || '')}">删除</button>
          </div>
        </div>
      </article>`;
    }).join('');
  }

  async function loadMeta() {
    const data = await api('/api/meta');
    state.meta = data;
    state.ffmpeg = Boolean(data.ffmpeg);
    state.loggedIn = Boolean(data.loggedIn);
    if (state.loggedIn) state.guest = false;
    renderHeaderPills();
    renderLogin();
    renderCrawlHint();
    updateCrawlAvailability();
    renderSnapshots(data.snapshots || []);
    if (data.activeJob) {
      state.job = data.activeJob;
      showProgress(false);
      pollJob(data.activeJob.id);
    }
  }

  async function logout() {
    try {
      await api('/api/auth/logout', { method: 'POST' });
      stopQr();
      stopJobPoll();
      state.loggedIn = false;
      state.guest = false;
      state.meta = null;
      state.qr = null;
      state.qrStatus = { text: '', cls: '' };
      await loadMeta();
      toast('已退出登录');
    } catch (error) {
      toast(error.message || '退出失败');
    }
  }

  async function deleteSnapshot(mid, name) {
    if (!confirm(`确定删除「${name || '这个账号'}」的离线镜像吗？该操作会删除本地镜像目录，无法恢复。`)) return;
    try {
      await api('/api/snapshots/' + encodeURIComponent(mid), { method: 'DELETE' });
      toast('已删除离线镜像');
      await loadMeta();
    } catch (error) {
      toast(error.message || '删除失败');
    }
  }

  async function importZip(file) {
    const button = document.querySelector('[data-action="import-zip"]');
    const original = button?.textContent || '导入 ZIP';
    if (button) {
      button.disabled = true;
      button.textContent = '上传中 0%';
    }
    await new Promise((resolve) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/snapshots/import?overwrite=1');
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && button) {
          button.textContent = `上传中 ${Math.round((event.loaded / event.total) * 100)}%`;
        }
      };
      xhr.onload = async () => {
        let data = {};
        try { data = JSON.parse(xhr.responseText); } catch (error) { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) {
          toast(`导入完成：${data.meta?.name || data.mid || ''}`);
          try {
            await loadMeta();
          } catch (error) {
            toast(error.message || '刷新镜像列表失败');
          }
          if (button) {
            button.disabled = false;
            button.textContent = original;
          }
        } else {
          toast(data.error || `导入失败（${xhr.status}）`);
          if (button) {
            button.disabled = false;
            button.textContent = original;
          }
        }
        resolve();
      };
      xhr.onerror = () => {
        toast('导入失败：网络错误');
        if (button) {
          button.disabled = false;
          button.textContent = original;
        }
        resolve();
      };
      const form = new FormData();
      form.append('file', file);
      xhr.send(form);
    });
  }

  document.addEventListener('click', async (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!target) return;
    const action = target.dataset.action;
    if (action === 'import-zip') {
      zipInput?.click();
      return;
    }
    if (action === 'resume-snapshot') {
      if (!state.loggedIn && !state.guest) {
        toast('请先扫码登录，或使用游客模式');
        return;
      }
      if (!confirm('继续复刻会保留已有内容，并补抓缺失的评论、动态、视频等。继续吗？')) return;
      startCrawl(true, target.dataset.mid || '');
      return;
    }
    if (action === 'use-example') {
      if (uidInput) {
        uidInput.value = '3546834857363876';
        uidInput.focus();
      }
      return;
    }
    if (action === 'refresh-qr') {
      startQr();
      return;
    }
    if (action === 'guest-mode') {
      state.guest = true;
      renderHeaderPills();
      renderLogin();
      renderCrawlHint();
      updateCrawlAvailability();
      toast('已进入游客模式，仅抓取公开内容');
      return;
    }
    if (action === 'exit-guest') {
      state.guest = false;
      renderHeaderPills();
      renderLogin();
      renderCrawlHint();
      updateCrawlAvailability();
      return;
    }
    if (action === 'logout') {
      logout();
      return;
    }
    if (action === 'start-crawl') {
      startCrawl();
      return;
    }
    if (action === 'cancel-job') {
      cancelJob();
      return;
    }
    if (action === 'delete-snapshot') {
      deleteSnapshot(target.dataset.mid || '', target.dataset.name || '');
      return;
    }
  });

  uidInput?.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') startCrawl();
  });

  zipInput?.addEventListener('change', async () => {
    const file = zipInput.files?.[0];
    zipInput.value = '';
    if (!file) return;
    if (!/\.zip$/i.test(file.name)) {
      toast('请选择 .zip 文件');
      return;
    }
    if (file.size > 4 * 1024 * 1024 * 1024) {
      toast('ZIP 文件超过 4GB 上限');
      return;
    }
    if (!confirm('导入 ZIP 会覆盖同 UID 的现有镜像。继续导入吗？')) return;
    await importZip(file);
  });

  loadMeta().catch((error) => {
    toast(error.message || '初始化失败');
    renderHeaderPills();
  });
})();
