import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-search-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await sleep(400);

async function search(query) {
  await page.evaluate(() => {
    const input = document.querySelector('#global-search');
    input.value = '';
  });
  await page.click('#global-search');
  await page.type('#global-search', query);
  await page.keyboard.press('Enter');
  await sleep(400);
  return page.evaluate(() => ({
    heading: document.querySelector('.toolbar-left')?.textContent?.replace(/\s+/g, ' ').trim(),
    groups: [...document.querySelectorAll('.search-results')].map((el) => el.closest('.section')?.querySelector('.section-title')?.textContent?.replace(/\s+/g, ' ').trim()),
    cards: document.querySelectorAll('.search-result').length,
    marks: [...document.querySelectorAll('.search-result mark')].map((el) => el.textContent).slice(0, 5),
    firstTitle: document.querySelector('.search-result-title')?.textContent?.slice(0, 80),
  }));
}

const videoSearch = await search('翻唱');
const dynamicSearch = await search('儿童节');
console.log('SEARCH_VIDEO', JSON.stringify(videoSearch, null, 2));
console.log('SEARCH_DYNAMIC', JSON.stringify(dynamicSearch, null, 2));

if (dynamicSearch.cards > 0) {
  await page.click('.search-result');
  await sleep(400);
  const modal = await page.evaluate(() => ({
    open: Boolean(document.querySelector('.modal')),
    title: document.querySelector('.modal .video-info-title, .modal .dynamic-title, .modal .modal-title')?.textContent?.slice(0, 80),
  }));
  console.log('SEARCH_RESULT_CLICK', JSON.stringify(modal, null, 2));
  await page.click('[data-close-modal]');
  await sleep(200);
}

console.log('ERRORS', JSON.stringify(errors));
await browser.close();
