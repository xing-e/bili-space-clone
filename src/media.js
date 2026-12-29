import fs from 'node:fs/promises';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import sharp from 'sharp';
import { QUALITY_LABELS } from './config.js';
import { ensureDir } from './util.js';

const require = createRequire(import.meta.url);
let ffmpegPath = null;
let ffmpegChecked = false;
let ffmpegOk = false;

export function detectFfmpeg() {
  if (ffmpegChecked) return ffmpegOk;
  ffmpegChecked = true;
  try {
    const pkg = require('@ffmpeg-installer/ffmpeg');
    ffmpegPath = pkg.path;
    const result = spawnSync(ffmpegPath, ['-version'], { timeout: 5000, encoding: 'utf8' });
    ffmpegOk = result.status === 0;
  } catch {
    ffmpegOk = false;
  }
  return ffmpegOk;
}

function qualityName(id) {
  return QUALITY_LABELS[Number(id)] || `${id}P`;
}

function selectDashStreams(data, qn) {
  const videos = (data?.dash?.video || []).filter((item) => item.baseUrl || item.base_url);
  if (!videos.length) return null;
  const desired = Number(qn) || 80;
  const byCodec = (codec) => videos.filter((item) => Number(item.codecid) === codec);
  let candidates = byCodec(7);
  if (!candidates.length) candidates = byCodec(12);
  if (!candidates.length) candidates = videos;
  const under = candidates.filter((item) => Number(item.id) <= desired);
  const pool = under.length ? under : candidates;
  pool.sort((a, b) => Number(b.id) - Number(a.id) || Number(b.bandwidth) - Number(a.bandwidth));
  const video = pool[0];
  const audios = (data?.dash?.audio || []).filter((item) => item.baseUrl || item.base_url);
  audios.sort((a, b) => Number(b.bandwidth) - Number(a.bandwidth));
  return {
    video,
    audio: audios[0] || null,
    videoUrl: video.baseUrl || video.base_url,
    audioUrl: audios[0]?.baseUrl || audios[0]?.base_url || '',
    qualityId: Number(video.id),
    qualityLabel: qualityName(video.id),
    codecs: video.codecs || '',
    width: video.width,
    height: video.height,
  };
}

function spawnAsync(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    child.stderr?.on('data', (chunk) => {
      stderr += chunk.toString();
      if (stderr.length > 4000) stderr = stderr.slice(-4000);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg 退出码 ${code}: ${stderr.slice(-500)}`));
    });
  });
}

export async function createVideoFrame({ client, bvid, aid, cid, buildDir, relativeBase, log }) {
  const rel = path.posix.join(relativeBase, `${cid}-frame.jpg`);
  const dest = path.join(buildDir, rel);
  await ensureDir(path.dirname(dest));
  try {
    const shot = await client.fetchVideoShot({ aid, cid });
    if (!shot?.image?.length) throw new Error('videoshot 没有返回截图');
    const imageUrl = shot.image[0].startsWith('//') ? `https:${shot.image[0]}` : shot.image[0];
    const res = await client.rawFetch(imageUrl, {
      headers: { Referer: 'https://www.bilibili.com/', Accept: 'image/*' },
      cookie: false,
    });
    if (!res.ok) throw new Error(`截图下载 HTTP ${res.status}`);
    const buffer = Buffer.from(await res.arrayBuffer());
    const meta = await sharp(buffer).metadata();
    const width = Math.min(Number(shot.img_x_size) || 480, meta.width || 480);
    const height = Math.min(Number(shot.img_y_size) || 270, meta.height || 270);
    await sharp(buffer).extract({ left: 0, top: 0, width, height }).jpeg({ quality: 88 }).toFile(dest);
    return { path: rel, source: 'videoshot', width, height };
  } catch (error) {
    log?.(`视频首帧截图失败（${bvid}/${cid}）：${error.message}`, 'warn');
    return { path: '', source: 'none', error: error.message };
  }
}

export async function createDanmakuFile({ client, bvid, cid, buildDir, relativeBase, log }) {
  const rel = path.posix.join(relativeBase, `${cid}-danmaku.json`);
  const dest = path.join(buildDir, rel);
  await ensureDir(path.dirname(dest));
  try {
    const list = await client.fetchDanmaku(cid);
    await fs.writeFile(dest, JSON.stringify(list), 'utf8');
    return { path: rel, count: list.length, list };
  } catch (error) {
    log?.(`弹幕下载失败（${bvid}/${cid}）：${error.message}`, 'warn');
    return { path: '', count: 0, list: [], error: error.message };
  }
}

async function downloadProgressive({ client, bvid, cid, qn, dest, log }) {
  const data = await client.fetchPlayUrl({ bvid, cid, qn, fnval: 1 });
  const durl = data?.durl || [];
  if (!durl.length) throw new Error('未获取到渐进式 MP4 地址');
  if (durl.length > 1) {
    log?.(`视频 ${bvid}/${cid} 有 ${durl.length} 个分段，仅缓存第一段`, 'warn');
  }
  const result = await client.downloadToFile(durl[0].url, dest, {
    headers: { Referer: `https://www.bilibili.com/video/${bvid}` },
  });
  const qualityId = Number(data.quality || qn);
  return {
    videoPath: '',
    qualityId,
    qualityLabel: qualityName(qualityId),
    format: data.format || 'mp4',
    bytes: result.bytes,
    mode: 'progressive',
  };
}

