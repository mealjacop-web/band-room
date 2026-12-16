import { createApi, errorText, PARTS, PART_NAME, ROOM_COLORS, ytSearch } from './api.js';

/* ===================================================================
 *  자미로콰이방 합주예약 — "LP 선반"
 *
 *  #shelf                     합주방 선반 (방마다 LP 한 장)
 *  #room-<id>                 방 안: 앞면(다음 합주) → 크레이트(곡) → 내 트랙 → 카톡 → 번개 → 지난 발매 → 건의 → 방장 책상
 *  #room-<id>/<섹션>          그 섹션으로 (crate, mine, kakao, flash, past, notes, desk)
 *  #room-<id>/song-<곡 id>    곡 판을 뒤집은 B면 (파트 트랙리스트)
 * =================================================================== */

const api = createApi(window.BAND_API_URL);
const LIVE = api.mode === 'live';
const REFRESH_MS = 45000;
const STATUS_LABEL = { go: '갈게요', no: '못 가요', maybe: '고민 중' };
const SECTIONS = ['front', 'crate', 'mine', 'kakao', 'flash', 'past', 'notes', 'desk'];
const PAPER = '#F2EADF', INK = '#1A1714';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* 기기에 남기는 것: 닉네임, 첫 안내 봤는지, 내가 보낸 '방장만 보기' 건의 */
const PREF_KEY = 'jamiro-prefs-v1';
const prefs = (() => {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { p = {}; }
  return { nick: '', seenGuide: false, mySugg: [], ...p };
})();
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* 무시 */ } };

const st = {
  view: 'boot',      // 'shelf' | 'room'
  room: null,        // 지금 방 데이터
  loaded: false,
  err: null,
  stale: false,
  inflight: 0,
  rooms: null,       // 선반 (방 목록)
  roomsErr: null,
  song: '',          // B면으로 연 곡 id
  claim: '',         // B면에서 이름 적는 중인 파트
  confirmDrop: '',   // B면에서 취소 묻는 중인 파트
  ev: '',            // 크레이트에 보이는 합주 id
  stamp: null,       // { id, t } 확정 도장 연출
  q: '',
  lastSugg: null,
  pastOpen: {},
  kakaoOpen: false,
  adminKey: (() => { try { return sessionStorage.getItem('jamiro-admin') || ''; } catch (e) { return ''; } })(),
  adminSugg: null,
};

/* =================================================================== 체험 모드 전용: 예시 곡 · 번개 투표 열기
 * 실제 데이터에는 절대 들어가지 않아요. 이 브라우저 안에서만, 화면에만 겹쳐 보여요. */

const EX_KEY = 'jamiro-demo-examples';
const FLASH_KEY = 'jamiro-demo-flash';
const readLS = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) || d; } catch (e) { return d; } };
const writeLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 무시 */ } };
const ex = readLS(EX_KEY, { on: false, slots: {} });
if (!ex.slots) ex.slots = {};
const saveEx = () => writeLS(EX_KEY, ex);
const exOn = () => !LIVE && !!ex.on;
const EX_SONGS = [
  { id: 'ex-1', title: 'Virtual Insanity', artist: 'Jamiroquai', by: '민지', need: ['V', 'G1', 'B', 'D', 'K'], base: { V: '민지', G1: '도윤', B: '하람', D: '서진' } },
  { id: 'ex-2', title: 'Canned Heat', artist: 'Jamiroquai', by: '하람', need: ['V', 'G1', 'G2', 'B', 'D', 'K'], base: { V: '유나', G1: '도윤', G2: '지호', B: '하람', D: '서진', K: '민지' }, yieldP: 'G2' },
  { id: 'ex-3', title: '좋은 밤 좋은 꿈', artist: '너드커넥션', by: '서진', need: ['V', 'G1', 'B', 'D'], base: { B: '하람', D: '서진' } },
];
function exSongs(evId) {
  return EX_SONGS.map((x, i) => {
    const slots = {};
    Object.entries(x.base).forEach(([p, n]) => { slots[p] = { name: n, transferable: p === x.yieldP, mine: false }; });
    Object.entries(ex.slots[x.id] || {}).forEach(([p, s]) => { if (!slots[p] && x.need.includes(p)) slots[p] = { name: s.name, transferable: !!s.transferable, mine: true }; });
    return { id: x.id, eventId: evId, title: x.title, artist: x.artist, link: ytSearch(x.artist + ' ' + x.title), by: x.by, need: x.need.slice(), createdAt: '2000-01-0' + (i + 1), mine: false, slots, ex: true };
  });
}
const flashOverride = () => (LIVE ? null : (readLS(FLASH_KEY, {})[api.currentRoom] || null));

/* =================================================================== 날짜·말 */

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const pd = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d || 1); };
const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const todayIso = () => iso(today());
const isPast = (s) => s < todayIso();
const daysTo = (s) => Math.round((pd(s) - today()) / 864e5);
const dday = (s) => { const n = daysTo(s); return n > 0 ? 'D-' + n : n === 0 ? 'D-DAY' : 'D+' + -n; };
const md = (s) => { const d = pd(s); return (d.getMonth() + 1) + '.' + d.getDate(); };
const mdW = (s) => { const d = pd(s); return (d.getMonth() + 1) + '월 ' + d.getDate() + '일'; };
const mdK = (s) => { const d = pd(s); return mdW(s) + ' (' + WD[d.getDay()] + ')'; };
const ymd = (s) => { const d = pd(s); return d.getFullYear() + '.' + (d.getMonth() + 1) + '.' + d.getDate(); };
const monthsBetween = (a, b) => {
  const out = []; let d = pd(a + '-01'); const end = pd(b + '-01');
  while (d <= end && out.length < 24) { out.push(iso(d).slice(0, 7)); d = new Date(d.getFullYear(), d.getMonth() + 1, 1); }
  return out;
};
const satsOf = (ym) => {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1, out = [];
  for (let d = 1; d <= new Date(y, m + 1, 0).getDate(); d++) { const x = new Date(y, m, d); if (x.getDay() === 6) out.push(iso(x)); }
  return out;
};
const pad = (n, w) => String(n).padStart(w, '0');

/* 조사: 받침 유무로 을/를, 이/가, 은/는, 으로/로, 이에요/예요 */
function jong(w) {
  w = String(w).replace(/\s*\([^)]*\)\s*$/, '').replace(/[\s)\]}"'.,!?·]+$/, '').trim();
  if (!w) return 0;
  const c = w.charCodeAt(w.length - 1);
  if (c >= 0xac00 && c <= 0xd7a3) return (c - 0xac00) % 28;
  const ch = w.slice(-1).toLowerCase();
  if (/[0-9]/.test(ch)) return { 0: 21, 1: 8, 3: 16, 6: 1, 7: 8, 8: 8 }[ch] || 0;
  if (/[a-z]/.test(ch)) {
    if (/ng$/i.test(w)) return 21;
    if (ch === 'l') return 8;
    if (ch === 'm') return 16;
    if (ch === 'n') return 4;
    if (/[bkpt]/.test(ch)) return 1;
  }
  return 0;
}
function josa(w, pair) {
  const j = jong(w), [a, b] = pair.split('/');
  if (pair === '으로/로') return w + (j === 0 || j === 8 ? '로' : '으로');
  return w + (j ? a : b);
}

/* =================================================================== 방 데이터 읽기 */

const R = () => st.room;
const info = () => api.info || (st.rooms || []).find((r) => r.id === api.currentRoom) || { id: api.currentRoom, name: api.currentRoom, color: 'orange', colorHex: ROOM_COLORS.orange, order: 1 };
const roomHex = (r) => (r && (r.colorHex || ROOM_COLORS[r.color])) || ROOM_COLORS.orange;
const catNo = (r) => 'VM-' + pad((r && r.order) || 1, 3);
const goal = () => (R() && R().settings && +R().settings.goal) || 6;
const flashMonths = (e) => (e.voteFrom ? monthsBetween(e.voteFrom, e.voteTo || e.voteFrom) : []);
const flashOpen = (e) => e.kind === 'flash' && flashMonths(e).length > 0;
function events() {
  if (!R()) return [];
  const o = flashOverride();
  return R().events.map((e) => (o && e.kind === 'flash' && !e.voteFrom ? { ...e, voteFrom: o.from, voteTo: o.to, status: '희망일 투표 중' } : e));
}
const evById = (id) => events().find((e) => e.id === id);
const regular = () => events().filter((e) => e.kind !== 'flash' && e.date).sort((a, b) => (a.date < b.date ? -1 : 1));
const nextEvent = () => regular().find((e) => !isPast(e.date)) || null;
const pendingEvent = () => events().find((e) => e.kind !== 'flash' && !e.date) || null;
const currentEvent = () => nextEvent() || pendingEvent();
const flashEvent = () => events().find((e) => e.kind === 'flash') || null;

function songsAll() {
  if (!R()) return [];
  const cur = currentEvent();
  return exOn() && cur ? exSongs(cur.id).concat(R().songs) : R().songs;
}
const songsOf = (ev) => songsAll().filter((s) => s.eventId === ev).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
const songById = (id) => songsAll().find((s) => s.id === id);
const filled = (s) => s.need.filter((p) => s.slots[p]).length;
const left = (s) => s.need.length - filled(s);
const songState = (s) => (left(s) === 0 ? 'ok' : left(s) === 1 ? 'one' : 'wait');
const stateLabel = (s) => (left(s) === 0 ? '확정' : left(s) === 1 ? '한 자리 남음' : left(s) + '자리 남음');
const songNo = (s) => songsOf(s.eventId).findIndex((x) => x.id === s.id) + 1;
const confirmedOf = (ev) => songsOf(ev).filter((s) => left(s) === 0);
const isMySlot = (sl) => !!sl && (sl.mine || (!!prefs.nick && sl.name === prefs.nick));
const myParts = (s) => s.need.filter((p) => isMySlot(s.slots[p]));

function rsvpOf(date) {
  const c = { go: [], no: [], maybe: [] }; let me = null;
  (R() ? R().attendance : []).forEach((a) => { if (a.date !== date) return; if (c[a.status]) c[a.status].push(a.name); if (a.mine) me = a; });
  return { c, me };
}
const goCount = (date) => rsvpOf(date).c.go.length;
const votesOf = (date) => (R() ? R().votes.filter((v) => v.date === date) : []);

/* =================================================================== 판 그림: 이름과 색으로 만드는 타이포 커버
 * 그러데이션 없이 평평한 색면·글자·선만. 같은 이름이면 늘 같은 커버. */

function hashStr(s) {
  let h = 2166136261;
  for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); }
  return h >>> 0;
}
const TONES = {
  orange: { c: '#E4512B', k: INK, p: '#F4ECE0' },
  mustard: { c: '#D9A43A', k: INK, p: '#F4ECE0' },
  mint: { c: '#74BFA6', k: INK, p: '#F4ECE0' },
  lavender: { c: '#8E7CC3', k: INK, p: '#F4ECE0' },
};
const SONG_TONES = ['orange', 'mustard', 'mint'];
const LAYOUTS = ['band', 'glyph', 'sun', 'stack', 'split', 'rings'];

function chunks(title) {
  const words = String(title).trim().split(/\s+/).filter(Boolean);
  if (words.length > 1) return words.slice(0, 4);
  const w = words[0] || '';
  if (w.length <= 4) return [w];
  const n = Math.ceil(w.length / 2);
  return [w.slice(0, n), w.slice(n)];
}
const lenClass = (t) => { const n = [...String(t)].length; return n <= 6 ? 'l-s' : n <= 14 ? 'l-m' : n <= 24 ? 'l-l' : 'l-xl'; };

