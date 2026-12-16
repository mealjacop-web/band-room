/*
 * 데이터 어댑터 — 화면(app.js)은 이 파일만 바라본다.
 *
 *  합주방이 여러 개예요. 모든 읽기·쓰기는 "지금 방"(api.currentRoom) 기준이고,
 *  마지막으로 고른 방은 이 기기 localStorage('jamiro-room')에 기억해요.
 *
 *  BAND_API_URL 이 비어 있으면  → 체험 모드. 이 브라우저 localStorage 안에서
 *                                   서버(Code.gs)와 같은 규칙으로 동작한다.
 *  BAND_API_URL 이 있으면        → Apps Script 웹 앱.
 *      방 목록 GET  {URL}?action=rooms                       → { ok, rooms:[…] }
 *      방 읽기 GET  {URL}?action=room&room=<id>&voter=…      → { ok, room, info }
 *      쓰기    POST {URL}  Content-Type: text/plain;charset=utf-8  body: JSON {action, room, …}
 *            (text/plain 이라 CORS preflight 가 없다. Apps Script 의 302 는 fetch 가 따라간다.)
 *      방 관리 POST {action:'addRoom', key, name, subtitle, color} / {action:'setRoom', key, id, …} → { ok, rooms, info }
 *
 *  응답은 { ok:true, … } 또는 { ok:false, error:'code', message }.
 *
 *  api = createApi(url)
 *    api.listRooms()          → [{ id, name, subtitle, color, colorHex, order, next:{id,name,date}|null, songs, confirmed, going }]
 *    api.currentRoom = 'id'   지금 방 정하기 (null 이면 지우기). 읽으면 지금 방 id 또는 ''.
 *    api.load()               → 지금 방 데이터 (예전과 같은 모양). api.info 에 방 이름·색.
 *    api.send(action, body)   → { room, info } (방 관리는 { rooms, info })
 *
 *  자물쇠(방 비밀번호):
 *    방 읽기는 POST {action:'room', room, voter, ticket?, key?, pass?} — 쓰기와 같은 text/plain 이라 preflight 가 없고,
 *    비밀번호가 주소(서버 로그·방문 기록)에 남지 않는다.
 *    잠긴 방을 비밀번호로 열면 서버가 ticket(출입증)을 준다. 이 기기 localStorage('jamiro-pass')에 방마다 ticket 만 기억하고
 *    다음부터 읽기·쓰기에 실어 보낸다. 방장이 비밀번호를 바꾸면 ticket 이 안 맞아서 error:'locked'(stale) → 다시 묻는다.
 *    api.load({ pass })   잠금 화면에서 적은 비밀번호로 열기
 *    api.forget(id)       이 기기에서 잠그기(로그아웃)
 *    api.send('setLock', { key, pass })   방장: 걸기·바꾸기, pass '' 면 떼기. addRoom 에도 pass(선택).
 *    선반 목록의 잠긴 방은 { …, locked:true, next:null, cover:null } (숫자·날짜·사진 없이).
 *    체험 모드도 같은 규칙: SubtleCrypto SHA-256 으로 소금 친 해시만 이 기기에 저장, 10분에 10번까지.
 *
 *  LP 꾸미기(판 커버 사진): api.send('setCover', { target:'room'|'song', songId?, image?, meta, remove?, key? })
 *    서버: 사진은 구글 드라이브, 화면에는 cover:{ url, meta } (info.cover · rooms[].cover · songs[].cover)
 *    체험 모드: 600px 로 줄인 사진(data URL)을 이 기기 localStorage 에. 공간이 모자라면 error:'quota'.
 */

export const PARTS = ['V', 'G1', 'G2', 'B', 'D', 'K'];
export const PART_NAME = { V: '보컬', G1: '기타1', G2: '기타2', B: '베이스', D: '드럼', K: '키보드' };
/* 합주방 색은 브랜드 네 가지 중 하나 */
export const ROOM_COLORS = { orange: '#E4512B', mustard: '#D9A43A', mint: '#74BFA6', lavender: '#8E7CC3' };
export const DEFAULT_ROOM = 'jamiro';
/* LP 꾸미기: 필름 · 스티커 (Code.gs 와 같다) */
export const COVER_FILTERS = ['none', 'warm', 'faded', 'mono', 'sun'];
export const COVER_STICKERS = ['dot', 'bside', 'tape', 'live', 'star'];
const DEMO_COVER_MAX = 340000; // data URL 글자 수 (≈ 250KB)

