import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-danmaku-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 300));
await page.click('[data-tab="videos"]');
await new Promise((r) => setTimeout(r, 300));
await page.click('[data-open-video="BV1MoKB6gEJB"]');
await new Promise((r) => setTimeout(r, 700));
const before = await page.evaluate(() => ({
  hasVideo: Boolean(document.querySelector('#bili-video')),
  hasToggle: Boolean(document.querySelector('[data-danmaku-toggle]')),
  toggleText: document.querySelector('[data-danmaku-toggle]')?.textContent,
  layer: Boolean(document.querySelector('#danmaku-layer')),
  modalTitle: document.querySelector('.video-info-title')?.textContent,
}));
console.log('BEFORE', JSON.stringify(before, null, 2));
await page.evaluate(() => { const v = document.querySelector('#bili-video'); v.muted = true; return v.play(); });
await new Promise((r) => setTimeout(r, 2500));
const playing = await page.evaluate(() => ({
  paused: document.querySelector('#bili-video')?.paused,
  currentTime: document.querySelector('#bili-video')?.currentTime,
  danmakuItems: document.querySelectorAll('#danmaku-layer .danmaku-item').length,
  layerChildren: document.querySelector('#danmaku-layer')?.childElementCount,
  sample: document.querySelector('#danmaku-layer .danmaku-item')?.textContent,
}));
console.log('PLAYING', JSON.stringify(playing, null, 2));
await page.click('[data-danmaku-toggle]');
await new Promise((r) => setTimeout(r, 400));
const off = await page.evaluate(() => ({
  items: document.querySelectorAll('#danmaku-layer .danmaku-item').length,
  toggleText: document.querySelector('[data-danmaku-toggle]')?.textContent,
  stillPlaying: !document.querySelector('#bili-video')?.paused,
}));
console.log('OFF', JSON.stringify(off, null, 2));
await page.click('[data-danmaku-toggle]');
await new Promise((r) => setTimeout(r, 1800));
const on = await page.evaluate(() => ({
  items: document.querySelectorAll('#danmaku-layer .danmaku-item').length,
  toggleText: document.querySelector('[data-danmaku-toggle]')?.textContent,
  sample: document.querySelector('#danmaku-layer .danmaku-item')?.textContent,
}));
console.log('ON', JSON.stringify(on, null, 2));
await page.screenshot({ path: 'shot-danmaku.png' });
console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
