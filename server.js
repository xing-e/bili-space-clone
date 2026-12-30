import express from 'express';
import QRCode from 'qrcode';
import archiver from 'archiver';
import multer from 'multer';
import AdmZip from 'adm-zip';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BUILDS_DIR, DATA_DIR, HOST, MIRRORS_DIR, PORT, PUBLIC_DIR, UA } from './src/config.js';
import { BiliClient } from './src/bili.js';
import { CrawlJob } from './src/crawl.js';
import { ResumeJob } from './src/resume.js';
import { detectFfmpeg } from './src/media.js';
import { directorySize, ensureDir, readJson, sleep, writeJson } from './src/util.js';

const app = express();
const jobs = new Map();
const runningJobs = new Map();
const jobQueue = [];
const MAX_CONCURRENT_JOBS = Math.max(1, Number(process.env.MAX_CONCURRENT_JOBS || 2));
const qrSessions = new Map();
let authCheckedAt = 0;

app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
app.use(express.static(PUBLIC_DIR));
app.use('/mirror', express.static(MIRRORS_DIR, { index: 'index.html', extensions: ['html'] }));
app.use('/live/:jobId', (req, res, next) => {
  const job = jobs.get(req.params.jobId);
  const dir = job?.buildDir;
  if (!dir) return res.status(404).send('Live preview not available');
  return express.static(dir, {
    index: 'index.html',
    extensions: ['html'],
    etag: false,
    lastModified: false,
    setHeaders: (response) => response.setHeader('Cache-Control', 'no-store'),
  })(req, res, next);
});

await ensureDir(DATA_DIR);
await ensureDir(MIRRORS_DIR);
await ensureDir(BUILDS_DIR);
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
const IMPORT_DIR = path.join(DATA_DIR, 'imports');
await ensureDir(UPLOAD_DIR);
await ensureDir(IMPORT_DIR);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, callback) => callback(null, UPLOAD_DIR),
    filename: (req, file, callback) => callback(null, `${Date.now()}-${crypto.randomUUID()}.zip`),
  }),
  limits: { fileSize: 4 * 1024 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    if (!/\.zip$/i.test(file.originalname || '')) {
      const error = new Error('只支持导入 .zip 文件');
      error.code = 'INVALID_ZIP';
      return callback(error);
    }
    callback(null, true);
  },
});

function validateZipEntry(entry) {
  const rawName = String(entry.entryName || '');
  const name = rawName.replace(/\\/g, '/');
  if (!name || name.includes('\0') || name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return false;
  if (name.split('/').includes('..')) return false;
  const unixMode = (Number(entry.attr) >>> 16) & 0o170000;
  if (unixMode === 0o120000) return false;
  return true;
}

const client = await BiliClient.load();
try {
  await client.refreshUser();
} catch (error) {
  console.warn('启动时校验登录状态失败：', error.message);
}

function parseSetCookies(headers) {
  const cookies = {};
  const list = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  for (const line of list || []) {
    const first = String(line).split(';', 1)[0];
    const idx = first.indexOf('=');
    if (idx <= 0) continue;
    const name = first.slice(0, idx).trim();
    const value = first.slice(idx + 1).trim();
    if (name) cookies[name] = value;
  }
  return cookies;
}

function cookiesFromLoginUrl(url) {
  const cookies = {};
  if (!url) return cookies;
  try {
    const parsed = new URL(url);
    for (const name of ['SESSDATA', 'bili_jct', 'DedeUserID', 'DedeUserID__ckMd5', 'sid']) {
      const value = parsed.searchParams.get(name);
      if (value) cookies[name] = value;
    }
  } catch {
    // ignore
  }
  return cookies;
}

async function checkAuth(force = false) {
  if (!force && Date.now() - authCheckedAt < 20000) return client.user;
  authCheckedAt = Date.now();
  try {
    await client.refreshUser();
  } catch (error) {
    console.warn('校验登录状态失败：', error.message);
  }
  return client.user;
}

async function listSnapshots() {
  const entries = await fs.readdir(MIRRORS_DIR, { withFileTypes: true }).catch(() => []);
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const meta = await readJson(path.join(MIRRORS_DIR, entry.name, 'meta.json'), null);
    if (!meta) continue;
    out.push({ ...meta, mirrorPath: `/mirror/${entry.name}/` });
  }
  out.sort((a, b) => String(b.capturedAt).localeCompare(String(a.capturedAt)));
  return out;
}

