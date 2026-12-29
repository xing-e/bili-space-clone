import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { MIRRORS_DIR, VIEWER_DIR } from './config.js';
import { AssetStore } from './assets.js';
import { cacheVideo, createDanmakuFile, createVideoFrame, detectFfmpeg } from './media.js';
import {
  normalizeProfile,
  normalizeComments,
  normalizeDynamicItem,
  mergeDynamicContent,
  normalizeVideo,
  normalizeArticle,
  normalizeCollections,
  recomputeProfileStats,
  countComments,
} from './normalize.js';
import { directorySize, ensureDir, formatBytes, writeJson } from './util.js';

function emptyComments() {
  return { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
}

function mediaStats(snapshot) {
  const pages = (snapshot.videos || []).flatMap((video) => video.pages || []);
  return {
    cachedVideos: pages.filter((page) => page.media?.cached).length,
    frames: pages.filter((page) => page.media?.framePath).length,
    danmaku: pages.reduce((sum, page) => sum + (page.media?.danmakuCount || 0), 0),
    videoBytes: pages.reduce((sum, page) => sum + (page.media?.bytes || 0), 0),
  };
}

function cachedCommentCount(snapshot) {
  return (
    (snapshot.videos || []).reduce((sum, video) => sum + countComments(video.comments), 0) +
    (snapshot.dynamics || []).reduce((sum, dynamic) => sum + countComments(dynamic.comments), 0) +
    (snapshot.articles || []).reduce((sum, article) => sum + countComments(article.comments), 0)
  );
}

async function writeFileAtomic(file, text) {
  const temp = `${file}.tmp-${process.pid}`;
  await fs.writeFile(temp, text, 'utf8');
  try {
    await fs.rename(temp, file);
  } catch {
    await fs.rm(file, { force: true }).catch(() => {});
    await fs.rename(temp, file);
  }
}

export class ResumeJob {
  constructor({ mid, options, client }) {
    this.id = crypto.randomUUID().slice(0, 8);
    this.mid = String(mid);
    this.options = options;
    this.client = client;
    this.mirrorDir = path.join(MIRRORS_DIR, this.mid);
    this.snapshotFile = path.join(this.mirrorDir, 'snapshot.json');
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.cancelled = false;
    this.failures = [];
    this.commentsAdded = 0;
    this.initialComments = 0;
    this.initialCounts = null;
    this.state = {
      id: this.id,
      mid: this.mid,
      status: 'queued',
      stage: 'queued',
      message: '等待开始',
      progress: 0,
      counts: { videos: 0, dynamics: 0, articles: 0, collections: 0, comments: 0, cachedVideos: 0, frames: 0, danmaku: 0, assets: 0, failures: 0 },
      logs: [],
      startedAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      error: null,
      result: null,
      options: this.options,
      livePath: `/mirror/${this.mid}/`,
      liveUpdatedAt: null,
      resume: true,
    };
  }

  log(message, level = 'info') {
    this.state.logs.push({ time: Date.now(), level, message });
    if (this.state.logs.length > 240) this.state.logs.splice(0, this.state.logs.length - 240);
    this.state.updatedAt = Date.now();
    console.log(`[${level}] ${message}`);
  }

  setStage(stage, progress, message) {
    this.state.stage = stage;
    if (typeof progress === 'number') this.state.progress = Math.round(Math.max(0, Math.min(100, progress)) * 100) / 100;
    if (message) this.state.message = message;
    this.state.updatedAt = Date.now();
  }

  fail(message) {
    this.failures.push(message);
    this.log(message, 'warn');
  }

  cancel() {
    this.cancelled = true;
    this.controller.abort();
  }

  checkAbort() {
    if (this.cancelled) {
      const error = new Error('任务已取消');
      error.name = 'AbortError';
      throw error;
    }
  }

  snapshot() {
    return { ...this.state, logs: this.state.logs.slice(-60) };
  }

  async writeLive(snapshot, assets) {
    const stats = mediaStats(snapshot);
    const assetFiles = (await fs.readdir(path.join(this.mirrorDir, 'assets')).catch(() => [])).length;
    snapshot.stats = {
      ...(snapshot.stats || {}),
      videos: (snapshot.videos || []).length,
      dynamics: (snapshot.dynamics || []).length,
      articles: (snapshot.articles || []).length,
      collections: (snapshot.collections || []).length,
      comments: cachedCommentCount(snapshot),
      cachedVideos: stats.cachedVideos,
      frames: stats.frames,
      danmaku: stats.danmaku,
      assets: assetFiles,
      failures: this.failures.length + (assets?.failures?.length || 0),
      videoBytes: stats.videoBytes,
      assetFailures: assets?.failures?.length || 0,
    };
    snapshot.capturedAt = snapshot.capturedAt || new Date().toISOString();
    snapshot.updatedAt = new Date().toISOString();
    const dataJs = `window.__SNAPSHOT__ = ${JSON.stringify(snapshot)
      .replace(/</g, '\u003c')
      .replace(/\u2028/g, '\u2028')
      .replace(/\u2029/g, '\u2029')};\n`;
    await writeFileAtomic(path.join(this.mirrorDir, 'data.js'), dataJs);
    this.state.liveUpdatedAt = Date.now();
    this.state.counts = {
      videos: snapshot.stats.videos,
      dynamics: snapshot.stats.dynamics,
      articles: snapshot.stats.articles,
      collections: snapshot.stats.collections,
      comments: snapshot.stats.comments,
      cachedVideos: snapshot.stats.cachedVideos,
      frames: snapshot.stats.frames,
      danmaku: snapshot.stats.danmaku,
      assets: snapshot.stats.assets,
      failures: snapshot.stats.failures,
    };
  }

  async resolveComments({ type, oid, existing, existingCount, ctx, label }) {
    if (!type || !oid || this.options.commentMode === 'none') return existing || emptyComments();
    const oldFetched = existing ? countComments(existing) : 0;
    const count = Number(existingCount || existing?.count || 0);
    if (existing && oldFetched >= count && !this.options.forceComments) return existing;
    const limit = this.options.commentMode === 'hot'
      ? Math.min(100, Number(this.options.commentLimit) || 100)
      : Number(this.options.commentLimit || 0);
    try {
      this.setStage('comments', this.state.progress, `补抓评论：${label}（已有 ${oldFetched}/${count} 条）`);
      const payload = await this.client.fetchComments({
        type,
        oid,
        limit,
        mode: this.options.commentMode === 'hot' ? 3 : 2,
        fullReplies: this.options.fullReplies !== false,
        signal: this.signal,
        log: (message, level) => this.log(message, level),
      });
      const normalized = await normalizeComments(payload, ctx);
      const newFetched = countComments(normalized);
      if (newFetched >= oldFetched) {
        const added = newFetched - oldFetched;
        if (added > 0) {
          this.commentsAdded += added;
          this.log(`补充评论 ${added} 条，已有评论 ${newFetched} 条（${oldFetched}+${added}） · ${label}`);
        }
        return normalized;
      }
      return existing || normalized;
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      this.log(`评论补抓失败（${label}），保留已有评论：${error.message}`, 'warn');
      return existing || emptyComments();
    }
  }

  async run() {
    this.state.status = 'running';
    this.state.startedAt = Date.now();
    this.log(`继续复刻 UID ${this.mid}（在原镜像上增量更新）`);
    try {
      const snapshot = JSON.parse(await fs.readFile(this.snapshotFile, 'utf8'));
      snapshot.videos = snapshot.videos || [];
      snapshot.dynamics = snapshot.dynamics || [];
      snapshot.articles = snapshot.articles || [];
      snapshot.collections = snapshot.collections || [];
      this.initialComments = cachedCommentCount(snapshot);
      this.initialCounts = {
        videos: snapshot.videos.length,
        dynamics: snapshot.dynamics.length,
        articles: snapshot.articles.length,
        collections: snapshot.collections.length,
        comments: this.initialComments,
      };
      const assets = new AssetStore({
        dir: this.mirrorDir,
        client: this.client,
        concurrency: 8,
        onLog: (message, level) => this.log(message, level),
      });
      await assets.init();
      const ctx = { assets, ownerMid: this.mid };

      this.setStage('profile', 2, '更新账号资料…');
      try {
        const info = await this.client.fetchProfile(this.mid, { signal: this.signal });
        const relation = await this.client.fetchRelation(this.mid, { signal: this.signal });
        const upstat = await this.client.fetchUpstat(this.mid, { signal: this.signal });
        snapshot.profile = await normalizeProfile({ info, relation, upstat, assets });
        this.log(`账号资料已更新：${snapshot.profile.name}`);
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        this.log(`账号资料更新失败，保留原资料：${error.message}`, 'warn');
      }
      await this.writeLive(snapshot, assets);
      this.setStage('profile', 5, '账号资料已更新');

      this.setStage('videos', 6, '读取投稿列表…');
      let videoList = null;
      try {
        videoList = await this.client.fetchVideoList(this.mid, {
          max: Number(this.options.maxVideos || 0),
          signal: this.signal,
          onProgress: (got, total) => this.setStage('videos', 6, `读取投稿列表 ${got}${total ? '/' + total : ''}`),
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        this.log(`投稿列表读取失败，保留已有投稿：${error.message}`, 'warn');
      }

      const videos = snapshot.videos.slice();
      if (videoList) {
        const uploadListBvids = videoList.list.map((item) => item.bvid).filter(Boolean);
        snapshot.uploadBvids = [...new Set([...(snapshot.uploadBvids || []), ...uploadListBvids])];
        const total = videoList.list.length;
        for (let index = 0; index < total; index += 1) {
          this.checkAbort();
          const item = videoList.list[index];
          const existing = videos.find((video) => video.bvid === item.bvid);
          this.setStage('videos', 6 + (index / Math.max(1, total)) * 49, `继续投稿 ${index + 1}/${total}：${item.title || item.bvid}`);
          let detail;
          try {
            detail = await this.client.fetchVideoDetail(item.bvid, { signal: this.signal });
          } catch (error) {
            this.fail(`视频 ${item.bvid} 详情读取失败：${error.message}`);
            continue;
          }
          const tags = await this.client.fetchVideoTags(item.bvid, { signal: this.signal }).catch(() => existing?.tags || []);
          const rawPages = detail.pages?.length ? detail.pages : [{ cid: detail.cid, page: 1, part: detail.title, duration: detail.duration }];
          const pagesMedia = [];
          for (const page of rawPages) {
            this.checkAbort();
            const cid = String(page.cid);
            const oldMedia = existing?.pages?.find((entry) => String(entry.cid) === cid)?.media;
            if (oldMedia) {
              pagesMedia.push({ ...oldMedia, cid });
              continue;
            }
            const relativeBase = path.posix.join('media', detail.bvid);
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
            const frame = await createVideoFrame({
              client: this.client,
              bvid: detail.bvid,
              aid: detail.aid,
              cid,
              buildDir: this.mirrorDir,
              relativeBase,
              log: (message, level) => this.log(message, level),
            });
            if (frame.path) {
              media.framePath = frame.path;
              media.frameSource = frame.source;
            } else {
              media.error = frame.error || '首帧截图失败';
              this.fail(`视频 ${detail.bvid} P${page.page || 1} 首帧截图失败`);
            }
            if (this.options.cacheVideos) {
              try {
                const cached = await cacheVideo({
                  client: this.client,
                  bvid: detail.bvid,
                  aid: detail.aid,
                  cid,
                  qn: this.options.quality,
                  buildDir: this.mirrorDir,
                  relativeBase,
                  log: (message, level) => this.log(message, level),
                });
                Object.assign(media, {
                  cached: true,
                  videoPath: cached.videoPath,
                  qualityId: cached.qualityId,
                  qualityLabel: cached.qualityLabel || '',
                  bytes: cached.bytes || 0,
                  mode: cached.mode || '',
                });
              } catch (error) {
                media.error = `视频缓存失败：${error.message}`;
                this.fail(`视频 ${detail.bvid} P${page.page || 1} 缓存失败：${error.message}`);
              }
            }
            pagesMedia.push(media);
          }
          const comments = existing?.comments || emptyComments();
          const video = await normalizeVideo({
            listItem: item,
            detail,
            tags,
            pagesMedia,
            comments,
            assets,
            qualityLabel: pagesMedia.find((media) => media.qualityLabel)?.qualityLabel || existing?.qualityLabel || '',
          });
          const oldIndex = videos.findIndex((entry) => entry.bvid === video.bvid);
          if (oldIndex >= 0) videos[oldIndex] = video;
          else videos.push(video);
          snapshot.videos = videos;
          await this.writeLive(snapshot, assets);
          this.log(`投稿 ${index + 1}/${total} 已更新：${detail.title}（已有评论 ${countComments(comments)}）`);
        }
      }
      if (videoList) {
        const uploadSet = new Set(snapshot.uploadBvids || []);
        for (const video of videos) {
          if (uploadSet.has(video.bvid)) video.source = 'upload';
          else if (!video.source) video.source = 'dynamic';
        }
      }
      snapshot.videos = videos;
      await this.writeLive(snapshot, assets);
      this.setStage('videos', 55, `投稿更新完成：${videos.length} 个`);

      this.setStage('dynamics', 56, '读取动态列表…');
      let feed = null;
      try {
        feed = await this.client.fetchDynamics(this.mid, {
          max: Number(this.options.maxDynamics || 0),
          signal: this.signal,
          log: (message, level) => this.log(message, level),
          onProgress: (got, total) => this.setStage('dynamics', 56, `读取动态列表 ${got}${total ? '/' + total : ''}`),
        });
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        this.log(`动态列表读取失败，保留已有动态：${error.message}`, 'warn');
      }

      const dynamics = snapshot.dynamics.slice();
      if (feed) {
        const total = feed.items.length;
        for (let index = 0; index < total; index += 1) {
          this.checkAbort();
          const raw = feed.items[index];
          this.setStage('dynamics', 56 + (index / Math.max(1, total)) * 28, `继续动态 ${index + 1}/${total}`);
          let dynamic;
          try {
            dynamic = await normalizeDynamicItem(raw, ctx);
            if (raw.basic?.is_only_fans && (!dynamic.text || !dynamic.images?.length)) {
              try {
                const detailRaw = await this.client.fetchDynamicDetail(raw.id_str, { signal: this.signal });
                if (detailRaw) {
                  const detailDynamic = await normalizeDynamicItem(detailRaw, ctx);
                  dynamic = mergeDynamicContent(dynamic, detailDynamic);
                }
              } catch (error) {
                this.log(`充电动态 ${raw.id_str} 详情读取失败，使用列表数据：${error.message}`, 'warn');
              }
            }
          } catch (error) {
            this.fail(`动态 ${raw.id_str || index + 1} 解析失败：${error.message}`);
            continue;
          }
          if (!dynamic) continue;
          const existing = dynamics.find((entry) => entry.id === dynamic.id);
          dynamic.comments = existing?.comments || emptyComments();
          const oldIndex = dynamics.findIndex((entry) => entry.id === dynamic.id);
          if (oldIndex >= 0) dynamics[oldIndex] = dynamic;
          else dynamics.push(dynamic);
          snapshot.dynamics = dynamics;
          await this.writeLive(snapshot, assets);
          this.log(`动态 ${index + 1}/${total} 已更新：${dynamic.id}（已有评论 ${countComments(dynamic.comments)}）`);
        }
      }
      snapshot.dynamics = dynamics;
      await this.writeLive(snapshot, assets);
      this.setStage('dynamics', 84, `动态更新完成：${dynamics.length} 条`);

      this.setStage('dynamic-videos', 85, '检查动态中未收录的视频…');
      const knownBvids = new Set(videos.map((video) => video.bvid));
      const extraBvids = [...new Set(
        dynamics
          .map((dynamic) => dynamic.videoCard?.bvid)
          .filter((bvid) => bvid && !knownBvids.has(bvid)),
      )];
      for (let index = 0; index < extraBvids.length; index += 1) {
        this.checkAbort();
        const bvid = extraBvids[index];
        this.setStage('dynamic-videos', 85 + (index / Math.max(1, extraBvids.length)) * 4, `补抓动态视频 ${index + 1}/${extraBvids.length}：${bvid}`);
        let detail;
        try {
          detail = await this.client.fetchVideoDetail(bvid, { signal: this.signal });
        } catch (error) {
          this.fail(`动态视频 ${bvid} 详情读取失败：${error.message}`);
          continue;
        }
        if (String(detail.owner?.mid || '') !== String(this.mid)) {
          this.log(`跳过非目标 UP 主视频 ${bvid}（${detail.owner?.name || '未知作者'}）`, 'warn');
          continue;
        }
        const tags = await this.client.fetchVideoTags(bvid, { signal: this.signal }).catch(() => []);
        const rawPages = detail.pages?.length ? detail.pages : [{ cid: detail.cid, page: 1, part: detail.title, duration: detail.duration }];
        const pagesMedia = [];
        for (const page of rawPages) {
          this.checkAbort();
          const cid = String(page.cid);
          const relativeBase = path.posix.join('media', detail.bvid);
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
          const frame = await createVideoFrame({
            client: this.client,
            bvid: detail.bvid,
            aid: detail.aid,
            cid,
            buildDir: this.mirrorDir,
            relativeBase,
            log: (message, level) => this.log(message, level),
          });
          if (frame.path) {
            media.framePath = frame.path;
            media.frameSource = frame.source;
          } else {
            media.error = frame.error || '首帧截图失败';
            this.fail(`动态视频 ${detail.bvid} P${page.page || 1} 首帧截图失败`);
          }
          if (this.options.cacheVideos) {
            try {
              const cached = await cacheVideo({
                client: this.client,
                bvid: detail.bvid,
                aid: detail.aid,
                cid,
                qn: this.options.quality,
                buildDir: this.mirrorDir,
                relativeBase,
                log: (message, level) => this.log(message, level),
              });
              Object.assign(media, {
                cached: true,
                videoPath: cached.videoPath,
                qualityId: cached.qualityId,
                qualityLabel: cached.qualityLabel || '',
                bytes: cached.bytes || 0,
                mode: cached.mode || '',
              });
            } catch (error) {
              media.error = `视频缓存失败：${error.message}`;
              this.fail(`动态视频 ${detail.bvid} P${page.page || 1} 缓存失败：${error.message}`);
            }
          }
          pagesMedia.push(media);
        }
        const comments = emptyComments();
        const video = await normalizeVideo({
          listItem: null,
          detail,
          tags,
          pagesMedia,
          comments,
          assets,
          qualityLabel: pagesMedia.find((media) => media.qualityLabel)?.qualityLabel || '',
        });
        videos.push(video);
        snapshot.videos = videos;
        await this.writeLive(snapshot, assets);
        this.log(`动态视频已补抓：${detail.title}（${detail.bvid}，${pagesMedia.filter((media) => media.cached).length} P 已缓存）`);
      }
      snapshot.videos = videos;
      await this.writeLive(snapshot, assets);
      this.setStage('dynamic-videos', 90, `动态视频补抓完成：新增 ${extraBvids.length} 个候选`);

      let articles = snapshot.articles.slice();
      try {
        const articleList = await this.client.fetchArticleList(this.mid, { signal: this.signal });
        for (const item of articleList.list) {
          if (articles.some((article) => article.id === String(item.id))) continue;
          this.checkAbort();
          let detail = null;
          try { detail = await this.client.fetchArticleDetail(item.id, { signal: this.signal }); } catch {}
          const comments = emptyComments();
          articles.push(await normalizeArticle({ listItem: item, detail, comments, assets }));
          snapshot.articles = articles;
          await this.writeLive(snapshot, assets);
        }
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        this.log(`专栏列表读取失败，保留已有专栏：${error.message}`, 'warn');
      }
      snapshot.articles = articles;

      let collections = snapshot.collections.slice();
      try {
        const rawCollections = await this.client.fetchCollections(this.mid, { signal: this.signal });
        if (rawCollections.length) collections = await normalizeCollections(rawCollections, assets);
      } catch (error) {
        if (error?.name === 'AbortError') throw error;
        this.log(`合集列表读取失败，保留已有合集：${error.message}`, 'warn');
      }
      snapshot.collections = collections;

      if (this.options.cacheVideos) {
        const danmakuPages = [];
        for (const video of videos) {
          for (const page of video.pages || []) {
            const media = page.media;
            if (media && media.cached && !media.danmakuPath) danmakuPages.push({ video, page });
          }
        }
        if (danmakuPages.length) {
          this.setStage('danmaku', 91, `下载弹幕 0/${danmakuPages.length}`);
          for (let index = 0; index < danmakuPages.length; index += 1) {
            this.checkAbort();
            const { video, page } = danmakuPages[index];
            const media = page.media;
            const cid = String(page.cid || media.cid);
            const relativeBase = path.posix.join('media', video.bvid);
            this.setStage('danmaku', 91 + ((index + 1) / danmakuPages.length) * 3, `下载弹幕 ${index + 1}/${danmakuPages.length}：${video.bvid} P${page.page || 1}`);
            const danmaku = await createDanmakuFile({
              client: this.client,
              bvid: video.bvid,
              cid,
              buildDir: this.mirrorDir,
              relativeBase,
              log: (message, level) => this.log(message, level),
            });
            media.danmakuPath = danmaku.path;
            media.danmakuCount = danmaku.count;
            media.danmaku = danmaku.list;
          }
          await this.writeLive(snapshot, assets);
          this.log(`弹幕补抓完成：${danmakuPages.length} 个分 P`);
        }
      }

      this.setStage('comments', 94, '补抓缺失评论…');
      if (this.options.commentMode === 'none') {
        this.log('评论缓存已关闭，跳过评论补抓');
      } else {
        const commentTasks = [];
        for (const video of videos) {
          commentTasks.push({ item: video, type: 1, oid: String(video.commentOid || video.aid), count: video.commentCount, label: `视频 ${video.bvid}` });
        }
        for (const dynamic of dynamics) {
          if (!dynamic.commentDisabled && dynamic.commentType && dynamic.commentOid) {
            commentTasks.push({ item: dynamic, type: dynamic.commentType, oid: dynamic.commentOid, count: dynamic.commentCount, label: `动态 ${dynamic.id}` });
          }
        }
        for (const article of articles) {
          commentTasks.push({ item: article, type: article.commentType || 12, oid: String(article.commentOid || article.id), count: article.commentCount, label: `专栏 ${article.id}` });
        }
        for (let index = 0; index < commentTasks.length; index += 1) {
          this.checkAbort();
          const task = commentTasks[index];
          this.setStage('comments', 94 + ((index + 1) / Math.max(1, commentTasks.length)) * 4, `补抓评论 ${index + 1}/${commentTasks.length}：${task.label}`);
          task.item.comments = await this.resolveComments({
            type: task.type,
            oid: task.oid,
            existing: task.item.comments,
            existingCount: task.count,
            ctx,
            label: task.label,
          });
          if ((index + 1) % 10 === 0) await this.writeLive(snapshot, assets);
        }
        await this.writeLive(snapshot, assets);
        const finalComments = cachedCommentCount(snapshot);
        const addedComments = Math.max(0, finalComments - this.initialComments);
        this.log(`评论补抓完成：本次补充 ${addedComments} 条，已有评论 ${finalComments} 条（${this.initialComments}+${addedComments}）`);
      }

      if (snapshot.profile) {
        recomputeProfileStats(snapshot.profile, snapshot.videos, snapshot.dynamics, snapshot.articles);
      }
      snapshot.options = { ...(snapshot.options || {}), ...this.options };
      snapshot.capturedAt = new Date().toISOString();
      snapshot.updatedAt = snapshot.capturedAt;
      snapshot.stats = {
        ...(snapshot.stats || {}),
        durationMs: Date.now() - this.state.startedAt,
      };
      snapshot.warnings = [...this.failures, ...assets.failures.map((item) => '图片下载失败：' + item.message)].slice(0, 80);
      snapshot.source = {
        mid: this.mid,
        spaceUrl: `https://space.bilibili.com/${this.mid}`,
        loggedIn: Boolean(this.client.user),
        ffmpeg: detectFfmpeg(),
      };

      await this.writeLive(snapshot, assets);
      await fs.cp(VIEWER_DIR, this.mirrorDir, { recursive: true });
      await writeJson(this.snapshotFile, snapshot);

      const meta = {
        mid: this.mid,
        name: snapshot.profile?.name || '',
        face: snapshot.profile?.face || '',
        banner: snapshot.profile?.banner || '',
        sign: snapshot.profile?.sign || '',
        capturedAt: snapshot.capturedAt,
        counts: {
          videos: snapshot.stats.videos,
          dynamics: snapshot.stats.dynamics,
          articles: snapshot.stats.articles,
          collections: snapshot.stats.collections,
          comments: snapshot.stats.comments,
          cachedVideos: snapshot.stats.cachedVideos,
          frames: snapshot.stats.frames,
          danmaku: snapshot.stats.danmaku,
          assets: snapshot.stats.assets,
          failures: snapshot.stats.failures,
        },
        sizeBytes: await directorySize(this.mirrorDir),
        options: snapshot.options,
        sourceUrl: `https://space.bilibili.com/${this.mid}`,
        mirrorPath: `/mirror/${this.mid}/`,
        stats: snapshot.stats,
      };
      await writeJson(path.join(this.mirrorDir, 'meta.json'), meta);
      await fs.writeFile(
        path.join(this.mirrorDir, 'README.txt'),
        [
          `BiliSpace 离线镜像 · ${meta.name}（UID ${this.mid}）`,
          `抓取时间：${snapshot.capturedAt}`,
          '',
          '直接双击本目录下的 index.html 即可离线浏览。',
          '所有图片、视频（如已缓存）、弹幕、评论和页面脚本都保存在本目录内，不依赖网络。',
          '“关注 / 点赞 / 发表评论”等按钮在离线镜像中仅修改本机浏览器内的本地状态，不会回写到 B 站。',
          '',
          `投稿 ${snapshot.stats.videos} · 动态 ${snapshot.stats.dynamics} · 专栏 ${snapshot.stats.articles} · 合集 ${snapshot.stats.collections} · 评论 ${snapshot.stats.comments}`,
          `缓存视频 ${snapshot.stats.cachedVideos} 个 · 首帧截图 ${snapshot.stats.frames} 张 · 弹幕 ${snapshot.stats.danmaku} 条`,
          '',
          '仅供个人学习、备份与离线阅读。请遵守 B 站用户协议与内容版权，不要二次分发他人作品。',
        ].join('\n'),
        'utf8',
      );

      this.state.result = { mid: this.mid, path: `/mirror/${this.mid}/`, meta };
      this.setStage('done', 100, '增量复刻完成');
      this.state.status = 'complete';
      this.state.finishedAt = Date.now();
      const added = this.initialCounts ? {
        videos: Math.max(0, snapshot.videos.length - this.initialCounts.videos),
        dynamics: Math.max(0, snapshot.dynamics.length - this.initialCounts.dynamics),
        articles: Math.max(0, snapshot.articles.length - this.initialCounts.articles),
        collections: Math.max(0, snapshot.collections.length - this.initialCounts.collections),
        comments: Math.max(0, cachedCommentCount(snapshot) - this.initialCounts.comments),
      } : { videos: 0, dynamics: 0, articles: 0, collections: 0, comments: 0 };
      this.log(`本次补充：投稿 +${added.videos}、动态 +${added.dynamics}、专栏 +${added.articles}、合集 +${added.collections}、评论 +${added.comments}（原有 ${this.initialCounts?.comments ?? 0}，现有 ${snapshot.stats.comments}）`);
      this.log(`继续复刻完成：投稿 ${snapshot.stats.videos}、动态 ${snapshot.stats.dynamics}、评论 ${snapshot.stats.comments}，镜像 ${formatBytes(meta.sizeBytes)}`);
    } catch (error) {
      const aborted = this.cancelled || error?.name === 'AbortError';
      this.state.status = aborted ? 'cancelled' : 'error';
      this.state.error = aborted ? '任务已取消' : error.message;
      this.state.message = aborted ? '任务已取消' : `失败：${error.message}`;
      this.state.finishedAt = Date.now();
      this.log(aborted ? '任务已取消（已写入的内容仍保留在镜像中）' : `任务失败：${error.message}（已写入的内容仍保留在镜像中）`, 'error');
    }
  }
}