export async function cacheVideo({ client, bvid, aid, cid, qn, buildDir, relativeBase, log, onProgress }) {
  const rel = path.posix.join(relativeBase, `${cid}-video.mp4`);
  const dest = path.join(buildDir, rel);
  await ensureDir(path.dirname(dest));
  const tempDir = path.join(buildDir, relativeBase, 'tmp');
  await ensureDir(tempDir);

  const ffmpeg = detectFfmpeg();
  if (ffmpeg) {
    try {
      const data = await client.fetchPlayUrl({ bvid, cid, qn, fnval: 4048 });
      const streams = selectDashStreams(data, qn);
      if (!streams) throw new Error('DASH 流为空');
      const videoTemp = path.join(tempDir, `${cid}-v.m4s`);
      const audioTemp = path.join(tempDir, `${cid}-a.m4s`);
      let videoBytes = 0;
      let audioBytes = 0;
      await client.downloadToFile(streams.videoUrl, videoTemp, {
        headers: { Referer: `https://www.bilibili.com/video/${bvid}` },
        onProgress: (received, total) => {
          videoBytes = received;
          onProgress?.(received + audioBytes, total + 0, 'video');
        },
      });
      if (streams.audioUrl) {
        await client.downloadToFile(streams.audioUrl, audioTemp, {
          headers: { Referer: `https://www.bilibili.com/video/${bvid}` },
          onProgress: (received, total) => {
            audioBytes = received;
            onProgress?.(videoBytes + received, total + videoBytes, 'audio');
          },
        });
      }
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', videoTemp];
      if (streams.audioUrl) args.push('-i', audioTemp);
      args.push('-c', 'copy', '-movflags', '+faststart', dest);
      await spawnAsync(ffmpegPath, args);
      await fs.rm(videoTemp, { force: true });
      await fs.rm(audioTemp, { force: true });
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      const stat = await fs.stat(dest);
      return {
        videoPath: rel,
        qualityId: streams.qualityId,
        qualityLabel: streams.qualityLabel,
        format: 'mp4',
        bytes: stat.size,
        mode: 'dash',
        codecs: streams.codecs,
      };
    } catch (error) {
      log?.(`DASH 缓存失败，改用渐进式 MP4（${bvid}/${cid}）：${error.message}`, 'warn');
    }
  }

  try {
    const result = await downloadProgressive({ client, bvid, cid, qn, dest, log });
    const stat = await fs.stat(dest);
    return { ...result, videoPath: rel, bytes: stat.size };
  } finally {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}

export async function fileSize(file) {
  try {
    return (await fs.stat(file)).size;
  } catch {
    return 0;
  }
}