/** 정사각 커버 하나. o = { seed, title, sub, cat, tone, layout } */
function cover(o) {
  const h = hashStr(o.seed);
  const layout = o.layout || LAYOUTS[h % LAYOUTS.length];
  const t = TONES[o.tone] || TONES.orange;
  const style = '--c:' + t.c + ';--k:' + t.k + ';--p:' + t.p + ';--x:' + (4 + (h >> 9) % 30) + 'cqw';
  const title = esc(o.title), sub = esc(o.sub || ''), cat = '<span class="cv-cat">' + esc(o.cat || '') + '</span>';
  const txt = '<span class="cv-txt"><span class="cv-t ' + lenClass(o.title) + '">' + title + '</span><span class="cv-s">' + sub + '</span></span>';
  let in_ = '';
  switch (layout) {
    case 'band':
      in_ = '<span class="cv-txt"><span class="cv-t ' + lenClass(o.title) + '">' + title + '</span></span><span class="cv-band"><span class="cv-s">' + sub + '</span></span>' + cat;
      break;
    case 'glyph':
      in_ = '<span class="cv-g">' + esc([...String(o.title).trim()][0] || '?') + '</span>' + txt + cat;
      break;
    case 'sun':
      in_ = '<span class="cv-sun"></span>' + txt + cat;
      break;
    case 'stack': {
      const cs = chunks(o.title);
      const wid = (w) => [...w].reduce((a, ch) => a + (/[\u3131-\uD7A3]/.test(ch) ? 1 : 0.64), 0);
      const fs = Math.min(19, 84 / Math.max(2, ...cs.map(wid)));
      in_ = '<span class="cv-stk" style="font-size:' + fs.toFixed(1) + 'cqw">' + cs.map((w) => '<span>' + esc(w) + '</span>').join('') + '</span><span class="cv-rule"></span><span class="cv-txt"><span class="cv-s">' + sub + '</span></span>' + cat;
      break;
    }
    case 'split':
      in_ = '<span class="cv-l"></span>' + txt + cat;
      break;
    default: // rings
      in_ = '<svg class="cv-rings" viewBox="0 0 100 100" preserveAspectRatio="none">' + [8, 15, 22, 29, 36, 43, 50, 57, 64].map((r) => '<circle cx="72" cy="28" r="' + r + '"/>').join('') + '</svg>' + txt + cat;
  }
  return '<span class="cv cv-' + layout + '" style="' + style + '" aria-hidden="true">' + in_ + '</span>';
}

/** 검은 판. label = 라벨 색, ring = 라벨 둘레 글자 */
function disc(label, ring, id) {
  const grooves = [47, 44, 41, 38, 35, 32, 29, 26, 23].map((r) => '<circle cx="50" cy="50" r="' + r + '"/>').join('');
  const pid = 'dp' + (id || Math.random().toString(36).slice(2, 7));
  return '<svg class="disc" viewBox="0 0 100 100" aria-hidden="true">' +
    '<circle cx="50" cy="50" r="49.5" class="d-body"/><g class="d-gr">' + grooves + '</g>' +
    '<path class="d-sheen" d="M22 20 A42 42 0 0 1 50 9"/><path class="d-sheen" d="M78 80 A42 42 0 0 1 50 91"/>' +
    '<circle cx="50" cy="50" r="17" fill="' + label + '"/>' +
    (ring ? '<path id="' + pid + '" d="M50 37 a13 13 0 1 1 -0.01 0" fill="none"/><text class="d-ring"><textPath href="#' + pid + '">' + esc(ring) + '</textPath></text>' : '') +
    '<circle cx="50" cy="50" r="1.8" class="d-hole"/></svg>';
}

const roomCover = (r) => cover({ seed: 'room:' + r.id, title: r.name, sub: r.subtitle || '합주예약 시스템', cat: catNo(r), tone: r.color });
const songCover = (s) => cover({ seed: 'song:' + s.title + '|' + s.artist, title: s.title, sub: s.artist, cat: catNo(info()) + '-' + pad(songNo(s) || 0, 2), tone: SONG_TONES[hashStr(s.title + s.artist) % 3] });

/* =================================================================== 토스트·시트 */

let toastTimer;
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast on' + (kind === 'error' ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 3200);
}

let lastFocus = null;
function openSheet(html, mount) {
  lastFocus = document.activeElement;
  const sh = $('#sheet');
  sh.innerHTML = html;
  $('#scrim').hidden = false;
  document.body.classList.add('locked');
  const f = sh.querySelector('[autofocus]') || sh.querySelector('input,textarea,select,button');
  if (f) f.focus({ preventScroll: true });
  if (mount) mount(sh);
}
function closeSheet() {
  if ($('#scrim').hidden) return;
  $('#scrim').hidden = true;
  $('#sheet').innerHTML = '';
  if ($('#bsWrap').hidden) document.body.classList.remove('locked');
  if (lastFocus && document.body.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}
const sheetOpen = () => !$('#scrim').hidden;
const sheetHead = (title, sub) => '<div class="sh-head"><h2 id="sheetTitle">' + esc(title) + '</h2><button type="button" class="textbtn" data-act="close">닫기</button></div>' + (sub ? '<p class="sh-sub">' + sub + '</p>' : '');

$('#scrim').addEventListener('click', (e) => { if (e.target.id === 'scrim') closeSheet(); });
$('#bsWrap').addEventListener('click', (e) => { if (e.target.id === 'bsWrap') closeSong(); });
function trapTab(e, box) {
  const f = $$('button,input,select,textarea,a[href]', box).filter((x) => !x.disabled && x.offsetParent !== null);
  if (!f.length) return;
  if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
  else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
}
document.addEventListener('keydown', (e) => {
  if (sheetOpen()) {
    if (e.key === 'Escape') closeSheet();
    else if (e.key === 'Tab') trapTab(e, $('#sheet'));
    return;
  }
  if (!$('#bsWrap').hidden) {
    if (e.key === 'Escape') { if (st.claim || st.confirmDrop) { st.claim = ''; st.confirmDrop = ''; renderSong(); } else closeSong(); }
    else if (e.key === 'Tab') trapTab(e, $('#bside'));
  }
});

function copyText(text, what) {
  const fallback = () => openSheet(sheetHead('직접 복사해 주세요', '자동 복사가 막혀 있어요. 아래 글을 길게 눌러 복사하세요.') + '<textarea class="copybox" readonly>' + esc(text) + '</textarea>', (sh) => { const ta = sh.querySelector('textarea'); ta.focus(); ta.select(); });
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast(josa(what, '을/를') + ' 복사했어요. 카톡에 붙여 주세요'), fallback);
    else fallback();
  } catch (e) { fallback(); }
}

/* =================================================================== 쓰기: 낙관적 반영 → 서버 → 실패하면 되돌림 */

async function act(action, payload, optimistic, opts = {}) {
  if (!st.room) return false;
  const roomId = api.currentRoom;
  const snap = st.room;
  const next = clone(st.room);
  try { optimistic && optimistic(next); } catch (e) { /* 낙관 반영 실패는 무시 */ }
  st.room = next;
  renderRoomAll();
  st.inflight++;
  spin(true);
  try {
    const body = { ...payload };
    if (opts.admin && st.adminKey) body.adminKey = st.adminKey;
    const res = await api.send(action, body);
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return true; }
    if (res && res.room) setRoom(res.room, true);
    if (opts.ok) opts.ok(res);
    return true;
  } catch (e) {
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return false; }
    if (e.code === 'no_room') { toast(errorText(e), 'error'); goShelf(); return false; }
    st.room = snap;
    renderRoomAll();
    toast(errorText(e), 'error');
    if (e.code === 'bad_key') adminOff();
    if (['taken', 'not_found', 'name_taken', 'not_owner'].includes(e.code)) setTimeout(() => refresh(), 50);
    return false;
  } finally {
    st.inflight--;
    spin(false);
  }
}

/* =================================================================== 불러오기 */

const CACHE_KEY = 'jamiro-room-cache';
const cacheKey = () => CACHE_KEY + ':' + api.currentRoom;
const stableKey = (room) => JSON.stringify({ ...room, updatedAt: 0 });

function setRoom(room, fromWrite) {
  const changed = !st.room || stableKey(room) !== stableKey(st.room);
  st.room = room;
  st.loaded = true;
  if (LIVE) { try { localStorage.setItem(cacheKey(), JSON.stringify(room)); } catch (e) { /* 무시 */ } }
  if (changed || !fromWrite) renderRoomAll();
}

let busy = 0;
function spin(on) {
  busy = Math.max(0, busy + (on ? 1 : -1));
  document.body.classList.toggle('spinning', busy > 0);
}

let loading = false;
async function refresh(manual) {
  if (st.view === 'shelf') { if (manual) loadRooms(); return; }
  if (st.view !== 'room' || loading || st.inflight > 0) return;
  loading = true;
  spin(true);
  const roomId = api.currentRoom;
  try {
    const room = await api.load();
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return; }
    st.err = null; st.stale = false;
    setRoom(room);
    renderNet();
    if (manual) toast('최신 상태로 불러왔어요');
  } catch (e) {
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return; }
    if (e.code === 'no_room') { toast(errorText(e), 'error'); goShelf(); return; }
    st.err = e;
    if (!st.room && LIVE) {
      try { const c = JSON.parse(localStorage.getItem(cacheKey())); if (c && c.songs) { st.room = c; st.stale = true; } } catch (x) { /* 무시 */ }
    } else if (st.room) st.stale = true;
    st.loaded = true;
    renderRoomAll();
    if (manual) toast(errorText(e), 'error');
  } finally {
    loading = false;
    spin(false);
  }
}

async function loadRooms() {
  st.roomsErr = null;
  spin(true);
  try { st.rooms = await api.listRooms(); } catch (e) { st.roomsErr = e; }
  spin(false);
  if (st.view === 'shelf') renderShelf();
}

/* =================================================================== 길 찾기 (hash) */

function parseHash() {
  let h = location.hash.slice(1);
  try { h = decodeURIComponent(h); } catch (e) { /* 그대로 */ }
  if (h === 'shelf') return { view: 'shelf' };
  const m = /^room-([a-z0-9][a-z0-9-]*?)(?:\/(.*))?$/.exec(h);
  if (m) {
    const sub = m[2] || '';
    if (sub.startsWith('song-')) return { view: 'room', room: m[1], song: sub.slice(5) };
    return { view: 'room', room: m[1], sec: SECTIONS.includes(sub) ? sub : '' };
  }
  return { view: '' };
}
const roomHash = (id, sub) => '#room-' + (id || api.currentRoom) + (sub ? '/' + sub : '');

function route() {
  const r = parseHash();
  if (!r.view) {
    // 처음이면 선반, 전에 고른 방이 있으면 그 방
    location.replace(api.currentRoom ? roomHash(api.currentRoom) : '#shelf');
    return;
  }
  if (r.view === 'shelf') {
    closeSong(true);
    if (st.view !== 'shelf') { st.view = 'shelf'; st.rooms = st.rooms || null; renderChrome(); renderShelf(); window.scrollTo(0, 0); requestAnimationFrame(() => window.scrollTo(0, 0)); loadRooms(); }
    return;
  }
  const entering = st.view !== 'room' || api.currentRoom !== r.room;
  if (entering) enterRoom(r.room);
  if (r.song) openSong(r.song);
  else {
    closeSong(true);
    if (r.sec) { st.pendingSec = r.sec; if (st.room) requestAnimationFrame(flushSec); }
    else if (entering) window.scrollTo(0, 0);
  }
}

function enterRoom(id) {
  const changed = api.currentRoom !== id;
  api.currentRoom = id;
  st.view = 'room';
  if (changed || !st.room) {
    st.room = null; st.loaded = false; st.err = null; st.stale = false;
    st.adminSugg = null; st.ev = ''; st.q = ''; st.pastOpen = {};
  }
  renderChrome();
  if (st.room) renderRoomAll(); else skeleton();
  refresh();
}

function flushSec() {
  const sec = st.pendingSec;
  if (!sec || !st.room || !document.getElementById(sec)) return;
  st.pendingSec = '';
  scrollToSec(sec);
}

function goShelf() { location.hash = '#shelf'; }

function scrollToSec(sec) {
  const el = document.getElementById(sec);
  if (!el) return;
  el.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' });
  const h = el.querySelector('h2,h1');
  if (h) { h.setAttribute('tabindex', '-1'); h.focus({ preventScroll: true }); }
}

/* =================================================================== 머리·상태줄·조작부 */

