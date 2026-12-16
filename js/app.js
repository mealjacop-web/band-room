import { createApi, errorText, PARTS, PART_NAME, ROOM_COLORS, ytSearch } from './api.js';

/* =================================================================== 준비 */

const api = createApi(window.BAND_API_URL);
const LIVE = api.mode === 'live';
const REFRESH_MS = 45000;
const VIEWS = ['now', 'songs', 'schedule', 'log'];
const STATUS_LABEL = { go: '갈게요', no: '못 가요', maybe: '고민 중' };

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (o) => JSON.parse(JSON.stringify(o));

/* 기기에 남기는 것: 닉네임, 첫 안내 봤는지, 화면 상태, 내가 보낸 '방장만 보기' 건의 */
const PREF_KEY = 'jamiro-prefs-v1';
const prefs = (() => {
  let p = {};
  try { p = JSON.parse(localStorage.getItem(PREF_KEY)) || {}; } catch (e) { p = {}; }
  return { nick: '', seenGuide: false, mySugg: [], ui: {}, ...p };
})();
const savePrefs = () => { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch (e) { /* 무시 */ } };

const st = {
  room: null,
  loaded: false,
  err: null,
  stale: false,
  inflight: 0,
  ui: { ev: '', filter: 'all', who: '', open: '', calMonth: {}, sel: {}, ...prefs.ui },
  q: '',
  stamp: null, // { id, t } 확정 도장 연출
  lastSugg: null,
  suggOpen: false,
  guideOpen: false,
  kakaoOpen: false,
  adOpen: false,
  adminKey: (() => { try { return sessionStorage.getItem('jamiro-admin') || ''; } catch (e) { return ''; } })(),
  adminSugg: null,
  rooms: null,     // 합주방 목록 (방 고르기 화면)
  roomsErr: null,
};
/* 방을 아직 안 골랐으면 방 고르기 화면 */
const picking = () => !api.currentRoom;
const saveUi = () => { prefs.ui = { ev: st.ui.ev, filter: st.ui.filter, open: st.ui.open }; savePrefs(); };

/* =================================================================== 날짜·말 */

const WD = ['일', '월', '화', '수', '목', '금', '토'];
const pd = (s) => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d || 1); };
const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
const today = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); };
const todayIso = () => iso(today());
const isPast = (s) => s < todayIso();
const addDays = (s, n) => { const d = pd(s); d.setDate(d.getDate() + n); return iso(d); };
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
const goal = () => (R() && R().settings && +R().settings.goal) || 6;
const events = () => (R() ? R().events : []);
const evById = (id) => events().find((e) => e.id === id);
const regular = () => events().filter((e) => e.kind !== 'flash' && e.date).sort((a, b) => (a.date < b.date ? -1 : 1));
const nextEvent = () => regular().find((e) => !isPast(e.date)) || null;
/* 날짜가 아직 없는 정기 합주 (EVENTS / events 탭에서 date 를 비워 둔 줄) */
const pendingEvent = () => events().find((e) => e.kind !== 'flash' && !e.date) || null;
/* 이번 합주 = 다가오는 날짜가 있는 합주, 없으면 날짜를 정하는 중인 합주 */
const currentEvent = () => nextEvent() || pendingEvent();
const flashOpen = (e) => e.kind === 'flash' && flashMonths(e).length > 0;
const flashMonths = (e) => (e.voteFrom ? monthsBetween(e.voteFrom, e.voteTo || e.voteFrom) : []);
function nearestEvent() {
  let best = null;
  events().forEach((e) => {
    const d = e.date ? (isPast(e.date) ? null : e.date) : flashMonths(e).flatMap(satsOf).find((k) => !isPast(k));
    if (d && (!best || d < best[0])) best = [d, e];
  });
  return best ? best[1] : nextEvent();
}

const songsOf = (ev) => (R() ? R().songs.filter((s) => s.eventId === ev).sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0)) : []);
const songById = (id) => R() && R().songs.find((s) => s.id === id);
const filled = (s) => s.need.filter((p) => s.slots[p]).length;
const left = (s) => s.need.length - filled(s);
const songState = (s) => (left(s) === 0 ? 'ok' : left(s) === 1 ? 'one' : 'wait');
const stateLabel = (s) => ({ ok: '확정곡', one: '한 자리 남음', wait: '멤버 모집 중' }[songState(s)]);
const songNo = (s) => songsOf(s.eventId).findIndex((x) => x.id === s.id) + 1;
const confirmedOf = (ev) => songsOf(ev).filter((s) => left(s) === 0);
const isMySlot = (sl) => !!sl && (sl.mine || (!!prefs.nick && sl.name === prefs.nick));
const isMySong = (s) => s.mine || (prefs.nick && s.by === prefs.nick) || s.need.some((p) => isMySlot(s.slots[p]));

function rsvpOf(date) {
  const c = { go: [], no: [], maybe: [] }; let me = null;
  (R() ? R().attendance : []).forEach((a) => { if (a.date !== date) return; if (c[a.status]) c[a.status].push(a.name); if (a.mine) me = a; });
  return { c, me };
}
const goCount = (date) => rsvpOf(date).c.go.length;
const votesOf = (date) => (R() ? R().votes.filter((v) => v.date === date) : []);

/* =================================================================== 토스트·시트 */

let toastTimer;
function toast(msg, kind) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = 'toast on' + (kind === 'error' ? ' err' : '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = 'toast'; }, 3000);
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
  document.body.classList.remove('locked');
  if (lastFocus && document.body.contains(lastFocus)) lastFocus.focus({ preventScroll: true });
}
const sheetOpen = () => !$('#scrim').hidden;
const sheetHead = (title, sub) => '<div class="sh-head"><h3 id="sheetTitle">' + esc(title) + '</h3><button type="button" class="textbtn" data-act="close">닫기</button></div>' + (sub ? '<p class="sh-sub">' + sub + '</p>' : '');

$('#scrim').addEventListener('click', (e) => { if (e.target.id === 'scrim') closeSheet(); });
document.addEventListener('keydown', (e) => {
  if (!sheetOpen()) return;
  if (e.key === 'Escape') { closeSheet(); return; }
  if (e.key === 'Tab') {
    const f = $$('button,input,select,textarea,a[href]', $('#sheet')).filter((x) => !x.disabled && x.offsetParent !== null);
    if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
    else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});

function copyText(text, what) {
  const fallback = () => openSheet(sheetHead('직접 복사해 주세요', '자동 복사가 막혀 있어요. 아래 글을 길게 눌러 복사하세요.') + '<textarea class="copybox" readonly>' + esc(text) + '</textarea>', (sh) => { const ta = sh.querySelector('textarea'); ta.focus(); ta.select(); });
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(() => toast(josa(what, '을/를') + ' 복사했어요'), fallback);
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
  renderAll();
  st.inflight++;
  try {
    const body = { ...payload };
    if (opts.admin && st.adminKey) body.adminKey = st.adminKey;
    const res = await api.send(action, body);
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return true; } // 그새 방을 바꿨다
    if (res && res.room) setRoom(res.room, true);
    if (opts.ok) opts.ok(res);
    return true;
  } catch (e) {
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return false; }
    if (e.code === 'no_room') { leaveRoom(); toast(errorText(e), 'error'); return false; }
    st.room = snap;
    renderAll();
    toast(errorText(e), 'error');
    if (e.code === 'bad_key') adminOff();
    if (['taken', 'not_found', 'name_taken', 'not_owner'].includes(e.code)) setTimeout(() => refresh(), 50);
    return false;
  } finally {
    st.inflight--;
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
  if (changed || !fromWrite) renderAll();
}

let loading = false;
async function refresh(manual) {
  if (picking()) { if (manual) loadRooms(); return; }
  if (loading || st.inflight > 0) return;
  loading = true;
  const roomId = api.currentRoom;
  try {
    const room = await api.load();
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return; } // 그새 방을 바꿨다
    st.err = null; st.stale = false;
    setRoom(room);
    renderNet();
    if (manual) toast('최신 상태로 불러왔어요');
  } catch (e) {
    if (api.currentRoom !== roomId) { setTimeout(() => refresh(), 0); return; }
    if (e.code === 'no_room') { leaveRoom(); toast(errorText(e), 'error'); return; }
    st.err = e;
    if (!st.room && LIVE) {
      try { const c = JSON.parse(localStorage.getItem(cacheKey())); if (c && c.songs) { st.room = c; st.stale = true; } } catch (x) { /* 무시 */ }
    } else if (st.room) st.stale = true;
    st.loaded = true;
    renderAll();
    if (manual) toast(errorText(e), 'error');
  } finally {
    loading = false;
  }
}

/* =================================================================== 머리·상태줄 */

function renderHead() {
  const b = $('#nickBtn');
  b.innerHTML = prefs.nick ? '<b>' + esc(prefs.nick) + '</b><span>님</span>' : '닉네임 정하기';
  b.setAttribute('aria-label', prefs.nick ? '닉네임 ' + prefs.nick + ', 바꾸기' : '닉네임 정하기');
  const ml = $('#modeline');
  if (!LIVE) { ml.hidden = false; ml.textContent = '체험 모드 · 입력은 이 기기에만 저장돼요'; }
  const rl = $('#roomline');
  rl.hidden = picking();
  if (!picking()) {
    const info = api.info;
    rl.innerHTML = (info ? '<span class="rdot" style="background:' + esc(info.colorHex || ROOM_COLORS[info.color] || '') + '"></span><span>' + esc(info.name) + '</span>' : '') +
      '<button type="button" class="textbtn" data-act="rooms">방 바꾸기</button>';
  }
}

/* =================================================================== 합주방 고르기 (임시 화면 — 새 디자인 전까지) */

async function loadRooms() {
  st.roomsErr = null;
  try {
    st.rooms = await api.listRooms();
  } catch (e) {
    st.roomsErr = e;
  }
  if (picking()) renderAll();
}