/** 커버 꾸밈 정보 정리 (Code.gs normCoverMeta_ 와 같다) */
export function normCoverMeta(m) {
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { m = null; } }
  m = m && typeof m === 'object' ? m : {};
  const num = (v, lo, hi, d) => { v = Number(v); return isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v * 10) / 10)) : d; };
  const seen = {};
  const stickers = (Array.isArray(m.stickers) ? m.stickers : []).filter((x) => {
    if (!x || !COVER_STICKERS.includes(String(x.k)) || seen[x.k]) return false;
    seen[x.k] = true;
    return true;
  }).slice(0, 3).map((x) => ({ k: String(x.k), x: num(x.x, 0, 100, 50), y: num(x.y, 0, 100, 50), r: num(x.r, -45, 45, 0) }));
  return {
    filter: COVER_FILTERS.includes(String(m.filter)) ? String(m.filter) : 'none',
    title: m.title !== false,
    pos: m.pos === 'bottom' ? 'bottom' : 'top',
    ink: m.ink === 'ink' ? 'ink' : 'paper',
    stickers,
  };
}
const coverOut = (c) => (c && c.url ? { url: c.url, meta: normCoverMeta(c.meta) } : null);
/* 체험 모드 첫 방 (Code.gs setup() 의 rooms 첫 줄과 같다) */
export const ROOMS = [
  { id: 'jamiro', name: '자미로콰이방', subtitle: '자미로콰이 커버 밴드방', color: 'orange', order: 1, active: true },
];

export class ApiError extends Error {
  constructor(code, message, extra) {
    super(message || code);
    this.code = code;
    if (extra) Object.assign(this, extra); // 자물쇠: info, wrong, left, stale
  }
}

/* ------------------------------------------------------------------ 자물쇠 (Code.gs 와 같은 규칙) */

export const LOCK_MIN = 4, LOCK_MAX = 20;
const LOCK_TRIES = 10, LOCK_WINDOW_MS = 10 * 60 * 1000;

/** 비밀번호 칸 정리. 빈 값은 '' (optional), 길이가 안 맞으면 invalid. */
export function lockPass(v, optional) {
  const p = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!p) { if (optional) return ''; fail('invalid', '비밀번호를 적어 주세요'); }
  if (p.length < LOCK_MIN || p.length > LOCK_MAX) fail('invalid', '방 비밀번호는 ' + LOCK_MIN + '~' + LOCK_MAX + '자로 정해 주세요');
  return p;
}

/* SHA-256 → hex. 보통은 SubtleCrypto, 안전하지 않은 주소(http://192.168…)에서는 아래 작은 구현으로. */
const K256 = [0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2];
function sha256Js(bytes) {
  const l = bytes.length, n = ((l + 9 + 63) >> 6) << 6, m = new Uint8Array(n);
  m.set(bytes); m[l] = 0x80;
  const dv = new DataView(m.buffer);
  dv.setUint32(n - 4, l * 8); dv.setUint32(n - 8, Math.floor(l / 0x20000000));
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19], w = new Uint32Array(64);
  const rr = (x, k) => (x >>> k) | (x << (32 - k));
  for (let o = 0; o < n; o += 64) {
    for (let i = 0; i < 16; i++) w[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) w[i] = (w[i - 16] + (rr(w[i - 15], 7) ^ rr(w[i - 15], 18) ^ (w[i - 15] >>> 3)) + w[i - 7] + (rr(w[i - 2], 17) ^ rr(w[i - 2], 19) ^ (w[i - 2] >>> 10))) >>> 0;
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rr(e, 6) ^ rr(e, 11) ^ rr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + w[i]) >>> 0;
      const t2 = ((rr(a, 2) ^ rr(a, 13) ^ rr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    [a, b, c, d, e, f, g, h].forEach((v, i) => { H[i] = (H[i] + v) >>> 0; });
  }
  return H.map((v) => v.toString(16).padStart(8, '0')).join('');
}
export async function sha256Hex(s) {
  const bytes = new TextEncoder().encode(String(s));
  try {
    if (crypto && crypto.subtle) {
      const buf = await crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) { /* 아래로 */ }
  return sha256Js(bytes);
}
const lockHashOf = (salt, pass) => sha256Hex(salt + ':' + pass);
const ticketOf = (r) => sha256Hex('ticket:' + r.lockHash + ':' + r.lockSalt);
async function newLock(pass) {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  const salt = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  return { lockSalt: salt, lockHash: await lockHashOf(salt, pass) };
}

const TIMEOUT_MS = 15000;

/* ------------------------------------------------------------------ 공통 */

export function ytSearch(q) {
  return 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q);
}