function nickChip() {
  return '<button class="nick" type="button" data-act="nick" aria-label="' + (prefs.nick ? '닉네임 ' + esc(prefs.nick) + ', 바꾸기' : '닉네임 정하기') + '">' +
    (prefs.nick ? '<span class="nick-dot" aria-hidden="true"></span><b>' + esc(prefs.nick) + '</b>' : '닉네임 정하기') + '</button>';
}

function renderChrome() {
  document.body.dataset.view = st.view;
  $('#v-shelf').hidden = st.view !== 'shelf';
  $('#room').hidden = st.view !== 'room';
  $('#deck').hidden = st.view !== 'room';
  const bar = $('#bar');
  if (st.view === 'shelf') {
    bar.innerHTML = '<div class="wrap bar-in"><a class="brand" href="#shelf" aria-label="VERO MERO 합주예약 시스템">' +
      '<img class="logo vm logo-light" src="assets/veromero.png" width="1600" height="199" alt="VERO MERO"><img class="logo vm logo-dark" src="assets/veromero-dark.png" width="1600" height="199" alt="" aria-hidden="true"></a>' +
      nickChip() + '</div>';
  } else {
    const r = info();
    bar.innerHTML = '<div class="wrap bar-in"><a class="back back-icon" href="#shelf" aria-label="선반으로"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></a>' +
      '<a class="brand" href="#shelf" aria-label="VERO MERO 선반으로">' +
      '<img class="logo vm logo-light" src="assets/veromero.png" width="1600" height="199" alt="VERO MERO"><img class="logo vm logo-dark" src="assets/veromero-dark.png" width="1600" height="199" alt="" aria-hidden="true"></a>' +
      nickChip() + '</div>';
    $('.pl-label').style.background = roomHex(r);
  }
  const ml = $('#modeline');
  if (!LIVE) { ml.hidden = false; ml.innerHTML = '<span>체험 모드</span> 입력은 이 기기에만 저장돼요'; }
  renderNet();
}

function renderNet() {
  const n = $('#netbar');
  if (st.view === 'room' && st.err && st.room) {
    n.hidden = false;
    n.innerHTML = '<span>' + (st.err.code === 'offline' ? '인터넷 연결이 끊겼어요.' : '서버와 연결이 불안정해요.') + ' 마지막으로 불러온 내용이에요.</span><button type="button" class="textbtn" data-act="retry">다시 불러오기</button>';
  } else { n.hidden = true; n.innerHTML = ''; }
}

/* =================================================================== 선반 */

function hype(r) {
  const when = r.next ? (r.next.date ? '<b class="num">' + md(r.next.date) + '</b> ' + WD[pd(r.next.date).getDay()] : '<b>날짜 정하는 중</b>') : '<b>쉬는 중</b>';
  return '<span class="hype"><span class="hy-k">다음 합주</span><span class="hy-d">' + when + '</span>' +
    '<span class="hy-s">곡 <b class="num">' + (r.songs || 0) + '</b> · 확정 <b class="num">' + (r.confirmed || 0) + '</b>' + (r.next && r.next.date ? ' · 갈게요 <b class="num">' + (r.going || 0) + '</b>' : '') + '</span></span>';
}

function renderShelf() {
  const v = $('#v-shelf');
  let h = '<div class="wrap shelf-head"><p class="kicker">베로메로네 레코드 선반</p>' +
    '<h1 id="h-shelf">오늘은 어느 판을<br>꺼내 볼까요?</h1>' +
    '<p class="lede">합주방마다 판이 한 장씩 꽂혀 있어요. 판을 꺼내면 다음 합주와 곡 크레이트가 열려요.</p></div>';
  h += '<div class="wrap">';
  if (st.roomsErr) {
    h += '<div class="quiet-box err"><p class="hand">앗, 선반을 못 불러왔어요</p><p>' + esc(errorText(st.roomsErr)) + '</p><button class="btn solid" type="button" data-act="rooms-retry">다시 불러오기</button></div>';
  } else if (!st.rooms) {
    h += '<ul class="shelf" aria-busy="true" aria-label="선반 불러오는 중">' + '<li class="shelf-i sk-i"><span class="lp"><span class="lp-disc">' + disc('#CFC3B2') + '</span><span class="lp-sleeve sk-sleeve"></span></span><span class="sk" style="width:60%"></span></li>'.repeat(2) + '</ul>';
  } else if (!st.rooms.length) {
    h += '<div class="quiet-box"><p class="hand">아직 꽂힌 판이 없어요</p><p>방장이 첫 합주방을 만들면 여기 판이 꽂혀요.</p></div><ul class="shelf">' + addRoomLi() + '</ul>';
  } else {
    h += '<ul class="shelf">' + st.rooms.map((r, i) => {
      const last = r.id === api.currentRoom;
      return '<li class="shelf-i" style="--i:' + i + '"><a class="lp" href="' + roomHash(r.id) + '" aria-label="' + esc(r.name + ' 판 꺼내기. ' + (r.next ? (r.next.date ? '다음 합주 ' + mdK(r.next.date) : '날짜 정하는 중') : '') + ', 곡 ' + (r.songs || 0) + ', 확정 ' + (r.confirmed || 0) + (r.next && r.next.date ? ', 갈게요 ' + (r.going || 0) : '')) + '">' +
        '<span class="lp-disc">' + disc(roomHex(r), r.name + ' · ' + catNo(r) + ' · ', 'r' + i) + '</span>' +
        '<span class="lp-sleeve">' + roomCover(r) + hype(r) + '</span></a>' +
        '<p class="lp-cap"><span class="lp-name">' + esc(r.name) + '</span>' + (last ? '<span class="lp-last">지난번에 꺼낸 판</span>' : '<span class="lp-sub">' + esc(r.subtitle || '') + '</span>') + '</p></li>';
    }).join('') + addRoomLi() + '</ul>';
  }
  h += '</div>';
  h += signoff();
  v.innerHTML = h;
}

function addRoomLi() {
  return '<li class="shelf-i shelf-add"><button type="button" class="add-room" data-act="add-room"><span class="ar-sleeve" aria-hidden="true"><i></i></span><span class="ar-t"><b>새 방 판 꽂기</b><span>방장만 · 이름과 색을 정하면 선반에 꽂혀요</span></span></button></li>';
}

function addRoomSheet() {
  openSheet(sheetHead('새 방 판 꽂기', '합주방을 하나 더 만들어요. 판 커버는 이름과 색으로 자동으로 찍혀요.') +
    '<form id="roomAddF" novalidate>' +
    '<div class="field"><label for="raN">방 이름</label><input id="raN" maxlength="20" required placeholder="예: 뮤즈방" autofocus></div>' +
    '<div class="field"><label for="raS">한 줄 소개</label><input id="raS" maxlength="30" placeholder="합주예약 시스템"></div>' +
    '<fieldset class="swatches"><legend>판 색</legend>' + Object.keys(ROOM_COLORS).map((c, i) => '<label><input type="radio" name="raC" value="' + c + '"' + (i === 0 ? ' checked' : '') + '><span style="--sw:' + ROOM_COLORS[c] + '">' + { orange: '오렌지', mustard: '머스터드', mint: '민트', lavender: '라벤더' }[c] + '</span></label>').join('') + '</fieldset>' +
    (LIVE ? '<div class="field"><label for="raK">방장 비밀번호</label><input id="raK" type="password" autocomplete="current-password"></div>' : '<p class="hint">체험 모드라 이 기기 선반에만 꽂혀요.</p>') +
    '<div class="btnrow"><button class="btn solid wide" type="submit">선반에 꽂기</button></div></form>', (sh) => {
    sh.querySelector('#roomAddF').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('#raN').value.trim();
      if (!name) { toast('방 이름을 적어 주세요', 'error'); return; }
      const btn = sh.querySelector('button[type=submit]');
      btn.disabled = true;
      try {
        const res = await api.send('addRoom', { key: LIVE ? $('#raK').value : '', name, subtitle: $('#raS').value.trim(), color: (sh.querySelector('input[name=raC]:checked') || {}).value || 'orange' });
        st.rooms = res.rooms || st.rooms;
        closeSheet();
        if (st.view === 'shelf') renderShelf(); else location.hash = '#shelf';
        toast(josa(name, '을/를') + ' 선반에 꽂았어요');
      } catch (err) {
        btn.disabled = false;
        toast(errorText(err), 'error');
      }
    });
  });
}

/* =================================================================== 방: 앞면 (다음 합주 = 신보) */

function rsvpHtml(date, compact) {
  const { c, me } = rsvpOf(date);
  const btn = (k) => '<button type="button" class="rv rv-' + k + '" data-act="rsvp" data-date="' + date + '" data-v="' + k + '" aria-pressed="' + (!!me && me.status === k) + '"><span>' + STATUS_LABEL[k] + '</span><b class="num">' + c[k].length + '</b></button>';
  let h = '<div class="rsvp' + (compact ? ' compact' : '') + '" role="group" aria-label="' + esc(mdK(date)) + ' 참석 응답">' + btn('go') + btn('no') + btn('maybe') + '</div>';
  if (compact) return h;
  const who = [];
  if (c.go.length) who.push('<span><em>갈게요</em> ' + esc(c.go.join(', ')) + '</span>');
  if (c.maybe.length) who.push('<span><em>고민 중</em> ' + esc(c.maybe.join(', ')) + '</span>');
  if (c.no.length) who.push('<span><em>못 가요</em> ' + esc(c.no.join(', ')) + '</span>');
  h += '<p class="rsvp-who">' + (who.length ? who.join('') : '<span class="sub">아직 응답이 없어요. 첫 응답을 남겨 주세요.</span>') +
    (me ? '<button type="button" class="textbtn" data-act="rsvp" data-date="' + date + '" data-v="">내 응답 지우기</button>' : '') + '</p>';
  return h;
}

function noticeFor(e) {
  const n = (R() && R().notices) || {};
  const keys = [todayIso().slice(0, 7)];
  if (e && e.date) keys.unshift(e.date.slice(0, 7));
  for (const k of keys) if (n[k]) return { month: k, text: n[k] };
  return null;
}

function releaseHtml() {
  const r = info(), e = currentEvent();
  let h = '<section class="release" id="front" aria-labelledby="h-release">';
  h += '<div class="rl-art"><span class="rl-disc">' + disc(roomHex(r), r.name + ' · ' + catNo(r) + ' · ', 'front') + '</span><span class="rl-sleeve">' + roomCover(r) + '</span></div>';
  h += '<p class="kicker">' + (e && e.name && e.name !== '다음 합주' ? esc(e.name) : '다음 합주') + '</p>';
  if (!e) {
    h += '<h1 id="h-release" class="rl-date tbd"><span class="num">?.??</span><span class="rl-wd">날짜를 정하는 중이에요</span></h1>';
    h += '<p class="rl-meta">합주가 정해지면 여기에 큰 날짜가 찍혀요.</p></section>';
    return h;
  }
  if (e.date) {
    const d = pd(e.date), n = daysTo(e.date);
    h += '<h1 id="h-release" class="rl-date" aria-label="' + esc(e.name + ' ' + d.getFullYear() + '년 ' + mdK(e.date)) + '"><span class="num rl-big">' + (d.getMonth() + 1) + '.' + d.getDate() + '</span><span class="rl-wd">' + WD[d.getDay()] + '요일<small class="num">' + d.getFullYear() + '</small></span></h1>';
    h += '<p class="dday' + (n <= 7 ? ' soon' : '') + (n < 0 ? ' past' : '') + '">' + (n > 0 ? '<b class="num">' + n + '</b>일 남았어요' : n === 0 ? '오늘이에요, 이따 만나요' : '지난 합주예요') + '</p>';
  } else {
    h += '<h1 id="h-release" class="rl-date tbd"><span class="num rl-big">?.??</span><span class="rl-wd">날짜를<br>정하는 중</span></h1>';
  }
  h += '<dl class="rl-meta"><div><dt>장소</dt><dd>' + esc(e.place || '미정') + '</dd></div><div><dt>시간</dt><dd>' + esc(e.time || '미정') + '</dd></div>' + (e.status ? '<div><dt>상태</dt><dd>' + esc(e.status) + '</dd></div>' : '') + '</dl>';
  if (e.date && !isPast(e.date)) {
    h += '<div class="rl-rsvp"><p class="q">이 날 올 수 있어요?' + (prefs.nick ? '' : '<span>누르면 닉네임부터 물어봐요</span>') + '</p>' + rsvpHtml(e.date) + '</div>';
  } else {
    h += '<p class="rl-wait">날짜가 정해지면 여기서 <b>갈게요 · 못 가요 · 고민 중</b>을 누를 수 있어요. 그 전에 하고 싶은 곡부터 크레이트에 넣어 두세요.</p>';
  }
  const nt = noticeFor(e);
  if (nt) h += '<blockquote class="liner"><p class="liner-k">' + +nt.month.slice(5) + '월 공지</p><p>' + esc(nt.text) + '</p></blockquote>';
  h += '</section>';
  return h;
}

