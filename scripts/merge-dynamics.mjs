// 用法：node scripts/merge-dynamics.mjs <mid> [cookieFile]
// 在不重新下载视频的前提下，为已有离线镜像补充动态与评论。
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, MIRRORS_DIR } from '../src/config.js';
import { BiliClient } from '../src/bili.js';
import { AssetStore } from '../src/assets.js';
import { normalizeComments, normalizeDynamicItem, recomputeProfileStats, countComments } from '../src/normalize.js';
import { directorySize, writeJson } from '../src/util.js';

const mid = String(process.argv[2] || '').trim();
if (!/^\d{1,20}$/.test(mid)) {
  console.error('用法：node scripts/merge-dynamics.mjs <mid> [cookieFile]');
  process.exit(1);
}
const cookieFile = process.argv[3] || path.join(DATA_DIR, 'browser-cookies.json');
const mirrorDir = path.join(MIRRORS_DIR, mid);
const snapshotFile = path.join(mirrorDir, 'snapshot.json');
const snapshot = JSON.parse(await fs.readFile(snapshotFile, 'utf8'));
const cookies = JSON.parse(await fs.readFile(cookieFile, 'utf8'));
const client = new BiliClient({ cookies });
const assets = new AssetStore({ dir: mirrorDir, client, concurrency: 8, onLog: (message, level) => console.log(`[${level}] ${message}`) });
await assets.init();
const startedAt = Date.now();
const failures = [];
const ctx = { assets, ownerMid: mid };

console.log('读取动态列表…');
const feed = await client.fetchDynamics(mid, {
  max: 0,
  log: (message, level) => console.log(`[${level}] ${message}`),
  onProgress: (got, total) => console.log(`动态列表 ${got}${total ? '/' + total : ''}`),
});
console.log('动态数量：', feed.items.length);

const videoCommentsByAid = new Map();
for (const video of snapshot.videos || []) {
  if (video.comments) videoCommentsByAid.set(String(video.aid), video.comments);
}
const seenThreads = new Set();
let cachedComments = Number(snapshot.stats?.comments || 0);
let newCommentCount = 0;
const dynamics = [];
for (let index = 0; index < feed.items.length; index += 1) {
  const raw = feed.items[index];
  let dynamic;
  try {
    dynamic = await normalizeDynamicItem(raw, ctx);
  } catch (error) {
    failures.push(`动态 ${raw.id_str || index + 1} 解析失败：${error.message}`);
    continue;
  }
  if (!dynamic) continue;
  const threadKey = `${dynamic.commentType}:${dynamic.commentOid}`;
  if (!dynamic.commentDisabled && dynamic.commentType && dynamic.commentOid) {
    if (dynamic.commentType === 1 && videoCommentsByAid.has(String(dynamic.commentOid))) {
      dynamic.comments = videoCommentsByAid.get(String(dynamic.commentOid));
    } else if (seenThreads.has(threadKey)) {
      dynamic.comments = { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
    } else {
      seenThreads.add(threadKey);
      try {
        const payload = await client.fetchComments({
          type: dynamic.commentType,
          oid: dynamic.commentOid,
          limit: 0,
          fullReplies: true,
          log: (message, level) => console.log(`[${level}] ${message}`),
        });
        dynamic.comments = await normalizeComments(payload, ctx);
        newCommentCount += countComments(dynamic.comments);
        cachedComments += countComments(dynamic.comments);
      } catch (error) {
        failures.push(`动态 ${dynamic.id} 评论失败：${error.message}`);
        dynamic.comments = { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
      }
    }
  } else {
    dynamic.comments = { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
  }
  dynamics.push(dynamic);
  console.log(`动态 ${index + 1}/${feed.items.length}：${dynamic.typeLabel} ${dynamic.id}（评论缓存 ${dynamic.comments?.fetched || 0}）`);
}

snapshot.dynamics = dynamics;
snapshot.capturedAt = new Date().toISOString();
snapshot.updatedAt = snapshot.capturedAt;
snapshot.options = { ...(snapshot.options || {}), includeDynamics: true };
snapshot.profile.stats = recomputeProfileStats(snapshot.profile, snapshot.videos || [], dynamics, snapshot.articles || []);
snapshot.stats = {
  ...(snapshot.stats || {}),
  dynamics: dynamics.length,
  comments: cachedComments,
  assets: Number(snapshot.stats?.assets || 0) + assets.downloaded,
  failures: Number(snapshot.stats?.failures || 0) + failures.length + assets.failures.length,
  dynamicsDurationMs: Date.now() - startedAt,
  assetFailures: Number(snapshot.stats?.assetFailures || 0) + assets.failures.length,
};
snapshot.warnings = [...(snapshot.warnings || []), ...failures, ...assets.failures.map((item) => '图片下载失败：' + item.message)].slice(0, 80);
const dataJs = `window.__SNAPSHOT__ = ${JSON.stringify(snapshot).replace(/</g, '\u003c').replace(/\u2028/g, '\u2028').replace(/\u2029/g, '\u2029')};\n`;
await fs.writeFile(path.join(mirrorDir, 'data.js'), dataJs, 'utf8');
await writeJson(snapshotFile, snapshot);
const metaFile = path.join(mirrorDir, 'meta.json');
const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
meta.capturedAt = snapshot.capturedAt;
meta.counts = {
  videos: (snapshot.videos || []).length,
  dynamics: dynamics.length,
  articles: (snapshot.articles || []).length,
  collections: (snapshot.collections || []).length,
  comments: cachedComments,
  cachedVideos: snapshot.stats.cachedVideos || 0,
  frames: snapshot.stats.frames || 0,
  danmaku: snapshot.stats.danmaku || 0,
  assets: snapshot.stats.assets,
  failures: snapshot.stats.failures,
};
meta.stats = snapshot.stats;
meta.sizeBytes = await directorySize(mirrorDir);
await writeJson(metaFile, meta);
console.log(`完成：新增 ${dynamics.length} 条动态，新增评论 ${newCommentCount} 条，当前缓存评论 ${cachedComments} 条，失败 ${failures.length + assets.failures.length} 项。`);
