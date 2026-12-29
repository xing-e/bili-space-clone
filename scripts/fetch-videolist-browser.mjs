// 用真实浏览器获取投稿列表（Node 直连被风控时使用）。
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../src/config.js';
const mid = String(process.argv[2] || '3546834857363876');
const outFile = process.argv[3] || path.join(DATA_DIR, 'videolist.json');
const browser = await puppeteer.launch({
  executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,1100'],
  userDataDir: path.resolve('.chrome-bili-profile'),
});
const page = await browser.newPage();
let captured = null;
page.on('request', (req) => {
  const url = req.url();
  if (url.includes('/x/space/wbi/arc/search') && !captured) captured = url;
});
await page.goto(`https://space.bilibili.com/${mid}/video`, { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise((resolve) => setTimeout(resolve, 2000));
if (!captured) throw new Error('没有捕获到投稿列表请求');
const data = await page.evaluate(async (url) => {
  const res = await fetch(url, { credentials: 'include' });
  return await res.json();
}, captured);
if (data.code !== 0) throw new Error(`投稿列表请求失败：${data.message || data.code}`);
await fs.writeFile(outFile, JSON.stringify(data, null, 2), 'utf8');
console.log('已保存投稿列表：', data.data?.list?.vlist?.length, '个 ->', outFile);
const cookies = await page.cookies('https://space.bilibili.com');
const obj = {};
for (const cookie of cookies) obj[cookie.name] = cookie.value;
await fs.writeFile(path.join(DATA_DIR, 'browser-cookies.json'), JSON.stringify(obj, null, 2), 'utf8');
await browser.close();