function renderRooms() {
  const v = $('#v-rooms');
  let h = '<div class="pagehead"><h2 id="h-rooms">합주방 고르기</h2></div>';
  if (st.roomsErr) {
    h += '<div class="empty err"><p>' + esc(errorText(st.roomsErr)) + '</p><button class="btn solid" type="button" data-act="rooms-retry">다시 불러오기</button></div>';
  } else if (!st.rooms) {
    h += '<p class="sub">불러오는 중…</p>';
  } else if (!st.rooms.length) {
    h += '<p class="sub">아직 열린 합주방이 없어요.</p>';
  } else {
    h += '<ul class="roomlist">' + st.rooms.map((r) => {
      const bits = [];
      if (r.next) bits.push(r.next.date ? '다음 합주 ' + mdK(r.next.date) : '날짜를 정하는 중');
      bits.push('곡 ' + (r.songs || 0), '확정 ' + (r.confirmed || 0));
      if (r.next && r.next.date) bits.push('갈게요 ' + (r.going || 0));
      return '<li><button type="button" class="btn" data-act="pick-room" data-room="' + esc(r.id) + '"><span class="rdot" style="background:' + esc(r.colorHex || ROOM_COLORS[r.color] || '') + '"></span><span>' + esc(r.name) +
        (r.subtitle ? ' <small>' + esc(r.subtitle) + '</small>' : '') + '<small>' + esc(bits.join(' · ')) + '</small></span></button></li>';
    }).join('') + '</ul>';
  }
  h += '<details id="roomAddD"><summary>합주방 추가 (방장)</summary><form id="roomAddF" class="adform" novalidate>' +
    '<div class="field"><label for="raN">방 이름</label><input id="raN" maxlength="20" required></div>' +
    '<div class="field"><label for="raS">한 줄 소개</label><input id="raS" maxlength="30" placeholder="합주예약 시스템"></div>' +
    '<div class="field"><label for="raC">색</label><div class="select"><select id="raC">' + Object.keys(ROOM_COLORS).map((c) => '<option value="' + c + '">' + c + '</option>').join('') + '</select></div></div>' +
    (LIVE ? '<div class="field"><label for="raK">방장 비밀번호</label><input id="raK" type="password" autocomplete="current-password"></div>' : '<p class="adnote">체험 모드에서는 이 기기에만 방이 생겨요.</p>') +
    '<button class="btn solid" type="submit">방 만들기</button></form></details>';
  v.innerHTML = h;
  $('#roomAddF').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = $('#raN').value.trim();
    if (!name) { toast('방 이름을 적어 주세요', 'error'); return; }
    try {
      const res = await api.send('addRoom', { key: LIVE ? $('#raK').value : '', name, subtitle: $('#raS').value.trim(), color: $('#raC').value });
      st.rooms = res.rooms || st.rooms;
      renderAll();
      toast(josa(name, '을/를') + ' 만들었어요');
    } catch (err) {
      toast(errorText(err), 'error');
    }
  });
}

function enterRoom(id) {
  api.currentRoom = id;
  st.room = null; st.loaded = false; st.err = null; st.stale = false;
  st.adminSugg = null; st.ui.ev = ''; st.ui.open = ''; st.ui.calMonth = {}; st.ui.sel = {};
  location.hash = '#now';
  renderHead(); route(); skeleton();
  window.scrollTo(0, 0);
  refresh();
}

function leaveRoom() {
  closeSheet();
  api.currentRoom = '';
  st.room = null; st.loaded = false; st.err = null; st.stale = false; st.rooms = null;
  renderAll();
  window.scrollTo(0, 0);
  loadRooms();
}
function renderNet() {
  const n = $('#netbar');
  if (st.err && st.room) {
    n.hidden = false;
    n.innerHTML = '<span>' + (st.err.code === 'offline' ? '인터넷 연결이 끊겼어요.' : '서버와 연결이 불안정해요.') + ' 마지막으로 불러온 내용이에요.</span><button type="button" class="textbtn" data-act="retry">다시 불러오기</button>';
  } else { n.hidden = true; n.innerHTML = ''; }
}

/* =================================================================== 이번 합주 */

function rsvpBlock(date, full) {
  const { c, me } = rsvpOf(date);
  const btn = (k) => '<button type="button" data-act="rsvp" data-date="' + date + '" data-v="' + k + '" aria-pressed="' + (!!me && me.status === k) + '">' + STATUS_LABEL[k] + '</button>';
  let h = '<div class="seg" role="group" aria-label="' + esc(mdK(date)) + ' 참석 응답">' + btn('go') + btn('no') + btn('maybe') + '</div>';
  h += '<div class="tally"><span>갈게요 <b class="num">' + c.go.length + '</b></span><span>못 가요 <b class="num">' + c.no.length + '</b></span><span>고민 중 <b class="num">' + c.maybe.length + '</b></span>' +
    (me ? '<button type="button" class="textbtn" data-act="rsvp" data-date="' + date + '" data-v="">응답 취소</button>' : '') + '</div>';
  if (full) {
    h += '<dl class="names">' + ['go', 'no', 'maybe'].map((k) => '<div><dt>' + STATUS_LABEL[k] + '</dt><dd>' + (c[k].length ? esc(c[k].join(', ')) : '<span class="sub">아직 없어요</span>') + '</dd></div>').join('') + '</dl>';
  } else if (c.go.length) {
    h += '<p class="who-go">' + esc(c.go.join(', ')) + ' <span class="sub">님이 온대요</span></p>';
  }
  return h;
}

function ticket(e) {
  if (!e.date) {
    return '<article class="ticket tk-pending" aria-label="' + esc(e.name) + ', 날짜를 정하는 중">' +
      '<span class="tk-tape" aria-hidden="true"></span>' +
      '<div class="tk-main">' +
        '<p class="tk-kind">' + esc(e.name) + (e.season ? ' · ' + esc(e.season) : '') + '</p>' +
        '<p class="tk-date tk-tbd"><span class="num" aria-hidden="true">?.??</span><span class="tk-wd">날짜를 정하는 중이에요</span></p>' +
        '<p class="tk-meta"><b>' + esc(e.place || '장소도 곧 알려 드려요') + '</b><span>정해지면 여기에 바로 떠요</span></p>' +
      '</div>' +
      '<div class="tk-stub">' +
        '<span class="tk-dday tk-soon">곧<br>공지</span>' +
        '<span class="tk-go">곡은 지금부터<b>모아요</b></span>' +
      '</div>' +
    '</article>';
  }
  const d = pd(e.date), n = daysTo(e.date);
  return '<article class="ticket" aria-label="' + esc(e.name + ' ' + mdK(e.date) + ' ' + e.place) + '">' +
    '<span class="tk-tape" aria-hidden="true"></span>' +
    '<div class="tk-main">' +
      '<p class="tk-kind">' + esc(e.name) + (e.season ? ' · ' + esc(e.season) : '') + '</p>' +
      '<p class="tk-date"><span class="num">' + (d.getMonth() + 1) + '.' + d.getDate() + '</span><span class="tk-wd">' + WD[d.getDay()] + '요일</span></p>' +
      '<p class="tk-meta"><b>' + esc(e.place || '장소 미정') + '</b><span>' + esc(e.time || '시간 미정') + '</span></p>' +
    '</div>' +
    '<div class="tk-stub">' +
      '<span class="tk-dday num' + (n <= 7 ? ' soon' : '') + '">' + dday(e.date) + '</span>' +
      '<span class="tk-go">갈게요<b><span class="num">' + goCount(e.date) + '</span>명</b></span>' +
    '</div>' +
  '</article>';
}

