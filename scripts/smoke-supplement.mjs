import puppeteer from 'puppeteer-core';

const MID = process.argv[2] || '3546834857363876';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-supplement-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await page.goto(`http://127.0.0.1:43110/mirror/${MID}/`, { waitUntil: 'networkidle2' });
await sleep(400);
const tabs = await page.evaluate(() => [...document.querySelectorAll('.tab')].map((tab) => tab.textContent.trim()));
await page.click('[data-tab="supplement"]');
await sleep(700);
const initial = await page.evaluate(() => ({
  rows: document.querySelectorAll('.supplement-row').length,
  groups: [...document.querySelectorAll('.supplement-group-head')].map((el) => el.textContent.replace(/\s+/g, ' ').trim()),
  notice: document.querySelector('.supplement-notice')?.textContent.replace(/\s+/g, ' ').trim(),
  selected: document.querySelector('#supplement-selected-count')?.textContent,
  startDisabled: document.querySelector('#supplement-start')?.disabled,
}));
const checkbox = await page.$('[data-supplement-select]:not([disabled])');
if (checkbox) await checkbox.click();
await sleep(200);
const selected = await page.evaluate(() => ({
  selected: document.querySelector('#supplement-selected-count')?.textContent,
  startDisabled: document.querySelector('#supplement-start')?.disabled,
}));
await page.click('#supplement-filter');
await page.type('#supplement-filter', '翻唱');
await sleep(300);
const filtered = await page.evaluate(() => ({
  rows: document.querySelectorAll('.supplement-row').length,
  first: document.querySelector('.supplement-row-title')?.textContent,
}));
console.log('TABS', JSON.stringify(tabs));
console.log('INITIAL', JSON.stringify(initial, null, 2));
console.log('SELECTED', JSON.stringify(selected, null, 2));
console.log('FILTERED', JSON.stringify(filtered, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
