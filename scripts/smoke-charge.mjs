import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-charge-profile',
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
  document.querySelector('[data-open-dynamic="1208867306249125896"]')?.scrollIntoView({ block: 'center' });
});
await page.click('[data-open-dynamic="1208867306249125896"]');
await sleep(500);
const charge = await page.evaluate(() => ({
  modal: Boolean(document.querySelector('.modal')),
  badge: [...document.querySelectorAll('.modal .comment-badge')].some((el) => el.textContent.includes('充电')),
  text: document.querySelector('.modal .dynamic-text')?.textContent,
  images: document.querySelectorAll('.modal .image-grid img').length,
  imageLoaded: (() => { const img = document.querySelector('.modal .image-grid img'); return img ? img.complete && img.naturalWidth > 0 : false; })(),
}));
console.log('CHARGE_MODAL', JSON.stringify(charge, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