/* 유튜브 검색 링크는 카톡에서 읽히게: %EB%B8… 대신 한글 그대로, 띄어쓰기는 + */
function prettyLink(u) {
  const m = /^(https:\/\/www\.youtube\.com\/results\?search_query=)(.*)$/.exec(u || '');
  if (!m) return u;
  try { return m[1] + decodeURIComponent(m[2]).replace(/[\s#&?]+/g, '+'); } catch (e) { return u; }
}

function kakaoText(ev, onlyOk) {
  const e = evById(ev), list = songsOf(ev), ok = list.filter((s) => left(s) === 0), wait = list.filter((s) => left(s) > 0);
  const line = (s) => songNo(s) + '. ' + s.title + ' - ' + s.artist + ' (' + filled(s) + '/' + s.need.length + ')\n' + prettyLink(s.link);
  let out = '[자미로콰이방] ' + e.name + (e.date ? ' · ' + mdK(e.date) : ' · 날짜 미정') + ' 송폼\n확정곡 ' + ok.length + '/' + goal() + '\n\n■ 확정곡\n' + (ok.length ? ok.map(line).join('\n') : '아직 없어요');
  if (!onlyOk) out += '\n\n■ 멤버 모집 중\n' + (wait.length ? wait.map(line).join('\n') : '없어요');
  return out;
}

function renderNow() {
  const v = $('#v-now');
  const e = currentEvent();
  let h = '<div class="pagehead"><h2 id="h-now">이번 합주</h2></div>';
  if (!e) {
    v.innerHTML = h + '<div class="empty"><p class="hand">날짜를 정하는 중이에요</p><p>합주 날짜가 정해지면 여기에 티켓이 붙어요. 그때 참석 응답과 곡 모으기가 열려요.</p><a class="btn" href="#schedule">일정 보기</a></div>';
    return;
  }
  const list = songsOf(e.id), ok = confirmedOf(e.id).length, G = goal();
  h += '<div class="now-grid"><div class="now-a">';
  h += ticket(e);
  if (e.date) h += '<div class="rsvp"><p class="q">이 날 올 수 있어요?' + (prefs.nick ? '' : '<span>누르면 닉네임부터 물어봐요</span>') + '</p>' + rsvpBlock(e.date) + '</div>';
  else h += '<div class="rsvp rsvp-off"><p class="q">참석 응답은 날짜가 정해지면 열려요</p><p class="sec-note">카톡방에 날짜가 올라오면 여기서 갈게요·못 가요·고민 중을 누를 수 있어요. 그 전에 하고 싶은 곡부터 올려 두세요.</p></div>';
  if (!prefs.seenGuide) {
    h += '<details class="guide"' + (st.guideOpen ? ' open' : '') + ' id="guideD"><summary><span class="g-q">처음 오셨나요?</span><span class="g-more">쓰는 법 보기</span></summary><ol>' +
      '<li>오른쪽 위에서 닉네임을 한 번 정해요.</li>' +
      '<li>날짜가 정해지면 이번 합주에 갈 수 있는지 바로 위에서 응답해요.</li>' +
      '<li>곡 탭에서 하고 싶은 곡의 빈 파트에 참여해요. 필요한 파트가 다 차면 확정곡이 돼요.</li>' +
      '<li>하고 싶은 곡이 없으면 직접 올려요.</li></ol>' +
      '<div class="btnrow"><button class="btn solid" type="button" data-act="guide-ok">알겠어요</button><button class="btn" type="button" data-act="guide-copy">카톡 공지용 복사</button></div></details>';
  }
  h += '<section class="sec sec-ok" aria-labelledby="h-ok"><div class="sec-h"><h3 id="h-ok">확정곡</h3><span class="scribble">' + G + '곡 모이면 셋리스트 완성!</span></div>' +
    '<div class="prog"><p class="big num" aria-label="확정곡 ' + ok + '곡, 목표 ' + G + '곡">' + ok + '<i>/' + G + '</i></p><div class="ticks" aria-hidden="true">' +
    Array.from({ length: G }, (_, i) => '<i' + (i < ok ? ' class="f"' : '') + '></i>').join('') + '</div></div>' +
    '<p class="sec-note">필요한 파트가 모두 차면 확정곡이 돼요. ' + (list.length ? '올라온 ' + list.length + '곡 중 ' + (list.length - ok) + '곡이 멤버를 모으고 있어요.' : '아직 올라온 곡이 없어요. 첫 곡이 올라오면 여기 눈금이 채워져요.') + '</p>' +
    '<div class="btnrow"><a class="btn" href="#songs" data-act="goev" data-ev="' + e.id + '">곡 보러 가기</a></div></section>';

  h += '<section class="sec sec-tape" aria-labelledby="h-mine"><div class="sec-h"><h3 id="h-mine" class="taped">내 파트</h3>' + (prefs.nick ? '<span class="sec-aside">' + esc(prefs.nick) + '</span>' : '') + '</div>';
  if (!prefs.nick) {
    h += '<p class="sec-note">닉네임을 정하면 내가 맡은 파트가 여기 모여요.</p><div class="btnrow"><button class="btn" type="button" data-act="nick">닉네임 정하기</button></div>';
  } else {
    const mine = list.map((s) => [s, s.need.filter((p) => isMySlot(s.slots[p]))]).filter(([, ps]) => ps.length);
    if (!mine.length) h += '<p class="sec-note">' + (list.length ? '아직 참여한 파트가 없어요. 곡 탭에서 빈자리를 골라 보세요.' : '아직 올라온 곡이 없어서 맡은 파트도 없어요. 첫 곡을 올리면 내 파트도 고를 수 있어요.') + '</p>';
    else h += '<ul class="rows" id="myParts">' + mine.map(([s, ps]) => '<li class="row row-song"><span class="n num">' + songNo(s) + '</span><span class="row-t"><span class="t">' + esc(s.title) + '</span><span class="a">' + esc(s.artist) + '</span>' +
      '<span class="pts">' + ps.map((p) => '<span class="pt">' + PART_NAME[p] + (s.slots[p].transferable ? '<small> · 양보 가능</small>' : '') + '</span>').join('') + '</span></span>' +
      '<span class="row-side"><span class="mark ' + songState(s) + '">' + stateLabel(s) + ' <span class="num">' + filled(s) + '/' + s.need.length + '</span></span></span></li>').join('') + '</ul>';
  }
  h += '</section></div><div class="now-b">';

  h += '<section class="sec sec-pl" aria-labelledby="h-pl"><div class="sec-h"><h3 id="h-pl">송폼 재생목록</h3><span class="scribble mint">' + (list.length ? '지금까지 ' + list.length + '곡 올라왔어요' : '첫 곡을 기다려요') + '</span></div>';
  if (!list.length) h += '<div class="empty mini"><p class="hand">첫 곡을 올려 주세요</p><p class="sec-note">하고 싶은 곡을 올리면 송폼 링크와 함께 여기 쌓여요. 다른 멤버가 빈 파트에 참여할 수 있어요.</p><button class="btn hot" type="button" data-act="add">곡 올리기</button></div>';
  else {
    h += '<ol class="rows">' + list.map((s) => '<li class="row row-song"><span class="n num">' + songNo(s) + '</span><span class="row-t"><span class="t">' + esc(s.title) + '</span>' +
      '<a class="a link44" href="' + esc(s.link) + '" target="_blank" rel="noopener">' + esc(s.artist) + ' · 송폼 듣기</a></span>' +
      '<span class="row-side"><span class="mark ' + songState(s) + '">' + stateLabel(s) + ' <span class="num">' + filled(s) + '/' + s.need.length + '</span></span>' +
      '<button type="button" class="textbtn" data-act="copy-one" data-id="' + s.id + '">링크 복사</button></span></li>').join('') + '</ol>';
  }
  h += '<div class="btnrow"><button class="btn solid" type="button" data-act="copy-ok"' + (ok ? '' : ' disabled aria-describedby="copyOkHint"') + '>확정곡만 복사</button>' +
    '<button class="btn" type="button" data-act="copy-all"' + (list.length ? '' : ' disabled') + '>전체 복사</button></div>' +
    (ok ? '' : '<p class="hint" id="copyOkHint">' + (list.length ? '확정곡이 생기면 [확정곡만 복사]를 누를 수 있어요.' : '곡이 올라오면 카톡에 붙일 목록을 복사할 수 있어요.') + '</p>');
  if (list.length) h += '<details class="kakao-d" id="kakaoD"' + (st.kakaoOpen ? ' open' : '') + '><summary>카톡에는 이렇게 붙어요</summary><pre class="kakao">' + esc(kakaoText(e.id, false)) + '</pre></details>';
  h += '</section></div></div>';
  v.innerHTML = h;
}

/* =================================================================== 곡 */

const STAMP_MS = 520;
function stampHtml(s) {
  let cls = 'stamp', style = '';
  if (st.stamp && st.stamp.id === s.id) {
    const el = Date.now() - st.stamp.t;
    if (el < STAMP_MS) { cls += ' new'; style = ' style="animation-delay:-' + el + 'ms"'; }
  }
  return '<span class="' + cls + '"' + style + ' aria-hidden="true">확정</span>';
}

function slotHtml(s, p) {
  const need = s.need.includes(p), sl = s.slots[p];
  if (!need) return '<div class="slot none"><span class="p">' + PART_NAME[p] + '</span><span class="who">파트 없음</span></div>';
  const lab = esc(s.title) + ' ' + PART_NAME[p];
  if (sl) {
    return '<button type="button" class="slot taken' + (isMySlot(sl) ? ' mine' : '') + '" data-act="slot" data-id="' + s.id + '" data-p="' + p + '" aria-label="' + lab + ', ' + esc(sl.name) + (sl.transferable ? ', 양보 가능' : '') + '">' +
      '<span class="p">' + PART_NAME[p] + '</span><span class="who">' + esc(sl.name) + '</span>' + (sl.transferable ? '<span class="yield">양보 가능</span>' : '') + '</button>';
  }
  return '<button type="button" class="slot empty" data-act="slot" data-id="' + s.id + '" data-p="' + p + '" aria-label="' + lab + ', 빈자리, 참여하기"><span class="p">' + PART_NAME[p] + '</span><span class="who">+ 참여하기</span></button>';
}

function songHtml(s) {
  const stt = songState(s);
  const canDel = s.mine || !!st.adminKey;
  return '<article class="song' + (stt === 'ok' ? ' is-ok' : '') + '" id="song-' + esc(s.id) + '" aria-labelledby="t-' + esc(s.id) + '">' +
    (stt === 'ok' ? stampHtml(s) : '') +
    '<header class="song-h"><span class="no num">' + songNo(s) + '</span>' +
      '<div class="song-tt"><h3 id="t-' + esc(s.id) + '">' + esc(s.title) + '</h3>' +
      '<p class="song-by"><a class="link44" href="' + esc(s.link) + '" target="_blank" rel="noopener">' + esc(s.artist) + ' · 송폼 듣기</a></p>' +
      '<p class="song-meta"><span class="mark ' + stt + '">' + stateLabel(s) + '</span><span class="cnt num">' + filled(s) + '/' + s.need.length + '</span><span class="sub">올린 사람 ' + esc(s.by) + '</span></p></div></header>' +
    '<div class="parts">' + PARTS.map((p) => slotHtml(s, p)).join('') + '</div>' +
    (canDel ? '<div class="song-foot"><button type="button" class="textbtn" data-act="del" data-id="' + esc(s.id) + '">곡 내리기' + (s.mine ? '' : ' (관리자)') + '</button></div>' : '') +
  '</article>';
}

function eventOptions(sel) {
  return events().map((x) => '<option value="' + esc(x.id) + '"' + (x.id === sel ? ' selected' : '') + '>' + esc(x.name) + (x.date ? ' · ' + md(x.date) + ' (' + WD[pd(x.date).getDay()] + ')' : x.kind === 'flash' ? (flashOpen(x) ? ' · 날짜 투표 중' : ' · 날짜 미정') : ' · 날짜 정하는 중') + '</option>').join('');
}

function renderSongs() {
  const u = st.ui;
  if (!evById(u.ev)) u.ev = (currentEvent() || events()[0] || {}).id || '';
  const all = songsOf(u.ev);
  const people = new Set();
  all.forEach((s) => s.need.forEach((p) => { if (s.slots[p]) people.add(s.slots[p].name); }));
  if (u.who && !people.has(u.who)) u.who = '';
  const defs = [['all', '전체', () => true], ['mine', '내 곡', isMySong], ['one', '한 자리 남음', (s) => left(s) === 1]];
  PARTS.forEach((p) => defs.push(['p:' + p, PART_NAME[p] + ' 빈자리', (s) => s.need.includes(p) && !s.slots[p]]));
  const f = (defs.find((d) => d[0] === u.filter) || defs[0]);
  const list = all.filter(f[2]).filter((s) => !u.who || s.need.some((p) => s.slots[p] && s.slots[p].name === u.who));

  let h = '<div class="pagehead"><h2 id="h-songs">곡</h2><p class="lede">하고 싶은 곡의 빈자리에 참여해요. 필요한 파트가 다 차면 확정곡이 돼요.</p></div>';
  h += '<div class="songs-top"><div class="field"><label for="evSel">어느 합주인가요?</label><div class="select"><select id="evSel">' + eventOptions(u.ev) + '</select></div></div>' +
    '<button class="btn hot" type="button" data-act="add">곡 올리기</button></div>';
  if (!events().length) {
    $('#v-songs').innerHTML = h.replace('<button class="btn hot" type="button" data-act="add">곡 올리기</button>', '') +
      '<div class="empty"><p class="hand">합주를 정하는 중이에요</p><p>합주가 생기면 곡을 올리고 빈 파트에 참여할 수 있어요.</p></div>';
    return;
  }
  h += '<p class="count-line">올라온 곡 <b class="num">' + all.length + '</b><span class="dot">·</span>확정곡 <b class="num">' + confirmedOf(u.ev).length + '</b><span class="dot">·</span>목표 <b class="num">' + goal() + '</b></p>';
  const chip = (d, label) => '<button type="button" class="chip" data-act="filter" data-f="' + d[0] + '" aria-pressed="' + (u.filter === d[0]) + '"' + (label !== d[1] ? ' aria-label="' + d[1] + ' ' + all.filter(d[2]).length + '곡"' : '') + '>' + label + '<b class="num">' + all.filter(d[2]).length + '</b></button>';
  if (all.length) h += '<div class="chips" role="group" aria-label="곡 거르기">' + defs.slice(0, 3).map((d) => chip(d, d[1])).join('') + '</div>';
  if (all.length) h += '<div class="chips parts-f" role="group" aria-label="파트별 빈자리"><span class="chip-lab">빈자리</span>' + defs.slice(3).map((d) => chip(d, PART_NAME[d[0].slice(2)])).join('') + '</div>';
  if (all.length) h += '<div class="tools"><label for="whoSel">참여자</label><div class="select"><select id="whoSel"><option value="">모두</option>' +
    [...people].sort((a, b) => a.localeCompare(b, 'ko')).map((n) => '<option' + (u.who === n ? ' selected' : '') + '>' + esc(n) + '</option>').join('') + '</select></div>' +
    '<button class="btn quiet" type="button" data-act="refresh">새로고침</button></div>';

  if (!all.length) {
    const e = evById(u.ev);
    h += '<div class="empty empty-songs"><p class="hand">첫 곡을 올려 주세요</p><p>' + esc(e ? e.name : '이 합주') + '에서 하고 싶은 곡이 있으면 먼저 올려 주세요. 보컬·기타·베이스·드럼·키보드 중 필요한 파트를 고르면, 다른 멤버가 빈자리에 참여할 수 있어요.</p><button class="btn solid" type="button" data-act="add">곡 올리기</button></div>';
  } else if (!list.length) {
    h += '<div class="empty"><p>조건에 맞는 곡이 없어요.</p><button class="btn" type="button" data-act="filter" data-f="all">전체 보기</button></div>';
  } else {
    h += '<div class="songlist">' + list.map(songHtml).join('') + '</div>';
  }
  if (all.length) h += '<p class="note">빈자리를 누르면 저장된 닉네임으로 참여해요. 여러 파트를 한 번에 고를 수 있고, 내 자리를 다시 누르면 취소할 수 있어요.</p>';
  $('#v-songs').innerHTML = h;
}

/* =================================================================== 닉네임 */

function askNick(then) {
  openSheet(sheetHead('닉네임', '한 번 정하면 이 휴대폰에 저장돼서 참석 응답·파트 참여에 자동으로 들어가요.') +
    '<form id="nickF" novalidate><div class="field"><label for="nickI">카톡방에서 쓰는 이름</label><input id="nickI" maxlength="12" autocomplete="nickname" enterkeyhint="done" value="' + esc(prefs.nick) + '" autofocus></div>' +
    '<div class="btnrow"><button class="btn solid wide" type="submit">저장할게요</button></div></form>', (sh) => {
    sh.querySelector('#nickF').addEventListener('submit', (e) => {
      e.preventDefault();
      const v = sh.querySelector('#nickI').value.trim();
      if (!v) { toast('닉네임을 적어 주세요', 'error'); return; }
      prefs.nick = v; savePrefs(); closeSheet(); renderAll();
      toast(josa(v + ' 님', '으로/로') + ' 저장했어요');
      if (then) then();
    });
  });
}
const requireNick = (fn) => (prefs.nick ? fn() : askNick(fn));

/* =================================================================== 참여·취소 */

function slotSheet(id, p) {
  const s = songById(id); if (!s) return;
  const sl = s.slots[p];
  const title = s.title + ' · ' + PART_NAME[p];
  if (sl) {
    const canCancel = sl.mine || !!st.adminKey;
    let body = '';
    if (sl.mine) body = '<p>내가 참여한 자리예요.' + (sl.transferable ? ' 양보 가능으로 표시돼 있어요.' : '') + '</p>';
    else if (isMySlot(sl)) body = '<p>내 닉네임으로 된 자리지만 다른 기기에서 남겼어요. 취소는 그 기기에서 하거나 방장에게 말해 주세요.</p>';
    else body = '<p><b>' + esc(sl.name) + '</b> 님 자리예요. ' + (sl.transferable ? '양보 가능으로 표시돼 있으니 카톡방에서 이야기해 보세요.' : '다른 빈자리를 찾아보거나 카톡방에서 이야기해 보세요.') + '</p>';
    openSheet(sheetHead(title) + body + '<div class="btnrow">' +
      (canCancel ? '<button class="btn solid" type="button" id="drop">' + (sl.mine ? '참여 취소' : '이 자리 비우기 (관리자)') + '</button>' : '') +
      '<button class="btn" type="button" data-act="close">닫기</button></div>', (sh) => {
      const d = sh.querySelector('#drop');
      if (d) d.onclick = () => {
        closeSheet();
        act('cancel', { songId: s.id, part: p }, (r) => { const x = r.songs.find((y) => y.id === s.id); if (x) delete x.slots[p]; }, { admin: !sl.mine,
          ok: () => toast(PART_NAME[p] + ' 참여를 취소했어요') });
      };
    });
    return;
  }
  requireNick(() => {
    const empties = s.need.filter((k) => !s.slots[k]);
    openSheet(sheetHead(s.title + ' 참여하기', esc(s.artist) + ' · 남은 자리 ' + empties.length + '개 · 여러 파트를 한 번에 고를 수 있어요') +
      '<form id="joinF" novalidate><fieldset class="partpick"><legend>파트</legend>' + empties.map((k) => '<label><input type="checkbox" name="pp" value="' + k + '"' + (k === p ? ' checked' : '') + '><span>' + PART_NAME[k] + '</span></label>').join('') + '</fieldset>' +
      '<div class="field"><label for="jn">닉네임</label><input id="jn" value="' + esc(prefs.nick) + '" maxlength="12" autocomplete="nickname"></div>' +
      '<label class="check"><input type="checkbox" id="jy"><span>양보 가능 <small>다른 사람이 원하면 넘겨줄 수 있어요</small></span></label>' +
      '<div id="nickAsk"></div>' +
      '<div class="btnrow" id="joinBtns"><button class="btn solid wide" type="submit">선택한 파트 참여하기</button></div></form>', (sh) => {
      const commit = (name) => {
        const ps = $$('input[name=pp]:checked', sh).map((i) => i.value);
        const y = sh.querySelector('#jy').checked;
        const wasLeft = left(s);
        const willOk = wasLeft > 0 && wasLeft === ps.length;
        closeSheet();
        if (willOk) st.stamp = { id: s.id, t: Date.now() };
        act('apply', { songId: s.id, parts: ps, name, transferable: y }, (r) => {
          const x = r.songs.find((q) => q.id === s.id);
          ps.forEach((k) => { x.slots[k] = { name, transferable: y, mine: true }; });
        }, {
          ok: () => toast(willOk ? s.title + ', 확정곡이 됐어요!' : ps.map((k) => PART_NAME[k]).join(', ') + ' 자리에 참여했어요 · ' + (filled(s) + ps.length) + '/' + s.need.length),
        }).then((ok) => { if (!ok) st.stamp = null; });
      };
      sh.querySelector('#joinF').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const ps = $$('input[name=pp]:checked', sh);
        const n = sh.querySelector('#jn').value.trim();
        if (!ps.length) { toast('파트를 하나 이상 골라 주세요', 'error'); return; }
        if (!n) { toast('닉네임을 적어 주세요', 'error'); return; }
        if (prefs.nick && n !== prefs.nick) {
          const box = sh.querySelector('#nickAsk');
          box.innerHTML = '<div class="ask" role="alert"><p><b>이 이름으로 바꿀까요?</b></p><p class="small">저장된 닉네임은 ' + esc(josa(prefs.nick, '이에요/예요')) + '. 바꿔도 이 기기에서 참여한 파트는 내 파트에 그대로 모여요.</p>' +
            '<div class="btnrow"><button class="btn solid" type="button" id="askYes">' + esc(josa(n, '으로/로')) + ' 바꾸고 참여</button><button class="btn" type="button" id="askNo">' + esc(josa(prefs.nick, '으로/로')) + ' 참여</button></div></div>';
          sh.querySelector('#joinBtns').hidden = true;
          sh.querySelector('#askYes').onclick = () => { prefs.nick = n; savePrefs(); renderHead(); commit(n); };
          sh.querySelector('#askNo').onclick = () => commit(prefs.nick);
          sh.querySelector('#askYes').focus();
          return;
        }
        commit(n);
      });
    });
  });
}

function addSheet() {
  requireNick(() => {
    openSheet(sheetHead('곡 올리기') + '<form id="addF" novalidate>' +
      '<div class="field"><label for="ae">어느 합주인가요?</label><div class="select"><select id="ae">' + eventOptions(st.ui.ev) + '</select></div></div>' +
      '<div class="field"><label for="at">곡명</label><input id="at" maxlength="80" autocomplete="off" autofocus></div>' +
      '<div class="field"><label for="aa">아티스트</label><input id="aa" maxlength="60" autocomplete="off"></div>' +
      '<div class="field"><label for="au">유튜브 링크 <small>비우면 유튜브 검색 링크가 들어가요</small></label><input id="au" type="url" inputmode="url" maxlength="300" placeholder="https://youtu.be/..."></div>' +
      '<fieldset class="partpick"><legend>필요한 파트</legend>' + PARTS.map((p) => '<label><input type="checkbox" name="np" value="' + p + '" checked><span>' + PART_NAME[p] + '</span></label>').join('') + '</fieldset>' +
      '<div class="field"><label for="ab">올린 사람</label><input id="ab" value="' + esc(prefs.nick) + '" maxlength="12"></div>' +
      '<div class="btnrow"><button class="btn solid wide" type="submit">올리기</button></div></form>', (sh) => {
      sh.querySelector('#addF').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const title = sh.querySelector('#at').value.trim(), artist = sh.querySelector('#aa').value.trim();
        let link = sh.querySelector('#au').value.trim();
        const by = sh.querySelector('#ab').value.trim() || prefs.nick, eventId = sh.querySelector('#ae').value;
        const need = $$('input[name=np]:checked', sh).map((i) => i.value);
        if (!title || !artist) { toast('곡명과 아티스트를 적어 주세요', 'error'); return; }
        if (!need.length) { toast('필요한 파트를 하나 이상 골라 주세요', 'error'); return; }
        if (link && !/^https?:\/\//i.test(link)) { toast('링크는 https:// 로 시작해야 해요', 'error'); return; }
        closeSheet();
        st.ui.ev = eventId; st.ui.filter = 'all'; st.ui.who = ''; saveUi();
        const tmp = 'tmp' + Date.now();
        act('addSong', { eventId, title, artist, link, need, by, name: prefs.nick }, (r) => {
          r.songs.push({ id: tmp, eventId, title, artist, link: link || ytSearch(artist + ' ' + title), by, need, slots: {}, mine: true, createdAt: new Date().toISOString() });
        }, {
          ok: () => {
            const e = evById(eventId);
            const s = songsOf(eventId).filter((x) => x.mine && x.title === title).pop();
            toast((e ? e.name + '에 ' : '') + josa(title, '을/를') + ' 올렸어요' + (s ? ' · ' + songNo(s) + '번' : ''));
            if (s) { const el = document.getElementById('song-' + s.id); if (el) el.scrollIntoView({ block: 'center' }); }
          },
        });
        location.hash = '#songs';
      });
    });
  });
}