function guideHtml() {
  if (prefs.seenGuide) return '';
  return '<aside class="insert" aria-labelledby="h-guide"><p class="kicker">처음 오셨나요?</p><h2 id="h-guide">이렇게 써요</h2><ol>' +
    '<li><b>앞면</b>에서 다음 합주에 갈 수 있는지 눌러요.</li>' +
    '<li><b>크레이트</b>에서 곡 판을 눌러 뒤집으면 파트 트랙리스트가 나와요. 빈자리에 내 이름을 적어요.</li>' +
    '<li>필요한 파트가 다 차면 판에 민트 라벨이 찍혀요. 확정곡이에요.</li>' +
    '<li>하고 싶은 곡이 없으면 <b>새 판 넣기</b>로 올려요.</li></ol>' +
    '<div class="btnrow"><button class="btn solid" type="button" data-act="guide-ok">알겠어요</button><button class="btn" type="button" data-act="guide-copy">카톡 공지용 복사</button></div></aside>';
}

/* =================================================================== 방: 크레이트 (곡) */

function crateEvent() {
  const cur = currentEvent();
  if (st.ev && evById(st.ev)) return evById(st.ev);
  return cur || events()[0] || null;
}

function crateHtml() {
  const e = crateEvent();
  const cur = currentEvent();
  const list = e ? songsOf(e.id) : [];
  const ok = e ? confirmedOf(e.id).length : 0, G = goal();
  let h = '<section class="sec crate-sec" id="crate" aria-labelledby="h-crate">';
  h += '<div class="sec-h"><p class="kicker">곡 크레이트</p>' + (!LIVE ? '<label class="extoggle"><input type="checkbox" data-act="ex-toggle"' + (ex.on ? ' checked' : '') + '><span class="sw" aria-hidden="true"></span><span>예시 곡 보기</span></label>' : '') + '<h2 id="h-crate">' + (e && cur && e.id !== cur.id ? esc(e.name) + '에 담을 곡' : '이번 판에 담을 곡') + '</h2></div>';
  // 다른 합주에도 곡이 있으면 합주 고르기
  const evs = events().filter((x) => x.id === (cur && cur.id) || songsOf(x.id).length);
  if (evs.length > 1) {
    h += '<div class="evpick" role="group" aria-label="어느 합주 크레이트">' + evs.map((x) => '<button type="button" class="chip" data-act="crate-ev" data-ev="' + esc(x.id) + '" aria-pressed="' + (e && x.id === e.id) + '">' + esc(x.name) + (x.date ? ' <span class="num">' + md(x.date) + '</span>' : '') + '</button>').join('') + '</div>';
  }
  h += '<div class="crate-meta"><p class="press" aria-label="확정곡 ' + ok + '곡, 목표 ' + G + '곡"><span class="press-n num">' + ok + '<i>/' + G + '</i></span><span class="press-l">확정곡<br>' + G + '곡이면 셋리스트 완성</span></p>' +
    '<span class="press-discs" aria-hidden="true">' + Array.from({ length: G }, (_, i) => '<i' + (i < ok ? ' class="f"' : '') + '></i>').join('') + '</span>';
  h += '</div>';

  if (!list.length) {
    h += '<div class="crate-empty">' +
      '<div class="ce-art" aria-hidden="true"><span class="ce-div d1">A</span><span class="ce-div d2">B</span><span class="ce-div d3">?</span><span class="ce-box"><i class="ce-hole"></i><span class="ce-stamp">베로메로 크레이트</span></span></div>' +
      '<button type="button" class="ce-add" data-act="add"><span class="ns-sleeve"><span class="ns-plus" aria-hidden="true"></span><span class="ns-t">새 판 넣기</span></span></button>' +
      '<div class="ce-copy"><p class="hand">크레이트가 아직 비어 있어요</p><p>하고 싶은 곡을 첫 판으로 넣어 주세요. 필요한 파트를 고르면 다른 멤버들이 판을 뒤집어 빈자리에 이름을 적어요.</p>' +
      (!LIVE ? '<p class="hint">둘러보기만 하려면 오른쪽 위 <b>예시 곡 보기</b>를 켜 보세요. 예시는 이 화면에만 보여요.</p>' : '') + '</div></div>';
  } else {
    h += '<div class="crate"><ul class="crate-row" id="crateRow">' + list.map((s, i) => crateItem(s, i)).join('') +
      '<li class="crate-i add"><button type="button" class="sleeve-btn" data-act="add" aria-label="새 판 넣기, 곡 올리기"><span class="ns-sleeve"><span class="ns-plus" aria-hidden="true"></span><span class="ns-t">새 판 넣기</span></span></button>' +
      '<div class="c-cap"><p class="c-t">새 판 넣기</p><p class="c-a">하고 싶은 곡을 올려요</p></div></li></ul></div>';
    h += '<p class="crate-hint"><span class="only-touch">옆으로 넘겨 보고, </span>판을 누르면 뒤집혀서 파트 트랙리스트가 나와요.</p>';
  }
  h += '</section>';
  return h;
}

function crateItem(s, i) {
  const stt = songState(s), mine = myParts(s);
  const stampNew = st.stamp && st.stamp.id === s.id && Date.now() - st.stamp.t < 1400;
  return '<li class="crate-i st-' + stt + (mine.length ? ' is-mine' : '') + (stampNew ? ' pressing' : '') + '" style="--i:' + i + '">' +
    '<a class="sleeve-btn" href="' + roomHash(null, 'song-' + s.id) + '" aria-label="' + esc(songNo(s) + '번 ' + s.title + ', ' + s.artist + ', ' + stateLabel(s) + ' ' + filled(s) + '/' + s.need.length + (mine.length ? ', 내 파트 ' + mine.map((p) => PART_NAME[p]).join(' ') : '') + '. 뒤집어서 파트 보기') + '">' +
    (stt === 'ok' ? '<span class="c-disc">' + disc('#74BFA6', '확정 · PRESSED · ' + s.title + ' · ', 'c' + i) + '</span>' : '') +
    '<span class="c-sleeve">' + songCover(s) + (mine.length ? '<span class="mine-tab">내 파트</span>' : '') + '</span></a>' +
    '<div class="c-cap"><p class="c-t"><span class="num c-no">' + pad(songNo(s), 2) + '</span>' + esc(s.title) + '</p><p class="c-a">' + esc(s.artist) + '</p>' +
    '<p class="c-st"><span class="mark ' + stt + '">' + stateLabel(s) + '</span><span class="num">' + filled(s) + '/' + s.need.length + '</span>' +
    (mine.length ? '<span class="mark mine">' + mine.map((p) => PART_NAME[p]).join('·') + '</span>' : '') + (s.ex ? '<span class="mark ex">예시</span>' : '') + '</p></div></li>';
}

/* =================================================================== 방: 내 트랙 · 카톡 · 번개 · 지난 발매 · 건의 · 방장 */

function mineHtml() {
  const e = currentEvent();
  let h = '<section class="sec" id="mine" aria-labelledby="h-mine"><div class="sec-h"><p class="kicker">내 트랙</p><h2 id="h-mine">내가 맡은 파트</h2></div>';
  if (!prefs.nick) return h + '<p class="sec-note">닉네임을 정하면 내가 이름을 적은 파트가 여기 모여요.</p><div class="btnrow"><button class="btn" type="button" data-act="nick">닉네임 정하기</button></div></section>';
  const all = songsAll().map((s) => [s, myParts(s)]).filter(([, ps]) => ps.length);
  if (!all.length) return h + '<p class="sec-note">' + (e && songsOf(e.id).length ? '아직 이름을 적은 파트가 없어요. 크레이트에서 판을 뒤집어 빈자리를 골라 보세요.' : '크레이트에 판이 들어오면 빈자리에 이름을 적을 수 있어요.') + '</p></section>';
  h += '<ol class="tracks mine-list">' + all.map(([s, ps]) => '<li><a class="trk" href="' + roomHash(null, 'song-' + s.id) + '"><span class="trk-no num">' + pad(songNo(s), 2) + '</span><span class="trk-m"><span class="trk-t">' + esc(s.title) + '</span><span class="trk-a">' + esc(s.artist) + '</span></span>' +
    '<span class="trk-r"><span class="mark mine">' + ps.map((p) => PART_NAME[p]).join('·') + '</span><span class="mark ' + songState(s) + '">' + stateLabel(s) + '</span></span></a></li>').join('') + '</ol>';
  return h + '</section>';
}

