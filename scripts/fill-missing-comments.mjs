// 为已有镜像中“有评论数但未缓存评论”的动态补抓评论（不重抓视频/动态列表）。
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR, MIRRORS_DIR } from '../src/config.js';
import { BiliClient } from '../src/bili.js';
import { AssetStore } from '../src/assets.js';
import { normalizeComments, countComments } from '../src/normalize.js';
import { directorySize, writeJson } from '../src/util.js';

const mid = String(process.argv[2] || '').trim();
if (!/^\d{1,20}$/.test(mid)) {
  console.error('用法：node scripts/fill-missing-comments.mjs <mid> [cookieFile]');
  process.exit(1);
}
const cookieFile = process.argv[3] || path.join(DATA_DIR, 'browser-cookies.json');
const mirrorDir = path.join(MIRRORS_DIR, mid);
const snapshotFile = path.join(mirrorDir, 'snapshot.json');
const snapshot = JSON.parse(await fs.readFile(snapshotFile, 'utf8'));
const cookies = JSON.parse(await fs.readFile(cookieFile, 'utf8'));
const client = new BiliClient({ cookies });
const assets = new AssetStore({ dir: mirrorDir, client, concurrency: 6, onLog: (message, level) => console.log(`[${level}] ${message}`) });
await assets.init();
const ctx = { assets, ownerMid: mid };
const missing = (snapshot.dynamics || []).filter((item) => item.commentCount > 0 && !(item.comments?.fetched) && item.commentType && item.commentOid);
console.log(`待补抓评论的动态：${missing.length} 条`);
let added = 0;
for (let index = 0; index < missing.length; index += 1) {
  const dynamic = missing[index];
  console.log(`[${index + 1}/${missing.length}] ${dynamic.typeLabel} ${dynamic.id}（评论数 ${dynamic.commentCount}）`);
  try {
    const payload = await client.fetchComments({
      type: dynamic.commentType,
      oid: dynamic.commentOid,
      limit: 0,
      mode: 2,
      fullReplies: true,
      log: (message, level) => console.log(`[${level}] ${message}`),
    });
    if (payload.fetched > 0) {
      dynamic.comments = await normalizeComments(payload, ctx);
      added += countComments(dynamic.comments);
      console.log(`  -> 缓存 ${dynamic.comments.fetched} 条`);
    } else {
      console.log('  -> 未获取到评论');
    }
  } catch (error) {
    console.log(`  -> 失败：${error.message}`);
  }
}
snapshot.stats.comments = Number(snapshot.stats.comments || 0) + added;
snapshot.stats.assets = Number(snapshot.stats.assets || 0) + assets.downloaded;
snapshot.stats.failures = Number(snapshot.stats.failures || 0) + assets.failures.length;
snapshot.stats.assetFailures = Number(snapshot.stats.assetFailures || 0) + assets.failures.length;
snapshot.capturedAt = new Date().toISOString();
snapshot.updatedAt = snapshot.capturedAt;
const dataJs = `window.__SNAPSHOT__ = ${JSON.stringify(snapshot).replace(/</g, '\u003c').replace(/\u2028/g, '\u2028').replace(/\u2029/g, '\u2029')};\n`;
await fs.writeFile(path.join(mirrorDir, 'data.js'), dataJs, 'utf8');
await writeJson(snapshotFile, snapshot);
const metaFile = path.join(mirrorDir, 'meta.json');
const meta = JSON.parse(await fs.readFile(metaFile, 'utf8'));
meta.capturedAt = snapshot.capturedAt;
meta.counts = { ...(meta.counts || {}), comments: snapshot.stats.comments, assets: snapshot.stats.assets, failures: snapshot.stats.failures };
meta.stats = snapshot.stats;
meta.sizeBytes = await directorySize(mirrorDir);
await writeJson(metaFile, meta);
console.log(`完成：补抓 ${missing.length} 个评论线程，新增 ${added} 条评论，总缓存 ${snapshot.stats.comments} 条。`);
