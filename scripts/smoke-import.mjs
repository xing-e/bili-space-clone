import puppeteer from 'puppeteer-core';
import path from 'node:path';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-import-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
page.on('dialog', (dialog) => dialog.accept());
await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 400));
const input = await page.$('#zip-input');
await input.uploadFile(path.resolve('data/ui-import.zip'));
await new Promise((r) => setTimeout(r, 2500));
const info = await page.evaluate(() => ({
  snapshots: document.querySelectorAll('.snapshot-card').length,
  names: [...document.querySelectorAll('.snapshot-name')].map((el) => el.textContent.trim()),
  buttonText: document.querySelector('[data-action="import-zip"]')?.textContent,
  toast: document.querySelector('.toast')?.textContent,
}));
console.log('IMPORT_UI', JSON.stringify(info, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
