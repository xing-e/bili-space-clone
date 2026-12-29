import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-test-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 500));
const home = await page.evaluate(() => ({
  title: document.title,
  tabs: [...document.querySelectorAll('[data-tab]')].map((el) => el.textContent.trim()),
  videoCards: document.querySelectorAll('.video-card').length,
  dynamicCards: document.querySelectorAll('.dynamic-card').length,
  profileName: document.querySelector('.profile-name')?.textContent,
  banner: document.querySelector('.banner img')?.getAttribute('src'),
  bodyWidth: document.body.scrollWidth,
  innerWidth: window.innerWidth,
  hasHorizontalOverflow: document.body.scrollWidth > window.innerWidth + 2,
}));
console.log('HOME', JSON.stringify(home, null, 2));
await page.screenshot({ path: 'shot-home.png' });

await page.click('[data-tab="dynamics"]');
await new Promise((r) => setTimeout(r, 400));
const dyn = await page.evaluate(() => ({
  cards: document.querySelectorAll('.dynamic-card').length,
  firstText: document.querySelector('.dynamic-text')?.textContent?.slice(0, 80),
  hasHorizontalOverflow: document.body.scrollWidth > window.innerWidth + 2,
}));
console.log('DYNAMICS', JSON.stringify(dyn, null, 2));
await page.screenshot({ path: 'shot-dynamics.png' });

await page.click('[data-open-dynamic]');
await new Promise((r) => setTimeout(r, 400));
const modal = await page.evaluate(() => ({
  modal: document.querySelector('.modal')?.className,
  comments: document.querySelectorAll('.comment').length,
  hasForm: Boolean(document.querySelector('.comment-form')),
}));
console.log('DYNAMIC_MODAL', JSON.stringify(modal, null, 2));
await page.screenshot({ path: 'shot-dynamic-modal.png' });
await page.click('[data-close-modal]');
await new Promise((r) => setTimeout(r, 200));

await page.click('[data-tab="videos"]');
await new Promise((r) => setTimeout(r, 300));
await page.click('.video-card');
await new Promise((r) => setTimeout(r, 500));
const vm = await page.evaluate(() => ({
  modal: document.querySelector('.modal')?.className,
  title: document.querySelector('.video-info-title')?.textContent,
  hasVideo: Boolean(document.querySelector('#bili-video')),
  hasFrame: Boolean(document.querySelector('.player-frame')),
  overlay: document.querySelector('.frame-overlay')?.textContent?.trim(),
  comments: document.querySelectorAll('.comment').length,
}));
console.log('VIDEO_MODAL', JSON.stringify(vm, null, 2));
await page.screenshot({ path: 'shot-video-modal.png' });
console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
