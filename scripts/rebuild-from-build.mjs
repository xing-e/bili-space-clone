// 从已有的半成品构建目录（含 assets/ 与 media/）重建离线镜像。
// 用法：node scripts/rebuild-from-build.mjs <mid> <sourceBuildDir> [videoListFile]
// 适合抓取被中断后，媒体文件已经下载完但 data.js 尚未生成的情况。
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, MIRRORS_DIR, VIEWER_DIR } from '../src/config.js';
import { BiliClient } from '../src/bili.js';
import { AssetStore } from '../src/assets.js';
import {
  normalizeProfile,
  normalizeComments,
  normalizeDynamicItem,
  normalizeVideo,
  normalizeArticle,
  normalizeCollections,
  recomputeProfileStats,
  countComments,
} from '../src/normalize.js';
import { directorySize, ensureDir, formatBytes, readJson, writeJson } from '../src/util.js';
import { detectFfmpeg } from '../src/media.js';

const mid = String(process.argv[2] || '').trim();
const sourceBuild = process.argv[3] ? path.resolve(process.argv[3]) : '';
if (!/^\d{1,20}$/.test(mid) || !sourceBuild) {
  console.error('用法：node scripts/rebuild-from-build.mjs <mid> <sourceBuildDir> [videoListFile]');
  process.exit(1);
}
const videoListFile = process.argv[4] || path.join(DATA_DIR, 'videolist.json');
const cookieFile = path.join(DATA_DIR, 'browser-cookies.json');
const cookies = JSON.parse(await fs.readFile(cookieFile, 'utf8'));
const client = await BiliClient.load();
const commentLimit = Math.max(0, Number(process.env.COMMENT_LIMIT || 0));
console.log('登录用户：', client.user?.name || '游客');
const videoListData = JSON.parse(await fs.readFile(videoListFile, 'utf8'));
const vlist = videoListData.data?.list?.vlist || [];
if (!vlist.length) throw new Error('投稿列表为空');
const startedAt = Date.now();
const buildDir = path.join(DATA_DIR, 'builds', `${mid}-rebuild-${Date.now()}`);
await fs.cp(sourceBuild, buildDir, { recursive: true });
const assets = new AssetStore({ dir: buildDir, client, concurrency: 8, onLog: (message, level) => console.log(`[${level}] ${message}`) });
await assets.init();
const ctx = { assets, ownerMid: mid };
const failures = [];

console.log('读取资料…');
const info = await client.fetchProfile(mid);
const relation = await client.fetchRelation(mid);
const upstat = await client.fetchUpstat(mid);
const profile = await normalizeProfile({ info, relation, upstat, assets });
console.log('账号：', profile.name);

const videos = [];
const commentCache = new Map();
for (let index = 0; index < vlist.length; index += 1) {
  const item = vlist[index];
  console.log(`投稿 ${index + 1}/${vlist.length}：${item.title}`);
  const detail = await client.fetchVideoDetail(item.bvid);
  const tags = await client.fetchVideoTags(item.bvid).catch(() => []);
  const pages = detail.pages?.length ? detail.pages : [{ cid: detail.cid, page: 1, part: detail.title, duration: detail.duration }];
  const pagesMedia = [];
  for (const page of pages) {
    const cid = String(page.cid);
    const relativeBase = path.posix.join('media', detail.bvid);
    const framePath = path.posix.join(relativeBase, `${cid}-frame.jpg`);
    const videoPath = path.posix.join(relativeBase, `${cid}-video.mp4`);
    const danmakuPath = path.posix.join(relativeBase, `${cid}-danmaku.json`);
    const media = {
      cid,
      framePath: '',
      frameSource: 'none',
      cached: false,
      videoPath: '',
      qualityId: null,
      qualityLabel: '',
      bytes: 0,
      mode: '',
      danmakuPath: '',
      danmakuCount: 0,
      danmaku: [],
      error: '',
    };
    try {
      await fs.access(path.join(buildDir, framePath));
      media.framePath = framePath;
      media.frameSource = 'videoshot';
    } catch {}
    try {
      const stat = await fs.stat(path.join(buildDir, videoPath));
      media.cached = true;
      media.videoPath = videoPath;
      media.bytes = stat.size;
      media.qualityLabel = '离线缓存';
      media.mode = 'reused';
    } catch {}
    try {
      const list = JSON.parse(await fs.readFile(path.join(buildDir, danmakuPath), 'utf8'));
      media.danmakuPath = danmakuPath;
      media.danmaku = list;
      media.danmakuCount = list.length;
    } catch {}
    pagesMedia.push(media);
  }
  const comments = await client.fetchComments({
    type: 1,
    oid: String(detail.aid),
    limit: commentLimit,
    mode: 2,
    fullReplies: true,
    log: (message, level) => console.log(`[${level}] ${message}`),
  }).then((payload) => normalizeComments(payload, ctx));
  commentCache.set(`1:${detail.aid}`, comments);
  const video = await normalizeVideo({
    listItem: item,
    detail,
    tags,
    pagesMedia,
    comments,
    assets,
    qualityLabel: pagesMedia.find((media) => media.qualityLabel)?.qualityLabel || '',
  });
  videos.push(video);
}

