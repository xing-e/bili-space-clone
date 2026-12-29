import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-progress-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
let polls = 0;
const baseJob = {
  id: 'mockjob', mid: '3546834857363876', status: 'running', stage: 'videos', message: '处理投稿 3/15 · 缓存 BV1test', progress: 94.03253434345,
  counts: { videos: 3, dynamics: 12, articles: 0, collections: 0, comments: 120, cachedVideos: 3, frames: 3, danmaku: 200, assets: 88, failures: 0 },
  logs: [
    { time: Date.now() - 3000, level: 'info', message: '开始复刻 UID 3546834857363876' },
    { time: Date.now() - 1000, level: 'warn', message: '这是一条模拟警告' },
  ],
  startedAt: Date.now() - 5000, updatedAt: Date.now(), finishedAt: null, error: null, result: null,
};
const mockMeta = {
  loggedIn: true,
  user: { mid: '3546834857363876', name: '气入偶像', face: '', level: 6, vip: '', isLogin: true },
  guestAvailable: true,
  ffmpeg: true,
  activeJob: null,
  jobs: [],
  snapshots: [],
  version: '1.0.3',
};
await page.setRequestInterception(true);
page.on('request', async (request) => {
  const url = request.url();
  if (url.endsWith('/api/meta')) {
    return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(mockMeta) });
  }
  if (url.endsWith('/api/crawl') && request.method() === 'POST') {
    return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ jobId: 'mockjob', job: baseJob }) });
  }
  if (url.endsWith('/api/jobs/mockjob')) {
    polls += 1;
    if (polls >= 3) {
      const done = { ...baseJob, status: 'complete', stage: 'done', message: '离线镜像生成完成', progress: 100, finishedAt: Date.now(), result: { mid: '3546834857363876', path: '/mirror/3546834857363876/', meta: { name: '气入偶像', sizeBytes: 268635138, capturedAt: new Date().toISOString() } } };
      return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(done) });
    }
    return request.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(baseJob) });
  }
  return request.continue();
});
await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await sleep(300);
if (await page.$('[data-action="guest-mode"]')) {
  await page.click('[data-action="guest-mode"]');
  await sleep(200);
}
await page.click('#start-crawl');
await sleep(500);
const running = await page.evaluate(() => ({
  visible: !document.querySelector('#progress-panel')?.classList.contains('hidden'),
  title: document.querySelector('#progress-title')?.textContent,
  status: document.querySelector('#progress-status')?.textContent,
  percent: document.querySelector('#progress-percent')?.textContent,
  bar: document.querySelector('#progress-bar')?.style.width,
  message: document.querySelector('#progress-message')?.textContent,
  countCards: document.querySelectorAll('.count-card').length,
  logs: document.querySelectorAll('.job-logs > div').length,
  startDisabled: document.querySelector('#start-crawl')?.disabled,
}));
console.log('RUNNING', JSON.stringify(running, null, 2));
await sleep(2800);
const done = await page.evaluate(() => ({
  title: document.querySelector('#progress-title')?.textContent,
  status: document.querySelector('#progress-status')?.textContent,
  percent: document.querySelector('#progress-percent')?.textContent,
  resultVisible: !document.querySelector('#progress-result')?.classList.contains('hidden'),
  resultText: document.querySelector('#progress-result')?.textContent,
  startDisabled: document.querySelector('#start-crawl')?.disabled,
}));
console.log('DONE', JSON.stringify(done, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
