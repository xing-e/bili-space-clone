import { formatDuration, normalizeUrl, toNumber } from './util.js';

const TYPE_LABELS = {
  DYNAMIC_TYPE_DRAW: '图文',
  DYNAMIC_TYPE_WORD: '动态',
  DYNAMIC_TYPE_AV: '视频',
  DYNAMIC_TYPE_FORWARD: '转发',
  DYNAMIC_TYPE_ARTICLE: '专栏',
  DYNAMIC_TYPE_OPUS: '图文',
  DYNAMIC_TYPE_LIVE_RCMD: '直播',
  DYNAMIC_TYPE_MEDIALIST: '收藏夹',
  DYNAMIC_TYPE_UGC_SEASON: '合集',
  DYNAMIC_TYPE_PGC: '番剧',
  DYNAMIC_TYPE_COMMON_SQUARE: '动态',
  DYNAMIC_TYPE_COURSES_SEASON: '课程',
  DYNAMIC_TYPE_COURSES_BATCH: '课程',
};

export async function normalizeProfile({ info, relation, upstat, assets, liveRoom }) {
  const face = await assets.localize(info.face);
  const banner = await assets.localize(info.top_photo || info.cover || '');
  let live = null;
  if (info.live_room?.roomid) {
    const room = info.live_room;
    live = {
      roomid: String(room.roomid),
      title: liveRoom?.room_info?.title || room.title || '',
      cover: await assets.localize(liveRoom?.room_info?.cover || room.cover || ''),
      liveStatus: Number(liveRoom?.room_info?.live_status ?? room.liveStatus ?? 0),
      url: room.url || `https://live.bilibili.com/${room.roomid}`,
      watched: liveRoom?.room_info?.watched_show?.num || room.watched_show?.num || 0,
    };
  }
  const tags = (info.tags || [])
    .map((tag) => (typeof tag === 'string' ? tag : tag?.tag_name || tag?.name || ''))
    .filter(Boolean);
  return {
    mid: String(info.mid),
    name: info.name || '',
    sex: info.sex || '',
    face,
    banner,
    sign: info.sign || '',
    level: Number(info.level || 0),
    birthday: info.birthday || '',
    school: info.school?.name || '',
    profession: info.profession?.name
      ? `${info.profession.name}${info.profession.department ? ' · ' + info.profession.department : ''}${info.profession.title ? ' · ' + info.profession.title : ''}`
      : '',
    official: {
      type: Number(info.official?.type ?? -1),
      title: info.official?.title || '',
      desc: info.official?.desc || '',
      role: info.official?.role || 0,
    },
    vip: {
      status: Number(info.vip?.status || 0),
      type: Number(info.vip?.type || 0),
      label: info.vip?.label?.text || '',
      nicknameColor: info.vip?.nickname_color || '',
    },
    isSeniorMember: Number(info.is_senior_member || 0) === 1,
    isFollowed: Boolean(info.is_followed),
    notice: info.sys_notice?.content
      ? {
          content: info.sys_notice.content,
          url: info.sys_notice.url || '',
          type: Number(info.sys_notice.notice_type || 0),
        }
      : null,
    tags,
    liveRoom: live,
    stats: {
      following: toNumber(relation?.following),
      follower: toNumber(relation?.follower),
      likes: toNumber(upstat?.likes),
      views: toNumber(upstat?.archive?.view),
      videos: 0,
      dynamics: 0,
      articles: 0,
      comments: 0,
    },
    spaceUrl: `https://space.bilibili.com/${info.mid}`,
    fetchedAt: new Date().toISOString(),
  };
}

export async function normalizeRichNodes(nodes, assets) {
  const list = Array.isArray(nodes) ? nodes : [];
  return Promise.all(
    list.map(async (node) => {
      const emojiUrl = node?.emoji?.icon_url || node?.icon_url || '';
      const emoji = emojiUrl ? await assets.localize(emojiUrl) : '';
      return {
        type: node?.type || 'RICH_TEXT_NODE_TYPE_TEXT',
        text: node?.text || node?.orig_text || '',
        origText: node?.orig_text || '',
        emoji: emoji ? { text: node?.emoji?.text || node?.text || '', icon: emoji } : null,
        jumpUrl: node?.jump_url || '',
        rid: node?.rid || '',
      };
    }),
  );
}

export async function localizeComment(comment, ctx) {
  const { assets, ownerMid } = ctx;
  const [avatar, emotes, pictures, replies] = await Promise.all([
    assets.localize(comment.avatar),
    (async () => {
      const out = {};
      const entries = Object.entries(comment.emotes || {});
      const values = await Promise.all(entries.map(([, url]) => assets.localize(url)));
      entries.forEach(([key], index) => {
        out[key] = values[index];
      });
      return out;
    })(),
    Promise.all((comment.pictures || []).map((url) => assets.localize(url))),
    Promise.all((comment.replies || []).map((child) => localizeComment(child, { ...ctx, ownerMid }))),
  ]);
  return {
    ...comment,
    avatar,
    emotes,
    pictures,
    isUp: ownerMid != null && String(comment.mid) === String(ownerMid),
    replies,
  };
}

