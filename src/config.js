import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..');
export const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
export const VIEWER_DIR = path.join(ROOT_DIR, 'viewer');
export const DATA_DIR = path.join(ROOT_DIR, 'data');
export const MIRRORS_DIR = path.join(DATA_DIR, 'mirrors');
export const BUILDS_DIR = path.join(DATA_DIR, 'builds');
export const SESSION_FILE = path.join(DATA_DIR, 'session.json');

export const PORT = Number(process.env.PORT || 43110);
export const HOST = process.env.HOST || '127.0.0.1';

export const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const API_HEADERS = {
  'User-Agent': UA,
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
};

export const QUALITY_LABELS = {
  16: '360P',
  32: '480P',
  64: '720P',
  80: '1080P',
  112: '1080P+',
  116: '1080P60',
  120: '4K',
  125: 'HDR',
  126: '杜比视界',
  127: '最高',
};

export const FEATURES =
  'itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote,forwardListHidden,decorationCard,commentsNewVersion,onlyfansAssetsV2,ugcDelete,onlyfansQaCard';
