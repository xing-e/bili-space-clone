import puppeteer from 'puppeteer-core';

const TARGET_MID = '3546834857363876';
const browser = await puppeteer.launch({
  executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  headless: 'new',
  args: ['--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1440,1100'],
  userDataDir: 'D:/呃啊DSH/bili-space-clone/.chrome-resume-profile',
});
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 1100 });
const errors = [];
page.on('pageerror', (err) => errors.push(err.message));
page.on('dialog', (dialog) => dialog.accept());
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const existing = await (await fetch('http://127.0.0.1:43110/api/jobs')).json();
const activeSameUid = (existing.jobs || []).find((job) => job.mid === TARGET_MID && ['running', 'queued'].includes(job.status));
if (activeSameUid) {
  console.log('SKIP_RESUME', JSON.stringify({ reason: 'target UID already has an active job', jobId: activeSameUid.id, status: activeSameUid.status }));
  await browser.close();
  process.exit(0);
}

await page.goto('http://127.0.0.1:43110/', { waitUntil: 'networkidle2' });
await sleep(500);
await page.evaluate(() => {
  document.querySelector('#opt-comment-mode').value = 'none';
  document.querySelector('#opt-cache-videos').checked = false;
  document.querySelector('#opt-max-videos').value = '1';
  document.querySelector('#opt-max-dynamics').value = '1';
});
await page.click('[data-action="resume-snapshot"]');
await sleep(1500);
const afterStart = await (await fetch('http://127.0.0.1:43110/api/jobs')).json();
const job = (afterStart.jobs || []).filter((item) => item.mid === TARGET_MID && item.resume).sort((a, b) => b.startedAt - a.startedAt)[0];
if (!job) {
  console.log('NO_JOB_STARTED', JSON.stringify(errors));
  await browser.close();
  process.exit(1);
}
const selector = `.job-card[data-job-id="${job.id}"]`;
const running = await page.evaluate((sel) => {
  const card = document.querySelector(sel);
  return {
    progressVisible: !document.querySelector('#progress-panel')?.classList.contains('hidden'),
    title: card?.querySelector('.job-card-title')?.textContent,
    liveVisible: Boolean(card?.querySelector('.progress-live')),
    liveLink: card?.querySelector('.progress-live a')?.getAttribute('href'),
    liveText: card?.querySelector('.progress-live')?.textContent,
  };
}, selector);
console.log('RUNNING', JSON.stringify(running, null, 2));
let liveBanner = null;
if (running.liveLink) {
  const livePage = await browser.newPage();
  await livePage.goto('http://127.0.0.1:43110' + running.liveLink, { waitUntil: 'load' });
  await sleep(400);
  liveBanner = await livePage.evaluate(() => document.querySelector('.live-banner')?.textContent || null);
  await livePage.close();
}
console.log('LIVE_BANNER', liveBanner);
for (let i = 0; i < 60; i += 1) {
  await sleep(1000);
  const done = await page.evaluate((sel) => document.querySelector(sel)?.querySelector('.pill')?.textContent, selector);
  if (done && !['运行中', '排队中'].includes(done)) break;
}
const final = await page.evaluate((sel) => {
  const card = document.querySelector(sel);
  return {
    title: card?.querySelector('.job-card-title')?.textContent,
    status: card?.querySelector('.pill')?.textContent,
    result: card?.querySelector('.progress-result')?.textContent?.replace(/\s+/g, ' ').trim(),
    liveVisible: Boolean(card?.querySelector('.progress-live')),
  };
}, selector);
console.log('FINAL', JSON.stringify(final, null, 2));
console.log('ERRORS', JSON.stringify(errors));
await browser.close();