export async function normalizeComments(payload, ctx) {
  if (!payload) {
    return { top: null, list: [], count: 0, fetched: 0, disabled: false, limitHit: false };
  }
  const topRaw = payload.top && (payload.top.rpid || payload.top.rpid_str) ? payload.top : null;
  const listRaw = (payload.list || []).filter((item) => item && (item.rpid || item.rpid_str));
  const [top, list] = await Promise.all([
    topRaw ? localizeComment(topRaw, ctx) : null,
    Promise.all(listRaw.map((item) => localizeComment(item, ctx))),
  ]);
  return {
    top,
    list,
    count: Number(payload.count || 0),
    fetched: Number(payload.fetched || list.length + (top ? 1 : 0)),
    disabled: Boolean(payload.disabled),
    limitHit: Boolean(payload.limitHit),
  };
}

export function pruneEmptyComments(comments) {
  if (!comments) return comments;
  const clean = (comment) => {
    if (!comment) return null;
    if (!(comment.rpid || comment.name || comment.content)) return null;
    if (Array.isArray(comment.replies)) comment.replies = comment.replies.map(clean).filter(Boolean);
    return comment;
  };
  comments.top = clean(comments.top);
  comments.list = (comments.list || []).map(clean).filter(Boolean);
  return comments;
}

export function countComments(payload) {
  if (!payload) return 0;
  let count = payload.top && (payload.top.rpid || payload.top.rpid_str) ? 1 : 0;
  for (const item of payload.list || []) {
    if (!item || (!item.rpid && !item.rpid_str)) continue;
    count += 1 + (item.replies?.length || 0);
  }
  return count;
}

async function normalizeDynamicAuthor(author, assets) {
  if (!author) return null;
  return {
    mid: String(author.mid_str || author.mid || ''),
    name: author.name || '',
    face: await assets.localize(author.face || ''),
    vip: author.vip?.label?.text || '',
    official: author.official_verify?.desc || '',
    following: author.following ?? null,
  };
}

async function normalizeDynamicImages(images, assets) {
  return Promise.all(
    (images || []).map(async (image) => ({
      url: await assets.localize(image?.url || image?.src || ''),
      width: toNumber(image?.width),
      height: toNumber(image?.height),
      liveUrl: image?.live_url || '',
    })),
  );
}

async function normalizeArchiveCard(archive, assets) {
  if (!archive) return null;
  return {
    bvid: archive.bvid || '',
    aid: String(archive.aid || ''),
    title: archive.title || '',
    desc: archive.desc || '',
    cover: await assets.localize(archive.cover || archive.pic || ''),
    durationText: archive.duration_text || formatDuration(archive.duration),
    stat: {
      play: archive.stat?.play || '0',
      danmaku: archive.stat?.danmaku || '0',
    },
    badge: archive.badge?.text || '',
    jumpUrl: archive.jump_url ? `https:${archive.jump_url}` : `https://www.bilibili.com/video/${archive.bvid}`,
  };
}

async function normalizeLiveCard(live, assets) {
  if (!live) return null;
  return {
    title: live.title || live.room_title || '',
    cover: await assets.localize(live.cover || live.room_cover || ''),
    roomid: String(live.roomid || live.room_id || ''),
    jumpUrl: live.jump_url ? `https:${live.jump_url}` : '',
    liveStatus: Number(live.live_status ?? live.liveStatus ?? 0),
  };
}

