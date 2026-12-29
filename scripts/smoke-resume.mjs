import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-resume-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
page.on('dialog', (dialog) => dialog.accept());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await sleep(500);
await page.evaluate(() => {
  document.querySelector('#opt-comment-mode').value = 'none';
  document.querySelector('#opt-cache-videos').checked = false;
  document.querySelector('#opt-max-videos').value = '1';
  document.querySelector('#opt-max-dynamics').value = '1';
});
await page.click('[data-action="resume-snapshot"]');
await sleep(1500);
const running = await page.evaluate(() => ({
  progressVisible: !document.querySelector('#progress-panel')?.classList.contains('hidden'),
  title: document.querySelector('#progress-title')?.textContent,
  liveVisible: !document.querySelector('#progress-live')?.classList.contains('hidden'),
  liveLink: document.querySelector('#progress-live a')?.getAttribute('href'),
  liveText: document.querySelector('#progress-live')?.textContent,
}));
console.log('RUNNING', JSON.stringify(running, null, 2));
let liveBanner = null;
if (running.liveLink) {
  const livePage = await browser.newPage();
  await livePage.goto('http://127.0.0.1:43110' + running.liveLink, { waitUntil: 'load' });
  await sleep(400);
  liveBanner = await livePage.evaluate(() => document.querySelector('.live-banner')?.textContent || null);
  await livePage.close();
}
console.log('LIVE_BANNER', liveBanner);
for (let i = 0; i < 40; i += 1) {
  await sleep(1000);
  const done = await page.evaluate(() => document.querySelector('#progress-title')?.textContent);
  if (done && done.includes('完成')) break;
}
const final = await page.evaluate(() => ({
  title: document.querySelector('#progress-title')?.textContent,
  status: document.querySelector('#progress-status')?.textContent,
  result: document.querySelector('#progress-result')?.textContent?.replace(/\s+/g, ' ').trim(),
  liveVisible: !document.querySelector('#progress-live')?.classList.contains('hidden'),
}));
console.log('FINAL', JSON.stringify(final, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