function prettyLink(u) {
  const m = /^(https:\/\/www\.youtube\.com\/results\?search_query=)(.*)$/.exec(u || '');
  if (!m) return u;
  try { return m[1] + decodeURIComponent(m[2]).replace(/[\s#&?]+/g, '+'); } catch (e) { return u; }
}
const appLink = (sub) => location.href.split('#')[0] + roomHash(null, sub);

function kakaoText(ev, onlyOk) {
  const e = evById(ev), list = songsOf(ev).filter((s) => !s.ex), ok = list.filter((s) => left(s) === 0), wait = list.filter((s) => left(s) > 0);
  const line = (s) => (list.indexOf(s) + 1) + '. ' + s.title + ' - ' + s.artist + ' (' + filled(s) + '/' + s.need.length + ')\n' + prettyLink(s.link);
  let out = '[' + info().name + '] ' + e.name + (e.date ? ' · ' + mdK(e.date) : ' · 날짜 미정') + ' 송폼\n확정곡 ' + ok.length + '/' + goal() + '\n\n■ 확정곡\n' + (ok.length ? ok.map(line).join('\n') : '아직 없어요');
  if (!onlyOk) out += '\n\n■ 멤버 모집 중\n' + (wait.length ? wait.map(line).join('\n') : '없어요');
  return out + '\n\n빈자리에 이름 적기 → ' + appLink('crate');
}

function kakaoHtml() {
  const e = currentEvent();
  let h = '<section class="sec" id="kakao" aria-labelledby="h-kakao"><div class="sec-h"><p class="kicker">카톡으로 보내기</p><h2 id="h-kakao">송폼 재생목록</h2></div>';
  if (!e) return h + '<p class="sec-note">합주가 정해지면 카톡에 붙일 목록을 만들 수 있어요.</p></section>';
  const list = songsOf(e.id).filter((s) => !s.ex), ok = list.filter((s) => left(s) === 0).length;
  h += '<p class="sec-note">' + (list.length ? '곡 제목·송폼 링크·남은 자리를 한 번에 복사해요. 카톡방에 그대로 붙이면 돼요.' : '크레이트에 판이 들어오면 송폼 링크를 모아 복사할 수 있어요.') + '</p>';
  h += '<div class="btnrow"><button class="btn solid" type="button" data-act="copy-ok"' + (ok ? '' : ' disabled') + '>확정곡만 복사</button><button class="btn" type="button" data-act="copy-all"' + (list.length ? '' : ' disabled') + '>전체 복사</button></div>';
  if (list.length && !ok) h += '<p class="hint">확정곡이 생기면 [확정곡만 복사]도 열려요.</p>';
  if (list.length) h += '<details class="kakao-d" id="kakaoD"' + (st.kakaoOpen ? ' open' : '') + '><summary>카톡에는 이렇게 붙어요</summary><pre class="kakao">' + esc(kakaoText(e.id, false)) + '</pre></details>';
  if (exOn() && !list.length) h += '<p class="hint">예시 곡은 복사 목록에 들어가지 않아요.</p>';
  return h + '</section>';
}

function flashHtml() {
  const f = flashEvent();
  let h = '<section class="sec" id="flash" aria-labelledby="h-flash"><div class="sec-h"><p class="kicker">번개 · 미니 합주</p><h2 id="h-flash">토요일 번개 투표</h2></div>';
  if (!f) return h + '<p class="sec-note">이 방에는 번개 합주가 없어요.</p></section>';
  if (!flashOpen(f)) {
    return h + '<p class="sec-note">투표할 달이 정해지면 여기서 되는 토요일을 모두 고를 수 있어요. 지금은 ' + esc(f.status || '준비 중') + '이에요.</p>' +
      (!LIVE ? '<p class="hint">체험 모드에서는 맨 아래 <a href="' + roomHash(null, 'desk') + '">방장 책상</a>에서 투표를 열어 볼 수 있어요.</p>' : '') + '</section>';
  }
  const months = flashMonths(f);
  h += '<p class="sec-note">' + months.map((m) => +m.slice(5) + '월').join('·') + ' 토요일 중 되는 날을 모두 눌러요. 다시 누르면 취소돼요.' + (f.place ? ' ' + esc(f.place) + '.' : '') + '</p>';
  months.forEach((m) => {
    const sats = satsOf(m).filter((k) => !isPast(k));
    if (!sats.length) return;
    h += '<div class="sats"><p class="sats-m">' + +m.slice(5) + '월</p><div class="sats-row">' + sats.map((k) => {
      const vs = votesOf(k), mine = vs.some((v) => v.mine);
      return '<button type="button" class="sat' + (mine ? ' mine' : '') + '" data-act="vote" data-date="' + k + '" aria-pressed="' + mine + '" aria-label="' + mdK(k) + ', ' + vs.length + '표' + (mine ? ', 내가 투표함' : '') + '">' +
        '<span class="sat-d num">' + md(k) + '</span><span class="sat-c"><span class="num">' + vs.length + '</span>표</span>' + (vs.length ? '<span class="sat-n">' + esc(vs.map((v) => v.name).join(', ')) + '</span>' : '') + '</button>';
    }).join('') + '</div></div>';
  });
  h += '<div class="btnrow"><button class="btn" type="button" data-act="vote-copy">투표 안내 복사</button></div>';
  return h + '</section>';
}

const LU_NAME = { V: '보컬', G1: '기타1', G2: '기타2', B: '베이스', D: '드럼', K: '키보드' };
const lineupKo = (lu) => String(lu || '').split(' · ').map((seg) => seg.replace(/^(V|G1|G2|B|D|K)(?=\s)/, (m) => LU_NAME[m])).join(' · ');
function hl(text, q) {
  text = String(text || '');
  if (!q) return esc(text);
  const low = text.toLowerCase(); let out = '', i = 0, k;
  while ((k = low.indexOf(q, i)) !== -1) { out += esc(text.slice(i, k)) + '<mark>' + esc(text.slice(k, k + q.length)) + '</mark>'; i = k + q.length; }
  return out + esc(text.slice(i));
}

function pastHtml() {
  const arc = (R().archive || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  const cur = currentEvent();
  const upcoming = regular().filter((e) => !isPast(e.date) && (!cur || e.id !== cur.id));
  let h = '<section class="sec" id="past" aria-labelledby="h-past"><div class="sec-h"><p class="kicker">디스코그래피</p><h2 id="h-past">지난 발매</h2></div>';
  if (upcoming.length) {
    h += '<p class="disc-sub">발매 예정</p><ul class="upcoming">' + upcoming.map((e) => '<li><div class="up-h"><span class="num up-d">' + md(e.date) + '</span><span class="up-t">' + esc(e.name) + '<small>' + esc(mdK(e.date) + ' · ' + (e.place || '장소 미정')) + '</small></span><span class="num up-dd">' + dday(e.date) + '</span></div>' + rsvpHtml(e.date, true) + '</li>').join('') + '</ul>';
  }
  if (!arc.length) {
    h += '<div class="disco-empty"><ol class="disco ghost" aria-hidden="true"><li><span class="num">' + esc(catNo(info())) + '-01</span><span>첫 합주</span><span class="num">곧</span></li><li><span class="num">' + esc(catNo(info())) + '-02</span><span></span><span></span></li></ol>' +
      '<p class="sec-note">아직 발매한 판이 없어요. 첫 합주를 마치면 그날의 셋리스트가 여기 첫 줄로 남아요.</p></div>';
  } else {
    h += '<div class="search"><label for="q" class="sr">지난 곡을 곡명이나 가수로 찾기</label><input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="지난 곡을 곡명이나 가수로 찾기" value="' + esc(st.q) + '"></div>';
    h += '<div id="gigs" aria-live="polite">' + gigsHtml(arc) + '</div>';
  }
  const rank = R().ranking || [];
  if (rank.length) {
    let prev = null, rk = 0;
    h += '<div class="credits"><p class="disc-sub">참여 크레딧 <span>' + esc((R().settings || {}).rankingNote || '누적 참여 곡 수') + '</span></p><ol>';
    rank.forEach((r, i) => {
      if (r.count !== prev) { rk = i + 1; prev = r.count; }
      h += '<li' + (rk === 1 ? ' class="top"' : '') + '><span class="num cr-r">' + rk + '</span><b>' + esc(r.name) + '</b><span class="cr-dots" aria-hidden="true"></span><span class="num">' + r.count + '곡</span></li>';
    });
    h += '</ol></div>';
  }
  return h + '</section>';
}

function gigsHtml(arc) {
  const raw = st.q.trim(), q = raw.toLowerCase();
  let h = '', found = 0;
  const n0 = arc.length;
  arc.forEach((g, gi) => {
    const songs = g.songs || [];
    const hits = q ? songs.filter((s) => (s.title + ' ' + s.artist + ' ' + lineupKo(s.lineup)).toLowerCase().includes(q)) : songs;
    if (q && !hits.length) return;
    found += hits.length;
    const cat = catNo(info()) + '-' + pad(n0 - gi, 2);
    const open = q || st.pastOpen[g.date + g.title];
    const head = '<span class="num ds-cat">' + esc(cat) + '</span><span class="ds-t">' + esc(g.title) + '<small class="num">' + ymd(g.date) + (g.meta ? ' · ' + esc(g.meta) : '') + '</small></span><span class="num ds-c">' + (q ? hits.length + '/' : '') + g.count + '곡</span>';
    if (!songs.length) { h += '<li class="ds"><div class="ds-row">' + head + '</div></li>'; return; }
    h += '<li class="ds' + (open ? ' open' : '') + '"><button type="button" class="ds-row" data-act="past-open" data-k="' + esc(g.date + g.title) + '" aria-expanded="' + !!open + '">' + head + '<span class="ds-plus" aria-hidden="true"></span></button>';
    if (open) {
      if (g.partial) h += '<p class="hint">기록해 둔 ' + songs.length + '곡만 보여요.</p>';
      h += '<ol class="ds-songs">' + hits.map((s) => '<li><span class="num">' + s.no + '</span><div><p class="t">' + hl(s.title, q) + (s.artist ? ' <span class="a">' + hl(s.artist, q) + '</span>' : '') + '</p>' +
        (s.lineup ? '<p class="lu">' + hl(lineupKo(s.lineup), q) + '</p>' : '') + '<a class="link44" href="' + esc(ytSearch((s.artist ? s.artist + ' ' : '') + s.title)) + '" target="_blank" rel="noopener">송폼 듣기</a></div></li>').join('') + '</ol>';
    }
    h += '</li>';
  });
  if (!h) return '<p class="hint">' + esc(josa('"' + raw + '"', '으로/로')) + ' 찾은 곡이 없어요.</p>';
  return (q ? '<p class="hint"><b>' + esc(raw) + '</b> · <span class="num">' + found + '</span>곡</p>' : '') + '<ol class="disco">' + h + '</ol>';
}

function suggestionsView() {
  if (st.adminSugg) return st.adminSugg.map((s) => ({ ...s, priv: s.private }));
  const pub = (R().suggestions || []).map((s) => ({ ...s, priv: false }));
  const mine = (prefs.mySugg || []).filter((s) => (s.room || 'jamiro') === api.currentRoom).map((s) => ({ ...s, priv: true }));
  return [...pub, ...mine].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30);
}

function notesHtml() {
  const sg = suggestionsView();
  let h = '<section class="sec" id="notes" aria-labelledby="h-notes"><div class="sec-h"><p class="kicker">라이너 노트</p><h2 id="h-notes">사이트 건의함</h2></div>';
  h += '<form id="sgF" class="note-form" novalidate><div class="field"><label for="sgT">불편한 점, 바라는 점</label><textarea id="sgT" maxlength="1000" placeholder="한 줄이라도 좋아요"></textarea></div>' +
    '<div class="nf-row"><div class="field"><label for="sgN">닉네임</label><input id="sgN" value="' + esc(prefs.nick) + '" maxlength="12"></div>' +
    '<label class="check"><input type="checkbox" id="sgP"><span>방장만 보기</span></label></div><div class="btnrow"><button class="btn" type="submit">보내기</button></div></form>';
  if (sg.length) h += '<ul class="sugg">' + sg.map((s) => '<li' + (s.at === st.lastSugg ? ' class="new"' : '') + '><p>' + esc(s.text) + '</p><span>' + esc(s.name || '익명') + ' · ' + new Date(s.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) + (s.priv ? ' · 방장만 보기' : '') + '</span></li>').join('') + '</ul>';
  return h + '</section>';
}

const THEMES = ['auto', 'light', 'dark'];
const TNAME = { auto: '자동', light: '낮', dark: '밤' };
const getTheme = () => { try { return localStorage.getItem('jamiro-theme') || 'auto'; } catch (e) { return 'auto'; } };
function applyTheme(t) {
  const root = document.documentElement;
  if (t === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
  $$('meta[name="theme-color"]').forEach((m, i) => { const def = i === 0 ? '#F2EADF' : '#1C1916'; m.setAttribute('content', t === 'light' ? '#F2EADF' : t === 'dark' ? '#1C1916' : def); });
}

function deskHtml() {
  const th = getTheme();
  let h = '<section class="sec desk" id="desk" aria-labelledby="h-desk"><div class="sec-h"><p class="kicker">설정</p><h2 id="h-desk">방장 책상</h2></div>';
  h += '<div class="desk-row"><span>화면</span><div class="seg3" role="group" aria-label="화면 테마">' + THEMES.map((t) => '<button type="button" data-act="theme" data-t="' + t + '" aria-pressed="' + (th === t) + '">' + TNAME[t] + '</button>').join('') + '</div></div>';
  h += '<div class="desk-row"><span>처음 안내</span><button type="button" class="textbtn" data-act="guide-again">이용 안내 다시 보기</button></div>';
  if (!LIVE) {
    const f = flashEvent(), o = flashOverride();
    h += '<div class="desk-box"><p class="desk-k">체험용 방장 도구</p><p class="hint">체험 모드는 서버가 없어서 공지·합주 정보 저장이 꺼져 있어요. 대신 이 기기 화면에서만 아래를 해 볼 수 있어요.</p>' +
      '<div class="desk-row"><span>예시 곡</span><button type="button" class="btn" data-act="ex-toggle-btn" aria-pressed="' + !!ex.on + '">' + (ex.on ? '예시 곡 숨기기' : '예시 곡 보기') + '</button></div>' +
      (f && !(R().events.find((x) => x.kind === 'flash') || {}).voteFrom ? '<div class="desk-row"><span>번개 투표</span><button type="button" class="btn" data-act="demo-flash" aria-pressed="' + !!o + '">' + (o ? '투표 닫기' : '다음 두 달 투표 열기') + '</button></div>' : '') + '</div>';
  } else if (!st.adminKey) {
    h += '<form id="adF" class="inline-form"><div class="field"><label for="adP">방장 비밀번호</label><input id="adP" type="password" autocomplete="current-password"></div><button class="btn" type="submit">들어가기</button></form><p class="hint" id="adMsg" role="status"></p>';
  } else {
    h += adminForms();
  }
  return h + '</section>';
}

function adminForms() {
  const months = [];
  const base = today();
  for (let i = -1; i < 14; i++) months.push(iso(new Date(base.getFullYear(), base.getMonth() + i, 1)).slice(0, 7));
  const evs = R().events;
  const e0 = evs.find((x) => x.id === st.adEv) || evs[0] || {};
  const am = st.adMonth || todayIso().slice(0, 7);
  return '<p class="hint">관리자로 들어와 있어요. 모든 곡 내리기와 모든 자리 비우기를 할 수 있어요. <button type="button" class="textbtn" data-act="admin-out">나가기</button></p>' +
    '<form id="ntF" class="adform"><h3>달별 공지</h3><div class="field"><label for="ntM">달</label><div class="select"><select id="ntM">' + months.map((m) => '<option value="' + m + '"' + (m === am ? ' selected' : '') + '>' + m.slice(0, 4) + '년 ' + +m.slice(5) + '월</option>').join('') + '</select></div></div>' +
    '<div class="field"><label for="ntT">공지 내용 <small>비우고 저장하면 지워져요</small></label><textarea id="ntT" maxlength="1000">' + esc((R().notices || {})[am] || '') + '</textarea></div><button class="btn solid" type="submit">공지 저장</button></form>' +
    '<form id="evF" class="adform"><h3>합주 정보</h3><div class="field"><label for="evI">합주</label><div class="select"><select id="evI">' + evs.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === e0.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></div></div>' +
    (e0.kind === 'flash'
      ? '<div class="field"><label for="evVF">투표 시작 달</label><input id="evVF" type="month" value="' + esc(e0.voteFrom || '') + '"></div><div class="field"><label for="evVT">투표 끝 달</label><input id="evVT" type="month" value="' + esc(e0.voteTo || '') + '"></div>'
      : '<div class="field"><label for="evD">날짜 <small>비우면 날짜를 정하는 중으로 보여요</small></label><input id="evD" type="date" value="' + esc(e0.date || '') + '"></div>') +
    '<div class="field"><label for="evT">시간</label><input id="evT" maxlength="30" value="' + esc(e0.time || '') + '"></div>' +
    '<div class="field"><label for="evP">장소</label><input id="evP" maxlength="40" value="' + esc(e0.place || '') + '"></div>' +
    '<div class="field"><label for="evS">상태</label><input id="evS" maxlength="30" value="' + esc(e0.status || '') + '"></div><button class="btn solid" type="submit">합주 정보 저장</button></form>';
}

function signoff() {
  return '<footer class="signoff wrap"><span class="so-groove" aria-hidden="true"></span><p class="so-lead">다음 합주에서 만나요.</p>' +
    '<span class="so-logo" role="img" aria-label="VERO MERO"><img src="assets/veromero.png" class="logo-light" width="1600" height="199" alt=""><img src="assets/veromero-dark.png" class="logo-dark" width="1600" height="199" alt=""></span>' +
    '<p class="so-meta">베로메로가 만든 자미로콰이방 합주예약<br>' + (LIVE ? '모든 입력은 방 공용 시트에 저장돼요.' : '체험 모드 · 입력은 이 기기에만 저장돼요.') + '</p>' +
    (st.view === 'shelf' ? '<p class="so-theme"><button type="button" class="textbtn" data-act="theme-cycle">화면 ' + TNAME[getTheme()] + '</button></p>' : '') + '</footer>';
}

/* =================================================================== 방 그리기 */

function skeleton() {
  const line = (w) => '<span class="sk" style="width:' + w + '"></span>';
  $('#room').innerHTML = '<div class="room-grid" aria-busy="true" aria-label="불러오는 중"><div class="room-a"><section class="release sk-rel"><div class="rl-art"><span class="rl-disc">' + disc(roomHex(info())) + '</span><span class="rl-sleeve sk-sleeve"></span></div>' +
    line('44%') + '<span class="sk sk-date"></span>' + line('70%') + '<div class="rsvp"><span class="sk sk-btn"></span><span class="sk sk-btn"></span><span class="sk sk-btn"></span></div></section></div>' +
    '<div class="room-b"><section class="sec">' + line('30%') + line('56%') + '<ul class="crate-row sk-row">' + '<li class="crate-i"><span class="c-sleeve sk-sleeve"></span>' + line('70%') + line('40%') + '</li>'.repeat(3) + '</ul></section></div></div>';
}

function errorView() {
  const msg = st.err && st.err.code === 'offline' ? '인터넷 연결이 끊겨 있어요. 연결되면 다시 불러와 주세요.' : '서버에서 방 정보를 가져오지 못했어요. 잠시 뒤 다시 불러와 주세요.';
  $('#room').innerHTML = '<div class="wrap"><div class="quiet-box err"><span class="qb-disc">' + disc('#CFC3B2') + '</span><p class="hand">앗, 판이 튀었어요</p><p>' + msg + '</p><div class="btnrow"><button class="btn solid" type="button" data-act="retry">다시 불러오기</button><a class="btn" href="#shelf">선반으로</a></div></div></div>';
}

function focusKey(el) {
  if (!el || !el.getAttribute) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  if (!el.dataset || !el.dataset.act) return null;
  return ['act', 'id', 'p', 'date', 'v', 'ev', 't', 'k'].map((k) => (el.dataset[k] != null ? '[data-' + k + '="' + CSS.escape(el.dataset[k]) + '"]' : '')).join('');
}

function renderRoom() {
  const box = $('#room');
  // 입력 중인 글·체크·가로 스크롤·포커스를 지킨다
  const keep = {};
  $$('input[id],textarea[id],select[id]', box).forEach((x) => { keep[x.id] = x.type === 'checkbox' ? x.checked : x.value; });
  const row = $('#crateRow');
  const sx = row ? row.scrollLeft : 0;
  const ae = document.activeElement;
  const fk = ae && ae !== document.body && box.contains(ae) ? focusKey(ae) : null;

  box.innerHTML = '<div class="room-grid"><div class="room-a">' + releaseHtml() + '</div><div class="room-b">' + guideHtml() + crateHtml() + mineHtml() + kakaoHtml() + flashHtml() + pastHtml() + notesHtml() + deskHtml() + '</div></div>' + signoff();

  Object.entries(keep).forEach(([id, v]) => {
    const x = document.getElementById(id);
    if (!x || !box.contains(x) || ['ntM', 'ntT', 'evI', 'evD', 'evVF', 'evVT', 'evT', 'evP', 'evS'].includes(id)) return;
    if (x.type === 'checkbox') x.checked = v; else if (x.type !== 'search') x.value = v;
  });
  const row2 = $('#crateRow');
  if (row2 && sx) row2.scrollLeft = sx;
  if (fk) {
    const n = box.querySelector(fk);
    if (n && n.offsetParent !== null && document.activeElement !== n) n.focus({ preventScroll: true });
  }
  mountRoomForms();
}

function renderRoomAll() {
  if (st.view !== 'room') return;
  renderChrome();
  if (!st.room) { if (st.loaded) errorView(); return; }
  renderRoom();
  if (st.song) renderSong();
  if (st.pendingSec) requestAnimationFrame(flushSec);
}

function mountRoomForms() {
  const sgF = $('#sgF');
  if (sgF) sgF.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#sgT').value.trim(), name = $('#sgN').value.trim(), priv = $('#sgP').checked;
    if (!text) { toast('내용을 적어 주세요', 'error'); return; }
    const at = new Date().toISOString();
    st.lastSugg = at;
    $('#sgT').value = '';
    if (priv) { prefs.mySugg = [{ name: name || '익명', text, at, room: api.currentRoom }, ...(prefs.mySugg || [])].slice(0, 20); savePrefs(); }
    act('suggest', { name, text, private: priv }, (r) => { if (!priv) r.suggestions.unshift({ name: name || '익명', text, at }); }, {
      ok: (res) => {
        const top = res && res.room && res.room.suggestions && res.room.suggestions[0];
        if (!priv && top && top.text === text) { st.lastSugg = top.at; renderRoom(); }
        toast('건의를 받았어요. 고마워요');
      },
    }).then((ok) => { if (!ok && priv) { prefs.mySugg = prefs.mySugg.filter((s) => s.at !== at); savePrefs(); renderRoom(); } });
  });
  const adF = $('#adF');
  if (adF) adF.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('#adP'), key = inp.value, msg = $('#adMsg');
    if (!key) { msg.textContent = '비밀번호를 적어 주세요.'; return; }
    msg.textContent = '확인하고 있어요…';
    try {
      const res = await api.send('adminCheck', { key });
      st.adminKey = key;
      try { sessionStorage.setItem('jamiro-admin', key); } catch (x) { /* 무시 */ }
      st.adminSugg = (res && res.suggestions) || null;
      renderRoom();
      toast('관리자로 들어왔어요');
    } catch (err) {
      inp.value = '';
      msg.textContent = errorText(err);
    }
  });
  const ntF = $('#ntF');
  if (ntF) {
    $('#ntM').addEventListener('change', (e) => { st.adMonth = e.target.value; renderRoom(); });
    ntF.addEventListener('submit', (e) => {
      e.preventDefault();
      const month = $('#ntM').value, text = $('#ntT').value.trim();
      act('setNotice', { key: st.adminKey, month, text }, (r) => { r.notices = r.notices || {}; if (text) r.notices[month] = text; else delete r.notices[month]; }, { ok: () => toast(+month.slice(5) + '월 공지를 저장했어요') });
    });
    $('#evI').addEventListener('change', (e) => { st.adEv = e.target.value; renderRoom(); });
    $('#evF').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = $('#evI').value, exv = R().events.find((y) => y.id === id);
      const p = { key: st.adminKey, id, date: $('#evD') ? $('#evD').value : (exv.date || ''), time: $('#evT').value.trim(), place: $('#evP').value.trim(), status: $('#evS').value.trim() };
      if ($('#evVF')) { p.voteFrom = $('#evVF').value; p.voteTo = $('#evVT').value || p.voteFrom; }
      act('setEvent', p, (r) => { const x = r.events.find((y) => y.id === id); if (x) { Object.assign(x, { date: p.date, time: p.time, place: p.place, status: p.status }); if (p.voteFrom != null) Object.assign(x, { voteFrom: p.voteFrom, voteTo: p.voteTo }); } }, { ok: () => toast(josa(exv.name, '을/를') + ' 저장했어요') });
    });
  }
}

