import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { API_HEADERS, FEATURES, SESSION_FILE } from './config.js';
import { cleanParams, ensureDir, md5, readJson, sleep, writeJson } from './util.js';

const MIXIN_KEY_ENC_TAB = [
  46, 47, 18, 2, 53, 8, 23, 32, 15, 50, 10, 31, 58, 3, 45, 35, 27, 43, 5, 49,
  33, 9, 42, 19, 29, 28, 14, 39, 12, 38, 41, 13, 37, 48, 7, 16, 24, 55, 40,
  61, 26, 17, 0, 1, 60, 51, 30, 4, 22, 25, 54, 21, 56, 59, 6, 63, 57, 62, 11,
  36, 20, 34, 44, 52,
];

const RETRY_CODES = new Set([-352, -412, -509, -799]);

function normalizeNavUser(data) {
  if (!data || !data.mid) return null;
  return {
    mid: String(data.mid),
    name: data.uname || '',
    face: data.face || '',
    level: data.level_info?.current_level ?? 0,
    vip: data.vip?.label?.text || '',
    isLogin: Boolean(data.isLogin),
  };
}

export class BiliClient {
  constructor({ cookies = {}, user = null, savedAt = null } = {}) {
    this.cookies = { ...cookies };
    this.user = user;
    this.savedAt = savedAt;
    this.wbi = null;
    this.wbiAt = 0;
    this.lastRequestAt = 0;
    this.requestGapMs = Number(process.env.BILI_REQUEST_GAP_MS || 420);
  }

  static async load() {
    const session = await readJson(SESSION_FILE, null);
    const client = new BiliClient(session || {});
    await client.ensureBuvid().catch(() => {});
    return client;
  }

  async save() {
    await ensureDir(path.dirname(SESSION_FILE));
    await writeJson(SESSION_FILE, {
      cookies: this.cookies,
      user: this.user,
      savedAt: new Date().toISOString(),
    });
    this.savedAt = new Date().toISOString();
  }