function delSheet(id) {
  const s = songById(id); if (!s) return;
  openSheet(sheetHead('곡 내리기') + '<p>' + esc(josa(s.title, '을/를')) + ' 목록에서 내릴까요? 참여한 파트 정보도 함께 지워져요.</p>' +
    '<div class="btnrow"><button class="btn solid" type="button" id="yes">내릴게요</button><button class="btn" type="button" data-act="close">그대로 둘게요</button></div>', (sh) => {
    sh.querySelector('#yes').onclick = () => {
      closeSheet();
      act('removeSong', { songId: id }, (r) => { r.songs = r.songs.filter((x) => x.id !== id); }, { admin: !s.mine, ok: () => toast('곡을 내렸어요') });
    };
  });
}

/* =================================================================== 일정 */

const RING = '<svg class="ring" viewBox="0 0 50 44" preserveAspectRatio="none" aria-hidden="true"><path d="M27 4 C12 3 3 12 4 23 C5 35 17 41 29 39 C42 37 48 28 46 18 C44 9 35 3 22 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
const okDates = (e) => [addDays(e.date, -7), e.date, addDays(e.date, 7)].filter((k) => !isPast(k));

function calendar(e, ym, selDate) {
  const y = +ym.slice(0, 4), m = +ym.slice(5, 7) - 1;
  const first = new Date(y, m, 1), days = new Date(y, m + 1, 0).getDate();
  let h = '<div class="cal" role="group" aria-label="' + y + '년 ' + (m + 1) + '월">';
  WD.forEach((w, i) => { h += '<span class="w' + (i === 6 ? ' sat' : '') + '" aria-hidden="true">' + w + '</span>'; });
  for (let i = 0; i < first.getDay(); i++) h += '<span class="x"></span>';
  const allowed = e.date ? okDates(e) : [];
  const tIso = todayIso();
  for (let d = 1; d <= days; d++) {
    const dt = new Date(y, m, d), k = iso(dt), sat = dt.getDay() === 6, past = isPast(k);
    const isToday = k === tIso ? ' today' : '';
    if (e.kind === 'flash') {
      const vs = votesOf(k), mine = vs.some((v) => v.mine), can = sat && !past;
      const c = sat ? vs.length + '표' : '';
      h += '<button type="button" class="d' + (sat ? ' sat' : '') + (mine ? ' voted' : '') + isToday + '" ' + (can ? 'data-act="vote" data-date="' + k + '"' : 'disabled') +
        ' aria-pressed="' + mine + '" aria-label="' + mdK(k) + (sat ? ', ' + c : '') + (mine ? ', 내가 투표함' : '') + '"><span class="dn">' + d + '</span>' + (c ? '<span class="c">' + c + '</span>' : '') + '</button>';
    } else {
      const plan = k === e.date, can = allowed.includes(k), sel = can && selDate === k;
      const c = can || plan ? goCount(k) + '명' : '';
      h += '<button type="button" class="d' + (sat ? ' sat' : '') + (plan ? ' plan' : '') + isToday + '" ' + (can ? 'data-act="pick" data-ev="' + e.id + '" data-date="' + k + '"' : 'disabled') +
        ' aria-pressed="' + sel + '" aria-label="' + mdK(k) + (plan ? ', 합주 예정일' : '') + (c ? ', 갈게요 ' + c : '') + '"><span class="dn">' + d + '</span>' + (c ? '<span class="c">' + c + '</span>' : '') + (plan ? RING : '') + '</button>';
    }
  }
  const tail = (7 - ((first.getDay() + days) % 7)) % 7;
  for (let i = 0; i < tail; i++) h += '<span class="x"></span>';
  return h + '</div>';
}