console.log('读取动态…');
const feed = await client.fetchDynamics(mid, {
  max: 0,
  log: (message, level) => console.log(`[${level}] ${message}`),
  onProgress: (got, total) => console.log(`动态 ${got}${total ? '/' + total : ''}`),
});
const dynamics = [];
for (let index = 0; index < feed.items.length; index += 1) {
  const raw = feed.items[index];
  let dynamic;
  try {
    dynamic = await normalizeDynamicItem(raw, ctx);
  } catch (error) {
    failures.push(`动态 ${raw.id_str} 解析失败：${error.message}`);
    continue;
  }
  if (!dynamic) continue;
  const key = `${dynamic.commentType}:${dynamic.commentOid}`;
  if (!dynamic.commentDisabled && dynamic.commentType && dynamic.commentOid) {
    if (commentCache.has(key)) {
      dynamic.comments = commentCache.get(key);
    } else {
      const payload = await client.fetchComments({
        type: dynamic.commentType,
        oid: dynamic.commentOid,
        limit: commentLimit,
        mode: 2,
        fullReplies: true,
        log: (message, level) => console.log(`[${level}] ${message}`),
      });
      dynamic.comments = await normalizeComments(payload, ctx);
      commentCache.set(key, dynamic.comments);
    }
  } else {
    dynamic.comments = { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
  }
  dynamics.push(dynamic);
  console.log(`动态 ${index + 1}/${feed.items.length}：${dynamic.typeLabel} ${dynamic.id}（缓存 ${dynamic.comments.fetched} 条）`);
}

let articles = [];
try {
  const articleList = await client.fetchArticleList(mid);
  for (const item of articleList.list) {
    let detail = null;
    try { detail = await client.fetchArticleDetail(item.id); } catch {}
    const comments = await client.fetchComments({ type: 12, oid: String(item.id), limit: commentLimit, mode: 2, fullReplies: true }).then((payload) => normalizeComments(payload, ctx));
    articles.push(await normalizeArticle({ listItem: item, detail, comments, assets }));
  }
} catch (error) {
  console.log('专栏读取失败：', error.message);
}
let collections = [];
try {
  collections = await normalizeCollections(await client.fetchCollections(mid), assets);
} catch (error) {
  console.log('合集读取失败：', error.message);
}

recomputeProfileStats(profile, videos, dynamics, articles);
const commentsTotal =
  videos.reduce((sum, video) => sum + countComments(video.comments), 0) +
  dynamics.reduce((sum, dynamic) => sum + countComments(dynamic.comments), 0) +
  articles.reduce((sum, article) => sum + countComments(article.comments), 0);
const assetFiles = (await fs.readdir(path.join(buildDir, 'assets'))).length;
const frames = videos.reduce((sum, video) => sum + video.pages.filter((page) => page.media?.framePath).length, 0);
const cachedVideos = videos.reduce((sum, video) => sum + video.pages.filter((page) => page.media?.cached).length, 0);
const danmaku = videos.reduce((sum, video) => sum + video.pages.reduce((inner, page) => inner + (page.media?.danmakuCount || 0), 0), 0);
const videoBytes = videos.reduce((sum, video) => sum + video.pages.reduce((inner, page) => inner + (page.media?.bytes || 0), 0), 0);
const capturedAt = new Date().toISOString();
const snapshot = {
  schema: 1,
  app: 'BiliSpace Clone',
  appVersion: '1.0.0',
  capturedAt,
  mid,
  profile,
  videos,
  dynamics,
  articles,
  collections,
  options: {
    cacheVideos: true,
    quality: 64,
    commentMode: 'all',
    commentLimit: 0,
    fullReplies: true,
    includeDynamics: true,
    includeArticles: true,
    includeCollections: true,
  },
  stats: {
    videos: videos.length,
    dynamics: dynamics.length,
    articles: articles.length,
    collections: collections.length,
    comments: commentsTotal,
    cachedVideos,
    frames,
    danmaku,
    assets: assetFiles,
    failures: failures.length + assets.failures.length,
    durationMs: Date.now() - startedAt,
    assetFailures: assets.failures.length,
    videoBytes,
  },
  warnings: [...failures, ...assets.failures.map((item) => '图片下载失败：' + item.message)].slice(0, 50),
  source: { mid, spaceUrl: `https://space.bilibili.com/${mid}`, loggedIn: Boolean(client.user), ffmpeg: detectFfmpeg() },
};
await fs.cp(VIEWER_DIR, buildDir, { recursive: true });
const dataJs = `window.__SNAPSHOT__ = ${JSON.stringify(snapshot).replace(/</g, '\u003c').replace(/\u2028/g, '\u2028').replace(/\u2029/g, '\u2029')};\n`;
await fs.writeFile(path.join(buildDir, 'data.js'), dataJs, 'utf8');
await writeJson(path.join(buildDir, 'snapshot.json'), snapshot);
const meta = {
  mid,
  name: profile.name,
  face: profile.face,
  banner: profile.banner,
  sign: profile.sign,
  capturedAt,
  counts: {
    videos: videos.length,
    dynamics: dynamics.length,
    articles: articles.length,
    collections: collections.length,
    comments: commentsTotal,
    cachedVideos,
    frames,
    danmaku,
    assets: assetFiles,
    failures: failures.length + assets.failures.length,
  },
  sizeBytes: await directorySize(buildDir),
  options: snapshot.options,
  sourceUrl: `https://space.bilibili.com/${mid}`,
  mirrorPath: `/mirror/${mid}/`,
  stats: snapshot.stats,
};
await writeJson(path.join(buildDir, 'meta.json'), meta);
await fs.writeFile(
  path.join(buildDir, 'README.txt'),
  [
    `BiliSpace 离线镜像 · ${profile.name}（UID ${mid}）`,
    `抓取时间：${capturedAt}`,
    '',
    '直接双击本目录下的 index.html 即可离线浏览。',
    '所有图片、视频（如已缓存）、弹幕、评论和页面脚本都保存在本目录内，不依赖网络。',
    '“关注 / 点赞 / 发表评论”等按钮在离线镜像中仅修改本机浏览器内的本地状态，不会回写到 B 站。',
    '',
    `投稿 ${videos.length} · 动态 ${dynamics.length} · 专栏 ${articles.length} · 合集 ${collections.length} · 评论 ${commentsTotal}`,
    `缓存视频 ${cachedVideos} 个 · 首帧截图 ${frames} 张 · 弹幕 ${danmaku} 条`,
    '',
    '仅供个人学习、备份与离线阅读。请遵守 B 站用户协议与内容版权，不要二次分发他人作品。',
  ].join('\n'),
  'utf8',
);

await fs.mkdir(MIRRORS_DIR, { recursive: true });
const target = path.join(MIRRORS_DIR, mid);
let backup = null;
try {
  await fs.access(target);
  backup = `${target}.bak-${Date.now()}`;
  await fs.rename(target, backup);
} catch {
  backup = null;
  await fs.rm(target, { recursive: true, force: true }).catch(() => {});
}
try {
  await fs.rename(buildDir, target);
} catch (error) {
  if (backup) await fs.rename(backup, target).catch(() => {});
  throw error;
}
if (backup) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
meta.sizeBytes = await directorySize(target);
await writeJson(path.join(target, 'meta.json'), meta);
console.log(`完成：${formatBytes(meta.sizeBytes)}，投稿 ${videos.length}，动态 ${dynamics.length}，评论 ${commentsTotal}，失败 ${failures.length + assets.failures.length}`);
