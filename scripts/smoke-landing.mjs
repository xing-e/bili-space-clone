import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-landing-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 1000));
const info = await page.evaluate(() => ({
  title: document.title,
  qr: Boolean(document.querySelector('#qr-image')),
  qrSrcLength: document.querySelector('#qr-image')?.src?.length,
  qrStatus: document.querySelector('#qr-status')?.textContent,
  startDisabled: document.querySelector('#start-crawl')?.disabled,
  startText: document.querySelector('#start-crawl')?.textContent,
  snapshots: document.querySelectorAll('.snapshot-card').length,
  bodyWidth: document.body.scrollWidth,
  innerWidth: window.innerWidth,
  hasOverflow: document.body.scrollWidth > window.innerWidth + 2,
  ffmpeg: document.querySelector('#ffmpeg-pill')?.textContent,
  login: document.querySelector('#login-pill')?.textContent,
}));
console.log('LANDING', JSON.stringify(info, null, 2));
await page.screenshot({ path: 'shot-landing.png', fullPage: false });
if (await page.$('[data-action="guest-mode"]')) {
  await page.click('[data-action="guest-mode"]');
  await new Promise((r) => setTimeout(r, 300));
  const guest = await page.evaluate(() => ({
    startDisabled: document.querySelector('#start-crawl')?.disabled,
    startText: document.querySelector('#start-crawl')?.textContent,
    login: document.querySelector('#login-pill')?.textContent,
    banner: document.querySelector('.guest-banner')?.textContent,
  }));
  console.log('GUEST', JSON.stringify(guest, null, 2));
} else {
  console.log('GUEST', 'already logged in; skipped guest-mode click');
}
console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