function summarizeJob(job) {
  return {
    id: job.id,
    mid: job.mid,
    status: job.state.status,
    stage: job.state.stage,
    message: job.state.message,
    progress: job.state.progress,
    counts: job.state.counts,
    startedAt: job.state.startedAt,
    updatedAt: job.state.updatedAt,
    finishedAt: job.state.finishedAt,
    error: job.state.error,
    result: job.state.result,
    resume: Boolean(job.state.resume),
    partial: Boolean(job.state.partial),
    livePath: job.state.livePath || null,
    liveUpdatedAt: job.state.liveUpdatedAt || null,
    logs: (job.state.logs || []).slice(-8),
  };
}

function isJobActive(job) {
  return Boolean(job && (job.state.status === 'running' || job.state.status === 'queued'));
}

function findActiveJobByMid(mid) {
  const target = String(mid);
  return [...jobs.values()].find((job) => job.mid === target && isJobActive(job)) || null;
}

function activeJobList() {
  const list = [...runningJobs.values()];
  for (const id of jobQueue) {
    const job = jobs.get(id);
    if (job && job.state.status === 'queued') list.push(job);
  }
  return list;
}

function listJobs(limit = 12) {
  return [...jobs.values()]
    .sort((a, b) => {
      const aActive = isJobActive(a) ? 0 : 1;
      const bActive = isJobActive(b) ? 0 : 1;
      if (aActive !== bActive) return aActive - bActive;
      return b.state.startedAt - a.state.startedAt;
    })
    .slice(0, limit)
    .map(summarizeJob);
}

function startQueuedJob(job) {
  if (!job || job.state.status !== 'queued') return;
  const index = jobQueue.indexOf(job.id);
  if (index >= 0) jobQueue.splice(index, 1);
  runningJobs.set(job.id, job);
  job
    .run()
    .catch((error) => {
      console.error('任务未捕获异常：', error);
    })
    .finally(() => {
      runningJobs.delete(job.id);
      pumpJobQueue();
    });
}

function pumpJobQueue() {
  while (runningJobs.size < MAX_CONCURRENT_JOBS && jobQueue.length) {
    const id = jobQueue.shift();
    const job = jobs.get(id);
    if (!job || job.state.status !== 'queued') continue;
    startQueuedJob(job);
  }
}

function enqueueJob(job) {
  if (runningJobs.size < MAX_CONCURRENT_JOBS) {
    startQueuedJob(job);
  } else {
    job.state.status = 'queued';
    job.state.message = `排队中，等待空闲槽位（最多同时 ${MAX_CONCURRENT_JOBS} 个任务）`;
    job.state.updatedAt = Date.now();
    jobQueue.push(job.id);
  }
}

function cleanTargets(value) {
  const list = Array.isArray(value) ? value.slice(0, 200) : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    const type = String(item?.type || '').toLowerCase();
    const id = String(item?.id || item?.bvid || '').trim();
    if (!['video', 'dynamic', 'article'].includes(type)) continue;
    if (!/^[0-9A-Za-z_-]{1,40}$/.test(id)) continue;
    const key = type + ':' + id;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ type, id });
  }
  return out;
}