function noticeBlock(ym) {
  const nt = (R().notices || {})[ym] || '', mo = +ym.slice(5, 7);
  return '<div class="notice"><h4>' + mo + '월 공지</h4>' + (nt ? '<p class="notice-t">' + esc(nt) + '</p>' : '<p class="sub">' + mo + '월 공지는 아직 없어요.</p>') + '</div>';
}

function evPanel(e) {
  let h = '<div class="evpanel" id="panel-' + e.id + '">';
  if (e.kind === 'flash') {
    const months = flashMonths(e);
    let cm = st.ui.calMonth[e.id];
    if (!months.includes(cm)) cm = months.find((mm) => satsOf(mm).some((k) => !isPast(k))) || months[0];
    if (!cm) return h + '<p class="sub">투표할 달이 아직 정해지지 않았어요.</p></div>';
    const i = months.indexOf(cm);
    h += '<p class="panel-lede">' + months.map((x) => +x.slice(5) + '월').join('·') + ' 토요일 중 되는 날을 모두 눌러 투표해요. 다시 누르면 취소돼요. ' + esc(e.place || '') + (e.place ? '이에요.' : '') + '</p>';
    h += '<div class="calhead"><button class="btn sq" type="button" data-act="mon" data-ev="' + e.id + '" data-d="-1" aria-label="이전 달"' + (i <= 0 ? ' disabled' : '') + '>‹</button><b>' + cm.slice(0, 4) + '년 ' + +cm.slice(5) + '월</b><button class="btn sq" type="button" data-act="mon" data-ev="' + e.id + '" data-d="1" aria-label="다음 달"' + (i >= months.length - 1 ? ' disabled' : '') + '>›</button></div>';
    h += calendar(e, cm);
    h += '<dl class="names votes">' + satsOf(cm).map((k) => { const vs = votesOf(k); return '<div' + (vs.some((v) => v.mine) ? ' class="me"' : '') + '><dt><span class="num">' + md(k) + '</span> <span class="vc">' + vs.length + '표</span></dt><dd>' + (vs.length ? esc(vs.map((v) => v.name).join(', ')) : '<span class="sub">아직 없어요</span>') + '</dd></div>'; }).join('') + '</dl>';
    h += '<div class="btnrow"><button class="btn" type="button" data-act="vote-copy" data-ev="' + e.id + '">투표 안내 복사</button></div>';
    h += noticeBlock(cm);
  } else {
    const cm = st.ui.calMonth[e.id] || e.date.slice(0, 7);
    const ok = okDates(e);
    let sel = st.ui.sel[e.id];
    if (!ok.includes(sel)) sel = ok.includes(e.date) ? e.date : ok[0];
    h += '<p class="panel-lede">' + esc(e.time || '시간 미정') + ' · ' + esc(e.status || '') + '</p>';
    h += '<div class="calhead"><button class="btn sq" type="button" data-act="mon" data-ev="' + e.id + '" data-d="-1" aria-label="이전 달">‹</button><b>' + cm.slice(0, 4) + '년 ' + +cm.slice(5) + '월</b><button class="btn sq" type="button" data-act="mon" data-ev="' + e.id + '" data-d="1" aria-label="다음 달">›</button></div>';
    h += calendar(e, cm, sel);
    if (cm === e.date.slice(0, 7)) h += '<p class="handnote">' + mdW(e.date) + ', 합주하는 날</p>';
    h += '<p class="cal-legend">동그라미가 예정일, 숫자는 갈게요 응답 수예요. 예정일과 그 전주·다음 주 같은 요일만 고를 수 있어요.</p>';
    h += '<div class="btnrow"><button class="btn" type="button" data-act="goplan" data-ev="' + e.id + '">예정일로</button><button class="btn quiet" type="button" data-act="refresh">집계 새로고침</button></div>';
    if (sel) h += '<div class="dayresp"><h4>' + mdK(sel) + '<span>' + (sel === e.date ? '예정일' : '대안 날짜') + '</span></h4>' + rsvpBlock(sel, true) + '</div>';
    else h += '<p class="sub">이 합주는 이미 지났어요.</p>';
    h += noticeBlock(cm);
  }
  return h + '</div>';
}