function adminOff() {
  st.adminKey = ''; st.adminSugg = null;
  try { sessionStorage.removeItem('jamiro-admin'); } catch (e) { /* 무시 */ }
  renderRoomAll();
}

/* =================================================================== B면: 곡 판을 뒤집으면 파트 트랙리스트 */

let songFlipT = 0;
function openSong(id) {
  const wasOpen = !$('#bsWrap').hidden;
  if (st.song !== id) { st.claim = ''; st.confirmDrop = ''; }
  st.song = id;
  if (!wasOpen) {
    lastFocus = document.activeElement;
    $('#bsWrap').hidden = false;
    document.body.classList.add('locked');
    songFlipT = Date.now();
  }
  renderSong();
  if (!wasOpen) { const c = $('#bside .bs-close'); if (c) c.focus({ preventScroll: true }); }
}

function closeSong(silent) {
  if (!silent) { location.hash = roomHash(); return; }
  if ($('#bsWrap').hidden) { st.song = ''; return; }
  const id = st.song;
  $('#bsWrap').hidden = true;
  $('#bside').innerHTML = '';
  st.song = ''; st.claim = ''; st.confirmDrop = '';
  if (!sheetOpen()) document.body.classList.remove('locked');
  const back = id && document.querySelector('.sleeve-btn[href$="/song-' + CSS.escape(id) + '"]');
  if (back) { back.focus({ preventScroll: true }); back.scrollIntoView({ block: 'nearest', inline: 'center' }); }
  else if (lastFocus && document.body.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}

function trackHtml(s, p, n) {
  const sl = s.slots[p], label = PART_NAME[p];
  const no = '<span class="trk-no num">B' + n + '</span>';
  if (st.claim === p && !sl) {
    return '<li class="tr claiming"><div class="tr-row">' + no + '<span class="tr-p">' + label + '</span><span class="tr-who hand-in">' + esc(prefs.nick) + '</span></div>' +
      '<div class="tr-ask"><label class="check"><input type="checkbox" id="clY"><span>양보 가능 <small>원하는 사람이 있으면 넘겨줄 수 있어요</small></span></label>' +
      '<div class="btnrow"><button type="button" class="btn solid" data-act="claim-ok" data-p="' + p + '">' + esc(josa(prefs.nick, '으로/로')) + ' 적기</button><button type="button" class="btn" data-act="claim-no">그만두기</button></div>' +
      '<button type="button" class="textbtn small" data-act="nick">다른 이름으로 적기</button></div></li>';
  }
  if (!sl) {
    return '<li class="tr open"><button type="button" class="tr-row" data-act="claim" data-p="' + p + '" aria-label="' + esc(label + ', 빈자리, 내 이름 적기') + '">' + no + '<span class="tr-p">' + label + '</span><span class="tr-who"><span class="tr-blank">빈자리</span> — 내 이름 적기</span></button></li>';
  }
  const mine = isMySlot(sl);
  const canDrop = sl.mine || (!!st.adminKey && !s.ex);
  if (st.confirmDrop === p && canDrop) {
    return '<li class="tr taken' + (mine ? ' mine' : '') + ' asking"><div class="tr-row">' + no + '<span class="tr-p">' + label + '</span><span class="tr-who">' + esc(sl.name) + '</span></div>' +
      '<div class="tr-ask"><p>' + (sl.mine ? '이 파트에서 이름을 지울까요?' : esc(sl.name) + ' 님 자리를 비울까요? (관리자)') + '</p><div class="btnrow"><button type="button" class="btn solid" data-act="drop-ok" data-p="' + p + '">이름 지우기</button><button type="button" class="btn" data-act="drop-no">그대로 둘게요</button></div></div></li>';
  }
  const inner = no + '<span class="tr-p">' + label + '</span><span class="tr-who">' + esc(sl.name) + (sl.transferable ? '<small class="yield">양보 가능</small>' : '') + (mine ? '<small class="me">나</small>' : '') + '</span>';
  if (canDrop) return '<li class="tr taken' + (mine ? ' mine' : '') + '"><button type="button" class="tr-row" data-act="drop" data-p="' + p + '" aria-label="' + esc(label + ', ' + sl.name + (sl.mine ? ', 내 자리, 누르면 취소' : ', 자리 비우기')) + '">' + inner + '</button></li>';
  return '<li class="tr taken' + (mine ? ' mine' : '') + '"><div class="tr-row">' + inner + '</div>' + (mine && !sl.mine ? '<p class="tr-note">다른 기기에서 적은 이름이에요. 취소는 그 기기에서 하거나 방장에게 말해 주세요.</p>' : '') + '</li>';
}

function renderSong() {
  const box = $('#bside');
  const s = st.song && songById(st.song);
  if (!s) {
    if (!st.room) { box.innerHTML = '<div class="bs-loading"><span class="qb-disc">' + disc('#CFC3B2') + '</span><p>판을 꺼내는 중…</p></div>'; return; }
    box.innerHTML = '<div class="bs-top"><button type="button" class="bs-close textbtn" data-act="close-song">← 크레이트</button></div><div class="bs-gone"><p class="hand">이 판은 크레이트에 없어요</p><p>내려갔거나 주소가 바뀌었어요.</p><button type="button" class="btn" data-act="close-song">크레이트로</button></div>';
    return;
  }
  const sc = box.querySelector('.bs-scroll');
  const y = sc ? sc.scrollTop : 0;
  const stt = songState(s);
  const flip = Date.now() - songFlipT < 600 && !reduceMotion();
  const stampNew = st.stamp && st.stamp.id === s.id && Date.now() - st.stamp.t < 1400;
  const rest = PARTS.filter((p) => !s.need.includes(p));
  const canDel = !s.ex && (s.mine || !!st.adminKey);
  let n = 0;
  box.innerHTML = '<div class="bs-top"><button type="button" class="bs-close textbtn" data-act="close-song"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>크레이트</button>' +
    '<span class="bs-cat num">' + esc(catNo(info()) + '-' + pad(songNo(s), 2)) + ' · B면</span></div>' +
    '<div class="bs-scroll"><div class="bs-body' + (flip ? ' flipping' : '') + '">' +
    '<div class="bs-front st-' + stt + (stampNew ? ' pressing' : '') + '"><span class="bs-disc">' + disc(stt === 'ok' ? '#74BFA6' : '#E8DCCB', stt === 'ok' ? '확정곡 · PRESSED · ' + catNo(info()) + ' · ' : '아직 프레스 전 · ' + filled(s) + '/' + s.need.length + ' · ', 'bs') + '</span>' +
    '<span class="bs-sleeve">' + songCover(s) + '</span>' +
    (stt === 'ok' ? '<span class="stamp" aria-hidden="true">확정</span>' : '') + '</div>' +
    '<div class="bs-back"><p class="kicker">판 뒷면 · 파트 나누기' + (s.ex ? ' · 예시 판' : '') + '</p><h2 id="bsTitle">' + esc(s.title) + '</h2>' +
    '<p class="bs-by">' + esc(s.artist) + ' <span>· 올린 사람 ' + esc(s.by) + '</span></p>' +
    '<p class="bs-state"><span class="mark ' + stt + '">' + (stt === 'ok' ? '확정곡' : stateLabel(s)) + '</span><span class="num">' + filled(s) + '/' + s.need.length + '</span>' + (stt === 'ok' ? '<span class="sub">모든 파트가 찼어요</span>' : '<span class="sub">다 차면 민트 라벨이 찍혀요</span>') + '</p>' +
    '<ol class="trks">' + s.need.map((p) => trackHtml(s, p, ++n)).join('') + '</ol>' +
    (rest.length ? '<p class="bs-rest">쉬는 파트 · ' + rest.map((p) => PART_NAME[p]).join(', ') + '</p>' : '') +
    '<div class="bs-links"><a class="btn" href="' + esc(s.link) + '" target="_blank" rel="noopener">송폼 듣기</a><button type="button" class="btn" data-act="copy-song">카톡에 이 곡 보내기</button></div>' +
    (canDel ? '<p class="bs-del"><button type="button" class="textbtn" data-act="del">판 내리기' + (s.mine ? '' : ' (관리자)') + '</button></p>' : '') +
    (s.ex ? '<p class="hint">예시 판이에요. 여기 적은 이름은 이 화면에만 남고 실제 데이터에는 들어가지 않아요.</p>' : '') +
    '</div></div></div>';
  const sc2 = box.querySelector('.bs-scroll');
  if (sc2 && y) sc2.scrollTop = y;
  const ask = box.querySelector('.tr.claiming .btn.solid, .tr.asking .btn.solid');
  if (ask) ask.focus({ preventScroll: false });
}

function claimPart(s, p, transferable) {
  const name = prefs.nick;
  const willOk = left(s) === 1 && !s.slots[p];
  st.claim = '';
  if (willOk) st.stamp = { id: s.id, t: Date.now() };
  const done = () => toast(willOk ? s.title + ', 확정곡이 됐어요. 민트 라벨을 찍었어요' : PART_NAME[p] + '에 이름을 적었어요 · ' + (filled(s) + 1) + '/' + s.need.length);
  if (s.ex) {
    ex.slots[s.id] = ex.slots[s.id] || {};
    ex.slots[s.id][p] = { name, transferable };
    saveEx(); renderRoomAll(); done();
    return;
  }
  act('apply', { songId: s.id, parts: [p], name, transferable }, (r) => {
    const x = r.songs.find((q) => q.id === s.id);
    if (x) x.slots[p] = { name, transferable, mine: true };
  }, { ok: done }).then((ok) => { if (!ok) st.stamp = null; });
}

function dropPart(s, p) {
  const sl = s.slots[p];
  st.confirmDrop = '';
  if (s.ex) {
    if (ex.slots[s.id]) delete ex.slots[s.id][p];
    saveEx(); renderRoomAll(); toast(PART_NAME[p] + '에서 이름을 지웠어요');
    return;
  }
  act('cancel', { songId: s.id, part: p }, (r) => { const x = r.songs.find((y) => y.id === s.id); if (x) delete x.slots[p]; }, { admin: !sl.mine, ok: () => toast(PART_NAME[p] + '에서 이름을 지웠어요') });
}

/* =================================================================== 시트: 닉네임 · 새 판 넣기 · 판 내리기 · 목차 */

function askNick(then) {
  openSheet(sheetHead('닉네임', '한 번 정하면 이 휴대폰에 저장돼서 참석 응답·파트 이름에 자동으로 들어가요.') +
    '<form id="nickF" novalidate><div class="field"><label for="nickI">카톡방에서 쓰는 이름</label><input id="nickI" maxlength="12" autocomplete="nickname" enterkeyhint="done" value="' + esc(prefs.nick) + '" autofocus></div>' +
    '<div class="btnrow"><button class="btn solid wide" type="submit">저장할게요</button></div></form>', (sh) => {
    sh.querySelector('#nickF').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = sh.querySelector('#nickI').value.trim();
      if (!v) { toast('닉네임을 적어 주세요', 'error'); return; }
      prefs.nick = v; savePrefs(); closeSheet();
      renderChrome();
      if (st.view === 'room') renderRoomAll(); else renderShelf();
      toast(josa(v + ' 님', '으로/로') + ' 저장했어요');
      if (then) then();
    });
  });
}
const requireNick = (fn) => (prefs.nick ? fn() : askNick(fn));

