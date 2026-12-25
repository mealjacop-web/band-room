// 방마다 링크 미리보기(카카오톡·문자 등) 만들기: GitHub Actions 가 30분마다 돌린다.
// 실제 사이트 복도를 열어 문짝을 찍고, 1200×630 카드(문 + 방 이름)와 r/<방 id>/index.html(og 태그 → 방으로 이동)을 만든다.
// SITE=https://band.veromero.kr/ OUT=_site PW=<playwright index.mjs> node og.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const { chromium } = await import(process.env.PW || 'playwright');
const SITE = (process.env.SITE || 'https://band.veromero.kr/').replace(/\/?$/, '/');
const OUT = process.env.OUT || '_site';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 2, serviceWorkers: 'block' });
const p = await ctx.newPage();
await p.addInitScript(() => { try { sessionStorage.setItem('jamiro-welcome-later', '1'); } catch (e) { /* */ } });
await p.goto(SITE + '#shelf', { waitUntil: 'domcontentloaded' });
await p.waitForSelector('.hd-unit[data-room] .hd-jamb', { timeout: 45000 });
await p.waitForTimeout(4000); // 판 커버 사진
await p.evaluate(() => document.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }));
const rooms = await p.$$eval('.hd-unit[data-room]', (us) => us.map((u) => {
  const a = u.querySelector('.hd-jamb'), lab = (a && a.getAttribute('aria-label')) || '';
  const i = lab.indexOf(' 문 열기');
  return { id: u.dataset.room, no: (u.querySelector('.hd-lamp span') || {}).textContent || '', name: i > 0 ? lab.slice(0, i) : lab, rest: i > 0 ? lab.slice(i + 6).replace(/^[.\s]+/, '') : '', locked: u.classList.contains('locked') };
}));
const card = await (await b.newContext({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 })).newPage();
let n = 0;
for (const r of rooms) {
  if (!/^[\w-]{1,40}$/.test(r.id)) continue;
  try {
    const el = await p.$('.hd-unit[data-room="' + r.id + '"] .hd-jamb');
    await el.scrollIntoViewIfNeeded(); await p.waitForTimeout(500);
    const door = (await el.screenshot({ type: 'png' })).toString('base64');
    const sub = r.locked ? '멤버 전용 방이에요' : r.rest.split(', ')[0];
    await card.setContent('<!doctype html><html lang="ko"><head><meta charset="utf-8">' +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Black+Han+Sans&family=IBM+Plex+Mono:wght@500&display=swap">' +
      '<link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/pretendard@1.3.9/dist/web/static/pretendard.min.css">' +
      '<style>*{margin:0;box-sizing:border-box}body{width:1200px;height:630px;background:#F2EADF;font-family:Pretendard,sans-serif;color:#1A1714;display:flex;align-items:center;gap:56px;padding:0 70px;overflow:hidden;position:relative}' +
      'body:after{content:"";position:absolute;left:0;right:0;bottom:0;height:120px;background:#C9A27A;border-top:10px solid #8A5A3A;z-index:-1}' +
      '.d{height:560px;flex:none;filter:drop-shadow(0 18px 30px rgba(0,0,0,.28))}.d img{height:100%;display:block}' +
      '.t{min-width:0;padding-bottom:40px}.no{font:500 26px "IBM Plex Mono",monospace;background:#1A1714;color:#F2EADF;display:inline-block;padding:6px 16px;border-radius:8px;margin-bottom:22px}' +
      'h1{font:400 ' + ([...r.name].length > 8 ? 70 : 92) + 'px/1.08 "Black Han Sans",sans-serif;word-break:keep-all;margin-bottom:22px}' +
      'p{font-size:30px;font-weight:600;color:#5a4d42;line-height:1.4;word-break:keep-all}.brand{position:absolute;right:56px;bottom:34px;font:500 24px "IBM Plex Mono",monospace;color:#1A1714}' +
      '.brand b{color:#E4512B}</style></head><body><div class="d"><img src="data:image/png;base64,' + door + '"></div>' +
      '<div class="t"><span class="no">' + esc(r.no || '') + '</span><h1>' + esc(r.name) + '</h1><p>' + esc(sub) + '</p></div>' +
      '<div class="brand"><b>VERO MERO</b> · 합주 관리 시스템</div></body></html>', { waitUntil: 'networkidle' });
    await card.evaluate(() => document.fonts.ready);
    const png = await card.screenshot({ type: 'png' });
    const h = createHash('sha1').update(png).digest('hex').slice(0, 10);
    const dir = OUT + '/r/' + r.id; mkdirSync(dir, { recursive: true });
    writeFileSync(dir + '/og-' + h + '.png', png);
    const url = SITE + 'r/' + r.id + '/', title = r.name + ' · VERO MERO 합주실';
    const desc = r.locked ? r.name + ' · 멤버 전용 방이에요. 비밀번호를 아는 멤버만 들어와요' : r.name + ' · ' + sub + '. 여기서 참석 여부랑 곡을 정해요';
    writeFileSync(dir + '/index.html', '<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
      '<title>' + esc(title) + '</title><meta name="description" content="' + esc(desc) + '"><meta name="robots" content="noindex,noai,noimageai">' +
      '<meta property="og:type" content="website"><meta property="og:locale" content="ko_KR"><meta property="og:site_name" content="VERO MERO">' +
      '<meta property="og:title" content="' + esc(title) + '"><meta property="og:description" content="' + esc(desc) + '">' +
      '<meta property="og:image" content="' + url + 'og-' + h + '.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">' +
      '<meta property="og:url" content="' + url + '"><meta name="twitter:card" content="summary_large_image">' +
      '<link rel="icon" href="../../assets/favicon-32.png"><meta http-equiv="refresh" content="0;url=../../#room-' + r.id + '">' +
      '<script>location.replace("../../#room-' + r.id + '"+(location.hash?"/"+location.hash.slice(1):""))</script></head>' +
      '<body style="font-family:sans-serif;background:#F2EADF"><p style="padding:24px"><a href="../../#room-' + r.id + '">' + esc(r.name) + ' 방으로 가기</a></p></body></html>');
    n++;
  } catch (e) { console.error('skip', r.id, e.message); }
}
console.log('og pages:', n, '/', rooms.length);
await b.close();
