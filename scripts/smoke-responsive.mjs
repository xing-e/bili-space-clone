import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-responsive-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('pageerror', (err) => errors.push(err.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await sleep(600);
const landing = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
  cards: document.querySelectorAll('.workspace .card').length,
  snapshots: document.querySelectorAll('.snapshot-card').length,
  qr: Boolean(document.querySelector('#qr-image')),
}));
console.log('LANDING_MOBILE', JSON.stringify(landing));
await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await sleep(500);
const mirror = await page.evaluate(() => ({
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
  bannerHeight: document.querySelector('.banner')?.getBoundingClientRect().height,
  avatarWidth: document.querySelector('.avatar')?.getBoundingClientRect().width,
  videoGridColumns: getComputedStyle(document.querySelector('.video-grid') || document.body).gridTemplateColumns,
  tabs: [...document.querySelectorAll('[data-tab]')].length,
}));
console.log('MIRROR_MOBILE', JSON.stringify(mirror));
await page.click('[data-tab="videos"]');
await sleep(300);
await page.click('.video-card');
await sleep(600);
const modal = await page.evaluate(() => ({
  modalWidth: document.querySelector('.modal')?.getBoundingClientRect().width,
  modalHeight: document.querySelector('.modal')?.getBoundingClientRect().height,
  playerWidth: document.querySelector('.player-wrap')?.getBoundingClientRect().width,
  scrollWidth: document.documentElement.scrollWidth,
  innerWidth: window.innerWidth,
  overflow: document.documentElement.scrollWidth > window.innerWidth + 2,
  hasVideo: Boolean(document.querySelector('#bili-video')),
}));
console.log('MODAL_MOBILE', JSON.stringify(modal));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
