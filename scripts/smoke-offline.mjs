import puppeteer from 'puppeteer-core';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
const file = path.resolve('data/mirrors/3546834857363876/index.html');
const url = pathToFileURL(file).href;
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-offline-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
await page.goto(url, { waitUntil: 'load' });
await new Promise((r) => setTimeout(r, 600));
const info = await page.evaluate(() => ({
  title: document.title,
  name: document.querySelector('.profile-name')?.textContent,
  tabs: [...document.querySelectorAll('[data-tab]')].map((el) => el.textContent.trim()),
  videoCards: document.querySelectorAll('.video-card').length,
  bannerLoaded: (() => { const img = document.querySelector('.banner img'); return img ? img.complete && img.naturalWidth > 0 : false; })(),
  avatarLoaded: (() => { const img = document.querySelector('.avatar'); return img ? img.complete && img.naturalWidth > 0 : false; })(),
}));
console.log('FILE', JSON.stringify(info, null, 2));
await page.click('[data-tab="videos"]');
await new Promise((r) => setTimeout(r, 300));
await page.click('.video-card');
await new Promise((r) => setTimeout(r, 700));
const video = await page.evaluate(() => {
  const v = document.querySelector('#bili-video');
  return { hasVideo: Boolean(v), readyState: v?.readyState, videoWidth: v?.videoWidth, hasFrame: Boolean(document.querySelector('.player-frame')) };
});
console.log('VIDEO', JSON.stringify(video, null, 2));
console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
