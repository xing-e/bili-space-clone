import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { BiliClient, parseDanmakuXml, normalizeComment, extractArticleBlocks } from '../src/bili.js';
import { formatDuration, normalizeUrl, formatBytes, stripHtml } from '../src/util.js';
import { ResumeJob } from '../src/resume.js';
import { normalizeComments, countComments, pruneEmptyComments } from '../src/normalize.js';
import { MIRRORS_DIR, VIEWER_DIR } from '../src/config.js';

test('WBI 签名与文档示例一致', () => {
  const client = new BiliClient();
  client.wbi = { imgKey: '7cd084941338484aae1ad9425b84077c', subKey: '4932caff0ff746eab6f01bf08b70ac45', mixinKey: 'ea1db124af3c7062474693fa704f4ff8' };
  const originalNow = Date.now;
  Date.now = () => 1702204169 * 1000;
  try {
    const query = client.signWbi({ foo: '114', bar: '514', zab: 1919810 });
    assert.equal(query, 'bar=514&foo=114&wts=1702204169&zab=1919810&w_rid=8f6f2b5b3d485fe1886cec6a0be8c5d4');
  } finally {
    Date.now = originalNow;
  }
});

test('解析弹幕 XML 并按时间排序', () => {
  const xml = '<i><d p="12.5,1,25,16777215,1700000000,0,abc,1">第二条 &amp; 弹幕</d><d p="1.25,5,18,16711680,1700000001,0,def,2">第一条</d></i>';
  const list = parseDanmakuXml(xml);
  assert.equal(list.length, 2);
  assert.equal(list[0].t, 1.25);
  assert.equal(list[0].text, '第一条');
  assert.equal(list[0].color, 16711680);
  assert.equal(list[1].text, '第二条 & 弹幕');
});

test('评论字段归一化', () => {
  const comment = normalizeComment({
    rpid: 123,
    mid: 99,
    ctime: 1700000000,
    like: 7,
    rcount: 2,
    member: { uname: '测试用户', avatar: 'https://example.com/a.jpg', level_info: { current_level: 5 }, vip: { vipStatus: 1 } },
    content: { message: '你好 [doge]', emote: { '[doge]': { url: 'https://example.com/doge.png' } } },
    replies: [{ rpid: 124, mid: 100, member: { uname: '回复者' }, content: { message: '回复' } }],
  }, { ownerMid: '99' });
  assert.equal(comment.rpid, '123');
  assert.equal(comment.mid, '99');
  assert.equal(comment.replies[0].mid, '100');
  assert.equal(comment.isUp, true);
  assert.equal(comment.isVip, true);
  assert.equal(comment.like, 7);
  assert.equal(comment.replies.length, 1);
  assert.equal(comment.emotes['[doge]'], 'https://example.com/doge.png');
});

test('专栏 SSR 正文提取', () => {
  const html = '<div class="opus-module-content opus-paragraph-children"><p>第一段</p><div class="opus-para-pic"><img src="//i0.hdslb.com/a.png"></div><p>第二段 &amp; 结尾</p></div><div class="opus-module-copyright"></div>';
  const blocks = extractArticleBlocks(html);
  assert.equal(blocks[0].type, 'text');
  assert.equal(blocks[0].text, '第一段');
  assert.equal(blocks[1].type, 'image');
  assert.equal(blocks[1].url, '//i0.hdslb.com/a.png');
  assert.ok(blocks.some((block) => block.type === 'text' && block.text.includes('第二段 & 结尾')));
});

test('URL 归一化与工具函数', () => {
  assert.equal(normalizeUrl('//i0.hdslb.com/a.jpg'), 'https://i0.hdslb.com/a.jpg');
  assert.equal(normalizeUrl('http://i0.hdslb.com/a.jpg'), 'https://i0.hdslb.com/a.jpg');
  assert.equal(normalizeUrl('bfs/space/a.png'), 'https://i0.hdslb.com/bfs/space/a.png');
  assert.equal(formatDuration(65), '1:05');
  assert.equal(formatDuration(3661), '1:01:01');
  assert.equal(formatBytes(1536), '1.50 KB');
  assert.equal(stripHtml('<p>a<br>b &amp; c</p>').trim(), 'a\nb & c');
});