function cleanOptions(body = {}) {
  const qualityValue = Number(body.quality);
  const quality = qualityValue === 127 ? 127 : ([32, 64, 80, 112, 116, 120].includes(qualityValue) ? qualityValue : 80);
  const commentMode = ['all', 'hot', 'none'].includes(body.commentMode) ? body.commentMode : 'all';
  let commentLimit = Number(body.commentLimit);
  if (!Number.isFinite(commentLimit) || commentLimit < 0) commentLimit = 2000;
  commentLimit = Math.min(100000, Math.floor(commentLimit));
  if (commentMode === 'hot') commentLimit = Math.min(100, commentLimit || 100);
  const maxVideos = Math.max(0, Math.min(10000, Math.floor(Number(body.maxVideos) || 0)));
  const maxDynamics = Math.max(0, Math.min(10000, Math.floor(Number(body.maxDynamics) || 0)));
  const targets = cleanTargets(body.targets);
  return {
    cacheVideos: body.cacheVideos !== false,
    quality,
    commentMode,
    commentLimit,
    fullReplies: body.fullReplies !== false,
    includeDynamics: body.includeDynamics !== false,
    includeArticles: body.includeArticles !== false,
    includeCollections: body.includeCollections !== false,
    maxVideos,
    maxDynamics,
    forceComments: body.forceComments === true,
    refreshCommentLikes: body.refreshCommentLikes !== false,
    partial: body.partial === true || targets.length > 0,
    targets,
    includeComments: body.includeComments !== false,
    includeDanmaku: body.includeDanmaku !== false,
  };
}

function safeMid(mid) {
  return /^\d{1,20}$/.test(String(mid || ''));
}

app.get('/api/health', (req, res) => {
  res.json({ ok: true, time: new Date().toISOString(), ffmpeg: detectFfmpeg() });
});

