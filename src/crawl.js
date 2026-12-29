import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BUILDS_DIR, MIRRORS_DIR, VIEWER_DIR } from './config.js';
import { AssetStore } from './assets.js';
import { detectFfmpeg, cacheVideo, createDanmakuFile, createVideoFrame } from './media.js';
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
import { directorySize, ensureDir, formatBytes, isAbortError, writeJson } from './util.js';

function emptyComments() {
  return { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
}

export class CrawlJob {
  constructor({ mid, options, client, log = () => {} }) {
    this.id = crypto.randomUUID().slice(0, 8);
    this.mid = String(mid);
    this.options = options;
    this.client = client;
    this.externalLog = log;
    this.controller = new AbortController();
    this.signal = this.controller.signal;
    this.cancelled = false;
    this.buildDir = path.join(BUILDS_DIR, `${this.mid}-${this.id}`);
    this.failures = [];
    this.warnings = [];
    this.commentCache = new Map();
    this.state = {
      id: this.id,
      mid: this.mid,
      status: 'queued',
      stage: 'queued',
      message: '等待开始',
      progress: 0,
      counts: {
        videos: 0,
        dynamics: 0,
        articles: 0,
        collections: 0,
        comments: 0,
        cachedVideos: 0,
        frames: 0,
        danmaku: 0,
        assets: 0,
        failures: 0,
      },
      logs: [],
      startedAt: Date.now(),
      updatedAt: Date.now(),
      finishedAt: null,
      error: null,
      result: null,
      options: this.options,
      livePath: `/live/${this.id}/`,
    };
  }

  log(message, level = 'info') {
    const entry = { time: Date.now(), level, message };
    this.state.logs.push(entry);
    if (this.state.logs.length > 240) this.state.logs.splice(0, this.state.logs.length - 240);
    this.state.updatedAt = Date.now();
    this.externalLog(entry);
  }

  setStage(stage, progress, message) {
    this.state.stage = stage;
    if (typeof progress === 'number') this.state.progress = Math.round(Math.max(0, Math.min(100, progress)) * 100) / 100;
    if (message) this.state.message = message;
    this.state.updatedAt = Date.now();
  }

  fail(message) {
    this.failures.push(message);
    this.state.counts.failures = this.failures.length;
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
    return {
      ...this.state,
      logs: this.state.logs.slice(-60),
      result: this.state.result,
    };
  }

  async writeLiveSnapshot() {
    const snapshot = this.liveSnapshot;
    if (!snapshot) return;
    const videos = snapshot.videos || [];
    const dynamics = snapshot.dynamics || [];
    const articles = snapshot.articles || [];
    const collections = snapshot.collections || [];
    if (snapshot.profile) recomputeProfileStats(snapshot.profile, videos, dynamics, articles);
    const counts = this.state.counts;
    snapshot.stats = {
      videos: videos.length,
      dynamics: dynamics.length,
      articles: articles.length,
      collections: collections.length,
      comments: counts.comments,
      cachedVideos: counts.cachedVideos,
      frames: counts.frames,
      danmaku: counts.danmaku,
      assets: counts.assets,
      failures: this.failures.length + (this.assets?.failures?.length || 0),
      durationMs: Date.now() - this.state.startedAt,
      assetFailures: this.assets?.failures?.length || 0,
      videoBytes: videos.reduce((sum, video) => sum + (video.pages || []).reduce((inner, page) => inner + (page.media?.bytes || 0), 0), 0),
    };
    snapshot.updatedAt = new Date().toISOString();
    snapshot.warnings = [...this.failures, ...(this.assets?.failures || []).map((item) => '图片下载失败：' + item.message)].slice(0, 50);
    snapshot.source = {
      mid: this.mid,
      spaceUrl: `https://space.bilibili.com/${this.mid}`,
      loggedIn: Boolean(this.client.user),
      ffmpeg: detectFfmpeg(),
    };
    const dataJs = `window.__SNAPSHOT__ = ${JSON.stringify(snapshot)};\n`;
    await fs.writeFile(path.join(this.buildDir, 'data.js'), dataJs, 'utf8');
  }

  async run() {
    this.state.status = 'running';
    this.state.startedAt = Date.now();
    this.log(`开始复刻 UID ${this.mid}`);
    try {
      await fs.rm(this.buildDir, { recursive: true, force: true });
      await ensureDir(this.buildDir);
      const assets = new AssetStore({
        dir: this.buildDir,
        client: this.client,
        concurrency: 8,
        onLog: (message, level) => this.log(message, level),
      });
      await assets.init();
      this.assets = assets;
      await fs.cp(VIEWER_DIR, this.buildDir, { recursive: true });
      const ffmpeg = detectFfmpeg();
      if (this.options.cacheVideos && !ffmpeg) {
        this.log('未检测到可用的 ffmpeg，将使用渐进式 MP4（通常最高 720P）缓存视频。', 'warn');
      }

      this.setStage('profile', 2, '读取账号资料…');
      const info = await this.client.fetchProfile(this.mid, { signal: this.signal });
      const relation = await this.client.fetchRelation(this.mid, { signal: this.signal });
      const upstat = await this.client.fetchUpstat(this.mid, { signal: this.signal });
      this.checkAbort();
      const profile = await normalizeProfile({ info, relation, upstat, assets });
      this.profile = profile;
      this.log(`账号：${profile.name}（${profile.mid}），粉丝 ${profile.stats.follower}`);
      this.liveSnapshot = {
        schema: 1,
        app: 'BiliSpace Clone',
        appVersion: '1.0.11',
        capturedAt: new Date().toISOString(),
        mid: this.mid,
        profile,
        uploadBvids: [],
        videos: [],
        dynamics: [],
        articles: [],
        collections: [],
        options: {
          cacheVideos: Boolean(this.options.cacheVideos),
          quality: Number(this.options.quality || 80),
          commentMode: this.options.commentMode || 'all',
          commentLimit: Number(this.options.commentLimit || 0),
          fullReplies: this.options.fullReplies !== false,
          includeDynamics: this.options.includeDynamics !== false,
          includeArticles: this.options.includeArticles !== false,
          includeCollections: this.options.includeCollections !== false,
        },
        stats: {},
        warnings: [],
        source: { mid: this.mid, spaceUrl: `https://space.bilibili.com/${this.mid}`, loggedIn: Boolean(this.client.user), ffmpeg: detectFfmpeg() },
      };
      await this.writeLiveSnapshot();
      this.setStage('profile', 5, `已读取 ${profile.name} 的资料`);

      const ctx = { assets, ownerMid: this.mid };
      const maxVideos = Number(this.options.maxVideos || 0);
      const maxDynamics = Number(this.options.maxDynamics || 0);

      this.setStage('lists', 7, '读取投稿列表…');
      const videoList = await this.client.fetchVideoList(this.mid, {
        max: maxVideos,
        signal: this.signal,
        onProgress: (got, total) => {
          this.setStage('lists', 7 + Math.min(3, total ? (got / total) * 3 : 0), `读取投稿列表 ${got}${total ? '/' + total : ''}`);
        },
      });
      this.checkAbort();
      this.uploadBvids = videoList.list.map((item) => item.bvid).filter(Boolean);
      if (this.liveSnapshot) {
        this.liveSnapshot.uploadBvids = this.uploadBvids;
        await this.writeLiveSnapshot();
      }
      this.log(`投稿列表：${videoList.list.length} 个${videoList.total ? `（主页显示 ${videoList.total}）` : ''}`);

      let dynamicFeed = { items: [], total: 0 };
      if (this.options.includeDynamics) {
        this.setStage('lists', 9, '读取动态列表…');
        dynamicFeed = await this.client.fetchDynamics(this.mid, {
          max: maxDynamics,
          signal: this.signal,
          log: (message, level) => this.log(message, level),
          onProgress: (got, total) => {
            this.setStage('lists', 9 + Math.min(1, total ? (got / total) : 0.2), `读取动态列表 ${got}${total ? '/' + total : ''}`);
          },
        });
        this.checkAbort();
        this.log(`动态列表：${dynamicFeed.items.length} 条`);
      }

      let articleList = { list: [], total: 0 };
      if (this.options.includeArticles) {
        this.setStage('lists', 10, '读取专栏列表…');
        articleList = await this.client.fetchArticleList(this.mid, {
          signal: this.signal,
          onProgress: (got, total) => this.setStage('lists', 10, `读取专栏列表 ${got}${total ? '/' + total : ''}`),
        });
        this.checkAbort();
        if (articleList.list.length) this.log(`专栏列表：${articleList.list.length} 篇`);
      }

      const videos = [];
      const totalVideos = videoList.list.length;
      if (!totalVideos) this.setStage('videos', 62, '没有投稿视频');
      for (let index = 0; index < totalVideos; index += 1) {
        this.checkAbort();
        const item = videoList.list[index];
        const label = `处理投稿 ${index + 1}/${totalVideos}`;
        this.setStage('videos', 12 + (index / totalVideos) * 50, `${label}：${item.title || item.bvid}`);
        let detail;
        try {
          detail = await this.client.fetchVideoDetail(item.bvid, { signal: this.signal });
        } catch (error) {
          this.fail(`视频 ${item.bvid} 详情读取失败：${error.message}`);
          continue;
        }
        const tags = await this.client.fetchVideoTags(item.bvid, { signal: this.signal }).catch(() => []);
        const rawPages = detail.pages && detail.pages.length
          ? detail.pages
          : [{ cid: detail.cid, page: 1, part: detail.title, duration: detail.duration }];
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
            buildDir: this.buildDir,
            relativeBase,
            log: (message, level) => this.log(message, level),
          });
          if (frame.path) {
            media.framePath = frame.path;
            media.frameSource = frame.source;
            this.state.counts.frames += 1;
          } else {
            media.error = frame.error || '首帧截图失败';
            this.fail(`视频 ${detail.bvid} 第 ${page.page || 1} P 首帧截图失败`);
          }
          if (this.options.cacheVideos) {
            try {
              const cached = await cacheVideo({
                client: this.client,
                bvid: detail.bvid,
                aid: detail.aid,
                cid,
                qn: this.options.quality,
                buildDir: this.buildDir,
                relativeBase,
                log: (message, level) => this.log(message, level),
                onProgress: (received, total) => {
                  if (total && (received === total || received % (5 * 1024 * 1024) < 262144)) {
                    const pct = Math.min(100, Math.round((received / total) * 100));
                    this.state.message = `${label} · 缓存 ${detail.bvid} P${page.page || 1} ${pct}%`;
                    this.state.updatedAt = Date.now();
                  }
                },
              });
              Object.assign(media, {
                cached: true,
                videoPath: cached.videoPath,
                qualityId: cached.qualityId,
                qualityLabel: cached.qualityLabel || '',
                bytes: cached.bytes || 0,
                mode: cached.mode || '',
              });
              this.state.counts.cachedVideos += 1;
            } catch (error) {
              media.error = `视频缓存失败：${error.message}`;
              this.fail(`视频 ${detail.bvid} 第 ${page.page || 1} P 缓存失败：${error.message}`);
            }
          }
          pagesMedia.push(media);
        }
        const comments = emptyComments();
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
        this.state.counts.videos = videos.length;
        if (this.liveSnapshot) {
          this.liveSnapshot.videos = videos;
          await this.writeLiveSnapshot();
        }
        this.setStage('videos', 12 + ((index + 1) / totalVideos) * 50, `已处理投稿 ${index + 1}/${totalVideos}`);
        this.log(
          `投稿 ${index + 1}/${totalVideos}：${detail.title}（${pagesMedia.filter((m) => m.cached).length}/${pagesMedia.length} P 已缓存）`,
        );
      }
      this.state.counts.videos = videos.length;
      this.setStage('videos', 62, `投稿处理完成：${videos.length} 个`);

      const dynamics = [];
      const totalDynamics = dynamicFeed.items.length;
      if (totalDynamics) {
        this.setStage('dynamics', 63, `整理动态 0/${totalDynamics}`);
        for (let index = 0; index < totalDynamics; index += 1) {
          this.checkAbort();
          const raw = dynamicFeed.items[index];
          this.setStage('dynamics', 62 + (index / totalDynamics) * 14, `整理动态 ${index + 1}/${totalDynamics}`);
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
          dynamic.comments = emptyComments();
          dynamics.push(dynamic);
          this.state.counts.dynamics = dynamics.length;
          if (this.liveSnapshot && ((index + 1) % 5 === 0 || index === totalDynamics - 1)) {
            this.liveSnapshot.dynamics = dynamics;
            await this.writeLiveSnapshot();
          }
        }
      }
      if (this.liveSnapshot) {
        this.liveSnapshot.dynamics = dynamics;
        await this.writeLiveSnapshot();
      }
      this.state.counts.dynamics = dynamics.length;
      this.setStage('dynamics', 76, `动态处理完成：${dynamics.length} 条`);

      const articles = [];
      const totalArticles = articleList.list.length;
      if (totalArticles) {
        this.setStage('articles', 77, `整理专栏 0/${totalArticles}`);
        for (let index = 0; index < totalArticles; index += 1) {
          this.checkAbort();
          const item = articleList.list[index];
          this.setStage('articles', 76 + (index / totalArticles) * 8, `整理专栏 ${index + 1}/${totalArticles}`);
          let detail = null;
          try {
            detail = await this.client.fetchArticleDetail(item.id, { signal: this.signal });
          } catch (error) {
            this.log(`专栏 ${item.id} 正文读取失败，仅保留摘要：${error.message}`, 'warn');
          }
          const comments = emptyComments();
          const article = await normalizeArticle({ listItem: item, detail, comments, assets });
          articles.push(article);
          this.state.counts.articles = articles.length;
          if (this.liveSnapshot) {
            this.liveSnapshot.articles = articles;
            await this.writeLiveSnapshot();
          }
        }
      }
      this.state.counts.articles = articles.length;
      this.setStage('articles', 84, `专栏处理完成：${articles.length} 篇`);

      this.setStage('collections', 85, '读取合集与视频列表…');
      let collections = [];
      if (this.options.includeCollections) {
        const rawCollections = await this.client.fetchCollections(this.mid, { signal: this.signal }).catch((error) => {
          this.log(`合集读取失败：${error.message}`, 'warn');
          return [];
        });
        collections = await normalizeCollections(rawCollections, assets);
        if (collections.length) this.log(`合集/列表：${collections.length} 个`);
      }
      this.state.counts.collections = collections.length;
      if (this.liveSnapshot) {
        this.liveSnapshot.collections = collections;
        await this.writeLiveSnapshot();
      }
      this.setStage('collections', 86, `合集处理完成：${collections.length} 个`);

      if (this.options.cacheVideos) {
        const danmakuPages = [];
        for (const video of videos) {
          for (const page of video.pages || []) {
            if (page.media) danmakuPages.push({ video, page });
          }
        }
        if (danmakuPages.length) {
          this.setStage('danmaku', 86, `下载弹幕 0/${danmakuPages.length}`);
          for (let index = 0; index < danmakuPages.length; index += 1) {
            this.checkAbort();
            const { video, page } = danmakuPages[index];
            const media = page.media;
            const cid = String(page.cid || media.cid);
            const relativeBase = path.posix.join('media', video.bvid);
            this.setStage('danmaku', 86 + ((index + 1) / danmakuPages.length) * 4, `下载弹幕 ${index + 1}/${danmakuPages.length}：${video.bvid} P${page.page || 1}`);
            const danmaku = await createDanmakuFile({
              client: this.client,
              bvid: video.bvid,
              cid,
              buildDir: this.buildDir,
              relativeBase,
              log: (message, level) => this.log(message, level),
            });
            media.danmakuPath = danmaku.path;
            media.danmakuCount = danmaku.count;
            media.danmaku = danmaku.list;
            if (danmaku.path) this.state.counts.danmaku += danmaku.count;
          }
          this.log(`弹幕下载完成：${this.state.counts.danmaku} 条`);
          if (this.liveSnapshot) await this.writeLiveSnapshot();
        }
      }

      this.setStage('comments', this.options.cacheVideos ? 90 : 86, '抓取评论…');
      if (this.options.commentMode === 'none') {
        this.log('评论缓存已关闭，跳过评论抓取');
      } else {
        const commentTasks = [];
        for (const video of videos) {
          commentTasks.push({ kind: 'video', item: video, type: 1, oid: String(video.commentOid || video.aid), label: `视频 ${video.bvid}` });
        }
        for (const dynamic of dynamics) {
          if (!dynamic.commentDisabled && dynamic.commentType && dynamic.commentOid) {
            commentTasks.push({ kind: 'dynamic', item: dynamic, type: dynamic.commentType, oid: dynamic.commentOid, label: `动态 ${dynamic.id}` });
          }
        }
        for (const article of articles) {
          commentTasks.push({ kind: 'article', item: article, type: article.commentType || 12, oid: String(article.commentOid || article.id), label: `专栏 ${article.id}` });
        }
        const base = this.options.cacheVideos ? 90 : 86;
        for (let index = 0; index < commentTasks.length; index += 1) {
          this.checkAbort();
          const task = commentTasks[index];
          this.setStage('comments', base + ((index + 1) / Math.max(1, commentTasks.length)) * 8, `抓取评论 ${index + 1}/${commentTasks.length}：${task.label}`);
          task.item.comments = await this.getComments(task.type, task.oid, ctx, task.kind);
        }
        this.log(`评论抓取完成：${this.state.counts.comments} 条`);
        if (this.liveSnapshot) await this.writeLiveSnapshot();
      }

      this.checkAbort();
      recomputeProfileStats(profile, videos, dynamics, articles);
      this.setStage('build', 98, '生成离线镜像与交互页面…');
      const meta = await this.buildSite({ profile, videos, dynamics, articles, collections, assets });
      this.state.result = { mid: this.mid, path: `/mirror/${this.mid}/`, meta };
      this.state.counts = {
        ...this.state.counts,
        assets: assets.downloaded,
        failures: this.failures.length,
      };
      this.setStage('done', 100, '离线镜像生成完成');
      this.state.status = 'complete';
      this.state.finishedAt = Date.now();
      this.log(`完成：${videos.length} 个投稿、${dynamics.length} 条动态、${articles.length} 篇专栏、${this.state.counts.comments} 条评论`);
    } catch (error) {
      const aborted = this.cancelled || isAbortError(error);
      this.state.status = aborted ? 'cancelled' : 'error';
      this.state.error = aborted ? '任务已取消' : error.message;
      this.state.message = aborted ? '任务已取消' : `失败：${error.message}`;
      this.state.finishedAt = Date.now();
      this.log(aborted ? '任务已取消' : `任务失败：${error.message}`, 'error');
      await fs.rm(this.buildDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  async getComments(type, oid, ctx, source) {
    if (!type || !oid || this.options.commentMode === 'none') return emptyComments();
    const limit = this.options.commentMode === 'hot'
      ? Math.min(100, Number(this.options.commentLimit) || 100)
      : Number(this.options.commentLimit || 0);
    const key = `${type}:${oid}:${limit}:${this.options.fullReplies ? 1 : 0}`;
    if (this.commentCache.has(key)) return this.commentCache.get(key);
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
    this.commentCache.set(key, normalized);
    this.state.counts.comments += countComments(normalized);
    if (normalized.disabled) this.log(`评论区已关闭（${source} ${type}:${oid}）`, 'warn');
    return normalized;
  }

  async buildSite({ profile, videos, dynamics, articles, collections, assets }) {
    this.setStage('build', 99, '写入离线数据…');
    await fs.cp(VIEWER_DIR, this.buildDir, { recursive: true });
    const capturedAt = new Date().toISOString();
    const durationMs = Date.now() - this.state.startedAt;
    const counts = {
      videos: videos.length,
      dynamics: dynamics.length,
      articles: articles.length,
      collections: collections.length,
      comments: this.state.counts.comments,
      cachedVideos: this.state.counts.cachedVideos,
      frames: this.state.counts.frames,
      danmaku: this.state.counts.danmaku,
      assets: assets.downloaded,
      failures: this.failures.length + assets.failures.length,
    };
    const snapshot = {
      schema: 1,
      app: 'BiliSpace Clone',
      appVersion: '1.0.11',
      capturedAt,
      mid: this.mid,
      profile,
      uploadBvids: this.uploadBvids || [],
      videos,
      dynamics,
      articles,
      collections,
      options: {
        cacheVideos: Boolean(this.options.cacheVideos),
        quality: Number(this.options.quality || 80),
        commentMode: this.options.commentMode || 'all',
        commentLimit: Number(this.options.commentLimit || 0),
        fullReplies: this.options.fullReplies !== false,
        includeDynamics: this.options.includeDynamics !== false,
        includeArticles: this.options.includeArticles !== false,
        includeCollections: this.options.includeCollections !== false,
      },
      stats: {
        ...counts,
        durationMs,
        assetFailures: assets.failures.length,
        videoBytes: videos.reduce(
          (sum, video) => sum + (video.pages || []).reduce((inner, page) => inner + (page.media?.bytes || 0), 0),
          0,
        ),
      },
      warnings: [...this.failures, ...assets.failures.map((item) => '图片下载失败：' + item.message)].slice(0, 50),
      source: {
        mid: this.mid,
        spaceUrl: `https://space.bilibili.com/${this.mid}`,
        loggedIn: Boolean(this.client.user),
        ffmpeg: detectFfmpeg(),
      },
    };
    const dataJs = `window.__SNAPSHOT__ = ${JSON.stringify(snapshot)
      .replace(/</g, '\u003c')
      .replace(/\u2028/g, '\u2028')
      .replace(/\u2029/g, '\u2029')};\n`;
    await fs.writeFile(path.join(this.buildDir, 'data.js'), dataJs, 'utf8');
    await fs.writeFile(path.join(this.buildDir, 'snapshot.json'), JSON.stringify(snapshot, null, 2), 'utf8');
    const sizeBefore = await directorySize(this.buildDir);
    const meta = {
      mid: this.mid,
      name: profile.name,
      face: profile.face,
      banner: profile.banner,
      sign: profile.sign,
      capturedAt,
      counts,
      sizeBytes: sizeBefore,
      options: snapshot.options,
      sourceUrl: `https://space.bilibili.com/${this.mid}`,
      mirrorPath: `/mirror/${this.mid}/`,
      stats: snapshot.stats,
    };
    await writeJson(path.join(this.buildDir, 'meta.json'), meta);
    await fs.writeFile(
      path.join(this.buildDir, 'README.txt'),
      [
        `BiliSpace 离线镜像 · ${profile.name}（UID ${this.mid}）`,
        `抓取时间：${capturedAt}`,
        '',
        '直接双击本目录下的 index.html 即可离线浏览。',
        '所有图片、视频（如已缓存）、弹幕、评论和页面脚本都保存在本目录内，不依赖网络。',
        '“关注 / 点赞 / 发表评论”等按钮在离线镜像中仅修改本机浏览器内的本地状态，不会回写到 B 站。',
        '',
        `投稿 ${counts.videos} · 动态 ${counts.dynamics} · 专栏 ${counts.articles} · 合集 ${counts.collections} · 评论 ${counts.comments}`,
        `缓存视频 ${counts.cachedVideos} 个 · 首帧截图 ${counts.frames} 张 · 弹幕 ${counts.danmaku} 条`,
        '',
        '仅供个人学习、备份与离线阅读。请遵守 B 站用户协议与内容版权，不要二次分发他人作品。',
      ].join('\n'),
      'utf8',
    );

    this.setStage('build', 99, '替换旧镜像…');
    await fs.mkdir(MIRRORS_DIR, { recursive: true });
    const target = path.join(MIRRORS_DIR, this.mid);
    let backup = null;
    try {
      await fs.access(target);
      backup = `${target}.bak-${Date.now()}`;
      await fs.rename(target, backup);
    } catch {
      backup = null;
      // Windows 上旧镜像可能被占用，rename 失败时退化为直接删除后替换。
      await fs.rm(target, { recursive: true, force: true }).catch(() => {});
    }
    try {
      await fs.rename(this.buildDir, target);
    } catch (error) {
      if (backup) await fs.rename(backup, target).catch(() => {});
      throw error;
    }
    if (backup) await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    const sizeAfter = await directorySize(target);
    if (sizeAfter !== meta.sizeBytes) {
      meta.sizeBytes = sizeAfter;
      await writeJson(path.join(target, 'meta.json'), meta).catch(() => {});
    }
    this.log(`离线镜像大小：${formatBytes(sizeAfter)}`);
    return meta;
  }
}