export async function normalizeDynamicItem(raw, ctx, depth = 0) {
  if (!raw) return null;
  const { assets } = ctx;
  const modules = raw.modules || {};
  const authorRaw = modules.module_author || {};
  const dynamic = modules.module_dynamic || {};
  const major = dynamic.major || {};
  const opus = major.opus || null;
  const desc = dynamic.desc || null;
  const type = raw.type || '';
  const author = await normalizeDynamicAuthor(authorRaw, assets);
  const isArticleType = type === 'DYNAMIC_TYPE_ARTICLE' || Number(raw.basic?.comment_type) === 12;
  const isVideoType = type === 'DYNAMIC_TYPE_AV';
  const imagesRaw = opus?.pics || major.draw?.items || [];
  const [images, richNodes, videoCard, liveCard] = await Promise.all([
    normalizeDynamicImages(imagesRaw, assets),
    normalizeRichNodes(desc?.rich_text_nodes || opus?.summary?.rich_text_nodes || [], assets),
    normalizeArchiveCard(major.archive, assets),
    normalizeLiveCard(major.live || major.live_rcmd, assets),
  ]);
  let articleCard = null;
  if (isArticleType) {
    const coverUrl = opus?.pics?.[0]?.url || major.article?.covers?.[0] || '';
    articleCard = {
      id: String(raw.basic?.comment_id_str || raw.basic?.rid_str || ''),
      title: opus?.title || major.article?.title || '',
      desc: opus?.summary?.text || major.article?.desc || '',
      cover: await assets.localize(coverUrl),
      jumpUrl: opus?.jump_url ? `https:${opus.jump_url}` : '',
    };
  }
  const topic = dynamic.topic
    ? {
        id: String(dynamic.topic.id || ''),
        name: dynamic.topic.name || '',
        jumpUrl: dynamic.topic.jump_url || '',
      }
    : null;
  let orig = null;
  if (raw.orig && depth < 2) {
    orig = await normalizeDynamicItem(raw.orig, ctx, depth + 1);
  }
  const stat = modules.module_stat || {};
  const text = desc?.text || opus?.summary?.text || (isVideoType ? '' : '');
  const title = opus?.title || '';
  const commentType = Number(raw.basic?.comment_type || 0);
  const commentOid = String(raw.basic?.comment_id_str || '');
  return {
    id: String(raw.id_str || ''),
    type,
    typeLabel: TYPE_LABELS[type] || '动态',
    author,
    pubTs: toNumber(authorRaw.pub_ts),
    pubText: authorRaw.pub_time || '',
    pubAction: authorRaw.pub_action || '',
    location: authorRaw.pub_location_text || '',
    title,
    text,
    richNodes,
    images,
    videoCard,
    articleCard,
    liveCard,
    topic,
    orig,
    stats: {
      like: toNumber(stat.like?.count),
      comment: toNumber(stat.comment?.count),
      forward: toNumber(stat.forward?.count),
    },
    commentType,
    commentOid,
    commentCount: toNumber(stat.comment?.count),
    commentDisabled: Boolean(stat.comment?.forbidden || stat.comment?.disabled),
    isPinned: modules.module_tag?.text === '置顶',
    isOnlyFans: Boolean(raw.basic?.is_only_fans),
    jumpUrl: opus?.jump_url
      ? `https:${opus.jump_url}`
      : major.archive?.jump_url
        ? `https:${major.archive.jump_url}`
        : `https://www.bilibili.com/opus/${raw.id_str}`,
    visible: raw.visible !== false,
    rawType: type,
  };
}

export async function normalizeVideo({ listItem, detail, tags, pagesMedia, comments, assets, qualityLabel }) {
  const cover = await assets.localize(detail.pic || listItem?.pic || '');
  const ownerFace = await assets.localize(detail.owner?.face || '');
  const pageList = (detail.pages && detail.pages.length
    ? detail.pages
    : [
        {
          cid: detail.cid,
          page: 1,
          part: detail.title,
          duration: detail.duration,
          dimension: detail.dimension,
        },
      ]
  ).map((page) => {
    const media = (pagesMedia || []).find((item) => String(item.cid) === String(page.cid)) || null;
    return {
      page: toNumber(page.page, 1),
      cid: String(page.cid),
      part: page.part || detail.title || '',
      duration: toNumber(page.duration),
      dimension: page.dimension || null,
      media,
    };
  });
  return {
    source: listItem ? 'upload' : 'dynamic',
    isCharging: Boolean(detail.is_upower_exclusive || detail.is_upower_exclusive_with_qa),
    aid: String(detail.aid || listItem?.aid || ''),
    bvid: detail.bvid || listItem?.bvid || '',
    title: detail.title || listItem?.title || '',
    desc: detail.desc || listItem?.description || '',
    cover,
    duration: toNumber(detail.duration || listItem?.length),
    pubdate: toNumber(detail.pubdate || listItem?.created),
    ctime: toNumber(detail.ctime || listItem?.created),
    tname: detail.tname || '',
    copyright: Number(detail.copyright || 0),
    dynamic: detail.dynamic || '',
    owner: {
      mid: String(detail.owner?.mid_str || detail.owner?.mid || listItem?.mid_str || listItem?.mid || ''),
      name: detail.owner?.name || listItem?.author || '',
      face: ownerFace,
    },
    stat: {
      view: toNumber(detail.stat?.view ?? listItem?.play),
      danmaku: toNumber(detail.stat?.danmaku ?? listItem?.video_review),
      reply: toNumber(detail.stat?.reply ?? listItem?.comment),
      favorite: toNumber(detail.stat?.favorite),
      coin: toNumber(detail.stat?.coin),
      share: toNumber(detail.stat?.share),
      like: toNumber(detail.stat?.like),
    },
    tags: (tags || [])
      .map((tag) => (typeof tag === 'string' ? tag : tag?.tag_name || tag?.name || ''))
      .filter(Boolean),
    pages: pageList,
    commentType: 1,
    commentOid: String(detail.aid || listItem?.aid || ''),
    commentCount: toNumber(detail.stat?.reply ?? listItem?.comment),
    comments,
    qualityLabel: qualityLabel || '',
    fetchedAt: new Date().toISOString(),
  };
}