function newVoterId() {
  try {
    if (crypto.randomUUID) return 'v_' + crypto.randomUUID().replace(/-/g, '').slice(0, 20);
    const a = new Uint8Array(10);
    crypto.getRandomValues(a);
    return 'v_' + Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  } catch (e) {
    return 'v_' + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

/** 이 기기에 한 번 만들어 두는 익명 id. 내가 남긴 것만 지울 수 있게 서버가 확인한다. */
export function getVoter() {
  const KEY = 'jamiro-voter';
  try {
    let v = localStorage.getItem(KEY);
    if (!v) {
      v = newVoterId();
      localStorage.setItem(KEY, v);
    }
    return v;
  } catch (e) {
    return newVoterId();
  }
}

/* ==================================================================
 *  ★ 일정(합주 날짜)은 여기 한 곳에서만 정해요 — 체험 모드용 ★
 *  (실제 서버를 연결하면 구글 시트 events 탭이 같은 역할을 해요)
 *
 *  정기 합주 한 줄:
 *    { id: 'r1', kind: 'regular', name: '정기 1회', season: '1분기',
 *      date: '2027-03-20',            ← 'YYYY-MM-DD'. 비우면 "날짜를 정하는 중"
 *      time: '15:00~18:00', place: '합주실 이름', status: '곡 모으는 중' }
 *  번개 합주 한 줄 (토요일 희망일 투표):
 *    { id: 'flash', kind: 'flash', name: '번개 합주', season: '미니 합주',
 *      date: '', voteFrom: '2027-01', voteTo: '2027-02',   ← 'YYYY-MM'. 비우면 투표가 숨겨져요
 *      time: '', place: '장소 조율 중', status: '희망일 투표 중' }
 *
 *  id 는 한 번 정하면 바꾸지 마세요 (곡이 id 로 합주에 붙어요).
 *  날짜가 없는 정기 합주 한 줄은 "다음 합주"로 쓰여서, 날짜가 오기 전에도 곡을 모을 수 있어요.
 * ================================================================== */
export const EVENTS = [
  { id: 'r1', kind: 'regular', name: '다음 합주', season: '', date: '2027-01-29', time: '', place: '', status: '곡 모으는 중' },
  { id: 'flash', kind: 'flash', name: '번개 합주', season: '미니 합주', date: '', time: '', place: '장소 조율 중', status: '희망일 투표 준비 중', voteFrom: '', voteTo: '' },
];

/* ------------------------------------------------------------------ 시드 데이터
 * 새 방이라 비어서 시작해요. Code.gs setup() 과 같은 내용.
 */
function seed(events = EVENTS) {
  return {
    settings: { goal: 6, since: '', rankingNote: '' },
    events: events.map((e) => ({ ...e })),
    songs: [],
    attendance: [],
    votes: [],
    notices: {},
    suggestions: [],
    archive: [],
    ranking: [],
    updatedAt: new Date().toISOString(),
  };
}

/* ------------------------------------------------------------------ 규칙 (Code.gs 와 같다) */

const LIM = { name: 12, title: 80, artist: 60, link: 300, text: 1000, notice: 1000, place: 40, time: 30, status: 30 };

function clean(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function isDate(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s)); }
function isMonth(s) { return /^\d{4}-(0[1-9]|1[0-2])$/.test(s); }
function todayIso() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function fail(code, message, extra) { throw new ApiError(code, message, extra); }

/** 저장본(투표자 id 포함) → 화면용 (투표자 id 대신 mine 플래그) */
export function sanitize(store, voter) {
  const me = (v) => !!(voter && v && v === voter);
  return {
    settings: { ...store.settings },
    events: store.events.map((e) => ({ ...e })),
    songs: store.songs.map((s) => ({
      id: s.id, eventId: s.eventId, title: s.title, artist: s.artist, link: s.link, by: s.by,
      need: s.need.slice(), createdAt: s.createdAt, mine: me(s.voter),
      slots: Object.fromEntries(Object.entries(s.slots).map(([p, x]) => [p, { name: x.name, transferable: !!x.transferable, mine: me(x.voter) }])),
      cover: coverOut(s.cover),
    })),
    attendance: store.attendance.map((a) => ({ date: a.date, name: a.name, status: a.status, mine: me(a.voter) })),
    votes: store.votes.map((v) => ({ date: v.date, name: v.name, mine: me(v.voter) })),
    notices: { ...store.notices },
    suggestions: store.suggestions.filter((s) => !s.private).map((s) => ({ name: s.name, text: s.text, at: s.at })),
    archive: store.archive,
    ranking: store.ranking,
    updatedAt: store.updatedAt,
  };
}

/** 체험 모드 서버. 실제 서버와 같은 검증·소유권 규칙. */
function reduce(store, b) {
  const voter = clean(b.voter, 64);
  const name = clean(b.name, LIM.name);
  switch (b.action) {
    case 'rsvp': {
      const date = clean(b.date, 10);
      const status = clean(b.status, 8);
      if (!isDate(date) || date < todayIso()) fail('invalid', '지난 날짜에는 응답할 수 없어요');
      if (!['go', 'no', 'maybe', ''].includes(status)) fail('invalid');
      if (!voter) fail('invalid');
      const mineIdx = store.attendance.findIndex((a) => a.date === date && a.voter === voter);
      if (!status) {
        if (mineIdx > -1) store.attendance.splice(mineIdx, 1);
        return;
      }
      if (!name) fail('invalid', '닉네임이 필요해요');
      const sameName = store.attendance.findIndex((a) => a.date === date && a.name === name);
      if (sameName > -1 && sameName !== mineIdx) {
        if (store.attendance[sameName].voter) fail('name_taken');
        store.attendance.splice(sameName, 1); // 옮겨 온 기록(주인 없음)은 같은 이름이 가져간다
      }
      const i = store.attendance.findIndex((a) => a.date === date && a.voter === voter);
      if (i > -1) Object.assign(store.attendance[i], { name, status });
      else store.attendance.push({ date, name, status, voter });
      return;
    }
    case 'vote': {
      const date = clean(b.date, 10);
      if (!isDate(date) || date < todayIso() || new Date(date + 'T00:00:00').getDay() !== 6) fail('invalid', '앞으로 올 토요일만 고를 수 있어요');
      if (!voter) fail('invalid');
      const i = store.votes.findIndex((v) => v.date === date && v.voter === voter);
      if (!b.selected) {
        if (i > -1) store.votes.splice(i, 1);
        return;
      }
      if (!name) fail('invalid', '닉네임이 필요해요');
      const other = store.votes.find((v) => v.date === date && v.name === name && v.voter !== voter);
      if (other) fail('name_taken');
      if (i > -1) store.votes[i].name = name;
      else store.votes.push({ date, name, voter });
      return;
    }
    case 'apply': {
      const s = store.songs.find((x) => x.id === b.songId);
      if (!s) fail('not_found');
      const parts = Array.isArray(b.parts) ? [...new Set(b.parts.map(String))] : [];
      if (!name || !voter || !parts.length || parts.some((p) => !s.need.includes(p))) fail('invalid');
      if (parts.some((p) => s.slots[p])) fail('taken');
      parts.forEach((p) => { s.slots[p] = { name, transferable: !!b.transferable, voter }; });
      return;
    }
    case 'cancel': {
      const s = store.songs.find((x) => x.id === b.songId);
      const sl = s && s.slots[b.part];
      if (!sl) fail('not_found');
      if (!(voter && sl.voter === voter)) fail('not_owner');
      delete s.slots[b.part];
      return;
    }
    case 'addSong': {
      const title = clean(b.title, LIM.title);
      const artist = clean(b.artist, LIM.artist);
      let link = clean(b.link, LIM.link);
      const need = Array.isArray(b.need) ? PARTS.filter((p) => b.need.includes(p)) : [];
      const by = clean(b.by, LIM.name) || name;
      if (!store.events.some((e) => e.id === b.eventId)) fail('invalid', '합주를 다시 골라 주세요');
      if (!title || !artist || !need.length || !by || !voter) fail('invalid');
      if (link && !/^https?:\/\//i.test(link)) fail('invalid', '링크는 https:// 로 시작해야 해요');
      if (!link) link = ytSearch(artist + ' ' + title);
      store.songs.push({ id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), eventId: b.eventId, title, artist, link, by, voter, need, createdAt: new Date().toISOString(), slots: {} });
      return;
    }
    case 'removeSong': {
      const i = store.songs.findIndex((x) => x.id === b.songId);
      if (i < 0) fail('not_found');
      if (!(voter && store.songs[i].voter === voter)) fail('not_owner');
      store.songs.splice(i, 1);
      return;
    }
    case 'suggest': {
      const text = clean(b.text, LIM.text);
      if (!text) fail('invalid', '내용을 적어 주세요');
      store.suggestions.unshift({ name: name || '익명', text, private: !!b.private, at: new Date().toISOString() });
      return;
    }
    case 'adminCheck':
    case 'setNotice':
    case 'setEvent':
      fail('demo_admin');
    default:
      fail('invalid', '알 수 없는 요청이에요');
  }
}

/* ------------------------------------------------------------------ 합주방 (Code.gs 와 같다) */

const ROOM_LIM = { name: 20, subtitle: 30 };
const NEW_ROOM_EVENTS = EVENTS.map((e) => ({ ...e, date: '' })); // 새 방: 날짜 없는 r1 + 투표 닫힌 flash

function normColor(v) {
  const s = String(v == null ? '' : v).trim().toLowerCase();
  if (ROOM_COLORS[s]) return s;
  return Object.keys(ROOM_COLORS).find((k) => ROOM_COLORS[k].toLowerCase() === s) || '';
}
function roomInfo(r) {
  const color = normColor(r.color) || 'orange';
  return { id: r.id, name: r.name || r.id, subtitle: r.subtitle || '', color, colorHex: ROOM_COLORS[color], order: Number(r.order) || 0, cover: coverOut(r.cover), locked: !!r.lockHash };
}
/** 잠긴 방 밖에서 보이는 것 (Code.gs sealed_ 와 같다) */
function sealedInfo(r) {
  return { ...roomInfo(r), cover: null, locked: true };
}
const byOrder = (a, b) => (Number(a.order) || 0) - (Number(b.order) || 0) || (a.name < b.name ? -1 : 1);

/** 방 목록 카드용 숫자: 이번 합주(다가오는 정기 합주, 없으면 날짜 정하는 중인 합주) 기준 */
export function roomStats(store) {
  const today = todayIso();
  const evs = store.events || [];
  const cur = evs.filter((e) => e.kind !== 'flash' && e.date && e.date >= today).sort((a, b) => (a.date < b.date ? -1 : 1))[0]
    || evs.find((e) => e.kind !== 'flash' && !e.date) || null;
  const songs = cur ? store.songs.filter((x) => x.eventId === cur.id) : [];
  return {
    next: cur ? { id: cur.id, name: cur.name, date: cur.date || '' } : null,
    songs: songs.length,
    confirmed: songs.filter((x) => x.need.length && x.need.every((p) => x.slots[p])).length,
    going: cur && cur.date ? store.attendance.filter((a) => a.date === cur.date && a.status === 'go').length : 0,
  };
}

/** 체험 모드 방 관리 (서버에서는 방장 비밀번호가 필요해요. 체험 모드는 이 기기 안이라 묻지 않아요) */
function reduceRooms(db, b) {
  if (b.action === 'addRoom') {
    const name = clean(b.name, ROOM_LIM.name);
    if (!name) fail('invalid', '방 이름을 적어 주세요');
    const color = b.color ? normColor(b.color) : 'orange';
    if (!color) fail('invalid', '색은 orange, mustard, mint, lavender 중에서 골라 주세요');
    let id = clean(b.id, 24).toLowerCase();
    if (id && !/^[a-z0-9][a-z0-9-]{1,23}$/.test(id)) fail('invalid', '방 id 는 영문 소문자·숫자·- 로 2~24자예요');
    if (!id) id = 'room-' + Math.random().toString(36).slice(2, 8);
    if (db.rooms.some((r) => r.id === id)) fail('invalid', '이미 있는 방 id 예요');
    const order = db.rooms.reduce((m, r) => Math.max(m, Number(r.order) || 0), 0) + 1;
    const row = { id, name, subtitle: clean(b.subtitle, ROOM_LIM.subtitle), color, order, active: true, ...(b._lock || {}) };
    db.rooms.push(row);
    db.data[id] = seed(NEW_ROOM_EVENTS);
    return row;
  }
  if (b.action === 'setLock') {
    const lr = db.rooms.find((x) => x.id === clean(b.room || b.id, 24));
    if (!lr) fail('no_room');
    if (b._lock) Object.assign(lr, b._lock); else { delete lr.lockHash; delete lr.lockSalt; }
    return lr;
  }
  // setRoom
  const r = db.rooms.find((x) => x.id === clean(b.id, 24));
  if (!r) fail('no_room');
  if (b.name != null) { const n = clean(b.name, ROOM_LIM.name); if (!n) fail('invalid', '방 이름을 적어 주세요'); r.name = n; }
  if (b.subtitle != null) r.subtitle = clean(b.subtitle, ROOM_LIM.subtitle);
  if (b.color != null) { const c = normColor(b.color); if (!c) fail('invalid', '색은 orange, mustard, mint, lavender 중에서 골라 주세요'); r.color = c; }
  if (b.order != null) { const o = Number(b.order); if (!isFinite(o)) fail('invalid'); r.order = o; }
  if (b.active != null) r.active = b.active === true || /^(true|y|yes|1|o)$/i.test(String(b.active));
  return r;
}

/* ------------------------------------------------------------------ 어댑터 */

const ROOM_KEY = 'jamiro-room';      // 마지막으로 고른 방
const DEMO_KEY = 'jamiro-demo-v2';
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 무시 */ } };   // { rooms:[…], data:{ [방 id]: 저장본 } }
const DEMO_KEY_V1 = 'jamiro-demo-room-v1'; // 방이 하나뿐이던 때 → jamiro 방으로 옮긴다
const DEMO_FAIL_KEY = 'jamiro-demo-lockfail'; // 체험 모드: 방마다 틀린 횟수 { [방 id]: { n, t } }
const PASS_KEY = 'jamiro-pass';               // 이 기기에 기억한 출입증 { [방 id]: ticket }

