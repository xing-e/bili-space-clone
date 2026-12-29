import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-interactions-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await sleep(300);

// follow toggle
const followBefore = await page.$eval('[data-follow]', (el) => ({ text: el.textContent.trim(), pressed: el.getAttribute('aria-pressed') }));
await page.click('[data-follow]');
const followAfter = await page.$eval('[data-follow]', (el) => ({ text: el.textContent.trim(), pressed: el.getAttribute('aria-pressed') }));
console.log('FOLLOW', JSON.stringify({ before: followBefore, after: followAfter }));

// video search + sort
await page.click('[data-tab="videos"]');
await sleep(250);
await page.type('#video-search', '翻唱');
await sleep(300);
const filtered = await page.evaluate(() => ({
  cards: document.querySelectorAll('.video-card').length,
  value: document.querySelector('#video-search')?.value,
  focused: document.activeElement?.id,
}));
console.log('SEARCH', JSON.stringify(filtered));
await page.select('#video-sort', 'views');
await sleep(250);
const sorted = await page.evaluate(() => ({ cards: document.querySelectorAll('.video-card').length, sort: document.querySelector('#video-sort')?.value }));
console.log('SORT', JSON.stringify(sorted));

// dynamic filter + lightbox
await page.click('[data-tab="dynamics"]');
await sleep(250);
const chips = await page.$$eval('[data-dynamic-filter]', (els) => els.map((el) => el.textContent.trim()));
await page.click('[data-dynamic-filter="charging"]');
await sleep(200);
const chargingCards = await page.evaluate(() => ({
  cards: document.querySelectorAll('.dynamic-card').length,
  badges: [...document.querySelectorAll('.dynamic-card .comment-badge.charge')].length,
}));
await page.click('[data-dynamic-filter="video"]');
await sleep(200);
const videoSub = await page.evaluate(() => ({
  subChips: [...document.querySelectorAll('[data-video-filter]')].map((el) => el.textContent.trim()),
  cards: document.querySelectorAll('.dynamic-card').length,
}));
await page.click('[data-video-filter="upload"]');
await sleep(200);
const uploadCards = await page.evaluate(() => document.querySelectorAll('.dynamic-card').length);
await page.click('[data-video-filter="dynamic"]');
await sleep(200);
const dynamicVideoCards = await page.evaluate(() => document.querySelectorAll('.dynamic-card').length);
await page.click('[data-dynamic-filter="text"]');
await sleep(200);
const textCards = await page.evaluate(() => document.querySelectorAll('.dynamic-card').length);
await page.click('[data-dynamic-filter="forward"]');
await sleep(200);
const filteredDyn = await page.evaluate(() => ({ cards: document.querySelectorAll('.dynamic-card').length, chips: [...document.querySelectorAll('[data-dynamic-filter]')].map((el) => el.textContent.trim()) }));
console.log('DYNAMIC_FILTER', JSON.stringify({ chips, chargingCards, videoSub, uploadCards, dynamicVideoCards, textCards, filteredDyn }));
await page.click('[data-dynamic-filter="all"]');
await sleep(200);
const hasImage = await page.$('.image-grid img[data-lightbox]');
if (hasImage) {
  await hasImage.click();
  await sleep(250);
  const lightbox = await page.evaluate(() => ({
    open: Boolean(document.querySelector('.lightbox')),
    count: document.querySelector('.lightbox-count')?.textContent,
    img: document.querySelector('.lightbox img')?.src?.split('/').pop(),
  }));
  console.log('LIGHTBOX', JSON.stringify(lightbox));
  await page.click('[data-close-lightbox]');
  await sleep(150);
}

// dynamic modal + comment like + local comment + delete
await page.click('.dynamic-card');
await sleep(400);
const modal = await page.evaluate(() => ({ open: Boolean(document.querySelector('.modal')), comments: document.querySelectorAll('.comment').length }));
console.log('DYNAMIC_MODAL', JSON.stringify(modal));
const likeBtn = await page.$('[data-comment-like]');
if (likeBtn) {
  const before = await page.$eval('[data-comment-like]', (el) => ({ pressed: el.getAttribute('aria-pressed'), count: el.querySelector('.comment-like-count')?.textContent }));
  await likeBtn.click();
  const after = await page.$eval('[data-comment-like]', (el) => ({ pressed: el.getAttribute('aria-pressed'), count: el.querySelector('.comment-like-count')?.textContent }));
  console.log('COMMENT_LIKE', JSON.stringify({ before, after }));
}
await page.type('.comment-form textarea', '浏览器交互测试评论');
await page.click('.comment-form button[type="submit"]');
await sleep(250);
const local = await page.evaluate(() => ({ count: document.querySelectorAll('[data-local-comment]').length, text: document.querySelector('[data-local-comment] .comment-text')?.textContent }));
console.log('LOCAL_COMMENT', JSON.stringify(local));
await page.click('[data-delete-local]');
await sleep(250);
const deleted = await page.evaluate(() => ({ count: document.querySelectorAll('[data-local-comment]').length }));
console.log('DELETE_LOCAL', JSON.stringify(deleted));
await page.click('[data-close-modal]');
await sleep(150);
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