function eventOptions(sel) {
  return events().map((x) => '<option value="' + esc(x.id) + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(x.name) + (x.date ? ' · ' + md(x.date) + ' (' + WD[pd(x.date).getDay()] + ')' : x.kind === 'flash' ? (flashOpen(x) ? ' · 날짜 투표 중' : ' · 날짜 미정') : ' · 날짜 정하는 중') + '</option>').join('');
}

function addSheet() {
  requireNick(() => {
    const e = crateEvent();
    openSheet(sheetHead('새 판 넣기', '하고 싶은 곡을 크레이트에 넣어요. 필요한 파트를 고르면 B면 트랙리스트가 만들어져요.') + '<form id="addF" novalidate>' +
      '<div class="field"><label for="at">곡명</label><input id="at" maxlength="80" autocomplete="off" autofocus></div>' +
      '<div class="field"><label for="aa">아티스트</label><input id="aa" maxlength="60" autocomplete="off"></div>' +
      '<div class="field"><label for="au">송폼 링크 <small>비우면 유튜브 검색 링크가 들어가요</small></label><input id="au" type="url" inputmode="url" maxlength="300" placeholder="https://youtu.be/..."></div>' +
      '<fieldset class="partpick"><legend>필요한 파트</legend>' + PARTS.map((p) => '<label><input type="checkbox" name="np" value="' + p + '" checked><span>' + PART_NAME[p] + '</span></label>').join('') + '</fieldset>' +
      (events().length > 1 ? '<div class="field"><label for="ae">어느 합주에 넣을까요?</label><div class="select"><select id="ae">' + eventOptions(e ? e.id : '') + '</select></div></div>' : '') +
      '<div class="field"><label for="ab">올린 사람</label><input id="ab" value="' + esc(prefs.nick) + '" maxlength="12"></div>' +
      '<div class="btnrow"><button class="btn solid wide" type="submit">크레이트에 넣기</button></div></form>', (sh) => {
      sh.querySelector('#addF').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const title = sh.querySelector('#at').value.trim(), artist = sh.querySelector('#aa').value.trim();
        const link = sh.querySelector('#au').value.trim();
        const by = sh.querySelector('#ab').value.trim() || prefs.nick;
        const eventId = sh.querySelector('#ae') ? sh.querySelector('#ae').value : (e ? e.id : '');
        const need = $$('input[name=np]:checked', sh).map((i) => i.value);
        if (!title || !artist) { toast('곡명과 아티스트를 적어 주세요', 'error'); return; }
        if (!need.length) { toast('필요한 파트를 하나 이상 골라 주세요', 'error'); return; }
        if (link && !/^https?:\/\//i.test(link)) { toast('링크는 https:// 로 시작해야 해요', 'error'); return; }
        closeSheet();
        st.ev = eventId;
        const tmp = 'tmp' + Date.now();
        act('addSong', { eventId, title, artist, link, need, by, name: prefs.nick }, (r) => {
          r.songs.push({ id: tmp, eventId, title, artist, link: link || ytSearch(artist + ' ' + title), by, need, slots: {}, mine: true, createdAt: new Date().toISOString() });
        }, {
          ok: () => {
            toast(josa(title, '을/를') + ' 크레이트에 넣었어요');
            const s = songsOf(eventId).filter((x) => x.mine && x.title === title).pop();
            const el = s && document.querySelector('.sleeve-btn[href$="/song-' + CSS.escape(s.id) + '"]');
            if (el) el.scrollIntoView({ block: 'center', inline: 'center', behavior: reduceMotion() ? 'auto' : 'smooth' });
          },
        });
        if (location.hash !== roomHash(null, 'crate')) location.hash = roomHash(null, 'crate'); else scrollToSec('crate');
      });
    });
  });
}