function createDemo(voter) {
  let mem = null;
  const read = () => {
    if (mem) return mem;
    try { mem = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch (e) { mem = null; }
    if (!mem || !Array.isArray(mem.rooms) || !mem.data) {
      let old = null;
      try { old = JSON.parse(localStorage.getItem(DEMO_KEY_V1)); } catch (e) { old = null; }
      mem = { rooms: ROOMS.map((r) => ({ ...r })), data: { [DEFAULT_ROOM]: old && Array.isArray(old.songs) ? old : seed() } };
    }
    mem.rooms.forEach((r) => {
      const s = mem.data[r.id];
      if (!s || !Array.isArray(s.songs)) mem.data[r.id] = seed(r.id === DEFAULT_ROOM ? EVENTS : NEW_ROOM_EVENTS);
    });
    mem.data[DEFAULT_ROOM].events = EVENTS.map((e) => ({ ...e })); // 첫 방 일정은 늘 위 EVENTS 를 따른다
    return mem;
  };
  const write = (db, strict) => {
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(db)); } catch (e) {
      if (strict) return false; // 사진처럼 큰 것: 저장 못 하면 되돌린다
      /* 저장 공간 없음: 메모리로만 */
    }
    mem = db;
    return true;
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const roomOf = (db, id) => {
    const r = db.rooms.find((x) => x.id === (id || DEFAULT_ROOM));
    if (!r || r.active === false) fail('no_room');
    return r;
  };
  const list = (db) => db.rooms.filter((r) => r.active !== false).sort(byOrder).map((r) => (r.lockHash ? { ...sealedInfo(r), next: null } : { ...roomInfo(r), ...roomStats(db.data[r.id]) }));
  /* 잠긴 방 문 앞 (Code.gs gate_ 와 같다). 체험 모드는 방장 비밀번호가 없어서 pass · ticket 만. */
  const gate = async (r, c) => {
    if (!r.lockHash) return '';
    const ticket = await ticketOf(r);
    if (c.ticket && c.ticket === ticket) return ticket;
    const pass = String(c.pass == null ? '' : c.pass).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
    const door = sealedInfo(r);
    if (!pass) fail('locked', '잠긴 방이에요', { info: door, stale: !!c.ticket });
    const fails = readJson(DEMO_FAIL_KEY);
    const now = Date.now();
    let f = fails[r.id] && now - fails[r.id].t < LOCK_WINDOW_MS ? fails[r.id] : { n: 0, t: now };
    if (f.n >= LOCK_TRIES) fail('too_many', '너무 여러 번 틀렸어요', { info: door });
    if ((await lockHashOf(r.lockSalt, pass)) === r.lockHash) { delete fails[r.id]; writeJson(DEMO_FAIL_KEY, fails); return ticket; }
    f = { n: f.n + 1, t: now }; // 틀릴 때마다 10분 다시 센다 (서버 CacheService 와 같다)
    fails[r.id] = f; writeJson(DEMO_FAIL_KEY, fails);
    await wait(400);
    if (f.n >= LOCK_TRIES) fail('too_many', '너무 여러 번 틀렸어요', { info: door });
    fail('locked', '비밀번호가 달라요', { info: door, wrong: true, left: LOCK_TRIES - f.n });
  };
  return {
    mode: 'demo',
    async listRooms() {
      await wait(120);
      mem = null;
      return list(read());
    },
    async load(room, creds = {}) {
      await wait(160);
      mem = null; // 다른 탭에서 바꾼 것도 읽는다
      const db = read();
      const r = roomOf(db, room);
      const ticket = await gate(r, creds);
      return { room: sanitize(db.data[r.id], voter), info: roomInfo(r), ticket };
    },
    async send(action, payload, room) {
      await wait(220);
      const db = JSON.parse(JSON.stringify(read()));
      if (action === 'addRoom' || action === 'setRoom' || action === 'setLock') {
        // 체험 모드 방 관리는 이 기기 누구나 (서버에서는 방장 비밀번호)
        const b = { ...payload, action, room: payload.room || room };
        if (action !== 'setRoom') { const p = lockPass(payload.pass, true); if (p) b._lock = await newLock(p); }
        const r = reduceRooms(db, b);
        write(db);
        return { rooms: list(db), info: roomInfo(r) };
      }
      const r = roomOf(db, room);
      await gate(r, payload);
      const store = db.data[r.id];
      if (action === 'setCover') {
        // 체험 모드: 방 커버는 이 기기 누구나, 곡 커버는 올린 사람만
        let obj = r;
        if (payload.target === 'song') {
          obj = store.songs.find((x) => x.id === payload.songId);
          if (!obj) fail('not_found');
          if (!(voter && obj.voter === voter)) fail('not_owner');
        }
        if (payload.remove) delete obj.cover;
        else {
          let url = obj.cover && obj.cover.url;
          if (payload.image) {
            const img = String(payload.image);
            if (!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+=*$/.test(img)) fail('bad_image');
            if (img.length > DEMO_COVER_MAX) fail('too_big');
            url = img;
          }
          if (!url) fail('invalid', '사진을 골라 주세요');
          obj.cover = { url, meta: normCoverMeta(payload.meta) };
        }
        store.updatedAt = new Date().toISOString();
        if (!write(db, true)) fail('quota');
        return { room: sanitize(store, voter), info: roomInfo(r) };
      }
      reduce(store, { ...payload, action, voter });
      store.updatedAt = new Date().toISOString();
      write(db);
      return { room: sanitize(store, voter), info: roomInfo(r) };
    },
  };
}

