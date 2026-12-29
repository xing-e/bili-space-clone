import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-screenshot-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await sleep(800);
await page.screenshot({ path: 'docs/screenshot-landing.png' });

await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await sleep(500);
await page.screenshot({ path: 'docs/screenshot-home.png' });

await page.click('[data-tab="dynamics"]');
await sleep(400);
await page.screenshot({ path: 'docs/screenshot-dynamics.png' });

await page.click('[data-tab="videos"]');
await sleep(300);
await page.click('[data-open-video="BV1MoKB6gEJB"]');
await sleep(800);
await page.evaluate(() => { const v = document.querySelector('#bili-video'); v.muted = true; return v.play(); });
await sleep(2500);
await page.screenshot({ path: 'docs/screenshot-player.png' });
await page.click('[data-close-modal]');
await sleep(200);

await page.click('[data-tab="dynamics"]');
await sleep(300);
await page.click('.dynamic-card');
await sleep(500);
await page.screenshot({ path: 'docs/screenshot-dynamic-modal.png' });
await browser.close();
console.log('captured');
