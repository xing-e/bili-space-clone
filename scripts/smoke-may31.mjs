import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-may31-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await sleep(300);
await page.click('[data-tab="dynamics"]');
await sleep(300);
await page.evaluate(() => {
  document.querySelector('[data-open-dynamic="1208400241443733504"]')?.scrollIntoView({ block: 'center' });
});
await sleep(200);
await page.click('[data-open-dynamic="1208400241443733504"]');
await sleep(500);
const modal = await page.evaluate(() => ({
  modalCount: document.querySelectorAll('.modal').length,
  title: document.querySelector('.modal .video-info-title')?.textContent || document.querySelector('.modal .dynamic-embed-title')?.textContent,
  videoCount: document.querySelectorAll('#bili-video').length,
  embed: Boolean(document.querySelector('.modal [data-open-video="BV1MnVJ6BESU"]')),
  text: document.querySelector('.modal')?.textContent?.slice(0, 200),
}));
console.log('MODAL', JSON.stringify(modal, null, 2));
await page.evaluate(() => {
  document.querySelector('.modal [data-open-video="BV1MnVJ6BESU"]')?.click();
});
await sleep(900);
const video = await page.evaluate(() => ({
  title: document.querySelector('.video-info-title')?.textContent,
  hasVideo: Boolean(document.querySelector('#bili-video')),
  readyState: document.querySelector('#bili-video')?.readyState,
  videoWidth: document.querySelector('#bili-video')?.videoWidth,
  src: document.querySelector('#bili-video')?.getAttribute('src'),
  modalCount: document.querySelectorAll('.modal').length,
}));
console.log('VIDEO', JSON.stringify(video, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