async function fetchJson(url, init, timeout) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), timeout || TIMEOUT_MS) : null;
  let res;
  try {
    res = await fetch(url, { ...init, redirect: 'follow', signal: ctl ? ctl.signal : undefined });
  } catch (e) {
    throw new ApiError(navigator.onLine === false ? 'offline' : 'network');
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) throw new ApiError('network', 'HTTP ' + res.status);
  let data;
  try { data = await res.json(); } catch (e) { throw new ApiError('bad_response'); }
  if (!data || data.ok === false) {
    const extra = data ? { info: data.info || null, wrong: !!data.wrong, left: data.left, stale: !!data.stale } : null;
    throw new ApiError((data && data.error) || 'bad_response', data && data.message, extra);
  }
  return data;
}

function createLive(baseUrl, voter) {
  const sep = baseUrl.includes('?') ? '&' : '?';
  return {
    mode: 'live',
    async listRooms() {
      const data = await fetchJson(baseUrl + sep + 'action=rooms&t=' + Date.now(), { method: 'GET', cache: 'no-store' });
      return data.rooms || [];
    },
    async load(room, creds = {}) {
      // 방 읽기도 POST(text/plain): preflight 없이, 비밀번호·출입증이 주소에 남지 않게
      const body = JSON.stringify({ action: 'room', room, voter, ...creds });
      const data = await fetchJson(baseUrl, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body, cache: 'no-store' });
      return { room: data.room, info: data.info || null, ticket: data.ticket || '' };
    },
    async send(action, payload, room) {
      const body = JSON.stringify({ ...payload, action, room, voter });
      return fetchJson(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
      }, action === 'setCover' ? 60000 : 0); // { ok, room?, info?, rooms?, … } · 사진 올리기는 넉넉히 기다린다
    },
  };
}