test('继续复刻日志记录补充评论数量', async () => {
  const comments = Array.from({ length: 10 }, (_, index) => ({
    rpid: String(index + 1),
    mid: 1,
    content: '评论 ' + index,
  }));
  const job = new ResumeJob({
    mid: '1',
    options: { commentMode: 'all', commentLimit: 100, fullReplies: true },
    client: { fetchComments: async () => ({ count: 10, fetched: 10, list: comments }) },
  });
  const logs = [];
  job.log = (message) => logs.push(message);
  job.setStage = () => {};
  const existing = { top: null, list: comments.slice(0, 4), count: 10, fetched: 4 };
  const result = await job.resolveComments({
    type: 1,
    oid: '1',
    existing,
    existingCount: 10,
    ctx: { assets: { localize: async (url) => url }, ownerMid: '1' },
    label: '视频 BVtest',
  });
  assert.equal(result.list.length, 10);
  assert.equal(job.commentsAdded, 6);
  assert.match(logs[0], /补充评论 6 条，已有评论 10 条（4\+6） · 视频 BVtest/);
});

test('定向补充只抓取选中的评论和弹幕', async () => {
  const mid = '999999999999999991';
  const dir = path.join(MIRRORS_DIR, mid);
  const comments = (count) => ({
    top: null,
    count,
    fetched: count,
    list: Array.from({ length: count }, (_, index) => ({ rpid: String(index + 1), mid: 1, content: '评论 ' + index, replies: [] })),
  });
  const snapshot = {
    schema: 1,
    mid,
    profile: { name: '测试', mid, stats: { videos: 1, dynamics: 1, articles: 0, views: 0, likes: 0, comments: 0 } },
    videos: [{
      bvid: 'BVtest',
      title: '测试视频',
      commentOid: '123',
      commentCount: 10,
      comments: comments(4),
      pages: [{ cid: '111', page: 1, part: 'P1', media: { cid: '111', cached: true, videoPath: 'media/BVtest/111-video.mp4', framePath: '', danmakuPath: '', danmakuCount: 0, danmaku: [] } }],
    }],
    dynamics: [{ id: 'dyn1', text: '测试动态', commentType: 1, commentOid: '456', commentCount: 5, comments: comments(0) }],
    articles: [],
    collections: [],
    options: { cacheVideos: true, includeDynamics: true, quality: 80 },
    stats: {},
  };
  await fs.rm(dir, { recursive: true, force: true });
  await fs.mkdir(dir, { recursive: true });
  try {
    await fs.cp(VIEWER_DIR, dir, { recursive: true });
    await fs.writeFile(path.join(dir, 'snapshot.json'), JSON.stringify(snapshot, null, 2));
    const live = {
      ...snapshot,
      updatedAt: new Date(Date.now() + 1000).toISOString(),
      dynamics: [...snapshot.dynamics, { id: 'dyn2', text: '保留的动态', commentType: 1, commentOid: '789', commentCount: 1, comments: comments(1) }],
    };
    await fs.writeFile(path.join(dir, 'data.js'), 'window.__SNAPSHOT__ = ' + JSON.stringify(live) + ';\n');
    const job = new ResumeJob({
      mid,
      options: {
        cacheVideos: false,
        commentMode: 'all',
        commentLimit: 100,
        fullReplies: true,
        includeComments: true,
        includeDanmaku: true,
        targets: [{ type: 'video', id: 'BVtest' }, { type: 'dynamic', id: 'dyn1' }],
      },
      client: {
        user: { mid: '1', name: '测试用户' },
        fetchComments: async ({ oid }) => {
          const count = oid === '123' ? 10 : 5;
          return { count, fetched: count, list: comments(count).list };
        },
        fetchDanmaku: async () => [{ t: 1.5, text: '测试弹幕' }],
      },
    });
    await job.run();
    const result = JSON.parse(await fs.readFile(path.join(dir, 'snapshot.json'), 'utf8'));
    const logs = job.state.logs.map((entry) => entry.message);
    assert.equal(job.state.status, 'complete');
    assert.equal(job.state.partial, true);
    assert.equal(result.videos[0].comments.list.length, 10);
    assert.equal(result.dynamics[0].comments.list.length, 5);
    assert.equal(result.videos[0].pages[0].media.danmakuCount, 1);
    assert.equal(result.options.cacheVideos, true);
    assert.equal(result.dynamics.length, 2);
    assert.ok(result.dynamics.some((dynamic) => dynamic.id === 'dyn2'));
    assert.ok(logs.some((line) => line.includes('检测到较新的实时镜像数据')));
    assert.ok(logs.some((line) => line.includes('补充评论 6 条，已有评论 10 条（4+6） · 视频 BVtest')));
    assert.ok(logs.some((line) => line.includes('补充完成')));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('忽略空置顶评论占位', async () => {
  const payload = {
    top: {},
    list: [{ rpid: '1', mid: '7', content: '正常评论' }],
  };
  const result = await normalizeComments(payload, {
    assets: { localize: async (url) => url },
    ownerMid: '7',
  });
  assert.equal(result.top, null);
  assert.equal(result.list.length, 1);
  assert.equal(result.list[0].mid, '7');
  assert.equal(countComments(result), 1);

  const legacy = { top: {}, list: [{ rpid: '1', mid: '7', content: '旧镜像评论' }] };
  pruneEmptyComments(legacy);
  assert.equal(legacy.top, null);
  assert.equal(legacy.list.length, 1);
});

test('继续复刻可刷新评论点赞数', async () => {
  const existing = {
    top: null,
    count: 1,
    fetched: 2,
    list: [{ rpid: '1', mid: '7', name: '用户', content: '评论', like: 0, replies: [{ rpid: '2', mid: '8', name: '回复者', content: '回复', like: 0 }] }],
  };
  const payload = {
    count: 1,
    fetched: 2,
    list: [{ rpid: '1', mid: '7', name: '用户', content: '评论', like: 9, replies: [{ rpid: '2', mid: '8', name: '回复者', content: '回复', like: 3 }] }],
  };
  let calls = 0;
  const job = new ResumeJob({
    mid: '1',
    options: { commentMode: 'all', commentLimit: 100, fullReplies: true, refreshCommentLikes: true },
    client: { fetchComments: async () => { calls += 1; return payload; } },
  });
  const logs = [];
  job.log = (message) => logs.push(message);
  job.setStage = () => {};
  const result = await job.resolveComments({
    type: 1,
    oid: '1',
    existing,
    existingCount: 1,
    ctx: { assets: { localize: async (url) => url }, ownerMid: '7' },
    label: '视频 BVtest',
  });
  assert.equal(calls, 1);
  assert.equal(result.list[0].like, 9);
  assert.equal(result.list[0].replies[0].like, 3);
  assert.ok(logs.some((line) => line.includes('刷新评论点赞')));

  let skippedCalls = 0;
  const skipped = new ResumeJob({
    mid: '1',
    options: { commentMode: 'all', commentLimit: 100, fullReplies: true },
    client: { fetchComments: async () => { skippedCalls += 1; return payload; } },
  });
  skipped.log = () => {};
  skipped.setStage = () => {};
  const unchanged = await skipped.resolveComments({
    type: 1,
    oid: '1',
    existing,
    existingCount: 1,
    ctx: { assets: { localize: async (url) => url }, ownerMid: '7' },
    label: '视频 BVtest',
  });
  assert.equal(skippedCalls, 0);
  assert.equal(unchanged.list[0].like, 0);
});