function renderSchedule() {
  let h = '<div class="pagehead"><h2 id="h-schedule">일정</h2><p class="lede">정기 합주 날짜와 번개 합주 투표가 여기 모여요. 줄을 누르면 달력이 열려요.</p></div>';
  const list = [...regular(), ...events().filter(flashOpen)];
  const flashWait = events().some((e) => e.kind === 'flash' && !flashOpen(e));
  if (!list.length) {
    h += '<div class="empty empty-sched"><p class="hand">날짜를 정하는 중이에요</p><p>방장이 합주 날짜를 정하면 여기에 달력이 열리고, 날짜마다 참석 응답을 받을 수 있어요. 그 전에도 곡 탭에서 하고 싶은 곡을 올려 둘 수 있어요.</p>' +
      '<div class="btnrow"><a class="btn" href="#songs">곡 올리러 가기</a></div></div>';
    if (flashWait) h += '<p class="note flash-wait"><b>번개 합주</b> 희망일 투표는 투표할 달이 정해지면 열려요.</p>';
    $('#v-schedule').innerHTML = h;
    return;
  }
  h += '<div class="btnrow tight"><button class="btn solid" type="button" data-act="nearest">가장 가까운 합주</button>' + (nextEvent() ? '<button class="btn" type="button" data-act="nextreg">다음 정기 합주</button>' : '') + '</div>';
  h += '<ul class="evlist">';
  list.forEach((e) => {
    const open = st.ui.open === e.id;
    let lft = '', right = '', sub = '';
    if (e.date) {
      lft = md(e.date);
      sub = mdK(e.date) + ' · ' + (e.place || '장소 미정');
      right = (isPast(e.date) ? '지남' : dday(e.date)) + '<small>갈게요 ' + goCount(e.date) + '</small>';
    } else {
      const ms = flashMonths(e);
      lft = ms.length ? ms.map((x) => +x.slice(5)).join('·') + '월' : '미정';
      sub = '토요일 투표 · ' + (e.place || '장소 조율 중');
      const tv = ms.flatMap(satsOf).reduce((a, k) => a + votesOf(k).length, 0);
      right = '투표 중<small>' + tv + '표</small>';
    }
    h += '<li id="ev-' + e.id + '"' + (isPast(e.date || '9999') ? ' class="past"' : '') + '><button type="button" class="evrow" data-act="open" data-ev="' + e.id + '" aria-expanded="' + open + '" aria-controls="panel-' + e.id + '">' +
      '<span class="dt num">' + lft + '</span><span class="ev-m"><span class="nm">' + esc(e.name) + (e.season ? '<span class="season"> · ' + esc(e.season) + '</span>' : '') + '</span><span class="pl">' + esc(sub) + '</span></span><span class="dd num">' + right + '</span></button>' +
      (open ? evPanel(e) : '') + '</li>';
  });
  h += '</ul>';
  if (flashWait) h += '<p class="note flash-wait"><b>번개 합주</b> 희망일 투표는 투표할 달이 정해지면 열려요.</p>';
  $('#v-schedule').innerHTML = h;
}

function openEvent(e) {
  st.ui.open = e.id;
  st.ui.calMonth[e.id] = e.date ? e.date.slice(0, 7) : undefined;
  if (e.date) st.ui.sel[e.id] = e.date;
  saveUi(); renderSchedule();
  const el = document.getElementById('ev-' + e.id);
  if (el) el.scrollIntoView({ block: 'start' });
}

/* =================================================================== 기록 */

function renderLog() {
  const arc = (R().archive || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  const rank = R().ranking || [];
  const g = arc[0];
  let h = '<div class="pagehead"><h2 id="h-log">기록</h2><p class="lede">' + (arc.length ? '지금까지 ' + arc.length + '번 모였어요. 가장 최근 회차는 셋리스트로 붙여 뒀어요.' : '합주를 마칠 때마다 그날의 셋리스트가 여기 남아요.') + '</p></div>';
  if (!arc.length) {
    h += '<figure class="pola pola-empty" aria-label="빈 셋리스트"><div class="pola-ph"><p class="hand">첫 합주를 마치면<br>여기에 셋리스트가 쌓여요</p><ol aria-hidden="true"><li></li><li></li><li></li></ol></div>' +
      '<figcaption><span class="cap-t">자미로콰이방 첫 합주</span><span class="cap-m">날짜를 정하는 중</span></figcaption></figure>';
    $('#v-log').innerHTML = h;
    return;
  }
  if (g) {
    h += '<figure class="pola" aria-label="' + esc(g.title) + ' 셋리스트"><div class="pola-ph">' +
      (g.songs && g.songs.length ? '<ol>' + g.songs.map((s) => '<li><span class="t">' + esc(s.title) + '</span> <span class="a">' + esc(s.artist) + '</span></li>').join('') + '</ol>' : '<p class="sub">곡 목록이 없는 회차예요.</p>') +
      '</div><figcaption><span class="cap-t">' + esc(g.title) + '</span><span class="cap-m"><span class="num">' + ymd(g.date) + '</span>' + (g.meta ? ' · ' + esc(g.meta) : '') + ' · ' + g.count + '곡</span></figcaption></figure>';
  }
  h += '<div class="search"><label for="q" class="sr">지난 곡을 곡명이나 가수로 찾기</label><input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="지난 곡을 곡명이나 가수로 찾기" value="' + esc(st.q) + '"></div>';
  h += '<div id="gigs" class="gigs" aria-live="polite"></div>';
  if (rank.length) {
    const max = rank[0].count || 1;
    let prev = null, rk = 0;
    h += '<section class="sec sec-tape" aria-labelledby="h-rank"><div class="sec-h"><h3 id="h-rank" class="taped mint">누적 참여 곡 수</h3><span class="sec-aside">' + esc((R().settings || {}).rankingNote || '') + '</span></div><ol class="rank">';
    rank.forEach((r, i) => {
      if (r.count !== prev) { rk = i + 1; prev = r.count; }
      const tie = rank.filter((x) => x.count === r.count).length > 1;
      h += '<li' + (rk === 1 ? ' class="top"' : '') + '><span class="r">' + (tie ? '공동 ' : '') + rk + '위</span><b class="nm">' + esc(r.name) + '</b><span class="bar" aria-hidden="true"><i style="width:' + Math.max(4, Math.round(r.count / max * 100)) + '%"></i></span><span class="c num">' + r.count + '</span></li>';
    });
    h += '</ol></section>';
  }
  $('#v-log').innerHTML = h;
  renderGigs();
}

/* 라인업 표기: 원래 사이트의 V·B·D·K 약자를 한글 파트 이름으로 */
const LU_NAME = { V: '보컬', G1: '기타1', G2: '기타2', B: '베이스', D: '드럼', K: '키보드' };
const lineupKo = (lu) => String(lu || '').split(' · ').map((seg) => seg.replace(/^(V|G1|G2|B|D|K)(?=\s)/, (m) => LU_NAME[m])).join(' · ');
/* 찾은 말에 <mark>: 원문을 자른 뒤 조각마다 이스케이프 */
function hl(text, q) {
  text = String(text || '');
  if (!q) return esc(text);
  const low = text.toLowerCase(); let out = '', i = 0, k;
  while ((k = low.indexOf(q, i)) !== -1) { out += esc(text.slice(i, k)) + '<mark>' + esc(text.slice(k, k + q.length)) + '</mark>'; i = k + q.length; }
  return out + esc(text.slice(i));
}

function renderGigs() {
  const box = $('#gigs'); if (!box) return;
  const arc = (R().archive || []).slice().sort((a, b) => (a.date < b.date ? 1 : -1));
  const raw = st.q.trim(), q = raw.toLowerCase();
  let h = '', found = 0;
  arc.forEach((g) => {
    const songs = g.songs || [];
    const hits = q ? songs.filter((s) => (s.title + ' ' + s.artist + ' ' + lineupKo(s.lineup)).toLowerCase().includes(q)) : songs;
    if (q && !hits.length) return;
    found += hits.length;
    const head = '<span class="dt num">' + ymd(g.date) + '</span><span class="tt">' + esc(g.title) + '</span><span class="ct num">' + (q ? hits.length + '/' : '') + g.count + '곡</span>';
    if (!songs.length) { h += '<div class="gig"><div class="gig-row">' + head + '<span class="plus none" aria-hidden="true"></span></div></div>'; return; }
    h += '<details class="gig"' + (q ? ' open' : '') + '><summary class="gig-row">' + head + '<span class="plus" aria-hidden="true"></span></summary>';
    if (g.partial) h += '<p class="gignote">기록해 둔 ' + songs.length + '곡만 보여요.</p>';
    h += '<ol class="gigsongs">' + hits.map((s) => '<li><span class="n num">' + s.no + '</span><div><p class="t">' + hl(s.title, q) + '</p>' + (s.artist ? '<p class="a">' + hl(s.artist, q) + '</p>' : '') +
      (s.lineup ? '<p class="lu">' + hl(lineupKo(s.lineup), q) + '</p>' : '') + '<a class="link44 lu-link" href="' + esc(ytSearch((s.artist ? s.artist + ' ' : '') + s.title)) + '" target="_blank" rel="noopener">송폼 듣기</a></div></li>').join('') + '</ol></details>';
  });
  if (q && found) h = '<p class="found"><b>' + esc(raw) + '</b> · <span class="num">' + found + '</span>곡</p>' + h;
  if (!h) h = '<p class="found"><b>' + esc(raw) + '</b> · <span class="num">0</span>곡</p><p class="sec-note pad">' + esc(josa('"' + raw + '"', '으로/로')) + ' 찾은 곡이 없어요. 곡 목록이 남아 있는 회차에서만 찾아요.</p>';
  box.innerHTML = h;
}

/* =================================================================== 꼬리: 건의함·관리자·테마 */

const THEMES = ['auto', 'light', 'dark'];
const TNAME = { auto: '자동', light: '낮', dark: '밤' };
const getTheme = () => { try { return localStorage.getItem('jamiro-theme') || 'auto'; } catch (e) { return 'auto'; } };
function applyTheme(t) {
  const root = document.documentElement;
  if (t === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', t);
  const metas = $$('meta[name="theme-color"]');
  metas.forEach((m, i) => { const def = i === 0 ? '#F2EADF' : '#1C1916'; m.setAttribute('content', t === 'light' ? '#F2EADF' : t === 'dark' ? '#1C1916' : def); });
}

function suggestionsView() {
  if (st.adminSugg) return st.adminSugg.map((s) => ({ ...s, priv: s.private }));
  const pub = (R().suggestions || []).map((s) => ({ ...s, priv: false }));
  const mine = (prefs.mySugg || []).filter((s) => (s.room || 'jamiro') === api.currentRoom).map((s) => ({ ...s, priv: true }));
  return [...pub, ...mine].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, 30);
}

function adminPanel() {
  if (!st.adminKey) {
    return '<form id="adF" class="inline-form"><div class="field"><label for="adP">방장 비밀번호</label><input id="adP" type="password" autocomplete="current-password"></div><button class="btn" type="submit">들어가기</button></form><p class="adnote" id="adMsg" role="status"></p>';
  }
  const months = [];
  const base = today();
  for (let i = -1; i < 14; i++) months.push(iso(new Date(base.getFullYear(), base.getMonth() + i, 1)).slice(0, 7));
  const evs = events();
  const e0 = evById(st.ui.adEv) || evs[0] || {};
  return '<p class="adnote">관리자로 들어와 있어요. 모든 곡의 [곡 내리기]와 모든 자리 비우기를 할 수 있어요. <button type="button" class="textbtn" data-act="admin-out">나가기</button></p>' +
    '<form id="ntF" class="adform"><h4>달별 공지</h4><div class="field"><label for="ntM">달</label><div class="select"><select id="ntM">' + months.map((m) => '<option value="' + m + '"' + (m === (st.ui.adMonth || todayIso().slice(0, 7)) ? ' selected' : '') + '>' + m.slice(0, 4) + '년 ' + +m.slice(5) + '월</option>').join('') + '</select></div></div>' +
    '<div class="field"><label for="ntT">공지 내용 <small>비우고 저장하면 지워져요</small></label><textarea id="ntT" maxlength="1000">' + esc((R().notices || {})[st.ui.adMonth || todayIso().slice(0, 7)] || '') + '</textarea></div><button class="btn solid" type="submit">공지 저장</button></form>' +
    '<form id="evF" class="adform"><h4>합주 정보</h4><div class="field"><label for="evI">합주</label><div class="select"><select id="evI">' + evs.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === e0.id ? ' selected' : '') + '>' + esc(x.name) + '</option>').join('') + '</select></div></div>' +
    (e0.kind === 'flash'
      ? '<div class="field"><label for="evVF">투표 시작 달</label><input id="evVF" type="month" value="' + esc(e0.voteFrom || '') + '"></div><div class="field"><label for="evVT">투표 끝 달</label><input id="evVT" type="month" value="' + esc(e0.voteTo || '') + '"></div>'
      : '<div class="field"><label for="evD">날짜 <small>비우면 날짜를 정하는 중으로 보여요</small></label><input id="evD" type="date" value="' + esc(e0.date || '') + '"></div>') +
    '<div class="field"><label for="evT">시간</label><input id="evT" maxlength="30" value="' + esc(e0.time || '') + '"></div>' +
    '<div class="field"><label for="evP">장소</label><input id="evP" maxlength="40" value="' + esc(e0.place || '') + '"></div>' +
    '<div class="field"><label for="evS">상태</label><input id="evS" maxlength="30" value="' + esc(e0.status || '') + '"></div><button class="btn solid" type="submit">합주 정보 저장</button></form>';
}