function savedRoom() {
  try { return localStorage.getItem(ROOM_KEY) || ''; } catch (e) { return ''; }
}

export function createApi(url) {
  const voter = getVoter();
  const u = String(url || "").trim();
  const impl = u ? createLive(u, voter) : createDemo(voter);
  let room = savedRoom();
  const passes = () => readJson(PASS_KEY);
  const ticketFor = (id) => passes()[id] || '';
  const remember = (id, t) => { const all = passes(); if (t) all[id] = t; else delete all[id]; writeJson(PASS_KEY, all); };
  const api = {
    mode: impl.mode,
    voter,
    info: null,   // 지금 방 { id, name, subtitle, color, colorHex, order } — load/send 뒤에 채워진다
    rooms: null,  // 마지막으로 받은 방 목록
    get currentRoom() { return room; },
    set currentRoom(id) {
      room = String(id || '');
      if (!this.info || this.info.id !== room) this.info = (this.rooms || []).find((r) => r.id === room) || null;
      try { if (room) localStorage.setItem(ROOM_KEY, room); else localStorage.removeItem(ROOM_KEY); } catch (e) { /* 무시 */ }
    },
    async listRooms() {
      const list = await impl.listRooms();
      this.rooms = list;
      return list;
    },
    adminKey: '',  // 방장으로 들어와 있으면 화면이 채운다 → 잠긴 방도 그냥 열린다
    /** 이 기기에 이 방 출입증이 있나 */
    hasPass(id) { return !!ticketFor(id || room); },
    /** 이 기기에서 잠그기(로그아웃) */
    forget(id) { remember(id || room, ''); },
    /** 지금 방 데이터 (예전 room 모양 그대로). opts.pass: 잠금 화면에서 적은 비밀번호 */
    async load(opts = {}) {
      if (!room) throw new ApiError('no_room');
      const asked = room;
      const ticket = ticketFor(asked);
      const creds = {};
      if (opts.pass) creds.pass = opts.pass;
      else if (ticket) creds.ticket = ticket;
      if (this.adminKey) creds.key = this.adminKey;
      let res;
      try {
        res = await impl.load(asked, creds);
      } catch (e) {
        if (e.code === 'locked' && creds.ticket) { remember(asked, ''); e.stale = true; } // 방장이 비밀번호를 바꿨다
        if ((e.code === 'locked' || e.code === 'too_many') && e.info && asked === room) this.info = e.info;
        throw e;
      }
      if (res.ticket) remember(asked, res.ticket); else if (ticket && res.info && !res.info.locked) remember(asked, '');
      if (asked === room && res.info) this.info = res.info;
      return res.room;
    },
    /** 쓰기. 방 관리(addRoom/setRoom/setLock)가 아니면 지금 방에 쓴다. 잠긴 방이면 출입증을 실어 보낸다. */
    async send(action, payload) {
      const admin = action === 'addRoom' || action === 'setRoom';
      if (!admin && !room) throw new ApiError('no_room');
      const body = { ...payload };
      const ticket = admin ? '' : ticketFor(room);
      if (ticket && body.ticket == null) body.ticket = ticket;
      let res;
      try {
        res = await impl.send(action, body, room);
      } catch (e) {
        if (e.code === 'locked' && ticket) { remember(room, ''); e.stale = true; }
        throw e;
      }
      if (action === 'setLock' && res && res.info && !res.info.locked) remember(res.info.id, '');
      if (res && res.rooms) this.rooms = res.rooms;
      if (res && res.info && res.info.id === room) {
        this.info = res.info;
        // 선반 목록에도 같은 방 정보(커버 포함)를 반영
        if (this.rooms && !res.rooms) this.rooms = this.rooms.map((r) => (r.id === room ? { ...r, ...res.info } : r));
      }
      return res;
    },
  };
  return api;
}