app.get('/api/meta', async (req, res) => {
  try {
    const user = await checkAuth();
    const activeJobs = activeJobList().map(summarizeJob);
    const snapshots = await listSnapshots();
    const recentJobs = listJobs(12);
    res.json({
      loggedIn: Boolean(user),
      user: user || null,
      guestAvailable: true,
      ffmpeg: detectFfmpeg(),
      activeJob: activeJobs[0] || null,
      activeJobs,
      jobs: recentJobs,
      maxConcurrentJobs: MAX_CONCURRENT_JOBS,
      runningJobs: runningJobs.size,
      queuedJobs: jobQueue.length,
      snapshots,
      version: '1.0.14',
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/auth/qr', async (req, res) => {
  try {
    const response = await fetch(
      'https://passport.bilibili.com/x/passport-login/web/qrcode/generate?source=main-fe-header',
      { headers: { 'User-Agent': UA, Referer: 'https://www.bilibili.com/' } },
    );
    const json = await response.json();
    if (json.code !== 0 || !json.data?.qrcode_key) {
      return res.status(502).json({ error: json.message || '无法生成登录二维码' });
    }
    const { qrcode_key: key, url } = json.data;
    const qrDataUrl = await QRCode.toDataURL(url, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 300,
      color: { dark: '#18191c', light: '#ffffff' },
    });
    qrSessions.set(key, { key, url, createdAt: Date.now(), expiresAt: Date.now() + 180000 });
    if (qrSessions.size > 20) {
      const oldest = [...qrSessions.values()].sort((a, b) => a.createdAt - b.createdAt).slice(0, qrSessions.size - 20);
      for (const item of oldest) qrSessions.delete(item.key);
    }
    res.json({ key, url, qrDataUrl, expiresIn: 180 });
  } catch (error) {
    res.status(502).json({ error: `生成二维码失败：${error.message}` });
  }
});

app.get('/api/auth/qr/poll', async (req, res) => {
  const key = String(req.query.key || '');
  const session = qrSessions.get(key);
  if (!session) return res.status(404).json({ status: 'expired', message: '二维码已失效，请刷新' });
  if (Date.now() > session.expiresAt) {
    qrSessions.delete(key);
    return res.json({ status: 'expired', message: '二维码已过期，请刷新' });
  }
  try {
    const response = await client.rawFetch(
      `https://passport.bilibili.com/x/passport-login/web/qrcode/poll?qrcode_key=${encodeURIComponent(key)}&source=main-fe-header`,
      { headers: { Referer: 'https://www.bilibili.com/' }, cookie: false, timeoutMs: 20000 },
    );
    const setCookies = parseSetCookies(response.headers);
    const json = await response.json();
    const data = json.data || {};
    const code = Number(data.code);
    if (code === 0) {
      const fromUrl = cookiesFromLoginUrl(data.url);
      const merged = { ...fromUrl, ...setCookies };
      if (!merged.SESSDATA) {
        return res.status(502).json({ status: 'error', message: '登录成功但未收到 SESSDATA，请重试' });
      }
      Object.assign(client.cookies, merged);
      await client.ensureBuvid().catch(() => {});
      let user = await client.refreshUser();
      for (let attempt = 0; !user && attempt < 4; attempt += 1) {
        await sleep(1200);
        user = await client.refreshUser();
      }
      if (!user && client.cookies.SESSDATA) {
        // nav 接口偶尔会被风控，但二维码登录本身已经成功；先保留一个最小用户信息，
        // 后续 /api/meta 会继续尝试刷新为完整资料。
        user = {
          mid: String(client.cookies.DedeUserID || ''),
          name: 'B站用户',
          face: '',
          level: 0,
          vip: '',
          isLogin: true,
        };
        client.user = user;
        await client.save();
      }
      if (!user) {
        return res.status(502).json({ status: 'error', message: '登录凭据校验失败，请重新扫码' });
      }
      qrSessions.delete(key);
      authCheckedAt = Date.now();
      return res.json({ status: 'success', user });
    }
    if (code === 86090) return res.json({ status: 'scanned', message: '已扫码，请在手机上确认登录' });
    if (code === 86038) {
      qrSessions.delete(key);
      return res.json({ status: 'expired', message: '二维码已过期，请刷新' });
    }
    return res.json({ status: 'waiting', message: data.message || '请使用 B 站 App 扫码' });
  } catch (error) {
    res.status(502).json({ status: 'error', message: `查询扫码状态失败：${error.message}` });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  try {
    const keep = {};
    for (const name of ['buvid3', 'buvid4', 'b_nut']) {
      if (client.cookies[name]) keep[name] = client.cookies[name];
    }
    client.cookies = keep;
    client.user = null;
    await client.save();
    authCheckedAt = Date.now();
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/crawl', async (req, res) => {
  try {
    const mid = String(req.body?.mid || '').trim();
    if (!safeMid(mid)) return res.status(400).json({ error: '请输入正确的 UID（纯数字）' });
    const sameUidJob = findActiveJobByMid(mid);
    if (sameUidJob) {
      return res.status(409).json({ error: '该 UID 已有任务正在运行或排队中', job: summarizeJob(sameUidJob) });
    }
    if (jobQueue.length >= 20) {
      return res.status(429).json({ error: '排队任务过多，请等待已有任务完成' });
    }
    const user = await checkAuth();
    if (!user && !req.body?.guest) {
      return res.status(401).json({ error: '请先扫码登录 B 站账号，或选择游客模式' });
    }
    const options = cleanOptions(req.body);
    if (!req.body?.resume && options.targets.length) {
      return res.status(400).json({ error: '补充任务必须使用继续复刻模式' });
    }
    let job;
    if (req.body?.resume) {
      const meta = await readJson(path.join(MIRRORS_DIR, mid, 'meta.json'), null);
      if (!meta) return res.status(404).json({ error: '该 UID 还没有离线镜像，无法继续复刻' });
      job = new ResumeJob({ mid, options, client });
    } else {
      job = new CrawlJob({ mid, options, client });
    }
    jobs.set(job.id, job);
    if (jobs.size > 30) {
      const oldest = [...jobs.values()]
        .filter((item) => item.state.status !== 'running' && item.state.status !== 'queued')
        .sort((a, b) => a.state.startedAt - b.state.startedAt)
        .slice(0, jobs.size - 30);
      for (const item of oldest) jobs.delete(item.id);
    }
    enqueueJob(job);
    res.json({ jobId: job.id, job: summarizeJob(job) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.get('/api/jobs', (req, res) => {
  res.json({
    jobs: listJobs(30),
    activeJobs: activeJobList().map(summarizeJob),
    maxConcurrentJobs: MAX_CONCURRENT_JOBS,
    runningJobs: runningJobs.size,
    queuedJobs: jobQueue.length,
  });
});

app.get('/api/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  res.json(job.snapshot());
});

app.post('/api/jobs/:id/cancel', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  if (job.state.status === 'queued') {
    const index = jobQueue.indexOf(job.id);
    if (index >= 0) jobQueue.splice(index, 1);
    job.state.status = 'cancelled';
    job.state.message = '已取消（排队中）';
    job.state.error = '任务已取消';
    job.state.finishedAt = Date.now();
    job.state.updatedAt = Date.now();
    return res.json({ ok: true, job: summarizeJob(job) });
  }
  if (job.state.status !== 'running') {
    return res.json({ ok: false, job: summarizeJob(job), message: '任务已经结束' });
  }
  job.cancel();
  res.json({ ok: true, job: summarizeJob(job) });
});

app.get('/api/snapshots', async (req, res) => {
  try {
    res.json({ snapshots: await listSnapshots() });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

app.post('/api/snapshots/import', upload.single('file'), async (req, res) => {
  let workDir = null;
  const zipPath = req.file?.path;
  try {
    if (!req.file) return res.status(400).json({ error: '请选择一个 ZIP 文件' });
    workDir = path.join(IMPORT_DIR, crypto.randomUUID());
    await ensureDir(workDir);
    const zip = new AdmZip(zipPath);
    const entries = zip.getEntries();
    if (!entries.length) throw new Error('ZIP 文件为空');
    if (entries.length > 50000) throw new Error('ZIP 内文件数量过多');
    let totalSize = 0;
    for (const entry of entries) {
      if (!validateZipEntry(entry)) throw new Error('ZIP 包含不安全的路径或符号链接，已拒绝导入');
      totalSize += Number(entry.header?.size || 0);
      if (totalSize > 12 * 1024 * 1024 * 1024) throw new Error('ZIP 解压后体积超过 12GB 限制');
    }
    zip.extractAllTo(workDir, true);

    let sourceDir = workDir;
    try {
      await fs.access(path.join(workDir, 'meta.json'));
    } catch {
      const children = await fs.readdir(workDir, { withFileTypes: true });
      const dirs = children.filter((item) => item.isDirectory() && !item.name.startsWith('__MACOSX') && !item.name.startsWith('.'));
      if (dirs.length === 1) {
        const candidate = path.join(workDir, dirs[0].name);
        try {
          await fs.access(path.join(candidate, 'meta.json'));
          sourceDir = candidate;
        } catch {
          // 保持 sourceDir = workDir，由下面的校验给出明确错误
        }
      }
    }

    for (const file of ['index.html', 'data.js', 'meta.json']) {
      try {
        await fs.access(path.join(sourceDir, file));
      } catch {
        throw new Error(`ZIP 不是有效的离线镜像：缺少 ${file}`);
      }
    }
    const meta = await readJson(path.join(sourceDir, 'meta.json'), null);
    if (!meta || !safeMid(meta.mid)) throw new Error('ZIP 中的 meta.json 缺少有效的 UID');
    const mid = String(meta.mid);
    const dataJs = await fs.readFile(path.join(sourceDir, 'data.js'), 'utf8');
    if (!dataJs.includes('window.__SNAPSHOT__')) throw new Error('ZIP 中的 data.js 不是有效的离线镜像数据');
    if (findActiveJobByMid(mid)) {
      return res.status(409).json({ error: '该 UID 正在复刻中，无法导入覆盖' });
    }

    const target = path.join(MIRRORS_DIR, mid);
    let exists = false;
    try {
      await fs.access(target);
      exists = true;
    } catch {
      exists = false;
    }
    if (exists && req.query.overwrite !== '1') {
      return res.status(409).json({
        error: '目标 UID 已存在镜像，请确认覆盖后再导入',
        existing: true,
        mid,
        name: meta.name || '',
      });
    }

    let backup = null;
    if (exists) {
      backup = `${target}.bak-${Date.now()}`;
      try {
        await fs.rename(target, backup);
      } catch {
        backup = null;
        await fs.rm(target, { recursive: true, force: true }).catch(() => {});
      }
    }
    try {
      await fs.rename(sourceDir, target);
    } catch (error) {
      if (backup) await fs.rename(backup, target).catch(() => {});
      throw error;
    }
    if (backup) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});

    const importedMeta = { ...meta, mid, mirrorPath: `/mirror/${mid}/` };
    importedMeta.sizeBytes = await directorySize(target);
    await writeJson(path.join(target, 'meta.json'), importedMeta);
    res.json({ ok: true, mid, meta: importedMeta, mirrorPath: `/mirror/${mid}/` });
  } catch (error) {
    res.status(400).json({ error: error.message || '导入失败' });
  } finally {
    if (zipPath) await fs.rm(zipPath, { force: true }).catch(() => {});
    if (workDir) await fs.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
});

app.get('/api/snapshots/:mid', async (req, res) => {
  const mid = String(req.params.mid || '');
  if (!safeMid(mid)) return res.status(400).json({ error: 'UID 不合法' });
  const meta = await readJson(path.join(MIRRORS_DIR, mid, 'meta.json'), null);
  if (!meta) return res.status(404).json({ error: '镜像不存在' });
  res.json({ ...meta, mirrorPath: `/mirror/${mid}/` });
});

app.delete('/api/snapshots/:mid', async (req, res) => {
  const mid = String(req.params.mid || '');
  if (!safeMid(mid)) return res.status(400).json({ error: 'UID 不合法' });
  if (findActiveJobByMid(mid)) {
    return res.status(409).json({ error: '该 UID 正在复刻中，无法删除' });
  }
  const dir = path.join(MIRRORS_DIR, mid);
  const meta = await readJson(path.join(dir, 'meta.json'), null);
  if (!meta) return res.status(404).json({ error: '镜像不存在' });
  await fs.rm(dir, { recursive: true, force: true });
  res.json({ ok: true });
});

app.get('/api/snapshots/:mid/zip', async (req, res) => {
  const mid = String(req.params.mid || '');
  if (!safeMid(mid)) return res.status(400).json({ error: 'UID 不合法' });
  const dir = path.join(MIRRORS_DIR, mid);
  const meta = await readJson(path.join(dir, 'meta.json'), null);
  if (!meta) return res.status(404).json({ error: '镜像不存在' });
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="bili-space-${mid}-${String(meta.capturedAt || '').slice(0, 10)}.zip"`,
  );
  const archive = archiver('zip', { zlib: { level: 6 } });
  archive.on('warning', (error) => console.warn('ZIP 警告：', error.message));
  archive.on('error', (error) => {
    console.error('ZIP 错误：', error);
    res.destroy(error);
  });
  archive.pipe(res);
  archive.directory(dir, false);
  await archive.finalize();
});

app.use((req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: '接口不存在' });
  res.status(404).send('Not found');
});

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  if (error?.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ error: 'ZIP 文件过大（最大 4GB）' });
  }
  if (error?.code === 'INVALID_ZIP' || error?.code === 'LIMIT_FILE_COUNT' || error?.code === 'LIMIT_UNEXPECTED_FILE') {
    return res.status(400).json({ error: error.message || '上传文件不符合要求' });
  }
  console.error('服务器错误：', error);
  res.status(500).json({ error: error.message || '服务器内部错误' });
});

const server = app.listen(PORT, HOST, () => {
  console.log('');
  console.log('  BiliSpace 复刻机已启动');
  console.log(`  打开：http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`);
  console.log(`  数据目录：${DATA_DIR}`);
  console.log(`  ffmpeg：${detectFfmpeg() ? '可用（支持 DASH 1080P 合并）' : '不可用（使用渐进式 MP4）'}`);
  console.log('');
});

process.on('SIGINT', () => {
  server.close(() => process.exit(0));
});
