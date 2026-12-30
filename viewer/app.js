(function () {
  'use strict';

  const S = window.__SNAPSHOT__;
  const app = document.getElementById('app');
  const modalRoot = document.getElementById('modal-root');
  const lightboxRoot = document.getElementById('lightbox-root');
  const toastRoot = document.getElementById('toast-root');
  if (!S || !app) {
    document.body.innerHTML = '<div class="empty"><div class="empty-icon">!</div><strong>没有找到离线数据</strong><span>请确认 data.js 与本页面位于同一目录。</span></div>';
    return;
  }

  const PLACEHOLDER = 'assets/placeholder.svg';
  const state = {
    tab: 'home',
    videoQuery: '',
    videoSort: 'newest',
    dynamicFilter: 'all',
    videoFilter: 'all',
    searchQuery: '',
    searchTokens: [],
    searchResults: null,
    focusVideoSearch: false,
    commentSort: 'likes',
    modal: null,
    lightbox: null,
    replyTo: null,
    playerCleanup: null,
    playerEngine: null,
    supplement: {
      selected: {},
      query: '',
      serviceChecked: false,
      service: null,
      job: null,
      jobTimer: null,
      loading: false,
      includeComments: true,
      includeDanmaku: true,
      refreshLikes: true,
      error: '',
    },
    local: loadLocal(),
  };

  const localKey = 'bili-space-clone:' + S.mid;
  function loadLocal() {
    try {
      const raw = localStorage.getItem(localKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          follow: Boolean(parsed.follow),
          likes: parsed.likes && typeof parsed.likes === 'object' ? parsed.likes : {},
          comments: parsed.comments && typeof parsed.comments === 'object' ? parsed.comments : {},
          danmaku: parsed.danmaku !== false,
          progress: parsed.progress && typeof parsed.progress === 'object' ? parsed.progress : {},
        };
      }
    } catch (error) {
      // file:// 下部分浏览器可能禁用 localStorage
    }
    return { follow: false, likes: {}, comments: {}, danmaku: true, progress: {} };
  }
  function saveLocal() {
    try {
      localStorage.setItem(localKey, JSON.stringify(state.local));
    } catch (error) {
      // ignore
    }
  }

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
  function formatDate(value) {
    if (!value) return '';
    const d = typeof value === 'number' ? new Date(value * 1000) : new Date(value);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  function formatDuration(seconds) {
    const s = Math.max(0, Math.round(Number(seconds) || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  }
  function resolutionLabel(width, height) {
    if (!width || !height) return '';
    if (height >= 2160) return '4K';
    if (height >= 1440) return '1440P';
    if (height >= 1080) return '1080P';
    if (height >= 720) return '720P';
    if (height >= 480) return '480P';
    return '360P';
  }
  function formatLogTime(value) {
    const d = new Date(Number(value) || Date.now());
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  }
  function sortComments(list) {
    const sort = state.commentSort;
    return (list || []).slice().sort((a, b) => {
      if (sort === 'time-asc') return Number(a.time || 0) - Number(b.time || 0);
      if (sort === 'time-desc') return Number(b.time || 0) - Number(a.time || 0);
      return Number(b.like || 0) - Number(a.like || 0) || Number(b.time || 0) - Number(a.time || 0);
    });
  }

  function commentTotal(comments) {
    if (!comments) return 0;
    let total = comments.top && (comments.top.rpid || comments.top.name || comments.top.content) ? 1 : 0;
    for (const item of comments.list || []) {
      if (!item || (!item.rpid && !item.name && !item.content)) continue;
      total += 1 + (item.replies?.length || 0);
    }
    return total;
  }
  function supplementKey(type, id) {
    return type + ':' + id;
  }
  function supplementSelectedCount() {
    return Object.keys(state.supplement.selected).length;
  }
  async function supplementFetch(url, options) {
    const response = await fetch(url, options);
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `HTTP ${response.status}`);
      error.status = response.status;
      error.data = data;
      throw error;
    }
    return data;
  }

  function avatar(url) {
    return esc(url || PLACEHOLDER);
  }
  function cover(url) {
    return esc(url || PLACEHOLDER);
  }
  function icon(name) {
    const icons = {
      like: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7 22V11"/><path d="M2 13h5v9H2z"/><path d="M7 13l4.2-9.2a2 2 0 0 1 3.8 1V9h4.4a2 2 0 0 1 2 2.4l-1.3 7A2 2 0 0 1 18 20H7"/></svg>',
      comment: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8.5 8.5 0 0 1-9 8.5 9.7 9.7 0 0 1-4-.9L3 21l1.4-4.4A8.5 8.5 0 1 1 21 12z"/></svg>',
      share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4"/><path d="M12 2v13"/></svg>',
      play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>',
      copy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
    };
    return icons[name] || '';
  }
  function toast(message) {
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = message;
    toastRoot.appendChild(el);
    setTimeout(() => el.remove(), 2600);
  }
  async function copyText(text) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      toast('已复制到剪贴板');
      return;
    } catch (error) {
      // fallback
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      toast('已复制到剪贴板');
    } catch (error) {
      toast('复制失败，请手动复制：' + text);
    }
  }

  function formatText(text, emotes) {
    let html = esc(text || '');
    const entries = Object.entries(emotes || {}).sort((a, b) => b[0].length - a[0].length);
    for (const [token, src] of entries) {
      if (!src) continue;
      html = html.split(esc(token)).join(`<img class="rich-emoji" src="${esc(src)}" alt="${esc(token)}" loading="lazy">`);
    }
    return html.replace(/\n/g, '<br>');
  }
  function renderRichNodes(nodes, fallback, emotes) {
    if (!Array.isArray(nodes) || !nodes.length) return formatText(fallback, emotes);
    return nodes.map((node) => {
      if (node.emoji && node.emoji.icon) {
        return `<img class="rich-emoji" src="${esc(node.emoji.icon)}" alt="${esc(node.emoji.text || node.text || '')}" loading="lazy">`;
      }
      const text = esc(node.text || '').replace(/\n/g, '<br>');
      if (node.type === 'RICH_TEXT_NODE_TYPE_AT') return `<span class="rich-at"${node.rid ? ` title="B站 UID ${esc(node.rid)}" data-uid="${esc(node.rid)}"` : ''}>${text}</span>`;
      if (node.type === 'RICH_TEXT_NODE_TYPE_WEB') return `<span class="rich-link">${text}</span>`;
      return text;
    }).join('');
  }

  function renderImageGrid(images) {
    const list = (images || []).filter((img) => img && img.url);
    if (!list.length) return '';
    const n = Math.min(9, list.length);
    return `<div class="image-grid n${n}" data-lightbox-group>${list.slice(0, 9).map((img) => `<img src="${esc(img.url)}" alt="" loading="lazy" data-lightbox>`).join('')}</div>`;
  }

  function tabsList() {
    const tabs = [
      { id: 'home', label: '主页' },
    ];
    if (state.searchQuery && state.searchResults) {
      tabs.push({ id: 'search', label: '搜索', count: state.searchResults.total });
    }
    tabs.push(
      { id: 'videos', label: '投稿', count: (S.videos || []).length },
      { id: 'dynamics', label: '动态', count: (S.dynamics || []).length },
      { id: 'supplement', label: '+ 补充', supplement: true },
    );
    if ((S.articles || []).length) tabs.push({ id: 'articles', label: '专栏', count: S.articles.length });
    if ((S.collections || []).length) tabs.push({ id: 'collections', label: '合集', count: S.collections.length });
    return tabs;
  }

  function renderTopbar() {
    return `<header class="topbar">
      <div class="brand"><span class="brand-mark">b</span><span>bilibili 空间镜像<small>BILISPACE ARCHIVE</small></span></div>
      <div class="topbar-search">
        <form id="global-search-form" role="search">
          <input id="global-search" type="search" value="${esc(state.searchQuery)}" placeholder="搜索动态、视频、专栏…" aria-label="搜索动态、视频、专栏">
          <button type="submit">搜索</button>
        </form>
      </div>
      <div class="topbar-spacer"></div>
      <span class="capture-note">抓取于 ${esc(formatDate(S.capturedAt))}</span>
      <span class="offline-pill"><i></i>离线镜像</span>
    </header>`;
  }

  function renderProfile() {
    const p = S.profile;
    const tabs = tabsList();
    const official = p.official && p.official.title
      ? `<div class="profile-official">${esc(p.official.title)}${p.official.desc ? ' · ' + esc(p.official.desc) : ''}</div>`
      : '';
    return `<div class="profile-wrap">
      <div class="banner">${p.banner ? `<img src="${esc(p.banner)}" alt="">` : ''}</div>
      <div class="container">
        <section class="profile-panel">
          <div class="profile-main">
            <img class="avatar" src="${avatar(p.face)}" alt="${esc(p.name)}">
            <div class="profile-info">
              <div class="profile-name-row">
                <h1 class="profile-name">${esc(p.name)}</h1>
                ${p.vip && p.vip.status ? `<span class="vip-badge">${esc(p.vip.label || '大会员')}</span>` : ''}
                <span class="level-badge">LV${esc(p.level)}</span>
                ${p.isSeniorMember ? '<span class="level-badge up-badge">硬核会员</span>' : ''}
                ${p.official && p.official.type >= 0 ? '<span class="level-badge up-badge">机构认证</span>' : ''}
              </div>
              <p class="profile-sign">${esc(p.sign || '这个人很神秘，什么都没有写')}</p>
              ${official}
            </div>
            <div class="profile-actions">
              <button class="btn ${state.local.follow ? 'btn-ghost' : 'btn-primary'}" data-follow aria-pressed="${state.local.follow ? 'true' : 'false'}">${state.local.follow ? '已关注' : '关注'}</button>
              <button class="btn" data-copy-url="${esc(p.spaceUrl)}">${icon('copy')}复制主页链接</button>
            </div>
          </div>
          <div class="profile-stats">
            <div class="stat-item"><span class="stat-num">${formatCount(p.stats.following)}</span><span class="stat-label">关注</span></div>
            <div class="stat-item"><span class="stat-num">${formatCount(p.stats.follower)}</span><span class="stat-label">粉丝</span></div>
            <div class="stat-item"><span class="stat-num">${formatCount(p.stats.likes)}</span><span class="stat-label">获赞</span></div>
            <div class="stat-item"><span class="stat-num">${formatCount(p.stats.views)}</span><span class="stat-label">播放</span></div>
          </div>
          <nav class="profile-tabs" aria-label="空间导航">
            ${tabs.map((tab) => `<button class="tab ${tab.supplement ? 'tab-supplement' : ''} ${state.tab === tab.id ? 'active' : ''}" data-tab="${tab.id}"${tab.supplement ? ' title="只补充勾选的动态/视频评论和视频弹幕"' : ''}>${esc(tab.label)}${tab.count !== undefined ? `<span class="tab-count">${formatCount(tab.count)}</span>` : ''}</button>`).join('')}
          </nav>
        </section>
      </div>
    </div>`;
  }

  function sidebarHTML() {
    const p = S.profile;
    const details = [];
    details.push(`<dt>UID</dt><dd>${esc(p.mid)}</dd>`);
    if (p.sex && p.sex !== '保密') details.push(`<dt>性别</dt><dd>${esc(p.sex)}</dd>`);
    if (p.birthday) details.push(`<dt>生日</dt><dd>${esc(p.birthday)}</dd>`);
    if (p.school) details.push(`<dt>学校</dt><dd>${esc(p.school)}</dd>`);
    if (p.profession) details.push(`<dt>职业</dt><dd>${esc(p.profession)}</dd>`);
    const tags = p.tags && p.tags.length
      ? `<div class="tag-list" style="margin-top:12px">${p.tags.slice(0, 16).map((tag) => `<span class="tag pink">${esc(tag)}</span>`).join('')}</div>`
      : '';
    const notice = p.notice ? `<div class="side-card card"><div class="notice">${esc(p.notice.content)}</div></div>` : '';
    const live = p.liveRoom
      ? `<div class="side-card card"><h3 class="side-title">直播间</h3><div class="live-card"><div class="live-cover"><img src="${cover(p.liveRoom.cover)}" alt="" loading="lazy"><span class="live-state ${p.liveRoom.liveStatus ? '' : 'off'}">${p.liveRoom.liveStatus ? '直播中' : '未开播'}</span></div><div style="font-size:13px;font-weight:700;line-height:1.5">${esc(p.liveRoom.title || '直播间')}</div><div class="muted" style="font-size:11px">房间号 ${esc(p.liveRoom.roomid)}</div></div></div>`
      : '';
    return `<aside class="sidebar">
      <div class="side-card card"><h3 class="side-title">关于我</h3><dl class="kv">${details.join('')}</dl>${tags}</div>
      ${notice}
      ${live}
      <div class="side-card card"><h3 class="side-title">镜像信息</h3><dl class="kv">
        <dt>抓取时间</dt><dd>${esc(formatDate(S.capturedAt))}</dd>
        <dt>投稿</dt><dd>${formatCount((S.videos || []).length)} 个</dd>
        <dt>动态</dt><dd>${formatCount((S.dynamics || []).length)} 条</dd>
        <dt>专栏</dt><dd>${formatCount((S.articles || []).length)} 篇</dd>
        <dt>评论</dt><dd>${formatCount(S.stats?.comments || 0)} 条</dd>
      </dl><p class="local-only" style="margin:12px 0 0">互动按钮只修改本机状态，不会回写 B 站。</p></div>
    </aside>`;
  }

  function emptyHTML(title, text, iconText) {
    return `<div class="empty"><div class="empty-icon">${iconText || '✦'}</div><strong>${esc(title)}</strong><span>${esc(text || '')}</span></div>`;
  }

  function sortedVideos() {
    const list = (S.videos || []).slice();
    const sort = state.videoSort;
    list.sort((a, b) => {
      if (sort === 'views') return (b.stat?.view || 0) - (a.stat?.view || 0);
      if (sort === 'likes') return (b.stat?.like || 0) - (a.stat?.like || 0);
      if (sort === 'danmaku') return (b.stat?.danmaku || 0) - (a.stat?.danmaku || 0);
      return (b.pubdate || 0) - (a.pubdate || 0);
    });
    const q = state.videoQuery.trim().toLowerCase();
    if (!q) return list;
    return list.filter((video) => {
      const hay = [video.title, video.desc, video.bvid, ...(video.tags || [])].join(' ').toLowerCase();
      return hay.includes(q);
    });
  }

  function videoQualityLabel(video) {
    const candidates = [video.qualityLabel, ...(video.pages || []).map((page) => page.media?.qualityLabel)];
    return candidates.find((label) => label && label !== '离线缓存') || '';
  }

  function renderVideoCard(video) {
    const firstPage = video.pages?.[0];
    const cached = (video.pages || []).some((page) => page.media?.cached);
    const quality = videoQualityLabel(video);
    const badge = cached ? '<span class="video-badge">离线可播</span>' : '<span class="video-badge" style="background:rgba(0,0,0,.55)">仅首帧</span>';
    const chargeBadge = video.isCharging ? '<span class="video-badge charge">充电专属</span>' : '';
    return `<article class="video-card" data-open-video="${esc(video.bvid)}" tabindex="0" role="button" aria-label="${esc(video.title)}">
      <div class="video-cover">
        <img src="${cover(video.cover)}" alt="" loading="lazy">
        ${badge}${chargeBadge}
        <div class="video-play"><span>${icon('play')}</span></div>
        <span class="video-duration">${esc(formatDuration(video.duration || firstPage?.duration))}</span>
      </div>
      <h3 class="video-title">${esc(video.title)}</h3>
      <div class="video-meta"><span>${formatCount(video.stat?.view)} 播放</span><span>${formatCount(video.stat?.danmaku)} 弹幕</span><span>${esc(formatDate(video.pubdate))}</span>${quality ? `<span>${esc(quality)}</span>` : ''}</div>
    </article>`;
  }

  function renderVideoGrid(videos) {
    if (!videos.length) return emptyHTML('没有找到投稿', '换一个关键词试试，或者查看全部投稿。');
    return `<div class="video-grid">${videos.map(renderVideoCard).join('')}</div>`;
  }

  function renderArticleCard(article) {
    return `<article class="article-card card" data-open-article="${esc(article.id)}" tabindex="0" role="button">
      <div class="article-cover"><img src="${cover(article.cover)}" alt="" loading="lazy"></div>
      <div class="article-body">
        <h3 class="article-title">${esc(article.title)}</h3>
        <p class="article-summary">${esc(article.summary || '')}</p>
        <div class="article-meta"><span>${formatCount(article.stats?.view)} 阅读</span><span>${formatCount(article.stats?.like)} 点赞</span><span>${formatCount(article.stats?.reply)} 评论</span><span>${esc(formatDate(article.publishTime))}</span></div>
      </div>
    </article>`;
  }

  function renderCollectionCard(collection) {
    return `<article class="collection-card card" data-open-collection="${esc(collection.id)}" tabindex="0" role="button">
      <div class="collection-cover"><img src="${cover(collection.cover)}" alt="" loading="lazy"><div class="collection-name">${esc(collection.name)}</div></div>
      <div class="collection-body"><p class="collection-desc">${esc(collection.description || '')}</p><div class="collection-meta"><span>${collection.type === 'season' ? '合集' : '视频列表'}</span><span>${formatCount(collection.total || collection.archives?.length || 0)} 个视频</span></div></div>
    </article>`;
  }

  function renderHome() {
    const latestVideos = (S.videos || []).slice().sort((a, b) => (b.pubdate || 0) - (a.pubdate || 0)).slice(0, 6);
    const latestDynamics = (S.dynamics || []).slice().sort((a, b) => (b.pubTs || 0) - (a.pubTs || 0)).slice(0, 2);
    const latestArticles = (S.articles || []).slice().sort((a, b) => (b.publishTime || 0) - (a.publishTime || 0)).slice(0, 2);
    const hasContent = latestVideos.length || latestDynamics.length || latestArticles.length;
    const sections = [];
    if (latestVideos.length) {
      sections.push(`<section class="section"><div class="section-head"><h2 class="section-title">最新投稿</h2><button class="btn btn-sm btn-ghost" data-switch-tab="videos">查看全部 ${formatCount(S.videos.length)} 个投稿</button></div>${renderVideoGrid(latestVideos)}</section>`);
    }
    if (latestDynamics.length) {
      sections.push(`<section class="section"><div class="section-head"><h2 class="section-title">最近动态</h2><button class="btn btn-sm btn-ghost" data-switch-tab="dynamics">查看全部 ${formatCount(S.dynamics.length)} 条动态</button></div><div class="dynamic-feed" style="margin:0;width:100%">${latestDynamics.map((item) => renderDynamicCard(item)).join('')}</div></section>`);
    }
    if (latestArticles.length) {
      sections.push(`<section class="section"><div class="section-head"><h2 class="section-title">专栏文章</h2><button class="btn btn-sm btn-ghost" data-switch-tab="articles">查看全部 ${formatCount(S.articles.length)} 篇</button></div><div class="article-list" style="width:100%">${latestArticles.map(renderArticleCard).join('')}</div></section>`);
    }
    if (!hasContent) {
      sections.push(emptyHTML('这个空间暂时没有可展示的内容', '镜像已保存账号资料，但抓取时没有发现投稿、动态或专栏。', '◌'));
    }
    return `<main class="page"><div class="container page-grid"><div class="main-col">${sections.join('')}</div>${sidebarHTML()}</div></main>`;
  }

  function renderVideosPage() {
    const videos = sortedVideos();
    const total = (S.videos || []).length;
    const query = state.videoQuery.trim();
    return `<main class="page"><div class="container">
      <div class="toolbar">
        <div class="toolbar-left"><h2 class="section-title" style="margin:0">投稿</h2><span class="section-sub">${query ? `筛选出 ${videos.length} / ${total} 个` : `共 ${total} 个投稿`}</span></div>
        <div class="toolbar-right">
          <input id="video-search" class="input" type="search" placeholder="搜索标题、简介、标签…" value="${esc(state.videoQuery)}" style="min-width:220px">
          <select id="video-sort" class="select" aria-label="排序方式">
            <option value="newest" ${state.videoSort === 'newest' ? 'selected' : ''}>最新发布</option>
            <option value="views" ${state.videoSort === 'views' ? 'selected' : ''}>最多播放</option>
            <option value="likes" ${state.videoSort === 'likes' ? 'selected' : ''}>最多点赞</option>
            <option value="danmaku" ${state.videoSort === 'danmaku' ? 'selected' : ''}>最多弹幕</option>
          </select>
        </div>
      </div>
      ${renderVideoGrid(videos)}
    </div></main>`;
  }

  function uploadBvidSet() {
    const merged = new Set();
    for (const bvid of S.uploadBvids || []) merged.add(bvid);
    for (const video of S.videos || []) {
      if (video.source === 'upload') merged.add(video.bvid);
    }
    if (merged.size) return merged;
    const dynamicOnly = (S.videos || []).filter((video) => video.source === 'dynamic').map((video) => video.bvid);
    if (dynamicOnly.length) {
      const dynamicSet = new Set(dynamicOnly);
      return new Set((S.videos || []).map((video) => video.bvid).filter((bvid) => !dynamicSet.has(bvid)));
    }
    return new Set((S.videos || []).map((video) => video.bvid));
  }

  function isChargingDynamic(item) {
    if (!item) return false;
    if (item.isOnlyFans) return true;
    if (item.orig && isChargingDynamic(item.orig)) return true;
    const bvid = item.videoCard?.bvid;
    if (bvid) {
      const video = (S.videos || []).find((entry) => entry.bvid === bvid);
      if (video?.isCharging) return true;
    }
    return false;
  }

  function dynamicGroup(item) {
    if (item.type === 'DYNAMIC_TYPE_AV') {
      const bvid = item.videoCard?.bvid || '';
      return uploadBvidSet().has(bvid) ? 'video-upload' : 'video-dynamic';
    }
    if (item.type === 'DYNAMIC_TYPE_FORWARD') return 'forward';
    if (item.type === 'DYNAMIC_TYPE_ARTICLE') return 'article';
    if (item.type === 'DYNAMIC_TYPE_LIVE_RCMD') return 'live';
    if (item.images?.length) return 'image';
    if (['DYNAMIC_TYPE_DRAW', 'DYNAMIC_TYPE_OPUS', 'DYNAMIC_TYPE_WORD'].includes(item.type)) return 'text';
    return 'other';
  }

  function renderDynamicsPage() {
    const all = (S.dynamics || []).slice().sort((a, b) => (b.pubTs || 0) - (a.pubTs || 0));
    const groupCounts = {};
    for (const item of all) {
      const group = dynamicGroup(item);
      groupCounts[group] = (groupCounts[group] || 0) + 1;
    }
    const counts = {
      all: all.length,
      video: (groupCounts['video-upload'] || 0) + (groupCounts['video-dynamic'] || 0),
      image: groupCounts.image || 0,
      text: groupCounts.text || 0,
      forward: groupCounts.forward || 0,
      charging: all.filter((item) => isChargingDynamic(item)).length,
      article: groupCounts.article || 0,
      live: groupCounts.live || 0,
      other: groupCounts.other || 0,
    };
    const groups = [
      { id: 'all', label: '全部' },
      { id: 'video', label: '视频' },
      { id: 'image', label: '图文' },
      { id: 'text', label: '文字' },
      { id: 'forward', label: '转发' },
      { id: 'charging', label: '充电' },
      { id: 'article', label: '专栏' },
      { id: 'live', label: '直播' },
      { id: 'other', label: '其他' },
    ];
    let list = all;
    if (state.dynamicFilter === 'video') {
      list = all.filter((item) => {
        const group = dynamicGroup(item);
        if (group !== 'video-upload' && group !== 'video-dynamic') return false;
        if (state.videoFilter === 'upload') return group === 'video-upload';
        if (state.videoFilter === 'dynamic') return group === 'video-dynamic';
        return true;
      });
    } else if (state.dynamicFilter === 'charging') {
      list = all.filter((item) => isChargingDynamic(item));
    } else if (state.dynamicFilter !== 'all') {
      list = all.filter((item) => dynamicGroup(item) === state.dynamicFilter);
    }
    const chips = groups.filter((g) => g.id === 'all' || counts[g.id]).map((g) => `<button class="chip ${state.dynamicFilter === g.id ? 'active' : ''}" data-dynamic-filter="${g.id}">${g.label}${counts[g.id] ? ' ' + formatCount(counts[g.id]) : ''}</button>`).join('');
    const videoSub = state.dynamicFilter === 'video'
      ? `<div class="chips dynamic-subchips">
          <button class="chip ${state.videoFilter === 'upload' ? 'active' : ''}" data-video-filter="upload">投稿 ${formatCount(groupCounts['video-upload'] || 0)}</button>
          <button class="chip ${state.videoFilter === 'dynamic' ? 'active' : ''}" data-video-filter="dynamic">动态（视频） ${formatCount(groupCounts['video-dynamic'] || 0)}</button>
        </div>`
      : '';
    const filterLabel = state.dynamicFilter === 'video' && state.videoFilter === 'upload'
      ? '投稿视频'
      : state.dynamicFilter === 'video' && state.videoFilter === 'dynamic'
        ? '动态视频'
        : state.dynamicFilter === 'charging'
          ? '充电专属'
          : '';
    return `<main class="page"><div class="container">
      <div class="toolbar">
        <div class="toolbar-left"><h2 class="section-title" style="margin:0">动态</h2><span class="section-sub">共 ${all.length} 条${filterLabel ? ' · 当前：' + filterLabel : ''}</span></div>
        <div class="dynamic-filter-stack"><div class="chips">${chips}</div>${videoSub}</div>
      </div>
      ${list.length ? `<div class="dynamic-feed">${list.map((item) => renderDynamicCard(item)).join('')}</div>` : emptyHTML('没有这一类动态', '切换上方筛选看看其他内容。')}
    </div></main>`;
  }

  function renderArticlesPage() {
    const list = (S.articles || []).slice().sort((a, b) => (b.publishTime || 0) - (a.publishTime || 0));
    return `<main class="page"><div class="container">
      <div class="toolbar"><div class="toolbar-left"><h2 class="section-title" style="margin:0">专栏</h2><span class="section-sub">共 ${list.length} 篇</span></div></div>
      ${list.length ? `<div class="article-list">${list.map(renderArticleCard).join('')}</div>` : emptyHTML('没有专栏文章', '本次镜像中没有发现专栏。')}
    </div></main>`;
  }

  function renderCollectionsPage() {
    const list = S.collections || [];
    return `<main class="page"><div class="container">
      <div class="toolbar"><div class="toolbar-left"><h2 class="section-title" style="margin:0">合集与视频列表</h2><span class="section-sub">共 ${list.length} 个</span></div></div>
      ${list.length ? `<div class="collection-list">${list.map(renderCollectionCard).join('')}</div>` : emptyHTML('没有合集或视频列表', '本次镜像中没有发现公开的合集。')}
    </div></main>`;
  }

  function searchTokensFromQuery(query) {
    return String(query || '').trim().toLowerCase().split(/\s+/).filter(Boolean);
  }

  function searchMatches(text, tokens) {
    const hay = String(text || '').toLowerCase();
    return tokens.every((token) => hay.includes(token));
  }

  function highlightSearchText(text, tokens) {
    const raw = String(text || '');
    if (!tokens || !tokens.length) return esc(raw);
    const pattern = tokens
      .slice()
      .sort((a, b) => b.length - a.length)
      .map((token) => token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('|');
    const re = new RegExp('(' + pattern + ')', 'gi');
    return raw.split(re).map((part, index) => index % 2 === 1 ? `<mark>${esc(part)}</mark>` : esc(part)).join('');
  }

  function searchSnippet(text, tokens, radius = 70) {
    const raw = String(text || '').replace(/\s+/g, ' ').trim();
    if (!raw) return '';
    const lower = raw.toLowerCase();
    let index = -1;
    for (const token of tokens) {
      const at = lower.indexOf(token);
      if (at >= 0 && (index === -1 || at < index)) index = at;
    }
    if (index === -1) {
      const short = raw.length > 140 ? raw.slice(0, 140) + '…' : raw;
      return highlightSearchText(short, tokens);
    }
    const token = tokens.find((item) => lower.indexOf(item) === index) || tokens[0];
    const start = Math.max(0, index - radius);
    const end = Math.min(raw.length, index + token.length + radius);
    let snippet = raw.slice(start, end);
    if (start > 0) snippet = '…' + snippet;
    if (end < raw.length) snippet += '…';
    return highlightSearchText(snippet, tokens);
  }

  function collectDynamicSearchText(item) {
    if (!item) return '';
    return [
      item.title,
      item.text,
      ...(item.richNodes || []).map((node) => node.text || node.origText || ''),
      item.author?.name,
      item.videoCard?.title,
      item.videoCard?.desc,
      item.videoCard?.bvid,
      item.articleCard?.title,
      item.articleCard?.desc,
      item.liveCard?.title,
      item.topic?.name,
      item.orig ? collectDynamicSearchText(item.orig) : '',
    ].filter(Boolean).join('\n');
  }

  function collectDynamicContentText(item) {
    if (!item) return '';
    return [
      item.text,
      item.title,
      ...(item.richNodes || []).map((node) => node.text || node.origText || ''),
      item.videoCard?.title,
      item.videoCard?.desc,
      item.articleCard?.title,
      item.articleCard?.desc,
      item.orig ? collectDynamicContentText(item.orig) : '',
    ].filter(Boolean).join('\n');
  }

  function buildSearchResults(tokens) {
    const results = { videos: [], dynamics: [], articles: [], collections: [], total: 0 };
    if (!tokens.length) return results;
    for (const dynamic of S.dynamics || []) {
      const haystack = collectDynamicSearchText(dynamic);
      if (!searchMatches(haystack, tokens)) continue;
      const title = dynamic.title || dynamic.videoCard?.title || dynamic.articleCard?.title || dynamic.text || '动态';
      const snippet = searchSnippet(collectDynamicContentText(dynamic), tokens);
      results.dynamics.push({
        typeLabel: dynamic.typeLabel || '动态',
        title,
        snippet,
        meta: `${dynamic.author?.name || ''}${dynamic.author?.mid ? ' · UID ' + dynamic.author.mid : ''} · ${formatDate(dynamic.pubTs) || dynamic.pubText}`,
        open: `data-open-dynamic="${esc(dynamic.id)}"`,
      });
    }
    for (const video of S.videos || []) {
      const haystack = [
        video.title,
        video.desc,
        ...(video.tags || []),
        video.owner?.name,
        video.bvid,
        ...(video.pages || []).map((page) => page.part || ''),
      ].filter(Boolean).join('\n');
      if (!searchMatches(haystack, tokens)) continue;
      const snippet = searchSnippet([
        video.desc,
        (video.tags || []).join(' '),
        video.owner?.name,
        (video.pages || []).map((page) => page.part || '').join(' '),
      ].filter(Boolean).join(' · '), tokens);
      results.videos.push({
        typeLabel: '视频',
        title: video.title,
        snippet,
        meta: `${video.bvid}${video.owner?.mid ? ' · UP UID ' + video.owner.mid : ''} · ${formatCount(video.stat?.view)} 播放 · ${formatCount(video.stat?.danmaku)} 弹幕${videoQualityLabel(video) ? ' · ' + videoQualityLabel(video) : ''}`,
        open: `data-open-video="${esc(video.bvid)}"`,
      });
    }
    for (const article of S.articles || []) {
      const haystack = [
        article.title,
        article.summary,
        article.author?.name,
        ...(article.blocks || []).filter((block) => block.type === 'text').map((block) => block.text),
      ].filter(Boolean).join('\n');
      if (!searchMatches(haystack, tokens)) continue;
      const snippet = searchSnippet([
        article.summary,
        ...(article.blocks || []).filter((block) => block.type === 'text').map((block) => block.text),
      ].filter(Boolean).join('\n'), tokens);
      results.articles.push({
        typeLabel: '专栏',
        title: article.title,
        snippet,
        meta: `${article.author?.name || ''}${article.author?.mid ? ' · UID ' + article.author.mid : ''} · ${formatDate(article.publishTime)}`,
        open: `data-open-article="${esc(article.id)}"`,
      });
    }
    for (const collection of S.collections || []) {
      const haystack = [
        collection.name,
        collection.description,
        ...(collection.archives || []).map((archive) => archive.title),
      ].filter(Boolean).join('\n');
      if (!searchMatches(haystack, tokens)) continue;
      const snippet = searchSnippet([
        collection.description,
        ...(collection.archives || []).map((archive) => archive.title),
      ].filter(Boolean).join('\n'), tokens);
      results.collections.push({
        typeLabel: collection.type === 'season' ? '合集' : '视频列表',
        title: collection.name,
        snippet,
        meta: `${formatCount(collection.total || collection.archives?.length || 0)} 个视频`,
        open: `data-open-collection="${esc(collection.id)}"`,
      });
    }
    results.total = results.videos.length + results.dynamics.length + results.articles.length + results.collections.length;
    return results;
  }

  function performSearch(query) {
    const rawQuery = String(query || '').trim();
    if (!rawQuery) {
      clearSearch();
      return;
    }
    const tokens = searchTokensFromQuery(rawQuery);
    state.searchQuery = rawQuery;
    state.searchTokens = tokens;
    state.searchResults = buildSearchResults(tokens);
    state.tab = 'search';
    if (state.modal) closeModal();
    if (state.lightbox) closeLightbox();
    renderApp();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function clearSearch() {
    state.searchQuery = '';
    state.searchTokens = [];
    state.searchResults = null;
    if (state.tab === 'search') state.tab = 'home';
    renderApp();
  }

  function renderSearchResult(result) {
    return `<article class="card search-result" ${result.open} tabindex="0" role="button">
      <div class="search-result-head">
        <span class="search-type">${esc(result.typeLabel)}</span>
        <span class="search-result-title">${highlightSearchText(result.title, state.searchTokens)}</span>
      </div>
      ${result.snippet ? `<p class="search-result-snippet">${result.snippet}</p>` : ''}
      <div class="search-result-meta">${esc(result.meta)}</div>
    </article>`;
  }

  function renderSearchPage() {
    const results = state.searchResults || { videos: [], dynamics: [], articles: [], collections: [], total: 0 };
    const groups = [
      { label: '动态', items: results.dynamics },
      { label: '视频', items: results.videos },
      { label: '专栏', items: results.articles },
      { label: '合集 / 视频列表', items: results.collections },
    ];
    const sections = groups.filter((group) => group.items.length).map((group) => `<section class="section">
      <div class="section-head"><h2 class="section-title">${esc(group.label)} <span class="section-sub">${group.items.length}</span></h2></div>
      <div class="search-results">${group.items.map(renderSearchResult).join('')}</div>
    </section>`).join('');
    return `<main class="page"><div class="container">
      <div class="toolbar">
        <div class="toolbar-left"><h2 class="section-title" style="margin:0">搜索：${esc(state.searchQuery)}</h2><span class="section-sub">共 ${results.total} 条结果</span></div>
        <button class="btn btn-sm btn-ghost" type="button" data-clear-search>清空搜索</button>
      </div>
      ${sections || emptyHTML('没有找到匹配内容', `没有找到包含“${state.searchQuery}”的动态、视频、专栏或合集。`)}
    </div></main>`;
  }

  function supplementItems() {
    const items = [];
    for (const dynamic of S.dynamics || []) {
      const title = dynamic.title || dynamic.text || ('动态 ' + dynamic.id);
      const selectable = !dynamic.commentDisabled && Boolean(dynamic.commentType && dynamic.commentOid);
      items.push({
        key: supplementKey('dynamic', dynamic.id),
        type: 'dynamic',
        id: dynamic.id,
        title,
        search: [title, dynamic.id, dynamic.author?.name, dynamic.videoCard?.title, dynamic.articleCard?.title, dynamic.topic?.name].filter(Boolean).join(' ').toLowerCase(),
        meta: `动态 · 评论 ${commentTotal(dynamic.comments)}/${dynamic.commentCount || 0}`,
        selectable,
      });
    }
    for (const video of S.videos || []) {
      const selectable = Boolean(video.commentOid || video.aid);
      const danmaku = (video.pages || []).reduce((sum, page) => sum + (page.media?.danmakuCount || 0), 0);
      const cached = (video.pages || []).some((page) => page.media?.cached);
      items.push({
        key: supplementKey('video', video.bvid),
        type: 'video',
        id: video.bvid,
        title: video.title,
        search: [video.title, video.bvid, video.desc, ...(video.tags || [])].filter(Boolean).join(' ').toLowerCase(),
        meta: `视频 · ${cached ? '已缓存' : '仅首帧'} · 评论 ${commentTotal(video.comments)}/${video.commentCount || 0} · 弹幕 ${formatCount(danmaku)}`,
        selectable,
      });
    }
    for (const article of S.articles || []) {
      const title = article.title || ('专栏 ' + article.id);
      const selectable = Boolean(article.commentOid || article.id);
      items.push({
        key: supplementKey('article', article.id),
        type: 'article',
        id: article.id,
        title,
        search: [title, article.id, article.summary].filter(Boolean).join(' ').toLowerCase(),
        meta: `专栏 · 评论 ${commentTotal(article.comments)}/${article.commentCount || 0}`,
        selectable,
      });
    }
    return items;
  }

  function supplementFilteredItems() {
    const query = state.supplement.query.trim().toLowerCase();
    const items = supplementItems();
    return query ? items.filter((item) => item.search.includes(query)) : items;
  }

  function renderSupplementRow(item) {
    const checked = Boolean(state.supplement.selected[item.key]);
    return `<label class="supplement-row ${checked ? 'selected' : ''} ${item.selectable ? '' : 'disabled'}">
      <input type="checkbox" data-supplement-select="${esc(item.key)}"${checked ? ' checked' : ''}${item.selectable ? '' : ' disabled'}>
      <span class="supplement-row-main">
        <span class="supplement-row-title" title="${esc(item.title)}">${esc(item.title)}</span>
        <span class="supplement-row-meta">${esc(item.meta)}${item.selectable ? '' : ' · 评论不可补充'}</span>
      </span>
    </label>`;
  }

  function renderSupplementListsHTML() {
    const items = supplementFilteredItems();
    if (!items.length) return '<div class="supplement-empty">没有匹配的内容</div>';
    const groups = [
      { label: '动态', items: items.filter((item) => item.type === 'dynamic') },
      { label: '视频（投稿与动态视频）', items: items.filter((item) => item.type === 'video') },
      { label: '专栏', items: items.filter((item) => item.type === 'article') },
    ].filter((group) => group.items.length);
    return groups.map((group) => `<section class="supplement-group">
      <div class="supplement-group-head"><h3>${esc(group.label)}</h3><span>${group.items.length} 项</span></div>
      <div class="supplement-list">${group.items.map(renderSupplementRow).join('')}</div>
    </section>`).join('');
  }

  function supplementBusy() {
    const supp = state.supplement;
    if (supp.job && ['running', 'queued'].includes(supp.job.status)) return true;
    const active = supp.service?.activeJob;
    return Boolean(active && ['running', 'queued'].includes(active.status));
  }

  function updateSupplementSelectionUI() {
    const supp = state.supplement;
    const count = supplementSelectedCount();
    const countEl = document.getElementById('supplement-selected-count');
    if (countEl) countEl.textContent = `已选 ${count} 项`;
    const start = document.getElementById('supplement-start');
    if (!start) return;
    const service = supp.service;
    const ready = location.protocol !== 'file:' && service && service.ok && service.loggedIn;
    const busy = supplementBusy();
    start.disabled = !ready || count === 0 || busy || supp.loading;
    start.textContent = supp.loading ? '正在创建…' : busy ? '任务进行中…' : '开始补充';
  }

  function renderSupplementServiceHTML() {
    const supp = state.supplement;
    if (location.protocol === 'file:') {
      return `<div class="supplement-notice warn">当前是通过本地文件打开的，补充功能需要本地服务。请用启动器启动，或访问 <code>http://127.0.0.1:43110/mirror/${esc(S.profile.mid)}/</code>。</div>`;
    }
    if (!supp.serviceChecked) {
      return '<div class="supplement-notice">正在检测本地服务…</div>';
    }
    const service = supp.service;
    if (!service) return '<div class="supplement-notice">正在检测本地服务…</div>';
    if (!service.ok) {
      return `<div class="supplement-notice warn">无法连接本地服务：${esc(service.error || '请确认启动器正在运行')} <button class="btn btn-sm" type="button" data-action="supplement-retry-service">重新检测</button></div>`;
    }
    if (!service.loggedIn) {
      return `<div class="supplement-notice warn">本地服务已连接，但还没有登录 B 站账号。请先在控制台扫码登录，再回来补充。 <button class="btn btn-sm" type="button" data-action="supplement-retry-service">重新检测</button></div>`;
    }
    const active = service.activeJob && ['running', 'queued'].includes(service.activeJob.status) ? service.activeJob : null;
    if (active) {
      return `<div class="supplement-notice info">该 UID 有任务正在运行（${esc(active.partial ? '补充评论/弹幕' : '继续复刻')}），请等待完成后再补充。</div>`;
    }
    return `<div class="supplement-notice ok">本地服务已连接${service.user?.name ? ' · ' + esc(service.user.name) : ''}。只会抓取勾选的条目，不会重新克隆其他投稿和动态。</div>`;
  }

  function renderSupplementProgressInner() {
    const job = state.supplement.job;
    if (!job) return '<div class="supplement-empty">还没有补充任务。勾选内容后点击“开始补充”。</div>';
    const statusMap = {
      queued: { text: '排队中', cls: 'soft' },
      running: { text: '运行中', cls: 'pink' },
      complete: { text: '已完成', cls: 'green' },
      error: { text: '失败', cls: 'warn' },
      cancelled: { text: '已取消', cls: 'soft' },
    };
    const st = statusMap[job.status] || statusMap.queued;
    const pct = Math.max(0, Math.min(100, Number(job.progress) || 0)).toFixed(2);
    const logs = (job.logs || []).slice(-8);
    const result = job.status === 'complete'
      ? `<div class="supplement-result"><div><strong>补充完成</strong><span>刷新镜像页面即可看到新评论和弹幕。</span></div><button class="btn btn-primary btn-sm" type="button" data-action="supplement-reload">刷新镜像</button></div>`
      : job.status === 'error'
        ? `<div class="supplement-result error"><div><strong>补充失败</strong><span>${esc(job.error || '未知错误')}</span></div></div>`
        : job.status === 'cancelled'
          ? '<div class="supplement-result error"><div><strong>任务已取消</strong></div></div>'
          : '';
    return `<div class="supplement-progress-head">
        <div><div class="supplement-kicker">SUPPLEMENT JOB</div><h2>${esc(job.partial ? '补充评论/弹幕' : '继续复刻')} · UID ${esc(job.mid)}</h2></div>
        <span class="supplement-status ${st.cls}">${st.text}</span>
      </div>
      <div class="supplement-progress-stage"><span>${esc(job.message || '')}</span><b>${pct}%</b></div>
      <div class="supplement-progress-track"><div class="supplement-progress-bar" style="width:${pct}%"></div></div>
      <div class="supplement-logs">${logs.length
        ? logs.map((entry) => `<div class="${esc(entry.level || 'info')}"><time>${formatLogTime(entry.time)}</time><span>${esc(entry.message)}</span></div>`).join('')
        : '<div><time>--:--:--</time><span>等待日志…</span></div>'}</div>
      ${result}`;
  }

  function renderSupplementPage() {
    const supp = state.supplement;
    const selected = supplementSelectedCount();
    const service = supp.service;
    const ready = location.protocol !== 'file:' && service && service.ok && service.loggedIn;
    const busy = supplementBusy();
    const canStart = ready && selected > 0 && !busy && !supp.loading;
    return `<main class="page"><div class="container">
      <div class="toolbar">
        <div class="toolbar-left"><h2 class="section-title" style="margin:0">补充评论 / 弹幕</h2><span class="section-sub">只抓取勾选内容，不重新克隆全部投稿和动态</span></div>
        <span class="supplement-pill ${ready ? 'ok' : 'warn'}">${ready ? '服务已连接' : '服务未就绪'}</span>
      </div>
      ${renderSupplementServiceHTML()}
      <section class="card pad supplement-card">
        <div class="supplement-top">
          <input id="supplement-filter" class="supplement-filter" type="search" value="${esc(supp.query)}" placeholder="筛选动态、视频或专栏…">
          <div class="supplement-options">
            <label><input type="checkbox" id="supplement-comments"${supp.includeComments ? ' checked' : ''}> 补充评论</label>
            <label><input type="checkbox" id="supplement-danmaku"${supp.includeDanmaku ? ' checked' : ''}> 补充弹幕（仅视频）</label>
            <label><input type="checkbox" id="supplement-refresh-likes"${supp.refreshLikes ? ' checked' : ''}> 刷新评论点赞</label>
          </div>
        </div>
        <div id="supplement-lists" class="supplement-lists">${renderSupplementListsHTML()}</div>
        <div class="supplement-actions">
          <span id="supplement-selected-count">已选 ${selected} 项</span>
          <button class="btn btn-sm" type="button" data-action="supplement-clear">清空选择</button>
          <button class="btn btn-sm btn-ghost" type="button" data-action="supplement-select-all">全选当前筛选</button>
          <button class="btn btn-primary" id="supplement-start" type="button" data-action="supplement-start"${canStart ? '' : ' disabled'}>${busy ? '任务进行中…' : supp.loading ? '正在创建…' : '开始补充'}</button>
        </div>
        ${supp.error ? `<div class="supplement-notice warn">${esc(supp.error)}</div>` : ''}
      </section>
      <section id="supplement-progress" class="card pad supplement-progress">${renderSupplementProgressInner()}</section>
    </div></main>`;
  }

  async function ensureSupplementService() {
    const supp = state.supplement;
    if (supp.serviceChecked) return;
    supp.serviceChecked = true;
    if (location.protocol === 'file:') {
      supp.service = { ok: false, file: true };
      if (state.tab === 'supplement') renderPage();
      return;
    }
    supp.service = null;
    if (state.tab === 'supplement') renderPage();
    try {
      const data = await supplementFetch('/api/meta');
      const active = (data.activeJobs || []).find((job) => String(job.mid) === String(S.profile.mid) && ['running', 'queued'].includes(job.status));
      supp.service = {
        ok: true,
        loggedIn: Boolean(data.loggedIn),
        user: data.user || null,
        activeJob: active || null,
      };
      if (active && active.partial && !supp.job) {
        supp.job = active;
        startSupplementPoll(active.id);
      }
    } catch (error) {
      supp.service = { ok: false, error: error.message };
    }
    if (state.tab === 'supplement') renderPage();
  }

  function stopSupplementPoll() {
    if (state.supplement.jobTimer) {
      clearInterval(state.supplement.jobTimer);
      state.supplement.jobTimer = null;
    }
  }

  function updateSupplementProgress() {
    const panel = document.getElementById('supplement-progress');
    if (panel) panel.innerHTML = renderSupplementProgressInner();
    updateSupplementSelectionUI();
  }

  function startSupplementPoll(jobId) {
    stopSupplementPoll();
    state.supplement.jobTimer = setInterval(async () => {
      try {
        const job = await supplementFetch('/api/jobs/' + encodeURIComponent(jobId));
        state.supplement.job = job;
        if (!['running', 'queued'].includes(job.status)) {
          stopSupplementPoll();
          if (state.supplement.service) state.supplement.service.activeJob = null;
        }
        updateSupplementProgress();
      } catch (error) {
        stopSupplementPoll();
        state.supplement.error = error.message;
        if (state.supplement.service) state.supplement.service.activeJob = null;
        updateSupplementProgress();
      }
    }, 1000);
  }

  async function startSupplement() {
    const supp = state.supplement;
    if (location.protocol === 'file:') {
      toast('补充功能需要本地服务，请通过启动器打开');
      return;
    }
    if (!supp.includeComments && !supp.includeDanmaku) {
      toast('至少选择“补充评论”或“补充弹幕”');
      return;
    }
    const keys = Object.keys(supp.selected);
    if (!keys.length) {
      toast('请先勾选要补充的动态或视频');
      return;
    }
    const service = supp.service;
    if (!service || !service.ok) {
      toast('本地服务未连接');
      return;
    }
    if (!service.loggedIn) {
      toast('请先在控制台扫码登录 B 站账号');
      return;
    }
    if (supplementBusy()) {
      toast('已有任务正在运行，请等待完成');
      return;
    }
    const targets = keys.map((key) => {
      const index = key.indexOf(':');
      return { type: key.slice(0, index), id: key.slice(index + 1) };
    });
    supp.loading = true;
    supp.error = '';
    updateSupplementSelectionUI();
    try {
      const data = await supplementFetch('/api/crawl', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mid: S.profile.mid,
          resume: true,
          partial: true,
          targets,
          cacheVideos: false,
          quality: 80,
          commentMode: 'all',
          commentLimit: 2000,
          fullReplies: true,
          includeDynamics: false,
          includeArticles: false,
          includeCollections: false,
          maxVideos: 0,
          maxDynamics: 0,
          includeComments: supp.includeComments,
          includeDanmaku: supp.includeDanmaku,
          refreshCommentLikes: supp.refreshLikes,
        }),
      });
      supp.loading = false;
      supp.job = data.job;
      if (supp.service) supp.service.activeJob = data.job;
      updateSupplementProgress();
      startSupplementPoll(data.jobId);
      toast('已开始补充所选内容');
    } catch (error) {
      supp.loading = false;
      if (error.status === 409) {
        supp.error = error.data?.error || '该 UID 已有任务正在运行或排队中';
        if (error.data?.job) {
          supp.job = error.data.job;
          if (supp.service) supp.service.activeJob = error.data.job;
          startSupplementPoll(error.data.job.id);
        }
      } else if (error.status === 401) {
        supp.error = '请先在控制台扫码登录 B 站账号';
      } else {
        supp.error = error.message || '创建补充任务失败';
      }
      updateSupplementProgress();
      toast(supp.error);
    }
  }

  function renderPageInner() {
    if (state.tab === 'search') return renderSearchPage();
    if (state.tab === 'supplement') return renderSupplementPage();
    if (state.tab === 'videos') return renderVideosPage();
    if (state.tab === 'dynamics') return renderDynamicsPage();
    if (state.tab === 'articles') return renderArticlesPage();
    if (state.tab === 'collections') return renderCollectionsPage();
    return renderHome();
  }

  function renderApp() {
    const tabs = tabsList().map((tab) => tab.id);
    if (!tabs.includes(state.tab)) state.tab = 'home';
    document.title = `${S.profile.name} 的 B 站空间 · 离线镜像`;
    app.innerHTML = renderTopbar() + renderProfile() + renderPageInner() + `<div class="footer-note container">本页面为 BiliSpace 离线镜像，抓取于 ${esc(formatDate(S.capturedAt))}。所有图片、视频、弹幕和评论均保存在本机；关注、点赞、评论等按钮只改变本机浏览器内的状态，不会回写 B 站。</div>`;
    if (state.focusVideoSearch) {
      state.focusVideoSearch = false;
      const input = document.getElementById('video-search');
      if (input) {
        input.focus();
        const len = input.value.length;
        input.setSelectionRange(len, len);
      }
    }
  }

  function renderPage() {
    const page = document.querySelector('.page');
    if (!page) return renderApp();
    page.outerHTML = renderPageInner();
    if (state.focusVideoSearch) {
      state.focusVideoSearch = false;
      const input = document.getElementById('video-search');
      if (input) {
        input.focus();
        const len = input.value.length;
        input.setSelectionRange(len, len);
      }
    }
  }

  function renderVideoEmbed(card) {
    if (!card) return '';
    const open = card.bvid ? `data-open-video="${esc(card.bvid)}" tabindex="0" role="button"` : '';
    return `<div class="dynamic-embed" ${open}>
      <div class="dynamic-embed-cover"><img src="${cover(card.cover)}" alt="" loading="lazy"><span class="video-duration">${esc(card.durationText || '')}</span></div>
      <div class="dynamic-embed-body"><div class="dynamic-embed-title">${esc(card.title || '')}</div><div class="dynamic-embed-meta">${esc(card.stat?.play || '0')} 播放 · ${esc(card.stat?.danmaku || '0')} 弹幕</div>${card.desc ? `<div class="dynamic-embed-desc">${esc(card.desc)}</div>` : ''}</div>
    </div>`;
  }

  function renderArticleEmbed(card) {
    if (!card) return '';
    const open = card.id ? `data-open-article="${esc(card.id)}" tabindex="0" role="button"` : '';
    return `<div class="dynamic-embed" ${open}>
      <div class="dynamic-embed-cover"><img src="${cover(card.cover)}" alt="" loading="lazy"></div>
      <div class="dynamic-embed-body"><div class="dynamic-embed-title">${esc(card.title || '')}</div><div class="dynamic-embed-meta">专栏</div>${card.desc ? `<div class="dynamic-embed-desc">${esc(card.desc)}</div>` : ''}</div>
    </div>`;
  }

  function renderLiveEmbed(card) {
    if (!card) return '';
    return `<div class="dynamic-embed">
      <div class="dynamic-embed-cover"><img src="${cover(card.cover)}" alt="" loading="lazy"></div>
      <div class="dynamic-embed-body"><div class="dynamic-embed-title">${esc(card.title || '直播间')}</div><div class="dynamic-embed-meta">${card.liveStatus ? '直播中' : '未开播'}${card.roomid ? ` · 房间 ${esc(card.roomid)}` : ''}</div></div>
    </div>`;
  }

  function renderOrig(orig) {
    if (!orig) return '';
    const author = orig.author || {};
    const text = orig.text && !orig.articleCard ? `<div class="orig-text">${renderRichNodes(orig.richNodes, orig.text)}</div>` : '';
    const embed = orig.videoCard ? renderVideoEmbed(orig.videoCard) : orig.articleCard ? renderArticleEmbed(orig.articleCard) : orig.liveCard ? renderLiveEmbed(orig.liveCard) : '';
    return `<div class="orig-card">
      <div class="orig-head"><img class="avatar-xs" src="${avatar(author.face)}" alt="" loading="lazy"><span>${esc(author.name || '')}</span><span>·</span><span>${esc(formatDate(orig.pubTs))}</span>${orig.isPinned ? '<span class="comment-badge top">置顶</span>' : ''}</div>
      ${text}
      ${renderImageGrid(orig.images)}
      ${embed}
      ${orig.orig ? renderOrig(orig.orig) : ''}
    </div>`;
  }

  function renderDynamicCard(dynamic, options = {}) {
    const detail = Boolean(options.detail);
    const author = dynamic.author || {};
    const open = detail ? '' : `data-open-dynamic="${esc(dynamic.id)}" tabindex="0" role="button"`;
    const title = dynamic.title && !dynamic.articleCard ? `<h2 class="dynamic-title">${esc(dynamic.title)}</h2>` : '';
    const shouldShowText = dynamic.text && !dynamic.articleCard && !(dynamic.videoCard && !dynamic.text);
    const text = shouldShowText ? `<div class="dynamic-text ${!detail && dynamic.text.length > 260 ? 'clamp' : ''}">${renderRichNodes(dynamic.richNodes, dynamic.text)}</div>${!detail && dynamic.text.length > 260 ? '<button class="expand-btn" data-expand>展开全文</button>' : ''}` : '';
    const embed = dynamic.videoCard ? renderVideoEmbed(dynamic.videoCard) : dynamic.articleCard ? renderArticleEmbed(dynamic.articleCard) : dynamic.liveCard ? renderLiveEmbed(dynamic.liveCard) : '';
    const topic = dynamic.topic ? `<span class="topic"># ${esc(dynamic.topic.name)}</span>` : '';
    const pinned = (dynamic.isPinned ? '<span class="comment-badge top">置顶</span>' : '') + (isChargingDynamic(dynamic) ? '<span class="comment-badge charge">充电专属</span>' : '');
    const likeKey = 'dynamic:' + dynamic.id;
    const liked = Boolean(state.local.likes[likeKey]);
    const likeCount = (dynamic.stats?.like || 0) + (liked ? 1 : 0);
    const commentButton = detail
      ? `<button class="stat-btn" data-scroll-comments>${icon('comment')}<span>评论 ${formatCount(dynamic.stats?.comment)}</span></button>`
      : `<button class="stat-btn" data-open-dynamic="${esc(dynamic.id)}">${icon('comment')}<span>评论 ${formatCount(dynamic.stats?.comment)}</span></button>`;
    return `<article class="card dynamic-card" ${open}>
      <div class="dynamic-head">
        <img class="avatar-sm" src="${avatar(author.face)}" alt="" loading="lazy">
        <div class="dynamic-author"><div class="dynamic-author-name">${esc(author.name || '')}${author.vip ? `<span class="vip-badge" style="font-size:10px;padding:1px 5px">${esc(author.vip)}</span>` : ''}${author.official ? '<span class="comment-badge up">认证</span>' : ''}${pinned}</div><div class="dynamic-time">${esc(formatDate(dynamic.pubTs) || dynamic.pubText)}${dynamic.pubAction ? ' · ' + esc(dynamic.pubAction) : ''}${dynamic.location ? ' · ' + esc(dynamic.location) : ''}${author.mid ? ` · <span class="user-uid">UID ${esc(author.mid)}</span>` : ''}</div></div>
        <span class="dynamic-type">${esc(dynamic.typeLabel || '动态')}</span>
      </div>
      ${title}${text}${renderImageGrid(dynamic.images)}${embed}${topic}${renderOrig(dynamic.orig)}
      <div class="dynamic-stats">
        <button class="stat-btn" data-like="${esc(likeKey)}" data-base-like="${dynamic.stats?.like || 0}" aria-pressed="${liked ? 'true' : 'false'}">${icon('like')}<span>赞 <span class="like-count">${formatCount(likeCount)}</span></span></button>
        ${commentButton}
        <button class="stat-btn" data-share="${esc(dynamic.jumpUrl || '')}">${icon('share')}<span>转发 ${formatCount(dynamic.stats?.forward)}</span></button>
      </div>
    </article>`;
  }

  function getLocalComments(threadKey) {
    const list = state.local.comments[threadKey];
    return Array.isArray(list) ? list : [];
  }

  function renderCommentHTML(comment, options = {}) {
    const likeKey = 'comment:' + comment.rpid;
    const liked = Boolean(state.local.likes[likeKey]);
    const likeCount = (comment.like || 0) + (liked ? 1 : 0);
    const pics = (comment.pictures || []).length
      ? `<div class="comment-pics" data-lightbox-group>${comment.pictures.map((src) => `<img src="${esc(src)}" alt="" loading="lazy" data-lightbox>`).join('')}</div>`
      : '';
    const replies = sortComments(comment.replies || []).map((child) => renderCommentHTML(child, { ...options, nested: true })).join('');
    return `<div class="comment" data-comment-id="${esc(comment.rpid)}">
      <img class="avatar-sm" src="${avatar(comment.avatar)}" alt="" loading="lazy">
      <div class="comment-main">
        <div class="comment-head">
          <span class="comment-name">${esc(comment.name || '匿名用户')}</span>
          ${comment.mid ? `<span class="comment-uid">UID ${esc(comment.mid)}</span>` : ''}
          ${comment.isUp ? '<span class="comment-badge up">UP</span>' : ''}
          ${comment.isTop ? '<span class="comment-badge top">置顶</span>' : ''}
          ${comment.isVip ? '<span class="comment-badge">大会员</span>' : ''}
          <span>${esc(formatDate(comment.time))}</span>
          ${comment.location ? `<span>· ${esc(comment.location)}</span>` : ''}
        </div>
        <div class="comment-text">${formatText(comment.content, comment.emotes)}</div>
        ${pics}
        <div class="comment-actions">
          <button class="comment-action" data-comment-like="${esc(comment.rpid)}" data-base-like="${comment.like || 0}" aria-pressed="${liked ? 'true' : 'false'}">赞 <span class="comment-like-count">${formatCount(likeCount)}</span></button>
          <button class="comment-action" data-reply="${esc(comment.name || '')}">回复</button>
          ${comment.replyCount ? `<span>${formatCount(comment.replyCount)} 条回复</span>` : ''}
        </div>
        ${replies ? `<div class="comment-replies">${replies}</div>` : ''}
      </div>
    </div>`;
  }

  function renderLocalCommentHTML(comment, threadKey) {
    return `<div class="comment" data-local-comment="${esc(comment.id)}">
      <img class="avatar-sm" src="${avatar(S.profile.face)}" alt="">
      <div class="comment-main">
        <div class="comment-head"><span class="comment-name">离线访客</span><span class="comment-badge local">本地</span><span>${esc(formatDate(comment.time))}</span></div>
        <div class="comment-text">${esc(comment.text)}</div>
        <div class="comment-actions"><span>仅保存在本机浏览器</span><button class="comment-action" data-delete-local="${esc(comment.id)}" data-thread-key="${esc(threadKey)}">删除</button></div>
      </div>
    </div>`;
  }

  function renderCommentForm(threadKey) {
    return `<form class="comment-form" data-thread-key="${esc(threadKey)}">
      <textarea placeholder="发一条仅自己可见的本地评论…" aria-label="本地评论"></textarea>
      <div class="comment-form-foot"><span><span class="reply-target" data-reply-target></span>以「离线访客」身份发表，仅保存在本机，不会上传到 B 站。</span><button class="btn btn-primary btn-sm" type="submit">发表本地评论</button></div>
    </form>`;
  }

  function renderCommentsInner(comments, options) {
    const data = comments || { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
    const threadKey = options.threadKey;
    const local = getLocalComments(threadKey);
    const list = sortComments((data.list || []).filter((item) => item && (item.rpid || item.name || item.content)));
    const top = data.top && (data.top.rpid || data.top.name || data.top.content) ? data.top : null;
    const fetched = (top ? 1 : 0) + list.reduce((sum, item) => sum + 1 + (item.replies?.length || 0), 0);
    const count = data.count || 0;
    let summary = '';
    if (data.disabled) summary = '评论区已关闭';
    else if (S.options?.commentMode === 'none') summary = '本次镜像未缓存评论';
    else if (count) summary = `共 ${formatCount(count)} 条${fetched ? ` · 已缓存 ${formatCount(fetched)} 条` : ''}`;
    else if (fetched) summary = `已缓存 ${formatCount(fetched)} 条`;
    else summary = '暂无评论';
    const body = [
      local.map((item) => renderLocalCommentHTML(item, threadKey)).join(''),
      top ? renderCommentHTML(top, { isTop: true }) : '',
      list.map((item) => renderCommentHTML(item)).join(''),
    ].join('');
    const empty = !body ? `<div class="empty" style="padding:24px 10px">${data.disabled ? '评论区已关闭，但你可以留下一条仅本机可见的笔记。' : S.options?.commentMode === 'none' ? '该镜像未缓存评论，你仍然可以写一条本地评论。' : '还没有评论，来写第一条本地评论吧。'}</div>` : '';
    const limitNote = data.limitHit ? `<div class="notice" style="margin:10px 0">已达到本次评论缓存上限，剩余评论未抓取。</div>` : '';
    const sortOptions = [
      { value: 'likes', label: '按点赞' },
      { value: 'time-asc', label: '时间正序' },
      { value: 'time-desc', label: '时间倒序' },
    ];
    return `<div class="section-label"><span>评论 <small>${esc(summary)}</small></span><span class="comment-tools"><select class="comment-sort-select" data-comment-sort aria-label="评论排序">${sortOptions.map((option) => `<option value="${option.value}"${state.commentSort === option.value ? ' selected' : ''}>${option.label}</option>`).join('')}</select><span class="local-only">本地互动</span></span></div>
      ${renderCommentForm(threadKey)}
      ${limitNote}
      ${body}${empty}`;
  }

  function commentsOuter(comments, options) {
    return `<section class="comments" data-comments-thread="${esc(options.threadKey)}">${renderCommentsInner(comments, options)}</section>`;
  }

  function refreshComments(threadKey) {
    if (!state.modal) return;
    const containers = [...document.querySelectorAll('[data-comments-thread]')].filter((el) => el.dataset.commentsThread === threadKey);
    for (const el of containers) {
      el.innerHTML = renderCommentsInner(state.modal.comments, state.modal.commentOpts);
    }
  }

  function findVideo(bvid) {
    return (S.videos || []).find((video) => video.bvid === bvid);
  }
  function findDynamic(id) {
    return (S.dynamics || []).find((item) => item.id === id);
  }
  function findArticle(id) {
    return (S.articles || []).find((item) => item.id === id);
  }
  function findCollection(id) {
    return (S.collections || []).find((item) => item.id === id);
  }

  function renderVideoModalHTML(video) {
    const pageIndex = Math.max(0, Math.min(state.modal.pageIndex || 0, (video.pages || []).length - 1));
    const page = video.pages[pageIndex] || { page: 1, cid: '', part: video.title, duration: video.duration, media: {} };
    const media = page.media || {};
    const cached = Boolean(media.cached && media.videoPath);
    const qualityLabel = cached ? (videoQualityLabel(video) || '已缓存') : '未缓存（仅首帧）';
    const danmaku = media.danmaku || [];
    const hasDanmaku = cached && danmaku.length > 0;
    const player = cached
      ? `<video id="bili-video" controls playsinline preload="metadata" poster="${esc(media.framePath || video.cover)}" src="${esc(media.videoPath)}"></video>
         <div class="danmaku-layer" id="danmaku-layer"></div>
         <span class="player-tag cached">离线缓存${media.qualityLabel ? ' · ' + esc(media.qualityLabel) : ''}</span>
         ${hasDanmaku ? `<button class="danmaku-toggle" data-danmaku-toggle>弹幕 ${state.local.danmaku ? '开' : '关'}</button>` : ''}`
      : `<img class="player-frame" src="${esc(media.framePath || video.cover)}" alt="${esc(video.title)} 首帧截图">
         <div class="frame-overlay"><div class="no-play">${icon('play')}</div><strong>未缓存视频</strong><span>仅保留该视频第一帧截图，无法播放</span></div>
         <span class="player-tag">仅首帧截图</span>`;
    const partTabs = (video.pages || []).length > 1
      ? `<div class="part-tabs">${video.pages.map((part, index) => `<button class="part-tab ${index === pageIndex ? 'active' : ''}" data-part="${index}">P${part.page || index + 1} ${esc(part.part || '')}</button>`).join('')}</div>`
      : '';
    const tags = (video.tags || []).length ? `<div class="video-tags">${video.tags.map((tag) => `<span class="tag">${esc(tag)}</span>`).join('')}</div>` : '';
    const likeKey = 'video:' + video.bvid;
    const liked = Boolean(state.local.likes[likeKey]);
    const likeCount = (video.stat?.like || 0) + (liked ? 1 : 0);
    const threadKey = 'video:' + video.bvid;
    const commentOpts = { threadKey, ownerName: S.profile.name };
    return `<div class="modal-backdrop" data-modal-backdrop>
      <div class="modal" role="dialog" aria-modal="true" aria-label="${esc(video.title)}">
        <button class="modal-close" data-close-modal aria-label="关闭">×</button>
        <div class="player-wrap">${player}</div>
        ${partTabs}
        <div class="video-info">
          <h2 class="video-info-title">${esc(video.title)}</h2>
          <div class="video-info-meta">
            <span>${formatCount(video.stat?.view)} 播放</span><span>${formatCount(video.stat?.danmaku)} 弹幕</span><span>${formatCount(video.stat?.like)} 点赞</span><span>${formatCount(video.stat?.coin)} 硬币</span><span>${formatCount(video.stat?.favorite)} 收藏</span><span>${formatCount(video.stat?.share)} 分享</span><span>${esc(formatDate(video.pubdate))}</span>${video.owner?.mid ? `<span>UP ${esc(video.owner.name || '')} · UID ${esc(video.owner.mid)}</span>` : ''}<span>${esc(video.bvid)}</span><span id="video-quality-label">画质：${esc(qualityLabel)}</span>
          </div>
          <div style="display:flex;gap:10px;flex-wrap:wrap;margin-top:12px">
            <button class="btn btn-sm ${liked ? 'btn-ghost' : ''}" data-like="${esc(likeKey)}" data-base-like="${video.stat?.like || 0}" aria-pressed="${liked ? 'true' : 'false'}">${icon('like')}点赞 <span class="like-count">${formatCount(likeCount)}</span></button>
            <button class="btn btn-sm" data-copy-url="https://www.bilibili.com/video/${esc(video.bvid)}">${icon('copy')}复制视频链接</button>
            <span class="follow-note">离线镜像中的点赞只保存在本机</span>
          </div>
          ${video.desc ? `<div class="video-desc">${esc(video.desc)}</div>` : ''}
          ${tags}
          ${commentsOuter(video.comments, commentOpts)}
        </div>
      </div>
    </div>`;
  }

  function renderDynamicModalHTML(dynamic) {
    const threadKey = 'dynamic:' + dynamic.id;
    const commentOpts = { threadKey, ownerName: S.profile.name };
    return `<div class="modal-backdrop" data-modal-backdrop>
      <div class="modal modal-dynamic" role="dialog" aria-modal="true" aria-label="动态详情">
        <button class="modal-close" data-close-modal aria-label="关闭">×</button>
        <div class="modal-body" style="padding:16px">
          ${renderDynamicCard(dynamic, { detail: true })}
          ${commentsOuter(dynamic.comments, commentOpts)}
        </div>
      </div>
    </div>`;
  }

  function renderArticleModalHTML(article) {
    const threadKey = 'article:' + article.id;
    const commentOpts = { threadKey, ownerName: S.profile.name };
    const blocks = (article.blocks || []).map((block) => {
      if (block.type === 'image') return `<img class="article-img" src="${esc(block.url)}" alt="" loading="lazy" data-lightbox>`;
      if (block.type === 'text') return `<p>${esc(block.text).replace(/\n/g, '<br>')}</p>`;
      return '';
    }).join('');
    return `<div class="modal-backdrop" data-modal-backdrop>
      <div class="modal modal-article" role="dialog" aria-modal="true" aria-label="${esc(article.title)}">
        <button class="modal-close" data-close-modal aria-label="关闭">×</button>
        <div class="modal-head">
          <h2 class="modal-title">${esc(article.title)}</h2>
          <div class="modal-sub"><span>${esc(article.author?.name || '')}</span>${article.author?.mid ? `<span>UID ${esc(article.author.mid)}</span>` : ''}<span>${esc(formatDate(article.publishTime))}</span><span>${formatCount(article.stats?.view)} 阅读</span><span>${formatCount(article.stats?.reply)} 评论</span></div>
        </div>
        <div class="modal-body">
          <div class="article-content" data-lightbox-group>
            ${article.cover ? `<img class="article-banner" src="${esc(article.cover)}" alt="" loading="lazy" data-lightbox>` : ''}
            ${blocks || `<p>${esc(article.summary || '')}</p>`}
          </div>
          ${commentsOuter(article.comments, commentOpts)}
        </div>
      </div>
    </div>`;
  }

  function renderCollectionModalHTML(collection) {
    const rows = (collection.archives || []).map((archive, index) => `<div class="dynamic-embed" ${archive.bvid ? `data-open-video="${esc(archive.bvid)}" tabindex="0" role="button"` : ''}>
      <div class="dynamic-embed-cover"><img src="${cover(archive.cover)}" alt="" loading="lazy"><span class="video-duration">${esc(formatDuration(archive.duration))}</span></div>
      <div class="dynamic-embed-body"><div class="dynamic-embed-title">${esc(archive.title)}</div><div class="dynamic-embed-meta">${formatCount(archive.stat?.view)} 播放 · ${esc(formatDate(archive.pubdate).slice(0, 10))}</div></div>
    </div>`).join('');
    return `<div class="modal-backdrop" data-modal-backdrop>
      <div class="modal modal-dynamic" role="dialog" aria-modal="true" aria-label="${esc(collection.name)}">
        <button class="modal-close" data-close-modal aria-label="关闭">×</button>
        <div class="modal-head"><h2 class="modal-title">${esc(collection.name)}</h2><div class="modal-sub"><span>${collection.type === 'season' ? '合集' : '视频列表'}</span><span>${formatCount(collection.total || collection.archives?.length || 0)} 个视频</span></div></div>
        <div class="modal-body">${collection.description ? `<div class="video-desc" style="margin-top:0">${esc(collection.description)}</div>` : ''}<div style="margin-top:12px">${rows || emptyHTML('合集为空', '')}</div></div>
      </div>
    </div>`;
  }

  function destroyPlayer() {
    if (state.playerCleanup) {
      try { state.playerCleanup(); } catch (error) { /* ignore */ }
    }
    state.playerCleanup = null;
    state.playerEngine = null;
  }

  function renderModal() {
    destroyPlayer();
    if (!state.modal) {
      modalRoot.innerHTML = '';
      return;
    }
    let html = '';
    if (state.modal.type === 'video') {
      const video = findVideo(state.modal.id);
      if (!video) { state.modal = null; modalRoot.innerHTML = ''; return; }
      state.modal.comments = video.comments;
      state.modal.commentOpts = { threadKey: 'video:' + video.bvid, ownerName: S.profile.name };
      html = renderVideoModalHTML(video);
    } else if (state.modal.type === 'dynamic') {
      const dynamic = findDynamic(state.modal.id);
      if (!dynamic) { state.modal = null; modalRoot.innerHTML = ''; return; }
      state.modal.comments = dynamic.comments;
      state.modal.commentOpts = { threadKey: 'dynamic:' + dynamic.id, ownerName: S.profile.name };
      html = renderDynamicModalHTML(dynamic);
    } else if (state.modal.type === 'article') {
      const article = findArticle(state.modal.id);
      if (!article) { state.modal = null; modalRoot.innerHTML = ''; return; }
      state.modal.comments = article.comments;
      state.modal.commentOpts = { threadKey: 'article:' + article.id, ownerName: S.profile.name };
      html = renderArticleModalHTML(article);
    } else if (state.modal.type === 'collection') {
      const collection = findCollection(state.modal.id);
      if (!collection) { state.modal = null; modalRoot.innerHTML = ''; return; }
      html = renderCollectionModalHTML(collection);
    }
    modalRoot.innerHTML = html;
    document.body.classList.add('modal-open');
    modalRoot.scrollTop = 0;
    if (state.modal.type === 'video') {
      const video = findVideo(state.modal.id);
      const pageIndex = Math.max(0, Math.min(state.modal.pageIndex || 0, (video.pages || []).length - 1));
      initVideoPlayer(video, video.pages[pageIndex]);
    }
  }

  function openVideo(bvid, pageIndex = 0) {
    const video = findVideo(bvid);
    if (!video) {
      toast('该视频不在本次离线缓存的投稿列表中');
      return;
    }
    closeLightbox();
    state.modal = { type: 'video', id: bvid, pageIndex };
    renderModal();
  }
  function openDynamic(id) {
    const dynamic = findDynamic(id);
    if (!dynamic) return;
    closeLightbox();
    state.modal = { type: 'dynamic', id };
    renderModal();
  }
  function openArticle(id) {
    const article = findArticle(id);
    if (!article) {
      toast('该专栏不在本次离线缓存中');
      return;
    }
    closeLightbox();
    state.modal = { type: 'article', id };
    renderModal();
  }
  function openCollection(id) {
    const collection = findCollection(id);
    if (!collection) return;
    closeLightbox();
    state.modal = { type: 'collection', id };
    renderModal();
  }
  function closeModal() {
    destroyPlayer();
    state.modal = null;
    modalRoot.innerHTML = '';
    if (!state.lightbox) document.body.classList.remove('modal-open');
  }

  function renderLightbox() {
    const lb = state.lightbox;
    if (!lb) {
      lightboxRoot.innerHTML = '';
      return;
    }
    const images = lb.images || [];
    const index = Math.max(0, Math.min(lb.index || 0, images.length - 1));
    lightboxRoot.innerHTML = `<div class="lightbox">
      <button class="lightbox-close" data-close-lightbox aria-label="关闭">×</button>
      ${images.length > 1 ? `<button class="lightbox-nav prev" data-lightbox-prev aria-label="上一张">‹</button><button class="lightbox-nav next" data-lightbox-next aria-label="下一张">›</button>` : ''}
      <img src="${esc(images[index] || PLACEHOLDER)}" alt="">
      ${images.length > 1 ? `<div class="lightbox-count">${index + 1} / ${images.length}</div>` : ''}
    </div>`;
  }
  function openLightbox(images, index) {
    if (!images || !images.length) return;
    state.lightbox = { images, index };
    renderLightbox();
    document.body.classList.add('modal-open');
  }
  function closeLightbox() {
    state.lightbox = null;
    renderLightbox();
    if (!state.modal) document.body.classList.remove('modal-open');
  }
  function moveLightbox(delta) {
    if (!state.lightbox) return;
    const len = state.lightbox.images.length;
    state.lightbox.index = (state.lightbox.index + delta + len) % len;
    renderLightbox();
  }

  class DanmakuEngine {
    constructor(video, layer, list, enabled) {
      this.video = video;
      this.layer = layer;
      this.list = Array.isArray(list) ? list : [];
      this.enabled = enabled !== false;
      this.index = 0;
      this.lastTime = 0;
      this.lane = 0;
      this.destroyed = false;
      this.onTime = this.onTime.bind(this);
      this.onSeeking = this.onSeeking.bind(this);
      this.onPlay = this.onPlay.bind(this);
      this.onPause = this.onPause.bind(this);
      this.onEnded = this.onEnded.bind(this);
      video.addEventListener('timeupdate', this.onTime);
      video.addEventListener('seeking', this.onSeeking);
      video.addEventListener('seeked', this.onSeeking);
      video.addEventListener('play', this.onPlay);
      video.addEventListener('pause', this.onPause);
      video.addEventListener('ended', this.onEnded);
      this.reset();
    }
    lowerBound(time) {
      let lo = 0;
      let hi = this.list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (this.list[mid].t < time) lo = mid + 1;
        else hi = mid;
      }
      return lo;
    }
    reset() {
      this.layer.innerHTML = '';
      const time = this.video.currentTime || 0;
      this.index = this.lowerBound(time);
      this.lastTime = time;
      this.lane = 0;
      if (this.video.paused) this.layer.classList.add('paused');
    }
    onTime() {
      if (!this.enabled || this.destroyed) return;
      const time = this.video.currentTime || 0;
      if (time < this.lastTime - 0.5 || time > this.lastTime + 4) {
        this.reset();
      }
      while (this.index < this.list.length && this.list[this.index].t <= time + 0.15) {
        const item = this.list[this.index];
        this.index += 1;
        if (item.t >= time - 0.8) this.spawn(item);
      }
      this.lastTime = time;
    }
    onSeeking() {
      if (!this.destroyed) this.reset();
    }
    onPlay() {
      this.layer.classList.remove('paused');
    }
    onPause() {
      this.layer.classList.add('paused');
    }
    onEnded() {
      this.layer.innerHTML = '';
    }
    spawn(item) {
      if (!item.text || this.destroyed) return;
      const el = document.createElement('div');
      el.className = 'danmaku-item';
      el.textContent = item.text;
      const color = Number(item.color || 16777215);
      el.style.color = '#' + color.toString(16).padStart(6, '0');
      el.style.fontSize = Math.max(14, Math.min(26, Math.round((item.size || 25) * 0.8))) + 'px';
      const fixed = item.mode === 4 || item.mode === 5;
      const lane = fixed ? (this.lane % 5) : (this.lane % 10);
      this.lane += 1;
      if (fixed) {
        el.classList.add('fixed');
        if (item.mode === 4) el.style.bottom = (10 + lane * 28) + 'px';
        else el.style.top = (10 + lane * 28) + 'px';
        el.style.animationDuration = '3.6s';
      } else {
        el.style.top = (4 + lane * 26) + 'px';
        const duration = Math.max(6, Math.min(14, 7 + String(item.text).length * 0.08));
        el.style.animationDuration = duration + 's';
      }
      el.addEventListener('animationend', () => el.remove());
      this.layer.appendChild(el);
      while (this.layer.childElementCount > 90) {
        const first = this.layer.firstElementChild;
        if (first) first.remove();
        else break;
      }
    }
    toggle() {
      this.enabled = !this.enabled;
      if (!this.enabled) {
        this.layer.innerHTML = '';
      } else {
        this.reset();
        if (!this.video.paused) this.onTime();
      }
      return this.enabled;
    }
    destroy() {
      this.destroyed = true;
      this.layer.innerHTML = '';
      this.video.removeEventListener('timeupdate', this.onTime);
      this.video.removeEventListener('seeking', this.onSeeking);
      this.video.removeEventListener('seeked', this.onSeeking);
      this.video.removeEventListener('play', this.onPlay);
      this.video.removeEventListener('pause', this.onPause);
      this.video.removeEventListener('ended', this.onEnded);
    }
  }

  function initVideoPlayer(video, page) {
    const videoEl = document.getElementById('bili-video');
    if (!videoEl) return;
    const media = page?.media || {};
    const qualityEl = document.getElementById('video-quality-label');
    const updateQuality = () => {
      if (!qualityEl || !videoEl.videoWidth || !videoEl.videoHeight) return;
      const label = resolutionLabel(videoEl.videoWidth, videoEl.videoHeight);
      if (label) qualityEl.textContent = '画质：' + label;
    };
    videoEl.addEventListener('loadedmetadata', updateQuality);
    if (videoEl.readyState >= 1) updateQuality();
    const layer = document.getElementById('danmaku-layer');
    const key = `${video.bvid}:${page?.cid || ''}`;
    let lastSave = 0;
    const saveProgress = () => {
      try {
        if (videoEl.currentTime > 1) {
          state.local.progress[key] = Math.floor(videoEl.currentTime);
          saveLocal();
        }
      } catch (error) { /* ignore */ }
    };
    videoEl.addEventListener('loadedmetadata', () => {
      const saved = Number(state.local.progress[key] || 0);
      if (saved > 3 && videoEl.duration && saved < videoEl.duration - 3) {
        try { videoEl.currentTime = saved; } catch (error) { /* ignore */ }
      }
    });
    videoEl.addEventListener('timeupdate', () => {
      if (videoEl.currentTime - lastSave > 5) {
        lastSave = videoEl.currentTime;
        saveProgress();
      }
    });
    videoEl.addEventListener('pause', saveProgress);
    videoEl.addEventListener('ended', () => {
      delete state.local.progress[key];
      saveLocal();
    });
    if (layer && media.danmaku && media.danmaku.length) {
      const engine = new DanmakuEngine(videoEl, layer, media.danmaku, state.local.danmaku);
      state.playerEngine = engine;
    }
    state.playerCleanup = () => {
      saveProgress();
      if (state.playerEngine) state.playerEngine.destroy();
      videoEl.pause();
    };
  }

  function switchTab(tab) {
    const valid = tabsList().map((item) => item.id);
    if (!valid.includes(tab)) return;
    state.tab = tab;
    state.dynamicFilter = 'all';
    state.videoFilter = 'all';
    if (state.modal) closeModal();
    if (state.lightbox) closeLightbox();
    renderApp();
    if (tab === 'supplement') ensureSupplementService();
    try { history.replaceState(null, '', '#' + tab); } catch (error) { /* file:// 可能不允许 */ }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function toggleLike(button) {
    const key = button.dataset.like;
    if (!key) return;
    const liked = !state.local.likes[key];
    if (liked) state.local.likes[key] = true;
    else delete state.local.likes[key];
    saveLocal();
    button.setAttribute('aria-pressed', liked ? 'true' : 'false');
    const base = Number(button.dataset.baseLike || 0);
    const count = button.querySelector('.like-count');
    if (count) count.textContent = formatCount(base + (liked ? 1 : 0));
  }

  function toggleCommentLike(button) {
    const rpid = button.dataset.commentLike;
    if (!rpid) return;
    const key = 'comment:' + rpid;
    const liked = !state.local.likes[key];
    if (liked) state.local.likes[key] = true;
    else delete state.local.likes[key];
    saveLocal();
    button.setAttribute('aria-pressed', liked ? 'true' : 'false');
    const base = Number(button.dataset.baseLike || 0);
    const count = button.querySelector('.comment-like-count');
    if (count) count.textContent = formatCount(base + (liked ? 1 : 0));
  }

  function setReplyTarget(name) {
    const form = document.querySelector('.comment-form');
    if (!form) return;
    form.dataset.replyTo = name || '';
    const target = form.querySelector('[data-reply-target]');
    if (target) target.textContent = name ? `回复 @${name} ` : '';
    const textarea = form.querySelector('textarea');
    if (textarea) textarea.focus();
  }

  function addLocalComment(threadKey, text) {
    const list = getLocalComments(threadKey).slice();
    list.unshift({
      id: 'local-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7),
      text,
      time: Math.floor(Date.now() / 1000),
    });
    state.local.comments[threadKey] = list;
    saveLocal();
  }

  function deleteLocalComment(threadKey, id) {
    const list = getLocalComments(threadKey).filter((item) => item.id !== id);
    if (list.length) state.local.comments[threadKey] = list;
    else delete state.local.comments[threadKey];
    saveLocal();
    refreshComments(threadKey);
  }

  function handleClick(event) {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.closest('[data-close-lightbox]')) { closeLightbox(); return; }
    if (target.closest('[data-lightbox-prev]')) { moveLightbox(-1); return; }
    if (target.closest('[data-lightbox-next]')) { moveLightbox(1); return; }
    if (target.classList.contains('lightbox')) { closeLightbox(); return; }

    if (target.closest('[data-clear-search]')) { clearSearch(); return; }
    if (target.closest('[data-action="supplement-start"]')) { startSupplement(); return; }
    if (target.closest('[data-action="supplement-clear"]')) {
      state.supplement.selected = {};
      state.supplement.error = '';
      renderPage();
      return;
    }
    if (target.closest('[data-action="supplement-select-all"]')) {
      for (const item of supplementFilteredItems()) {
        if (item.selectable) state.supplement.selected[item.key] = true;
      }
      const lists = document.getElementById('supplement-lists');
      if (lists) lists.innerHTML = renderSupplementListsHTML();
      updateSupplementSelectionUI();
      return;
    }
    if (target.closest('[data-action="supplement-reload"]')) { location.reload(); return; }
    if (target.closest('[data-action="supplement-retry-service"]')) {
      state.supplement.serviceChecked = false;
      state.supplement.service = null;
      state.supplement.error = '';
      ensureSupplementService();
      return;
    }
    if (target.closest('[data-close-modal]')) { closeModal(); return; }
    if (target.matches('[data-modal-backdrop]')) { closeModal(); return; }

    const image = target.closest('img[data-lightbox]');
    if (image) {
      const group = image.closest('[data-lightbox-group]');
      const images = group ? [...group.querySelectorAll('img[data-lightbox]')] : [image];
      openLightbox(images.map((item) => item.src), Math.max(0, images.indexOf(image)));
      return;
    }

    const tabButton = target.closest('[data-tab]');
    if (tabButton) { switchTab(tabButton.dataset.tab); return; }
    const switchButton = target.closest('[data-switch-tab]');
    if (switchButton) { switchTab(switchButton.dataset.switchTab); return; }
    const filterButton = target.closest('[data-dynamic-filter]');
    if (filterButton) {
      state.dynamicFilter = filterButton.dataset.dynamicFilter || 'all';
      state.videoFilter = 'all';
      renderPage();
      return;
    }
    const videoFilterButton = target.closest('[data-video-filter]');
    if (videoFilterButton) {
      const id = videoFilterButton.dataset.videoFilter || 'all';
      state.videoFilter = state.videoFilter === id ? 'all' : id;
      renderPage();
      return;
    }

    const followButton = target.closest('[data-follow]');
    if (followButton) {
      state.local.follow = !state.local.follow;
      saveLocal();
      followButton.classList.toggle('btn-ghost', state.local.follow);
      followButton.classList.toggle('btn-primary', !state.local.follow);
      followButton.textContent = state.local.follow ? '已关注' : '关注';
      followButton.setAttribute('aria-pressed', state.local.follow ? 'true' : 'false');
      return;
    }

    const likeButton = target.closest('[data-like]');
    if (likeButton) { toggleLike(likeButton); return; }
    const commentLike = target.closest('[data-comment-like]');
    if (commentLike) { toggleCommentLike(commentLike); return; }
    const replyButton = target.closest('[data-reply]');
    if (replyButton) { setReplyTarget(replyButton.dataset.reply || ''); return; }
    const deleteButton = target.closest('[data-delete-local]');
    if (deleteButton) {
      deleteLocalComment(deleteButton.dataset.threadKey || '', deleteButton.dataset.deleteLocal || '');
      return;
    }
    const replyToggle = target.closest('[data-toggle-replies]');
    if (replyToggle) {
      const box = replyToggle.parentElement?.querySelector('.comment-replies');
      if (box) {
        const hidden = box.classList.toggle('hidden');
        replyToggle.textContent = hidden ? '展开回复' : '收起回复';
      }
      return;
    }
    const expandButton = target.closest('[data-expand]');
    if (expandButton) {
      const text = expandButton.previousElementSibling;
      if (text) {
        const clamped = text.classList.toggle('clamp');
        expandButton.textContent = clamped ? '展开全文' : '收起';
      }
      return;
    }
    const danmakuButton = target.closest('[data-danmaku-toggle]');
    if (danmakuButton) {
      if (state.playerEngine) {
        const on = state.playerEngine.toggle();
        state.local.danmaku = on;
        saveLocal();
        danmakuButton.textContent = '弹幕 ' + (on ? '开' : '关');
      }
      return;
    }
    const partButton = target.closest('[data-part]');
    if (partButton && state.modal) {
      state.modal.pageIndex = Number(partButton.dataset.part) || 0;
      renderModal();
      return;
    }
    if (target.closest('[data-scroll-comments]')) {
      const box = modalRoot.querySelector('.comments');
      if (box) box.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    const copyButton = target.closest('[data-copy-url]');
    if (copyButton) { copyText(copyButton.dataset.copyUrl || ''); return; }
    const shareButton = target.closest('[data-share]');
    if (shareButton) { copyText(shareButton.dataset.share || ''); return; }

    const articleButton = target.closest('[data-open-article]');
    if (articleButton) { openArticle(articleButton.dataset.openArticle || ''); return; }
    const videoButton = target.closest('[data-open-video]');
    if (videoButton) { openVideo(videoButton.dataset.openVideo || ''); return; }
    const collectionButton = target.closest('[data-open-collection]');
    if (collectionButton) { openCollection(collectionButton.dataset.openCollection || ''); return; }
    const dynamicButton = target.closest('[data-open-dynamic]');
    if (dynamicButton) { openDynamic(dynamicButton.dataset.openDynamic || ''); return; }
  }

  function handleSubmit(event) {
    if (event.target && event.target.id === 'global-search-form') {
      event.preventDefault();
      const input = document.getElementById('global-search');
      performSearch(input ? input.value : '');
      return;
    }
    const form = event.target.closest ? event.target.closest('.comment-form') : null;
    if (!form) return;
    event.preventDefault();
    const textarea = form.querySelector('textarea');
    if (!textarea) return;
    const raw = textarea.value.trim();
    if (!raw) {
      toast('先写点什么吧');
      return;
    }
    const threadKey = form.dataset.threadKey || '';
    const replyTo = form.dataset.replyTo || '';
    const text = replyTo ? `回复 @${replyTo}：${raw}` : raw;
    addLocalComment(threadKey, text);
    refreshComments(threadKey);
    toast('已保存到本机');
  }

  function handleInput(event) {
    if (event.target.id === 'video-search') {
      state.videoQuery = event.target.value;
      state.focusVideoSearch = true;
      renderPage();
    }
    if (event.target.id === 'supplement-filter') {
      state.supplement.query = event.target.value;
      const lists = document.getElementById('supplement-lists');
      if (lists) lists.innerHTML = renderSupplementListsHTML();
    }
  }

  function handleChange(event) {
    if (event.target.id === 'video-sort') {
      state.videoSort = event.target.value;
      renderPage();
    }
    if (event.target.id === 'supplement-comments') {
      state.supplement.includeComments = event.target.checked;
      return;
    }
    if (event.target.id === 'supplement-danmaku') {
      state.supplement.includeDanmaku = event.target.checked;
      return;
    }
    if (event.target.id === 'supplement-refresh-likes') {
      state.supplement.refreshLikes = event.target.checked;
      return;
    }
    if (event.target.matches('[data-comment-sort]')) {
      state.commentSort = event.target.value;
      if (state.modal) refreshComments(state.modal.commentOpts.threadKey);
      return;
    }
    if (event.target.matches('[data-supplement-select]')) {
      const key = event.target.dataset.supplementSelect;
      if (event.target.checked) state.supplement.selected[key] = true;
      else delete state.supplement.selected[key];
      const row = event.target.closest('.supplement-row');
      if (row) row.classList.toggle('selected', event.target.checked);
      updateSupplementSelectionUI();
    }
  }

  function handleKeydown(event) {
    if (event.key === 'Escape') {
      if (state.lightbox) { closeLightbox(); return; }
      if (state.modal) { closeModal(); return; }
    }
    if (state.lightbox && (event.key === 'ArrowLeft' || event.key === 'ArrowRight')) {
      event.preventDefault();
      moveLightbox(event.key === 'ArrowLeft' ? -1 : 1);
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) return;
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && target.matches('.comment-form textarea')) {
      const form = target.closest('.comment-form');
      if (form) {
        event.preventDefault();
        form.requestSubmit();
      }
      return;
    }
    if (event.key === 'Enter' && target.matches('[role="button"]')) {
      const clickable = target.closest('[data-open-video],[data-open-dynamic],[data-open-article],[data-open-collection],[data-tab],[data-switch-tab]');
      if (clickable) {
        event.preventDefault();
        clickable.click();
      }
    }
  }

  document.addEventListener('click', handleClick);
  document.addEventListener('submit', handleSubmit);
  document.addEventListener('input', handleInput);
  document.addEventListener('change', handleChange);
  document.addEventListener('keydown', handleKeydown);

  const initialHash = location.hash.replace('#', '');
  if (tabsList().some((item) => item.id === initialHash)) state.tab = initialHash;
  renderApp();
  if (state.tab === 'supplement') ensureSupplementService();
  if (new URLSearchParams(location.search).has('live')) {
    const banner = document.createElement('div');
    banner.className = 'live-banner';
    banner.textContent = '实时镜像 · 抓取进行中，刷新页面查看最新内容';
    document.body.appendChild(banner);
  }
})();