/** 에러 코드 → 사람 말 */
export function errorText(err) {
  const code = err && err.code;
  const map = {
    offline: '인터넷 연결이 끊겼어요. 연결되면 다시 해 주세요',
    network: '서버와 연결이 불안정해요. 잠시 뒤 다시 해 주세요',
    bad_response: '서버 응답이 이상해요. 잠시 뒤 다시 해 주세요',
    busy: '동시에 누른 사람이 많아요. 한 번 더 눌러 주세요',
    taken: '방금 다른 분이 먼저 참여했어요',
    name_taken: '같은 이름으로 다른 분이 이미 남겼어요. 닉네임을 바꿔 주세요',
    not_owner: '내가 남긴 것만 바꿀 수 있어요',
    not_found: '이미 지워졌거나 바뀌었어요',
    bad_key: '비밀번호가 맞지 않아요',
    no_admin_key: '서버에 관리자 비밀번호가 아직 없어요. 안내서대로 ADMIN_KEY를 넣어 주세요',
    demo_admin: '체험 모드에서는 관리자 기능이 꺼져 있어요. 서버를 연결하면 켜져요',
    invalid: '입력을 다시 확인해 주세요',
    no_room: '없거나 닫힌 합주방이에요. 방을 다시 골라 주세요',
    quota: '이 기기에 사진을 더 담을 자리가 없어요. 다른 판의 사진을 되돌리고 다시 해 주세요',
    too_big: '사진이 너무 커요. 다른 사진으로 골라 주세요',
    bad_image: '사진을 읽지 못했어요. 다른 사진으로 골라 주세요',
    drive: '사진을 드라이브에 저장하지 못했어요. 방장에게 알려 주세요',
    locked: '잠긴 방이에요. 비밀번호를 아는 멤버만 들어올 수 있어요',
    too_many: '너무 여러 번 틀렸어요. 10분쯤 뒤에 다시 해 주세요',
  };
  if ((code === 'invalid' || code === 'drive') && err.message && err.message !== code) return err.message;
  return map[code] || (err && err.message) || '알 수 없는 문제가 생겼어요';
}

/** 시드 데이터를 화면용 모양으로 (테스트·점검용) */
export function seedRoom() {
  return sanitize(seed(), '');
}
