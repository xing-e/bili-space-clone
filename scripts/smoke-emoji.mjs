import puppeteer from 'puppeteer-core';

const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-emoji-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await sleep(300);
await page.click('[data-tab="dynamics"]');
await sleep(300);
await page.click('[data-open-dynamic="1238973055610388515"]');
await sleep(500);

const result = await page.evaluate(() => {
  const text = document.querySelector('.modal .dynamic-text');
  const img = text?.querySelector('.rich-emoji');
  if (!text || !img) return { found: false };
  const nodes = [...text.childNodes];
  const index = nodes.indexOf(img);
  let prevRect = null;
  if (index > 0) {
    const range = document.createRange();
    range.selectNodeContents(nodes[index - 1]);
    const rects = range.getClientRects();
    prevRect = rects[rects.length - 1];
  }
  const imgRect = img.getBoundingClientRect();
  return {
    found: true,
    display: getComputedStyle(img).display,
    sameLine: prevRect ? Math.abs(prevRect.top - imgRect.top) < 8 : null,
    imgTop: imgRect.top,
    prevTop: prevRect?.top,
  };
});
console.log('EMOJI', JSON.stringify(result, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