  cookieHeader(extra = {}) {
    const all = { ...this.cookies, ...extra };
    return Object.entries(all)
      .filter(([name, value]) => name && value !== undefined && value !== null && value !== '')
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  async ensureBuvid(force = false) {
    if (!force && this.cookies.buvid3 && this.cookies.buvid4) {
      if (!this.cookies.b_nut) this.cookies.b_nut = String(Math.floor(Date.now() / 1000));
      return;
    }
    const res = await fetch('https://api.bilibili.com/x/frontend/finger/spi', {
      headers: { ...API_HEADERS, Referer: 'https://www.bilibili.com/' },
    });
    const json = await res.json();
    if (json.code !== 0) throw new Error(`获取 buvid 失败: ${json.message || json.code}`);
    this.cookies.buvid3 = json.data.b_3;
    this.cookies.buvid4 = json.data.b_4;
    this.cookies.b_nut = String(Math.floor(Date.now() / 1000));
    await this.save();
  }

  async refreshBuvid() {
    await this.ensureBuvid(true);
  }

  async ensureBiliTicket(force = false) {
    const expires = Number(this.cookies.bili_ticket_expires || 0);
    if (!force && this.cookies.bili_ticket && expires > Math.floor(Date.now() / 1000) + 3600) return;
    try {
      const ts = Math.floor(Date.now() / 1000);
      const hexsign = crypto.createHmac('sha256', 'XgwSnGZ1p').update('ts' + ts).digest('hex');
      const params = new URLSearchParams({
        key_id: 'ec02',
        hexsign,
        'context[ts]': String(ts),
        csrf: this.cookies.bili_jct || '',
      });
      const res = await fetch(
        'https://api.bilibili.com/bapis/bilibili.api.ticket.v1.Ticket/GenWebTicket?' + params.toString(),
        {
          method: 'POST',
          headers: {
            ...API_HEADERS,
            Referer: 'https://www.bilibili.com/',
            Cookie: this.cookieHeader(),
          },
        },
      );
      const json = await res.json();
      if (json.code === 0 && json.data?.ticket) {
        this.cookies.bili_ticket = json.data.ticket;
        this.cookies.bili_ticket_expires = String(Number(json.data.created_at || ts) + Number(json.data.ttl || 259200));
        await this.save();
      }
    } catch {
      // bili_ticket 只是降低风控概率，失败不影响主流程
    }
  }

  async rawFetch(url, options = {}) {
    const {
      method = 'GET',
      headers = {},
      body,
      cookie = true,
      timeoutMs = 30000,
      redirect = 'follow',
      signal,
    } = options;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    try {
      const finalHeaders = { ...API_HEADERS, ...headers };
      if (cookie && !finalHeaders.Cookie && !finalHeaders.cookie) {
        finalHeaders.Cookie = this.cookieHeader();
      }
      return await fetch(url, {
        method,
        headers: finalHeaders,
        body,
        redirect,
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
    }
  }

  async waitTurn() {
    const now = Date.now();
    const wait = Math.max(0, this.lastRequestAt + this.requestGapMs - now);
    if (wait > 0) await sleep(wait);
    this.lastRequestAt = Date.now();
  }

  async getNav(useCookie = true) {
    const res = await this.rawFetch('https://api.bilibili.com/x/web-interface/nav', {
      headers: { Referer: 'https://www.bilibili.com/' },
      cookie: useCookie,
    });
    return res.json();
  }

  async refreshUser() {
    const nav = await this.getNav(true);
    if (nav.code === 0 && nav.data?.isLogin) {
      this.user = normalizeNavUser(nav.data);
      await this.save();
      return this.user;
    }
    if (nav.code === -101) {
      this.user = null;
      await this.save();
    }
    return this.user;
  }

  async ensureWbi(force = false) {
    if (!force && this.wbi && Date.now() - this.wbiAt < 60 * 60 * 1000) return this.wbi;
    const nav = await this.getNav(true);
    const imgUrl = nav.data?.wbi_img?.img_url;
    const subUrl = nav.data?.wbi_img?.sub_url;
    if (!imgUrl || !subUrl) throw new Error('无法获取 WBI 签名密钥（nav 接口异常）');
    const imgKey = imgUrl.split('/').pop().split('.')[0];
    const subKey = subUrl.split('/').pop().split('.')[0];
    const raw = imgKey + subKey;
    const mixinKey = MIXIN_KEY_ENC_TAB.map((n) => raw[n]).join('').slice(0, 32);
    this.wbi = { imgKey, subKey, mixinKey };
    this.wbiAt = Date.now();
    return this.wbi;
  }

  signWbi(params) {
    if (!this.wbi) throw new Error('WBI keys not loaded');
    const withTs = { ...cleanParams(params), wts: Math.floor(Date.now() / 1000) };
    const query = Object.keys(withTs)
      .sort()
      .map((key) => {
        const value = String(withTs[key]).replace(/[!'()*]/g, '');
        return `${encodeURIComponent(key)}=${encodeURIComponent(value)}`;
      })
      .join('&');
    return `${query}&w_rid=${md5(query + this.wbi.mixinKey)}`;
  }

  async api(path, params = {}, options = {}) {
    const {
      sign = false,
      referer = 'https://www.bilibili.com/',
      origin = 'https://www.bilibili.com',
      extraHeaders = {},
      retries = 3,
      timeoutMs = 30000,
      cookie = true,
      signal,
    } = options;
    const url = path.startsWith('http') ? path : `https://api.bilibili.com${path}`;
    let lastJson = null;
    let lastError = null;
    for (let attempt = 0; attempt < retries; attempt += 1) {
      try {
        await this.ensureBuvid();
        await this.ensureBiliTicket();
        if (sign) await this.ensureWbi(attempt > 0 && lastJson?.code === -352);
        const query = sign
          ? this.signWbi(params)
          : new URLSearchParams(
              Object.entries(cleanParams(params)).map(([key, value]) => [key, String(value)]),
            ).toString();
        const fullUrl = query ? `${url}${url.includes('?') ? '&' : '?'}${query}` : url;
        await this.waitTurn();
        const res = await this.rawFetch(fullUrl, {
          headers: { Referer: referer, Origin: origin, ...extraHeaders },
          cookie,
          timeoutMs,
          signal,
        });
        const text = await res.text();
        let json;
        try {
          json = JSON.parse(text);
        } catch {
          json = { code: -1, message: `HTTP ${res.status}: ${text.slice(0, 200)}` };
        }
        if (json.code === 0 || json.code === 12002) return json;
        lastJson = json;
        if (!RETRY_CODES.has(json.code) || attempt === retries - 1) return json;
        if (json.code === -352) await this.refreshBuvid();
        await sleep(1200 * (attempt + 1));
      } catch (error) {
        lastError = error;
        if (error?.name === 'AbortError') throw error;
        if (attempt === retries - 1) break;
        await sleep(1000 * (attempt + 1));
      }
    }
    if (lastJson) return lastJson;
    throw lastError || new Error('Bilibili 请求失败');
  }

  async getJson(path, params = {}, options = {}) {
    const json = await this.api(path, params, options);
    if (json.code !== 0 && json.code !== 12002) {
      const error = new Error(json.message || `Bilibili API error ${json.code}`);
      error.code = json.code;
      error.payload = json;
      throw error;
    }
    return json;
  }

  async fetchProfile(mid, options = {}) {
    const info = await this.api(
      '/x/space/wbi/acc/info',
      { mid },
      { sign: true, referer: `https://space.bilibili.com/${mid}`, ...options },
    );
    if (info.code !== 0) {
      const error = new Error(info.message || '无法读取用户资料');
      error.code = info.code;
      error.payload = info;
      throw error;
    }
    return info.data;
  }

  async fetchVideoList(mid, { max = 0, onProgress, signal } = {}) {
    const all = [];
    let total = 0;
    let pn = 1;
    const ps = 50;
    for (;;) {
      const json = await this.api(
        '/x/space/wbi/arc/search',
        { mid, ps, pn, order: 'pubdate', platform: 'web', web_location: 1550101, order_avoided: true },
        { sign: true, referer: `https://space.bilibili.com/${mid}/video`, signal },
      );
      if (json.code !== 0) {
        const error = new Error(json.message || '无法读取投稿列表');
        error.code = json.code;
        throw error;
      }
      const vlist = json.data?.list?.vlist || [];
      total = Number(json.data?.page?.count || total || 0);
      all.push(...vlist);
      onProgress?.(all.length, total);
      if (max > 0 && all.length >= max) break;
      if (!vlist.length || all.length >= total) break;
      pn += 1;
      if (pn > 200) break;
    }
    return { list: max > 0 ? all.slice(0, max) : all, total };
  }

  async fetchDynamics(mid, { max = 0, onProgress, signal, log } = {}) {
    const all = [];
    let offset = '';
    let total = 0;
    let pages = 0;
    for (;;) {
      // 该接口在未登录/风控边缘会间歇性返回空列表，重试同一 offset 通常可以恢复。
      let json = null;
      for (let attempt = 0; attempt < 12; attempt += 1) {
        json = await this.api(
          '/x/polymer/web-dynamic/v1/feed/space',
          {
            host_mid: mid,
            offset,
            timezone_offset: -480,
            platform: 'web',
            features: FEATURES,
            web_location: 333.1387,
          },
          {
            sign: false,
            referer: `https://space.bilibili.com/${mid}/dynamic`,
            origin: 'https://space.bilibili.com',
            extraHeaders: {
              'x-bili-device-req-json': '{"platform":"web","device":"pc"}',
              'x-bili-web-req-json': '{"spm_id":"333.1387"}',
            },
            signal,
          },
        );
        if (json.code === 0 && json.data?.items?.length) break;
        if (json.code !== 0) break;
        if (attempt < 11) await sleep(1200);
      }
      if (!json || json.code !== 0) {
        log?.(`动态列表读取失败：${json?.message || json?.code || '未知错误'}`, 'warn');
        break;
      }
      const data = json.data || {};
      const items = data.items || [];
      if (!items.length) {
        if (!all.length) log?.('动态列表多次重试后仍为空，可能该账号没有公开动态或当前 IP 被风控。', 'warn');
        break;
      }
      total = Number(data.total || total || 0);
      all.push(...items);
      onProgress?.(all.length, total);
      if (max > 0 && all.length >= max) break;
      if (!data.has_more || !data.offset) break;
      offset = data.offset;
      pages += 1;
      if (pages > 200) break;
    }
    return { items: max > 0 ? all.slice(0, max) : all, total };
  }

  async fetchCommentsLegacy({ type, oid, limit = 0, fullReplies = true, mode = 2, signal, log }) {
    if (!type || !oid) return { list: [], top: null, count: 0, fetched: 0, disabled: false, limitHit: false };
    const result = { list: [], top: null, count: 0, fetched: 0, disabled: false, limitHit: false };
    const seen = new Set();
    const typeNum = Number(type);
    const oidStr = String(oid);
    const pageSize = 20;
    let pn = 1;

    try {
      for (;;) {
        if (limit > 0 && result.fetched >= limit) {
          result.limitHit = true;
          break;
        }
        const json = await this.api(
          '/x/v2/reply',
          { type: typeNum, oid: oidStr, pn, ps: pageSize, sort: mode === 3 ? 2 : 0, nohot: 0 },
          { referer: 'https://www.bilibili.com/', signal },
        );
        if (json.code === 12002) {
          result.disabled = true;
          break;
        }
        if (json.code !== 0) {
          log?.(`评论读取失败（type=${typeNum} oid=${oidStr}）：${json.message || json.code}`, 'warn');
          break;
        }
        const data = json.data || {};
        const page = data.page || {};
        result.count = Number(page.count || data.cursor?.all_count || result.count || 0);
        if (pn === 1 && data.upper?.top) {
          const top = data.upper.top;
          result.top = normalizeComment(top, { ownerMid: this.user?.mid || null, isTop: true });
          result.fetched += 1;
          seen.add(String(top.rpid_str || top.rpid));
        }
        const replies = data.replies || [];
        if (!replies.length) break;
        for (const raw of replies) {
          if (limit > 0 && result.fetched >= limit) {
            result.limitHit = true;
            break;
          }
          const normalized = normalizeComment(raw, { ownerMid: this.user?.mid || null });
          const rpid = String(raw.rpid_str || raw.rpid);
          if (seen.has(rpid)) continue;
          seen.add(rpid);
          result.fetched += 1;
          const remaining = limit > 0 ? Math.max(0, limit - result.fetched) : 0;
          if (fullReplies && Number(raw.rcount || 0) > (raw.replies?.length || 0) && (limit === 0 || remaining > 0)) {
            normalized.replies = await this.fetchSubReplies({
              type: typeNum,
              oid: oidStr,
              root: rpid,
              existing: raw.replies || [],
              limit: remaining,
              signal,
            });
            result.fetched += normalized.replies.length;
          } else {
            normalized.replies = (raw.replies || []).map((child) =>
              normalizeComment(child, { ownerMid: this.user?.mid || null, parentRoot: rpid }),
            );
          }
          normalized.replyCount = Number(raw.rcount || normalized.replies.length || 0);
          result.list.push(normalized);
          if (limit > 0 && result.fetched >= limit) {
            result.limitHit = true;
            break;
          }
        }
        const count = Number(page.count || 0);
        if (limit > 0 && result.fetched >= limit) break;
        if (replies.length < pageSize) break;
        if (count && pn * pageSize >= count) break;
        pn += 1;
        if (pn > 500) break;
      }
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      log?.(`评论读取异常（type=${typeNum} oid=${oidStr}）：${error.message}`, 'warn');
    }
    return result;
  }

  async fetchComments(options) {
    const result = await this.fetchCommentsNew(options);
    if (result.fetched > 0 || result.disabled) return result;
    const legacy = await this.fetchCommentsLegacy(options);
    return legacy.fetched > 0 ? legacy : result.count ? result : legacy;
  }

  async fetchCommentsNew({ type, oid, limit = 0, fullReplies = true, mode = 2, signal, log }) {
    if (!type || !oid) return { list: [], top: null, count: 0, fetched: 0, disabled: false, limitHit: false };
    const result = { list: [], top: null, count: 0, fetched: 0, disabled: false, limitHit: false };
    const seen = new Set();
    const typeNum = Number(type);
    const oidStr = String(oid);
    let next = 0;
    let lastNext = null;
    let page = 0;
    try {
      for (;;) {
        if (limit > 0 && result.fetched >= limit) {
          result.limitHit = true;
          break;
        }
        const json = await this.api(
          '/x/v2/reply/main',
          { type: typeNum, oid: oidStr, mode: mode === 3 ? 3 : 2, next, ps: 20, plat: 1, web_location: 1315875 },
          { referer: 'https://www.bilibili.com/', signal },
        );
        if (json.code === 12002) {
          result.disabled = true;
          break;
        }
        if (json.code !== 0) break;
        const data = json.data || {};
        const cursor = data.cursor || {};
        result.count = Number(cursor.all_count || data.page?.count || result.count || 0);
        if (page === 0) {
          const top = data.top || data.upper?.top || null;
          if (top) {
            result.top = normalizeComment(top, { ownerMid: this.user?.mid || null, isTop: true });
            result.fetched += 1;
            seen.add(String(top.rpid_str || top.rpid));
          }
        }
        const replies = data.replies || [];
        if (!replies.length) break;
        for (const raw of replies) {
          if (limit > 0 && result.fetched >= limit) {
            result.limitHit = true;
            break;
          }
          const normalized = normalizeComment(raw, { ownerMid: this.user?.mid || null });
          const rpid = String(raw.rpid_str || raw.rpid);
          if (seen.has(rpid)) continue;
          seen.add(rpid);
          result.fetched += 1;
          const remaining = limit > 0 ? Math.max(0, limit - result.fetched) : 0;
          if (fullReplies && Number(raw.rcount || 0) > (raw.replies?.length || 0) && (limit === 0 || remaining > 0)) {
            normalized.replies = await this.fetchSubReplies({
              type: typeNum,
              oid: oidStr,
              root: rpid,
              existing: raw.replies || [],
              limit: remaining,
              signal,
            });
            result.fetched += normalized.replies.length;
          } else {
            normalized.replies = (raw.replies || []).map((child) =>
              normalizeComment(child, { ownerMid: this.user?.mid || null, parentRoot: rpid }),
            );
          }
          normalized.replyCount = Number(raw.rcount || normalized.replies.length || 0);
          result.list.push(normalized);
          if (limit > 0 && result.fetched >= limit) {
            result.limitHit = true;
            break;
          }
        }
        if (limit > 0 && result.fetched >= limit) break;
        if (cursor.is_end) break;
        if (cursor.next === undefined || cursor.next === null || String(cursor.next) === String(lastNext)) break;
        lastNext = cursor.next;
        next = cursor.next;
        page += 1;
        if (page > 500) break;
      }
    } catch (error) {
      if (error?.name === 'AbortError') throw error;
      log?.(`评论读取异常（type=${typeNum} oid=${oidStr}）：${error.message}`, 'warn');
    }
    return result;
  }

  async fetchSubReplies({ type, oid, root, existing = [], limit = 0, signal }) {
    const all = [];
    const seen = new Set();
    for (const raw of existing) {
      const rpid = String(raw.rpid_str || raw.rpid);
      if (!seen.has(rpid)) {
        seen.add(rpid);
        all.push(normalizeComment(raw, { ownerMid: this.user?.mid || null, parentRoot: root }));
      }
    }
    let pn = 1;
    for (;;) {
      if (limit > 0 && all.length >= limit) break;
      const json = await this.api(
        '/x/v2/reply/reply',
        { type, oid, root, pn, ps: 20, sort: 2 },
        { referer: 'https://www.bilibili.com/', signal },
      );
      if (json.code !== 0) break;
      const replies = json.data?.replies || [];
      if (!replies.length) break;
      for (const raw of replies) {
        if (limit > 0 && all.length >= limit) break;
        const rpid = String(raw.rpid_str || raw.rpid);
        if (seen.has(rpid)) continue;
        seen.add(rpid);
        all.push(normalizeComment(raw, { ownerMid: this.user?.mid || null, parentRoot: root }));
      }
      const count = Number(json.data?.page?.count || 0);
      if (replies.length < 20) break;
      if (count && pn * 20 >= count) break;
      pn += 1;
      if (pn > 200) break;
    }
    return all;
  }

  async fetchVideoDetail(bvid, { signal } = {}) {
    const json = await this.api(
      '/x/web-interface/view',
      { bvid },
      { referer: `https://www.bilibili.com/video/${bvid}`, signal },
    );
    if (json.code !== 0) {
      const error = new Error(json.message || '无法读取视频详情');
      error.code = json.code;
      throw error;
    }
    return json.data;
  }

  async fetchVideoTags(bvid, { signal } = {}) {
    const json = await this.api(
      '/x/tag/archive/tags',
      { bvid },
      { referer: `https://www.bilibili.com/video/${bvid}`, signal },
    );
    return json.code === 0 ? json.data || [] : [];
  }

  async fetchPlayUrl({ bvid, cid, qn = 64, fnval = 4048, signal }) {
    const json = await this.api(
      '/x/player/playurl',
      { bvid, cid, qn, fnval, fourk: 1, fnver: 0 },
      { referer: `https://www.bilibili.com/video/${bvid}`, signal },
    );
    if (json.code !== 0) {
      const error = new Error(json.message || '无法读取视频流地址');
      error.code = json.code;
      throw error;
    }
    return json.data;
  }

  async fetchVideoShot({ aid, cid, signal }) {
    const json = await this.api(
      '/x/player/videoshot',
      { aid, cid, index: 1 },
      { referer: 'https://www.bilibili.com/', signal },
    );
    return json.code === 0 ? json.data : null;
  }

  async fetchDanmaku(cid, { signal } = {}) {
    const res = await this.rawFetch(`https://comment.bilibili.com/${cid}.xml`, {
      headers: { Referer: 'https://www.bilibili.com/' },
      cookie: false,
      timeoutMs: 30000,
      signal,
    });
    if (!res.ok) throw new Error(`弹幕接口 HTTP ${res.status}`);
    const text = await res.text();
    return parseDanmakuXml(text);
  }

  async fetchArticleList(mid, { max = 0, onProgress, signal } = {}) {
    const all = [];
    let total = 0;
    let pn = 1;
    const ps = 20;
    for (;;) {
      const json = await this.api(
        '/x/space/article',
        { mid, pn, ps, sort: 'publish_time' },
        { referer: `https://space.bilibili.com/${mid}/article`, signal },
      );
      if (json.code !== 0) break;
      const articles = json.data?.articles || [];
      total = Number(json.data?.count || total || 0);
      all.push(...articles);
      onProgress?.(all.length, total);
      if (max > 0 && all.length >= max) break;
      if (!articles.length || (total && all.length >= total)) break;
      pn += 1;
      if (pn > 100) break;
    }
    return { list: max > 0 ? all.slice(0, max) : all, total };
  }

  async fetchArticleDetail(id, { signal } = {}) {
    const res = await this.rawFetch(`https://www.bilibili.com/read/cv${id}`, {
      headers: { Referer: 'https://www.bilibili.com/' },
      timeoutMs: 30000,
      signal,
    });
    const html = await res.text();
    return { blocks: extractArticleBlocks(html), htmlLength: html.length };
  }

  async fetchCollections(mid, { signal } = {}) {
    const collections = [];
    const seen = new Set();
    const json = await this.api(
      '/x/polymer/web-space/home/seasons_series',
      { mid, page_num: 1, page_size: 50 },
      { referer: `https://space.bilibili.com/${mid}`, signal },
    );
    if (json.code === 0) {
      const lists = json.data?.items_lists || {};
      for (const season of lists.seasons_list || []) {
        const meta = season.meta || {};
        const id = String(meta.season_id || '');
        if (!id || seen.has(`season:${id}`)) continue;
        seen.add(`season:${id}`);
        const archives = await this.fetchSeasonArchives(mid, id, { signal });
        collections.push({
          id,
          type: 'season',
          name: meta.name || '',
          description: meta.description || '',
          cover: meta.cover || '',
          total: Number(meta.total || archives.length),
          archives,
        });
      }
      for (const series of lists.series_list || []) {
        const meta = series.meta || {};
        const id = String(meta.series_id || '');
        if (!id || seen.has(`series:${id}`)) continue;
        seen.add(`series:${id}`);
        collections.push({
          id,
          type: 'series',
          name: meta.name || '',
          description: meta.description || '',
          cover: meta.cover || '',
          total: Number(meta.total || (series.archives || []).length),
          archives: (series.archives || []).map((item) => ({
            aid: String(item.aid || ''),
            bvid: item.bvid || '',
            title: item.title || '',
            cover: item.pic || '',
            duration: item.duration || 0,
            pubdate: item.pubdate || 0,
            stat: item.stat || {},
          })),
        });
      }
    }
    return collections;
  }

  async fetchSeasonArchives(mid, seasonId, { signal } = {}) {
    const archives = [];
    let pn = 1;
    for (;;) {
      const json = await this.api(
        '/x/polymer/web-space/seasons_archives_list',
        { mid, season_id: seasonId, page_num: pn, page_size: 30, sort_reverse: false },
        { referer: `https://space.bilibili.com/${mid}`, signal },
      );
      if (json.code !== 0) break;
      const list = json.data?.archives || [];
      archives.push(
        ...list.map((item) => ({
          aid: String(item.aid || ''),
          bvid: item.bvid || '',
          title: item.title || '',
          cover: item.pic || '',
          duration: item.duration || 0,
          pubdate: item.pubdate || 0,
          stat: item.stat || {},
        })),
      );
      const total = Number(json.data?.page?.total || 0);
      if (!list.length || (total && archives.length >= total)) break;
      pn += 1;
      if (pn > 100) break;
    }
    return archives;
  }

  async fetchRelation(mid, { signal } = {}) {
    const json = await this.api('/x/relation/stat', { vmid: mid }, { referer: `https://space.bilibili.com/${mid}`, signal });
    return json.code === 0 ? json.data : null;
  }

  async fetchUpstat(mid, { signal } = {}) {
    const json = await this.api('/x/space/upstat', { mid }, { referer: `https://space.bilibili.com/${mid}`, signal });
    return json.code === 0 ? json.data : null;
  }

  async downloadToFile(url, dest, { headers = {}, signal, onProgress, timeoutMs = 600000 } = {}) {
    const res = await this.rawFetch(url, {
      headers: { Referer: 'https://www.bilibili.com/', ...headers },
      cookie: false,
      timeoutMs,
      signal,
    });
    if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length') || 0);
    const file = await fs.open(dest, 'w');
    let received = 0;
    try {
      if (!res.body) {
        const buf = Buffer.from(await res.arrayBuffer());
        await file.write(buf);
        received = buf.length;
        onProgress?.(received, total);
        return { bytes: received, total };
      }
      for await (const chunk of res.body) {
        await file.write(chunk);
        received += chunk.length;
        onProgress?.(received, total);
      }
    } finally {
      await file.close();
    }
    return { bytes: received, total };
  }
}

export function parseDanmakuXml(xml) {
  const out = [];
  const re = /<d\s+p="([^"]+)"[^>]*>([\s\S]*?)<\/d>/gi;
  let match;
  while ((match = re.exec(xml))) {
    const parts = match[1].split(',');
    const text = decodeXml(match[2]);
    if (!text) continue;
    out.push({
      t: Number(parts[0]) || 0,
      mode: Number(parts[1]) || 1,
      size: Number(parts[2]) || 25,
      color: Number(parts[3]) || 16777215,
      ctime: Number(parts[4]) || 0,
      pool: Number(parts[5]) || 0,
      uid: parts[6] || '',
      text,
    });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

function decodeXml(text = '') {
  return String(text)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)));
}

export function normalizeComment(raw, { ownerMid = null, isTop = false, parentRoot = null } = {}) {
  const member = raw.member || {};
  const content = raw.content || {};
  const emote = {};
  for (const [key, value] of Object.entries(content.emote || {})) {
    emote[key] = value?.url || '';
  }
  const pictures = (content.pictures || []).map((pic) => pic?.img_src || pic?.url || '').filter(Boolean);
  const childReplies = (raw.replies || []).map((child) =>
    normalizeComment(child, { ownerMid, parentRoot: String(raw.rpid_str || raw.rpid) }),
  );
  return {
    rpid: String(raw.rpid_str || raw.rpid || ''),
    parent: String(raw.parent_str || raw.parent || ''),
    root: String(raw.root_str || raw.root || ''),
    mid: String(raw.mid_str || raw.mid || member.mid || ''),
    name: member.uname || '',
    avatar: member.avatar || '',
    level: member.level_info?.current_level ?? 0,
    isUp: ownerMid != null && String(raw.mid || member.mid) === String(ownerMid),
    isVip: Number(member.vip?.vipStatus ?? member.vip?.vip_status ?? 0) === 1,
    isTop: Boolean(isTop),
    time: Number(raw.ctime || 0),
    content: content.message || '',
    emotes: emote,
    pictures,
    like: Number(raw.like || 0),
    replyCount: Number(raw.rcount || 0),
    replies: childReplies,
    parentRoot,
    location: raw.reply_control?.location || '',
  };
}

export function extractArticleBlocks(html) {
  const blocks = [];
  const startMatch = /<div class="opus-module-content[^"]*">/i.exec(html);
  if (!startMatch) return blocks;
  const start = startMatch.index + startMatch[0].length;
  const endCandidates = [
    html.indexOf('<div class="opus-module-copyright', start),
    html.indexOf('<div class="opus-module-bottom', start),
  ].filter((n) => n > start);
  const end = endCandidates.length ? Math.min(...endCandidates) : html.length;
  const content = html.slice(start, end);
  const tokenRe = /<(p|h[1-6]|blockquote|li|figcaption)[^>]*>([\s\S]*?)<\/\1>|<img[^>]+src="([^"]+)"[^>]*>/gi;
  let match;
  let lastIndex = 0;
  while ((match = tokenRe.exec(content))) {
    const gap = content.slice(lastIndex, match.index);
    if (gap.trim()) {
      const text = stripTags(gap);
      if (text.trim()) blocks.push({ type: 'text', text: text.trim() });
    }
    if (match[1]) {
      const inner = match[2] || '';
      const images = [...inner.matchAll(/<img[^>]+src="([^"]+)"[^>]*>/gi)].map((m) => m[1]);
      const text = stripTags(inner);
      if (text.trim()) blocks.push({ type: 'text', text: text.trim() });
      for (const image of images) blocks.push({ type: 'image', url: image });
    } else if (match[3]) {
      blocks.push({ type: 'image', url: match[3] });
    }
    lastIndex = tokenRe.lastIndex;
  }
  const tail = content.slice(lastIndex);
  if (tail.trim()) {
    const text = stripTags(tail);
    if (text.trim()) blocks.push({ type: 'text', text: text.trim() });
  }
  return blocks;
}

function stripTags(html) {
  return String(html)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(parseInt(num, 10)))
    .replace(/\n{3,}/g, '\n\n');
}

export function describeApiError(json) {
  if (!json) return '未知错误';
  const code = json.code;
  if (code === -101) return '账号未登录';
  if (code === -352) return '触发 B 站风控校验';
  if (code === -403) return '访问权限不足';
  if (code === -404) return '内容不存在';
  if (code === -412) return '请求被拦截（频率过高）';
  if (code === 12002) return '评论区已关闭';
  return `${json.message || '请求失败'} (${code})`;
}
