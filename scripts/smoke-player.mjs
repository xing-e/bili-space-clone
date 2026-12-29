import puppeteer from 'puppeteer-core';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-player-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (msg) => { if (msg.type() === 'error') errors.push('console: ' + msg.text()); });
page.on('pageerror', (err) => errors.push('pageerror: ' + err.message));
await page.goto('http://127.0.0.1:43110/mirror/3546834857363876/', { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 400));
await page.click('[data-tab="videos"]');
await new Promise((r) => setTimeout(r, 300));
await page.click('.video-card');
await new Promise((r) => setTimeout(r, 800));
const before = await page.evaluate(() => {
  const v = document.querySelector('#bili-video');
  return {
    title: document.querySelector('.video-info-title')?.textContent,
    hasVideo: Boolean(v),
    src: v?.getAttribute('src'),
    poster: v?.getAttribute('poster'),
    duration: v?.duration,
    readyState: v?.readyState,
    videoWidth: v?.videoWidth,
    videoHeight: v?.videoHeight,
    danmakuLayer: Boolean(document.querySelector('#danmaku-layer')),
    toggle: Boolean(document.querySelector('[data-danmaku-toggle]')),
    comments: document.querySelectorAll('.comment').length,
    modalWidth: document.querySelector('.modal')?.getBoundingClientRect().width,
    playerWidth: document.querySelector('.player-wrap')?.getBoundingClientRect().width,
  };
});
console.log('BEFORE', JSON.stringify(before, null, 2));
if (before.hasVideo) {
  await page.evaluate(() => { const v = document.querySelector('#bili-video'); v.muted = true; return v.play(); });
  await new Promise((r) => setTimeout(r, 2500));
  const after = await page.evaluate(() => {
    const v = document.querySelector('#bili-video');
    return { paused: v.paused, currentTime: v.currentTime, readyState: v.readyState, networkState: v.networkState, error: v.error?.message };
  });
  console.log('AFTER_PLAY', JSON.stringify(after, null, 2));
  await page.screenshot({ path: 'shot-player.png' });
}
// local comment
await page.type('.comment-form textarea', '本地测试评论');
await page.click('.comment-form button[type="submit"]');
await new Promise((r) => setTimeout(r, 300));
const afterComment = await page.evaluate(() => ({
  localComments: document.querySelectorAll('[data-local-comment]').length,
  localText: document.querySelector('[data-local-comment] .comment-text')?.textContent,
  stillHasVideo: Boolean(document.querySelector('#bili-video')),
}));
console.log('COMMENT', JSON.stringify(afterComment, null, 2));
console.log('ERRORS', JSON.stringify(errors, null, 2));
await browser.close();