function renderTail() {
  const th = getTheme();
  const sg = suggestionsView();
  let h = '<details id="suggD"' + (st.suggOpen ? ' open' : '') + '><summary>사이트 건의함' + (sg.length ? '<span class="num">' + sg.length + '</span>' : '') + '</summary><div class="in">' +
    '<form id="sgF" novalidate><div class="field"><label for="sgN">닉네임</label><input id="sgN" value="' + esc(prefs.nick) + '" maxlength="12"></div>' +
    '<div class="field"><label for="sgT">내용</label><textarea id="sgT" maxlength="1000" placeholder="불편한 점이나 바라는 점을 적어 주세요"></textarea></div>' +
    '<label class="check"><input type="checkbox" id="sgP"><span>방장만 보기</span></label><div class="btnrow"><button class="btn" type="submit">보내기</button></div></form>' +
    (sg.length ? '<ul class="sugg">' + sg.map((s) => '<li' + (s.at === st.lastSugg ? ' class="new"' : '') + '><p>' + esc(s.text) + '</p><span>' + esc(s.name || '익명') + ' · ' + new Date(s.at).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' }) + (s.priv ? ' · 방장만 보기' : '') + '</span></li>').join('') + '</ul>' : '') +
    '</div></details>';
  h += '<details id="adD"' + (st.adOpen ? ' open' : '') + '><summary>관리자 모드' + (st.adminKey ? '<span>켜짐</span>' : '') + '</summary><div class="in">' + adminPanel() + '</div></details>';
  h += '<div class="foot"><button type="button" class="textbtn" data-act="guide-again">이용 안내 다시 보기</button><button type="button" class="textbtn" data-act="theme" aria-label="화면 테마 바꾸기, 지금은 ' + TNAME[th] + '">화면 ' + TNAME[th] + '</button></div>';
  h += '<div class="signoff"><p class="so-lead">다음 합주에서 만나요.</p>' +
    '<span class="so-logo" role="img" aria-label="VERO MERO"><img src="assets/veromero.png" class="logo-light" width="1600" height="199" alt=""><img src="assets/veromero-dark.png" class="logo-dark" width="1600" height="199" alt=""></span>' +
    '<p class="so-meta">베로메로가 만든 자미로콰이방<br>' + (LIVE ? '모든 입력은 방 공용 시트에 저장돼요.' : '체험 모드 · 입력은 이 기기에만 저장돼요.') + '</p></div>';
  $('#tail').innerHTML = h;

  $('#suggD').addEventListener('toggle', (e) => { st.suggOpen = e.target.open; });
  $('#adD').addEventListener('toggle', (e) => { st.adOpen = e.target.open; });
  $('#sgF').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = $('#sgT').value.trim(), name = $('#sgN').value.trim(), priv = $('#sgP').checked;
    if (!text) { toast('내용을 적어 주세요', 'error'); return; }
    const at = new Date().toISOString();
    st.lastSugg = at; st.suggOpen = true;
    if (priv) { prefs.mySugg = [{ name: name || '익명', text, at, room: api.currentRoom }, ...(prefs.mySugg || [])].slice(0, 20); savePrefs(); }
    act('suggest', { name, text, private: priv }, (r) => { if (!priv) r.suggestions.unshift({ name: name || '익명', text, at }); }, {
      ok: (res) => {
        // 서버에 저장된 시각으로 강조 표시를 맞춘다
        const top = res && res.room && res.room.suggestions && res.room.suggestions[0];
        if (!priv && top && top.text === text) st.lastSugg = top.at;
        renderTail();
        toast('건의를 받았어요. 고마워요');
      },
    }).then((ok) => { if (!ok && priv) { prefs.mySugg = prefs.mySugg.filter((s) => s.at !== at); savePrefs(); renderTail(); } });
  });
  const adF = $('#adF');
  if (adF) adF.addEventListener('submit', async (e) => {
    e.preventDefault();
    const inp = $('#adP'), key = inp.value;
    const msg = $('#adMsg');
    if (!key) { msg.textContent = '비밀번호를 적어 주세요.'; return; }
    msg.textContent = '확인하고 있어요…';
    try {
      const res = await api.send('adminCheck', { key });
      st.adminKey = key;
      try { sessionStorage.setItem('jamiro-admin', key); } catch (x) { /* 무시 */ }
      st.adminSugg = (res && res.suggestions) || null;
      st.adOpen = true;
      renderAll();
      toast('관리자로 들어왔어요');
    } catch (err) {
      inp.value = '';
      msg.textContent = errorText(err) + (err.code === 'demo_admin' ? '' : '.');
    }
  });
  const ntF = $('#ntF');
  if (ntF) {
    $('#ntM').addEventListener('change', (e) => { st.ui.adMonth = e.target.value; renderTail(); });
    ntF.addEventListener('submit', (e) => {
      e.preventDefault();
      const month = $('#ntM').value, text = $('#ntT').value.trim();
      act('setNotice', { key: st.adminKey, month, text }, (r) => { r.notices = r.notices || {}; if (text) r.notices[month] = text; else delete r.notices[month]; }, { ok: () => toast(+month.slice(5) + '월 공지를 저장했어요') });
    });
    $('#evI').addEventListener('change', (e) => { st.ui.adEv = e.target.value; renderTail(); });
    $('#evF').addEventListener('submit', (e) => {
      e.preventDefault();
      const id = $('#evI').value, ex = evById(id);
      const p = { key: st.adminKey, id, date: $('#evD') ? $('#evD').value : (ex.date || ''), time: $('#evT').value.trim(), place: $('#evP').value.trim(), status: $('#evS').value.trim() };
      if ($('#evVF')) { p.voteFrom = $('#evVF').value; p.voteTo = $('#evVT').value || p.voteFrom; }
      act('setEvent', p, (r) => { const x = r.events.find((y) => y.id === id); if (x) { Object.assign(x, { date: p.date, time: p.time, place: p.place, status: p.status }); if ($('#evVF')) Object.assign(x, { voteFrom: p.voteFrom, voteTo: p.voteTo }); } }, { ok: () => toast(josa(ex.name, '을/를') + ' 저장했어요') });
    });
  }
}

function adminOff() {
  st.adminKey = ''; st.adminSugg = null;
  try { sessionStorage.removeItem('jamiro-admin'); } catch (e) { /* 무시 */ }
  renderAll();
}

/* =================================================================== 뼈대·오류 화면 */

function skeleton() {
  const line = (w) => '<span class="sk" style="width:' + w + '"></span>';
  const dots = '<span class="dots" aria-hidden="true"><i></i><i></i><i></i><i></i></span>';
  $('#v-now').innerHTML = '<div class="pagehead"><h2 id="h-now">이번 합주</h2>' + dots + '</div><div class="skel" aria-busy="true" aria-label="불러오는 중">' +
    '<div class="ticket sk-ticket"><div class="tk-main">' + line('44%') + '<span class="sk sk-date"></span>' + line('58%') + '</div><div class="tk-stub"><span class="sk sk-dd"></span>' + line('60%') + '</div></div>' +
    '<div class="rsvp">' + line('40%') + '<div class="seg sk-seg"><span></span><span></span><span></span></div>' + line('52%') + '</div>' +
    '<div class="sec">' + line('30%') + '<span class="sk sk-big"></span>' + line('86%') + '</div></div>';
  const songSk = '<div class="song sk-song"><div class="song-h"><span class="sk sk-no"></span><div class="song-tt">' + line('70%') + line('44%') + '</div></div><div class="parts">' + '<span class="slot"></span>'.repeat(6) + '</div></div>';
  $('#v-songs').innerHTML = '<div class="pagehead"><h2 id="h-songs">곡</h2>' + dots + '</div><div class="skel" aria-busy="true">' + songSk + songSk + '</div>';
  $('#v-schedule').innerHTML = '<div class="pagehead"><h2 id="h-schedule">일정</h2>' + dots + '</div><div class="skel" aria-busy="true"><ul class="evlist">' + ('<li><div class="evrow">' + line('48px') + line('70%') + line('40px') + '</div></li>').repeat(5) + '</ul></div>';
  $('#v-log').innerHTML = '<div class="pagehead"><h2 id="h-log">기록</h2>' + dots + '</div><div class="skel" aria-busy="true"><div class="pola"><div class="pola-ph" style="height:220px"></div></div></div>';
}