function delSheet(id) {
  const s = songById(id); if (!s) return;
  openSheet(sheetHead('판 내리기') + '<p>' + esc(josa(s.title, '을/를')) + ' 크레이트에서 내릴까요? B면에 적힌 이름도 함께 지워져요.</p>' +
    '<div class="btnrow"><button class="btn solid" type="button" id="yes">내릴게요</button><button class="btn" type="button" data-act="close">그대로 둘게요</button></div>', (sh) => {
    sh.querySelector('#yes').onclick = () => {
      closeSheet();
      location.hash = roomHash(null, 'crate');
      act('removeSong', { songId: id }, (r) => { r.songs = r.songs.filter((x) => x.id !== id); }, { admin: !s.mine, ok: () => toast('판을 내렸어요') });
    };
  });
}

function indexSheet() {
  const e = currentEvent();
  const list = e ? songsOf(e.id) : [];
  const mineN = songsAll().filter((s) => myParts(s).length).length;
  const f = flashEvent();
  const rows = [
    ['front', '앞면', e && e.date ? '다음 합주 ' + mdK(e.date) : '날짜 정하는 중'],
    ['crate', '크레이트', '곡 ' + list.length + ' · 확정 ' + (e ? confirmedOf(e.id).length : 0)],
    ['mine', '내 트랙', prefs.nick ? mineN + '곡에 이름을 적었어요' : '닉네임을 정하면 모여요'],
    ['kakao', '카톡 송폼', '송폼 링크 한 번에 복사'],
    ['flash', '번개 투표', f && flashOpen(f) ? '토요일 투표 중' : '투표 준비 중'],
    ['past', '지난 발매', (R().archive || []).length + '장'],
    ['notes', '건의함', '라이너 노트에 한 줄'],
    ['desk', '방장 책상', '화면 테마 · 관리자'],
  ];
  openSheet(sheetHead(info().name + ' 목차') + '<ol class="toc">' + rows.map((r, i) => '<li><a href="' + roomHash(null, r[0]) + '" data-act="toc"><span class="num toc-n">' + (i < 1 ? 'A' : i < 3 ? 'A' + (i + 1) : 'B' + (i - 2)) + '</span><span class="toc-t">' + r[1] + '</span><span class="toc-s">' + esc(r[2]) + '</span></a></li>').join('') + '</ol>' +
    '<div class="btnrow"><a class="btn" href="#shelf" data-act="toc">다른 방 판 고르기</a><button type="button" class="btn quiet" data-act="refresh">새로고침</button></div>');
}

/* =================================================================== 이벤트 */

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t || t.disabled) return;
  const a = t.dataset.act;
  const roomOnly = !['retry', 'close', 'rooms-retry', 'add-room', 'nick', 'theme-cycle', 'go-shelf', 'toc', 'close-song'].includes(a);
  if (roomOnly && !st.room) return;
  const s = st.song ? songById(st.song) : null;
  switch (a) {
    case 'close': closeSheet(); break;
    case 'toc': closeSheet(); if (location.hash === t.getAttribute('href')) { e.preventDefault(); const sec = parseHash().sec; if (sec) scrollToSec(sec); } break;
    case 'retry': refresh(true); break;
    case 'refresh': closeSheet(); refresh(true); break;
    case 'rooms-retry': st.rooms = null; renderShelf(); loadRooms(); break;
    case 'add-room': addRoomSheet(); break;
    case 'go-shelf': goShelf(); break;
    case 'go-front':
      if (location.hash !== roomHash()) location.hash = roomHash();
      window.scrollTo({ top: 0, behavior: reduceMotion() ? 'auto' : 'smooth' });
      break;
    case 'index': indexSheet(); break;
    case 'nick': askNick(st.claim ? () => renderSong() : null); break;
    case 'guide-ok': prefs.seenGuide = true; savePrefs(); renderRoom(); toast('맨 아래 방장 책상에서 다시 볼 수 있어요'); break;
    case 'guide-again': prefs.seenGuide = false; savePrefs(); renderRoom(); window.scrollTo(0, 0); break;
    case 'guide-copy': copyText('[' + info().name + ' 합주예약 쓰는 법]\n1. 앞면에서 다음 합주에 갈게요/못 가요/고민 중을 눌러요.\n2. 크레이트에서 곡 판을 눌러 뒤집고, 빈자리에 내 이름을 적어요.\n3. 필요한 파트가 다 차면 확정곡이 돼요.\n4. 하고 싶은 곡이 없으면 [새 판 넣기]로 올려요.\n' + appLink(''), '이용 안내'); break;
    case 'rsvp': {
      const date = t.dataset.date, v = t.dataset.v;
      requireNick(() => {
        const { me } = rsvpOf(date);
        if (v && me && me.status === v && me.name === prefs.nick) { toast('이미 ' + josa(STATUS_LABEL[v], '으로/로') + ' 응답했어요'); return; }
        act('rsvp', { date, name: prefs.nick, status: v }, (r) => {
          r.attendance = r.attendance.filter((x) => !(x.date === date && (x.mine || x.name === prefs.nick)));
          if (v) r.attendance.push({ date, name: prefs.nick, status: v, mine: true });
        }, { ok: () => toast(v ? mdK(date) + ' · ' + josa(STATUS_LABEL[v], '으로/로') + ' 응답했어요' : mdK(date) + ' 응답을 지웠어요') });
      });
      break;
    }
    case 'crate-ev': st.ev = t.dataset.ev; renderRoom(); break;
    case 'add': addSheet(); break;
    case 'close-song': closeSong(); break;
    case 'claim': if (s) requireNick(() => { st.claim = t.dataset.p; st.confirmDrop = ''; renderSong(); }); break;
    case 'claim-no': st.claim = ''; renderSong(); break;
    case 'claim-ok': if (s) { const y = $('#clY'); claimPart(s, t.dataset.p, !!(y && y.checked)); } break;
    case 'drop': st.confirmDrop = t.dataset.p; st.claim = ''; renderSong(); break;
    case 'drop-no': st.confirmDrop = ''; renderSong(); break;
    case 'drop-ok': if (s) dropPart(s, t.dataset.p); break;
    case 'del': if (s) delSheet(s.id); break;
    case 'copy-song': if (s) copyText('[' + info().name + '] ' + s.title + ' - ' + s.artist + ' (' + filled(s) + '/' + s.need.length + ')\n송폼 ' + prettyLink(s.link) + '\n' + (left(s) ? '빈자리: ' + s.need.filter((p) => !s.slots[p]).map((p) => PART_NAME[p]).join(', ') + '\n' : '') + '이름 적기 → ' + appLink('song-' + s.id), '곡 안내'); break;
    case 'copy-ok': { const ne = currentEvent(); if (ne) copyText(kakaoText(ne.id, true), '확정곡 목록'); break; }
    case 'copy-all': { const ne = currentEvent(); if (ne) copyText(kakaoText(ne.id, false), '전체 목록'); break; }
    case 'vote': {
      const date = t.dataset.date;
      requireNick(() => {
        const mine = votesOf(date).some((v) => v.mine);
        act('vote', { date, name: prefs.nick, selected: !mine }, (r) => {
          r.votes = r.votes.filter((v) => !(v.date === date && v.mine));
          if (!mine) r.votes.push({ date, name: prefs.nick, mine: true });
        }, { ok: () => toast(mine ? mdW(date) + ' 투표를 취소했어요' : mdW(date) + '에 투표했어요') });
      });
      break;
    }
    case 'vote-copy': {
      const fe = flashEvent(), ms = fe ? flashMonths(fe) : [];
      if (!ms.length) break;
      copyText('[' + info().name + ' 번개 합주]\n' + ms.map((m) => +m.slice(5) + '월 토요일(' + satsOf(m).map(md).join(', ') + ')').join('\n') + '\n이 중 되는 날에 모두 투표해 주세요. ' + (fe.place || '') + '\n' + appLink('flash'), '투표 안내');
      break;
    }
    case 'past-open': { const k = t.dataset.k; st.pastOpen[k] = !st.pastOpen[k]; renderRoom(); break; }
    case 'ex-toggle-btn': setExamples(!ex.on); break;
    case 'demo-flash': {
      const all = readLS(FLASH_KEY, {});
      if (all[api.currentRoom]) delete all[api.currentRoom];
      else { const b = today(); all[api.currentRoom] = { from: iso(new Date(b.getFullYear(), b.getMonth() + 1, 1)).slice(0, 7), to: iso(new Date(b.getFullYear(), b.getMonth() + 2, 1)).slice(0, 7) }; }
      writeLS(FLASH_KEY, all);
      renderRoom();
      toast(all[api.currentRoom] ? '체험용 번개 투표를 열었어요' : '체험용 번개 투표를 닫았어요');
      if (all[api.currentRoom]) location.hash = roomHash(null, 'flash');
      break;
    }
    case 'theme': case 'theme-cycle': {
      const nx = a === 'theme' ? t.dataset.t : THEMES[(THEMES.indexOf(getTheme()) + 1) % 3];
      try { localStorage.setItem('jamiro-theme', nx); } catch (x) { /* 무시 */ }
      applyTheme(nx);
      if (st.view === 'room') renderRoom(); else renderShelf();
      const b = $(a === 'theme' ? '[data-act="theme"][data-t="' + nx + '"]' : '[data-act="theme-cycle"]'); if (b) b.focus();
      toast('화면 ' + TNAME[nx] + (nx === 'auto' ? ' · 기기 설정을 따라가요' : ''));
      break;
    }
    case 'admin-out': adminOff(); toast('관리자 모드에서 나왔어요'); break;
    default: break;
  }
});

function setExamples(on) {
  ex.on = on; saveEx();
  renderRoomAll();
  toast(on ? '예시 곡 3장을 꺼냈어요. 이 화면에만 보여요' : '예시 곡을 치웠어요');
}

document.addEventListener('change', (e) => {
  if (e.target.matches('[data-act="ex-toggle"]')) setExamples(e.target.checked);
});
document.addEventListener('toggle', (e) => { if (e.target.id === 'kakaoD') st.kakaoOpen = e.target.open; }, true);
document.addEventListener('input', (e) => {
  if (e.target.id === 'q') {
    st.q = e.target.value;
    const box = $('#gigs');
    if (box) box.innerHTML = gigsHtml((R().archive || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1)));
  }
});

window.addEventListener('hashchange', route);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
window.addEventListener('focus', () => refresh());
window.addEventListener('online', () => refresh());
window.addEventListener('offline', () => { st.err = { code: 'offline' }; renderNet(); });
setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen() && !st.claim && !st.confirmDrop) refresh(); }, REFRESH_MS);

/* 조작부는 내려 읽을 땐 비켜 주고, 올리거나 맨 아래에 닿으면 다시 나와요 */
(() => {
  let lastY = window.scrollY, ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      const y = window.scrollY, dy = y - lastY;
      const atEnd = window.innerHeight + y >= document.documentElement.scrollHeight - 80;
      if (y < 120 || atEnd || dy < -6) document.body.classList.remove('deck-away');
      else if (dy > 6) document.body.classList.add('deck-away');
      if (Math.abs(dy) > 6) lastY = y;
      ticking = false;
    });
  }, { passive: true });
})();

/* =================================================================== 시작 */

try { history.scrollRestoration = 'manual'; } catch (e) { /* 무시 */ }
applyTheme(getTheme());
route();
