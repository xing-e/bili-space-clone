// 用真实 Chrome 打开一次 B 站空间，保存浏览器生成的游客 Cookie（buvid3/4、buvid_fp、bili_ticket 等）。
// 游客模式下这些 Cookie 能明显降低 API 风控概率；正式抓取仍建议扫码登录。
// 用法：node scripts/save-browser-cookies.mjs [mid] [cookieFile]
import puppeteer from 'puppeteer-core';
import fs from 'node:fs/promises';
import path from 'node:path';
import { DATA_DIR } from '../src/config.js';

const mid = String(process.argv[2] || '3546834857363876');
const cookieFile = process.argv[3] || path.join(DATA_DIR, 'browser-cookies.json');
const chromePath = process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const profileDir = path.resolve('.chrome-bili-profile');
const browser = await puppeteer.launch({
  executablePath: chromePath,
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--window-size=1440,1100'],
  userDataDir: profileDir,
});
const page = await browser.newPage();
await page.goto(`https://space.bilibili.com/${mid}`, { waitUntil: 'networkidle2', timeout: 60000 });
await new Promise((resolve) => setTimeout(resolve, 2000));
const cookies = await page.cookies('https://space.bilibili.com');
const obj = {};
for (const cookie of cookies) obj[cookie.name] = cookie.value;
await fs.mkdir(path.dirname(cookieFile), { recursive: true });
await fs.writeFile(cookieFile, JSON.stringify(obj, null, 2), 'utf8');
console.log('已保存', Object.keys(obj).length, '个 Cookie 到', cookieFile);
await browser.close();