function errorView() {
  const msg = st.err && st.err.code === 'offline' ? '인터넷 연결이 끊겨 있어요. 연결되면 다시 불러와 주세요.' : '서버에서 방 정보를 가져오지 못했어요. 잠시 뒤 다시 불러와 주세요.';
  const block = '<div class="empty err"><p class="hand">앗, 불러오지 못했어요</p><p>' + msg + '</p><button class="btn solid" type="button" data-act="retry">다시 불러오기</button></div>';
  VIEWS.forEach((v) => { const t = { now: '이번 합주', songs: '곡', schedule: '일정', log: '기록' }[v]; $('#v-' + v).innerHTML = '<div class="pagehead"><h2 id="h-' + v + '">' + t + '</h2></div>' + block; });
  $('#tail').innerHTML = '';
}

/* =================================================================== 그리기 */

function focusKey(el) {
  if (!el || !el.getAttribute) return null;
  if (el.id) return '#' + el.id;
  if (!el.dataset || !el.dataset.act) return null;
  return ['act', 'id', 'p', 'date', 'v', 'ev', 'f', 'd'].map((k) => (el.dataset[k] != null ? '[data-' + k + '="' + CSS.escape(el.dataset[k]) + '"]' : '')).join('');
}

function renderAll() {
  renderHead();
  renderNet();
  if (picking()) { renderRooms(); route(); return; }
  if (!st.room) { if (st.loaded) errorView(); route(); return; }
  const ae = document.activeElement;
  const fk = ae && ae !== document.body && !$('#sheet').contains(ae) ? focusKey(ae) : null;
  const typingSearch = ae && ae.id === 'q';
  renderNow();
  renderSongs();
  renderSchedule();
  if (typingSearch) renderGigs(); else renderLog();
  renderTail();
  route();
  if (fk && !typingSearch && document.activeElement !== ae) {
    const n = document.querySelector('main ' + fk) || document.querySelector(fk);
    if (n && n.offsetParent !== null) n.focus({ preventScroll: true });
  }
}

function route() {
  let v = (location.hash || '#now').slice(1);
  if (!VIEWS.includes(v)) v = 'now';
  const pick = picking();
  $('.tabs').hidden = pick;
  $('#tail').hidden = pick;
  $('#v-rooms').classList.toggle('on', pick);
  if (pick) { VIEWS.forEach((x) => $('#v-' + x).classList.remove('on')); document.body.dataset.view = 'rooms'; return; }
  VIEWS.forEach((x) => $('#v-' + x).classList.toggle('on', x === v));
  $$('.tabs a').forEach((a) => { if (a.dataset.t === v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  document.body.dataset.view = v;
}

/* =================================================================== 이벤트 */

document.addEventListener('click', (e) => {
  const t = e.target.closest('[data-act]');
  if (!t || t.disabled) return;
  const a = t.dataset.act;
  if (!st.room && !['retry', 'close', 'rooms', 'pick-room', 'rooms-retry'].includes(a)) return;
  switch (a) {
    case 'rooms': leaveRoom(); break;
    case 'pick-room': enterRoom(t.dataset.room); break;
    case 'rooms-retry': st.rooms = null; renderAll(); loadRooms(); break;
    case 'close': closeSheet(); break;
    case 'retry': refresh(true); break;
    case 'nick': askNick(); break;
    case 'guide-ok': prefs.seenGuide = true; st.guideOpen = false; savePrefs(); renderNow(); toast('언제든 맨 아래에서 다시 볼 수 있어요'); break;
    case 'guide-copy': copyText('[자미로콰이방 합주예약 이용 안내]\n1. 오른쪽 위에서 닉네임을 한 번 정해요.\n2. 합주 날짜가 정해지면 이번 합주 탭에서 참석 응답(갈게요/못 가요/고민 중)을 눌러요.\n3. 곡 탭에서 하고 싶은 곡의 빈자리에 참여해요. 필요한 파트가 다 차면 확정곡이 돼요.\n4. 하고 싶은 곡이 없으면 [곡 올리기]로 올려요.\n' + location.href.split('#')[0], '이용 안내'); break;
    case 'guide-again': prefs.seenGuide = false; st.guideOpen = true; savePrefs(); location.hash = '#now'; renderNow(); window.scrollTo(0, 0); break;
    case 'rsvp': {
      const date = t.dataset.date, v = t.dataset.v;
      requireNick(() => {
        const { me } = rsvpOf(date);
        if (v && me && me.status === v && me.name === prefs.nick) { toast('이미 ' + josa(STATUS_LABEL[v], '으로/로') + ' 응답했어요'); return; }
        act('rsvp', { date, name: prefs.nick, status: v }, (r) => {
          r.attendance = r.attendance.filter((x) => !(x.date === date && (x.mine || x.name === prefs.nick)));
          if (v) r.attendance.push({ date, name: prefs.nick, status: v, mine: true });
        }, { ok: () => toast(v ? mdK(date) + ' · ' + josa(STATUS_LABEL[v], '으로/로') + ' 응답했어요' : mdK(date) + ' 응답을 취소했어요') });
      });
      break;
    }
    case 'copy-ok': { const ne = currentEvent(); if (ne) copyText(kakaoText(ne.id, true), '확정곡 목록'); break; }
    case 'copy-all': { const ne = currentEvent(); if (ne) copyText(kakaoText(ne.id, false), '전체 목록'); break; }
    case 'copy-one': { const s = songById(t.dataset.id); if (s) copyText(s.title + ' - ' + s.artist + '\n' + prettyLink(s.link), '링크'); break; }
    case 'goev': st.ui.ev = t.dataset.ev; st.ui.filter = 'all'; st.ui.who = ''; saveUi(); break;
    case 'filter': st.ui.filter = t.dataset.f; saveUi(); renderSongs(); break;
    case 'refresh': refresh(true); break;
    case 'add': addSheet(); break;
    case 'slot': slotSheet(t.dataset.id, t.dataset.p); break;
    case 'del': delSheet(t.dataset.id); break;
    case 'open': { const id = t.dataset.ev; st.ui.open = st.ui.open === id ? '' : id; saveUi(); renderSchedule(); break; }
    case 'nearest': { const ne = nearestEvent(); if (ne) { openEvent(ne); toast('가장 가까운 합주는 ' + josa(ne.name, '이에요/예요')); } break; }
    case 'nextreg': { const nr = nextEvent(); if (nr) { openEvent(nr); toast('다음 정기 합주는 ' + mdW(nr.date) + '이에요'); } break; }
    case 'mon': {
      const ev = evById(t.dataset.ev), d = +t.dataset.d;
      if (ev.kind === 'flash') {
        const ms = flashMonths(ev), cur = st.ui.calMonth[ev.id] && ms.includes(st.ui.calMonth[ev.id]) ? st.ui.calMonth[ev.id] : (ms.find((mm) => satsOf(mm).some((k) => !isPast(k))) || ms[0]);
        const i = Math.min(ms.length - 1, Math.max(0, ms.indexOf(cur) + d));
        st.ui.calMonth[ev.id] = ms[i];
      } else {
        const cm = st.ui.calMonth[ev.id] || ev.date.slice(0, 7);
        st.ui.calMonth[ev.id] = iso(new Date(+cm.slice(0, 4), +cm.slice(5, 7) - 1 + d, 1)).slice(0, 7);
      }
      renderSchedule();
      break;
    }
    case 'goplan': { const ev = evById(t.dataset.ev); st.ui.sel[ev.id] = ev.date; st.ui.calMonth[ev.id] = ev.date.slice(0, 7); renderSchedule(); break; }
    case 'pick': st.ui.sel[t.dataset.ev] = t.dataset.date; renderSchedule(); break;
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
      const fe = evById(t.dataset.ev), ms = flashMonths(fe);
      if (!ms.length) { toast('투표할 달이 아직 정해지지 않았어요'); break; }
      copyText('[자미로콰이방 번개 합주]\n' + ms.map((m) => +m.slice(5) + '월 토요일(' + satsOf(m).map(md).join(', ') + ')').join('\n') + '\n이 중 되는 날에 모두 투표해 주세요. ' + (fe.place || '') + '\n' + location.href.split('#')[0] + '#schedule', '투표 안내');
      break;
    }
    case 'theme': {
      const nx = THEMES[(THEMES.indexOf(getTheme()) + 1) % 3];
      try { localStorage.setItem('jamiro-theme', nx); } catch (x) { /* 무시 */ }
      applyTheme(nx); renderTail();
      const b = $('[data-act="theme"]'); if (b) b.focus();
      toast('화면 ' + TNAME[nx] + (nx === 'auto' ? ' · 기기 설정을 따라가요' : ''));
      break;
    }
    case 'admin-out': adminOff(); toast('관리자 모드에서 나왔어요'); break;
    default: break;
  }
});

document.addEventListener('change', (e) => {
  const t = e.target;
  if (t.id === 'evSel') { st.ui.ev = t.value; st.ui.filter = 'all'; st.ui.who = ''; saveUi(); renderSongs(); $('#evSel').focus(); }
  if (t.id === 'whoSel') { st.ui.who = t.value; renderSongs(); $('#whoSel').focus(); }
});
document.addEventListener('toggle', (e) => {
  if (e.target.id === 'guideD') st.guideOpen = e.target.open;
  if (e.target.id === 'kakaoD') st.kakaoOpen = e.target.open;
}, true);
document.addEventListener('input', (e) => { if (e.target.id === 'q') { st.q = e.target.value; renderGigs(); } });

window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(); });
window.addEventListener('focus', () => refresh());
window.addEventListener('online', () => refresh());
window.addEventListener('offline', () => { st.err = { code: 'offline' }; renderNet(); });
setInterval(() => { if (document.visibilityState === 'visible' && !sheetOpen()) refresh(); }, REFRESH_MS);

/* =================================================================== 시작 */

applyTheme(getTheme());
renderHead();
route();
if (picking()) { renderAll(); loadRooms(); } else { skeleton(); refresh(); }
