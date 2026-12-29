import fs from 'node:fs/promises';
import path from 'node:path';
import { ensureDir, normalizeUrl, sha1 } from './util.js';

const PLACEHOLDER_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ffe8ef"/><stop offset="1" stop-color="#e5f6ff"/></linearGradient></defs>
<rect width="640" height="360" fill="url(#g)"/>
<g fill="none" stroke="#fb7299" stroke-width="10" stroke-linecap="round" stroke-linejoin="round" opacity=".65">
<rect x="220" y="120" width="200" height="140" rx="18"/><path d="M260 120l-24-28M380 120l24-28M288 174h.1M352 174h.1M280 210c26 20 54 20 80 0"/>
</g></svg>`;

const MIME_EXT = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/bmp': 'bmp',
  'image/x-icon': 'ico',
};

function extFromUrl(url) {
  try {
    const pathname = new URL(url).pathname;
    const match = /\.([a-zA-Z0-9]{2,5})$/.exec(pathname);
    return match ? match[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

export class AssetStore {
  constructor({ dir, client, concurrency = 8, onLog } = {}) {
    this.dir = dir;
    this.client = client;
    this.concurrency = concurrency;
    this.onLog = onLog || (() => {});
    this.cache = new Map();
    this.failures = [];
    this.downloaded = 0;
    this.bytes = 0;
    this.active = 0;
    this.queue = [];
    this.placeholder = 'assets/placeholder.svg';
    this.maxBytes = 80 * 1024 * 1024;
  }

  async init() {
    await ensureDir(path.join(this.dir, 'assets'));
    await fs.writeFile(path.join(this.dir, 'assets', 'placeholder.svg'), PLACEHOLDER_SVG, 'utf8');
  }

  async runLimited(fn) {
    if (this.active >= this.concurrency) {
      await new Promise((resolve) => this.queue.push(resolve));
    }
    this.active += 1;
    try {
      return await fn();
    } finally {
      this.active -= 1;
      const next = this.queue.shift();
      if (next) next();
    }
  }

  async localize(url, { kind = 'image', allowPlaceholder = true } = {}) {
    const normalized = normalizeUrl(url);
    if (!normalized) return allowPlaceholder ? this.placeholder : '';
    if (normalized.startsWith('data:')) return normalized;
    if (this.cache.has(normalized)) return this.cache.get(normalized);
    const task = this.runLimited(() => this.download(normalized, kind)).catch((error) => {
      this.failures.push({ url: normalized, message: error.message });
      this.onLog(`图片下载失败：${error.message}`, 'warn');
      return allowPlaceholder ? this.placeholder : '';
    });
    this.cache.set(normalized, task);
    return task;
  }

  async download(url, kind) {
    const res = await this.client.rawFetch(url, {
      headers: {
        Referer: 'https://www.bilibili.com/',
        Accept: 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
      },
      cookie: false,
      timeoutMs: 45000,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const contentType = String(res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (contentType && !contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
      throw new Error(`返回的不是图片（${contentType}）`);
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    if (!buffer.length) throw new Error('空文件');
    if (buffer.length > this.maxBytes) throw new Error('图片体积过大');
    const ext = MIME_EXT[contentType] || extFromUrl(url) || 'jpg';
    const filename = `${sha1(url).slice(0, 24)}.${ext}`;
    const dest = path.join(this.dir, 'assets', filename);
    try {
      await fs.access(dest);
    } catch {
      await fs.writeFile(dest, buffer);
      this.downloaded += 1;
      this.bytes += buffer.length;
    }
    return `assets/${filename}`;
  }

  async localizeMany(urls, options) {
    return Promise.all((urls || []).map((url) => this.localize(url, options)));
  }
}
