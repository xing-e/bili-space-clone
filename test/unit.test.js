import test from 'node:test';
import assert from 'node:assert/strict';
import { BiliClient, parseDanmakuXml, normalizeComment, extractArticleBlocks } from '../src/bili.js';
import { formatDuration, normalizeUrl, formatBytes, stripHtml } from '../src/util.js';
import { ResumeJob } from '../src/resume.js';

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