export async function normalizeArticle({ listItem, detail, comments, assets }) {
  const cover = await assets.localize(listItem?.banner_url || listItem?.image_urls?.[0] || '');
  const authorFace = await assets.localize(listItem?.author?.face || '');
  const blocks = [];
  for (const block of detail?.blocks || []) {
    if (block.type === 'image') {
      blocks.push({ type: 'image', url: await assets.localize(block.url) });
    } else if (block.type === 'text' && block.text) {
      blocks.push({ type: 'text', text: block.text });
    }
  }
  if (!blocks.length && listItem?.summary) {
    blocks.push({ type: 'text', text: listItem.summary });
  }
  const stats = listItem?.stats || {};
  return {
    id: String(listItem?.id || ''),
    title: listItem?.title || '',
    summary: listItem?.summary || '',
    cover,
    author: {
      mid: String(listItem?.author?.mid_str || listItem?.author?.mid || ''),
      name: listItem?.author?.name || '',
      face: authorFace,
    },
    publishTime: toNumber(listItem?.publish_time || listItem?.ctime),
    stats: {
      view: toNumber(stats.view),
      like: toNumber(stats.like),
      reply: toNumber(stats.reply),
      favorite: toNumber(stats.favorite),
      coin: toNumber(stats.coin),
      share: toNumber(stats.share),
    },
    blocks,
    commentType: 12,
    commentOid: String(listItem?.id || ''),
    commentCount: toNumber(stats.reply),
    comments,
    words: toNumber(listItem?.words),
    fetchedAt: new Date().toISOString(),
  };
}

export async function normalizeCollections(collections, assets) {
  return Promise.all(
    (collections || []).map(async (collection) => ({
      id: collection.id,
      type: collection.type,
      name: collection.name,
      description: collection.description,
      cover: await assets.localize(collection.cover),
      total: toNumber(collection.total),
      archives: await Promise.all(
        (collection.archives || []).map(async (archive) => ({
          aid: String(archive.aid || ''),
          bvid: archive.bvid || '',
          title: archive.title || '',
          cover: await assets.localize(archive.cover || archive.pic || ''),
          duration: toNumber(archive.duration),
          pubdate: toNumber(archive.pubdate),
          stat: archive.stat || {},
        })),
      ),
    })),
  );
}

export function recomputeProfileStats(profile, videos, dynamics, articles) {
  const stats = profile.stats;
  stats.videos = videos.length;
  stats.dynamics = dynamics.length;
  stats.articles = articles.length;
  if (!stats.views) stats.views = videos.reduce((sum, video) => sum + (video.stat?.view || 0), 0);
  if (!stats.likes) stats.likes = videos.reduce((sum, video) => sum + (video.stat?.like || 0), 0);
  stats.comments =
    videos.reduce((sum, video) => sum + (video.stat?.reply || 0), 0) +
    dynamics.reduce((sum, dynamic) => sum + (dynamic.stats?.comment || 0), 0) +
    articles.reduce((sum, article) => sum + (article.stats?.reply || 0), 0);
  return stats;
}

export function mergeDynamicContent(feed, detail) {
  if (!detail) return feed;
  if (!feed) return detail;
  const feedStats = feed.stats || {};
  const detailStats = detail.stats || {};
  return {
    ...feed,
    text: feed.text || detail.text || '',
    richNodes: feed.richNodes?.length ? feed.richNodes : detail.richNodes || [],
    title: feed.title || detail.title || '',
    images: feed.images?.length ? feed.images : detail.images || [],
    videoCard: feed.videoCard || detail.videoCard || null,
    articleCard: feed.articleCard || detail.articleCard || null,
    liveCard: feed.liveCard || detail.liveCard || null,
    orig: feed.orig || detail.orig || null,
    stats: {
      like: Math.max(Number(feedStats.like || 0), Number(detailStats.like || 0)),
      comment: Math.max(Number(feedStats.comment || 0), Number(detailStats.comment || 0)),
      forward: Math.max(Number(feedStats.forward || 0), Number(detailStats.forward || 0)),
    },
    commentCount: Math.max(Number(feed.commentCount || 0), Number(detail.commentCount || 0)),
    commentDisabled: Boolean(feed.commentDisabled || detail.commentDisabled),
    isOnlyFans: Boolean(feed.isOnlyFans || detail.isOnlyFans),
  };
}
