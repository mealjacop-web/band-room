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
 *      방 관리 POST {action:'addRoom', name, subtitle, color, ownerName, pass?} / {action:'setRoom', key, id, …} → { ok, rooms, info }
 *
 *  응답은 { ok:true, … } 또는 { ok:false, error:'code', message }.
 *
 *  api = createApi(url)
 *    api.listRooms()          → [{ id, name, subtitle, color, colorHex, order, next:{id,name,date}|null, songs, confirmed, going }]
 *    api.currentRoom = 'id'   지금 방 정하기 (null 이면 지우기). 읽으면 지금 방 id 또는 ''.
 *    api.load()               → 지금 방 데이터 (예전과 같은 모양). api.info 에 방 이름·색.
 *    api.send(action, body)   → { room, info } (방 관리는 { rooms, info })
 *
 *  방장 · 부방장 (방마다, 로그인 없이 "열쇠"로):
 *    열쇠는 서버가 만든 'VM-ABCD-EFGH-JKLM'. 만들 때 응답에 딱 한 번 오고, 이 기기 localStorage('jamiro-keys')에
 *    방마다 { key, role } 로 기억한다. 그 방에 읽기·쓰기를 보낼 때 key 를 자동으로 실어 보낸다.
 *    api.send('addRoom', { name, subtitle, color, ownerName, pass? })  누구나. 만든 사람이 방장 → res.ownerKey (기억해 둠)
 *    api.send('claimRoom', { ownerName })        방장 없는 방 맡기 → res.ownerKey (기억해 둠)
 *    api.send('setVice', { viceName })           방장만. res.viceKey 는 기억하지 않는다 (부방장에게 보낼 것). '' 이면 해제.
 *    api.send('rekey', {})                        방장만. 내 열쇠 새로 → res.ownerKey (기억해 둠, 예전 것은 끝)
 *    api.useKey(key)                              휴대폰을 바꿨을 때 열쇠 넣기 → 'owner'|'vice'|'master'
 *    api.keyFor(id) / api.role(id) / api.dropKey(id)
 *    방 읽기 응답에 role 이 오고, 열쇠가 더 안 맞으면(keyBad · bad_key) 이 기기에서 잊는다 → api.keyDropped = 방 id
 *    체험 모드도 같은 규칙: 열쇠는 이 기기 안에서만, 체험 서버 쪽에는 소금 친 SHA-256 만.
 *
 *  자물쇠(방 비밀번호):
 *    방 읽기는 POST {action:'room', room, voter, ticket?, key?, pass?} — 쓰기와 같은 text/plain 이라 preflight 가 없고,
 *    비밀번호가 주소(서버 로그·방문 기록)에 남지 않는다.
 *    잠긴 방을 비밀번호로 열면 서버가 ticket(출입증)을 준다. 이 기기 localStorage('jamiro-pass')에 방마다 ticket 만 기억하고
 *    다음부터 읽기·쓰기에 실어 보낸다. 방장이 비밀번호를 바꾸면 ticket 이 안 맞아서 error:'locked'(stale) → 다시 묻는다.
 *    api.load({ pass })   잠금 화면에서 적은 비밀번호로 열기
 *    api.forget(id)       이 기기에서 잠그기(로그아웃)
 *    api.send('setLock', { pass })   방장·부방장: 걸기·바꾸기, pass '' 면 떼기. addRoom 에도 pass(선택).
 *    선반 목록의 잠긴 방은 { …, locked:true, next:null, cover:null } (숫자·날짜·사진 없이).
 *    체험 모드도 같은 규칙: SubtleCrypto SHA-256 으로 소금 친 해시만 이 기기에 저장, 10분에 10번까지.
 *    체험 모드 문 앞의 [이 기기에서 자물쇠 떼기]는 api.demoUnseal() (체험 모드에만 있다).
 *
 *  LP 꾸미기(판 커버 사진): api.send('setCover', { target:'room'|'song', songId?, image?, meta, remove? })  (열쇠는 자동)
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

/* ------------------------------------------------------------------ 방장 열쇠 (Code.gs 와 같은 규칙) */

const KEY_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 0·O·1·I 없이
const KEY_LEN = 12;
function newKey() {
  const a = new Uint8Array(KEY_LEN);
  crypto.getRandomValues(a);
  const s = Array.from(a, (b) => KEY_ABC[b & 31]).join('');
  return 'VM-' + s.slice(0, 4) + '-' + s.slice(4, 8) + '-' + s.slice(8, 12);
}
/** 적은 열쇠 → 글자 12개 (대소문자·띄어쓰기·- 상관없이). 모양이 아니면 ''. */
export function keyCore(k) {
  let s = String(k == null ? '' : k).slice(0, 64).toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (s.length === KEY_LEN + 2 && s.startsWith('VM')) s = s.slice(2);
  if (s.length !== KEY_LEN || [...s].some((c) => !KEY_ABC.includes(c))) return '';
  return s;
}
/** 보기 좋게: VM-ABCD-EFGH-JKLM (모양이 아니면 적은 그대로) */
export function prettyKey(k) {
  const c = keyCore(k);
  return c ? 'VM-' + c.slice(0, 4) + '-' + c.slice(4, 8) + '-' + c.slice(8) : String(k || '').trim();
}
/** 붙여 넣은 글(카톡 메시지 통째로도)에서 열쇠 꺼내기. 없으면 적은 그대로(마스터 열쇠일 수 있다). */
export function extractKey(text) {
  const t = String(text == null ? '' : text);
  const m = /VM[\s-]*([A-Z0-9]{4})[\s-]*([A-Z0-9]{4})[\s-]*([A-Z0-9]{4})(?![A-Z0-9])/i.exec(t);
  if (m && keyCore(m[1] + m[2] + m[3])) return prettyKey(m[1] + m[2] + m[3]);
  return keyCore(t) ? prettyKey(t) : t.trim();
}
const keyHashOf = (salt, core) => sha256Hex(salt + ':key:' + core);
async function newSecret(key) {
  const a = new Uint8Array(16);
  crypto.getRandomValues(a);
  const salt = Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  return { salt, hash: await keyHashOf(salt, keyCore(key)) };
}
/** 체험 모드: 이 열쇠가 이 방에서 누구인가 (마스터 열쇠는 없다) */
async function roleOf(r, key) {
  const core = keyCore(key);
  if (!r || !core) return '';
  if (r.ownerHash && (await keyHashOf(r.ownerSalt, core)) === r.ownerHash) return 'owner';
  if (r.viceHash && (await keyHashOf(r.viceSalt, core)) === r.viceHash) return 'vice';
  return '';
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

/** 방장·부방장인지 (b._role 은 send 가 열쇠로 미리 알아 둔다). 아니면 bad_key / not_manager(또는 noKey 코드) */
function needManager(b, noKey) {
  if (b._role) return b._role;
  if (b._key) fail('bad_key');
  fail(noKey || 'not_manager');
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
      if (!(voter && sl.voter === voter)) needManager(b, 'not_owner'); // 남의 자리는 방장·부방장만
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
      if (!(voter && store.songs[i].voter === voter)) needManager(b, 'not_owner'); // 남의 곡은 방장·부방장만
      store.songs.splice(i, 1);
      return;
    }
    case 'suggest': {
      const text = clean(b.text, LIM.text);
      if (!text) fail('invalid', '내용을 적어 주세요');
      store.suggestions.unshift({ name: name || '익명', text, private: !!b.private, at: new Date().toISOString() });
      return;
    }
    case 'setNotice': {
      needManager(b);
      const month = clean(b.month, 7), text = clean(b.text, LIM.text);
      if (!isMonth(month)) fail('invalid');
      store.notices = store.notices || {};
      if (text) store.notices[month] = text; else delete store.notices[month];
      return;
    }
    case 'setEvent': {
      needManager(b);
      const ev = store.events.find((e) => e.id === String(b.id || ''));
      if (!ev) fail('not_found');
      const nd = clean(b.date, 10);
      if (ev.kind !== 'flash' && nd && !isDate(nd)) fail('invalid', '날짜를 확인해 주세요');
      if (ev.kind !== 'flash') ev.date = nd;
      if (ev.kind === 'flash' && b.voteFrom != null) {
        const vf = clean(b.voteFrom, 7), vt = clean(b.voteTo, 7) || vf;
        const okM = (m) => !m || isMonth(m);
        if (!okM(vf) || !okM(vt) || (vf && vt < vf)) fail('invalid', '투표 달을 확인해 주세요');
        ev.voteFrom = vf; ev.voteTo = vf ? vt : '';
      }
      ev.time = clean(b.time, LIM.time);
      ev.place = clean(b.place, LIM.place);
      ev.status = clean(b.status, LIM.status);
      store.eventsEdited = true; // 첫 방도 이제 EVENTS 대신 여기서 고친 일정을 따른다
      return;
    }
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
  return {
    id: r.id, name: r.name || r.id, subtitle: r.subtitle || '', color, colorHex: ROOM_COLORS[color], order: Number(r.order) || 0, cover: coverOut(r.cover), locked: !!r.lockHash,
    hasOwner: !!r.ownerHash, ownerName: r.ownerHash ? r.ownerName || '방장' : '', viceName: r.viceHash ? r.viceName || '부방장' : '',
  };
}
/** 잠긴 방 밖에서 보이는 것 (Code.gs sealed_ 와 같다: 사진·숫자·방장 이름 없이) */
function sealedInfo(r) {
  const o = { ...roomInfo(r), cover: null, locked: true };
  delete o.hasOwner; delete o.ownerName; delete o.viceName;
  return o;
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

const ROOM_ACTIONS = ['addRoom', 'setRoom', 'setLock', 'claimRoom', 'setVice', 'rekey'];
const ROOM_CAP = 30;

/* ------------------------------------------------------------------ 어댑터 */

const ROOM_KEY = 'jamiro-room';      // 마지막으로 고른 방
const DEMO_KEY = 'jamiro-demo-v2';
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k)) || {}; } catch (e) { return {}; } };
const writeJson = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 무시 */ } };   // { rooms:[…], data:{ [방 id]: 저장본 } }
const DEMO_KEY_V1 = 'jamiro-demo-room-v1'; // 방이 하나뿐이던 때 → jamiro 방으로 옮긴다
const DEMO_FAIL_KEY = 'jamiro-demo-lockfail'; // 체험 모드: 방마다 틀린 횟수 { [방 id]: { n, t } }
const PASS_KEY = 'jamiro-pass';               // 이 기기에 기억한 출입증 { [방 id]: ticket }
const KEYS_KEY = 'jamiro-keys';               // 이 기기에 기억한 방장·부방장 열쇠 { [방 id]: { key, role } }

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
    // 첫 방 일정은 늘 위 EVENTS 를 따른다 (방장이 화면에서 합주 정보를 고친 뒤에는 그걸 따른다)
    if (!mem.data[DEFAULT_ROOM].eventsEdited) mem.data[DEFAULT_ROOM].events = EVENTS.map((e) => ({ ...e }));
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
  /* 잠긴 방 문 앞 (Code.gs gate_ 와 같다). pass · ticket · 그 방 열쇠(key, 문에 적어도 된다). */
  const gate = async (r, c) => {
    if (!r.lockHash) return '';
    const ticket = await ticketOf(r);
    if (c.ticket && c.ticket === ticket) return ticket;
    if (c.key && (await roleOf(r, c.key))) return ticket;
    const pass = String(c.pass == null ? '' : c.pass).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
    const door = sealedInfo(r);
    if (!pass) fail('locked', '잠긴 방이에요', { info: door, stale: !!c.ticket });
    if (await roleOf(r, pass)) return ticket;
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
  /** 방장 일 문지기 (Code.gs requireManager_ 와 같다) */
  const requireManager = async (r, key, ownerOnly) => {
    const role = key ? await roleOf(r, key) : '';
    if (!role) { if (key) { await wait(400); fail('bad_key'); } fail('not_manager'); }
    if (ownerOnly && role !== 'owner') fail('owner_only', '방장만 할 수 있어요');
    return role;
  };
  /** 방 관리 (Code.gs roomAdmin_ 와 같다). { row, ownerKey?, viceKey?, role? } */
  const roomAction = async (db, action, b, room) => {
    const key = b.key || b.adminKey || '';
    if (action === 'addRoom') {
      const name = clean(b.name, ROOM_LIM.name);
      if (!name) fail('invalid', '방 이름을 적어 주세요');
      const ownerName = clean(b.ownerName, LIM.name);
      if (!ownerName) fail('invalid', '방장 닉네임을 적어 주세요');
      const color = b.color ? normColor(b.color) : 'orange';
      if (!color) fail('invalid', '색은 orange, mustard, mint, lavender 중에서 골라 주세요');
      const pass = lockPass(b.pass, true);
      if (db.rooms.filter((r) => r.active !== false).length >= ROOM_CAP) fail('room_cap', '선반이 꽉 찼어요. 안 쓰는 방을 닫아야 새 방을 꽂을 수 있어요');
      let id;
      do { id = 'room-' + Math.random().toString(36).slice(2, 8); } while (db.rooms.some((r) => r.id === id));
      const order = db.rooms.reduce((m, r) => Math.max(m, Number(r.order) || 0), 0) + 1;
      const ownerKey = newKey(), sec = await newSecret(ownerKey);
      const row = { id, name, subtitle: clean(b.subtitle, ROOM_LIM.subtitle), color, order, active: true, ownerName, ownerHash: sec.hash, ownerSalt: sec.salt };
      if (pass) Object.assign(row, await newLock(pass));
      db.rooms.push(row);
      db.data[id] = seed(NEW_ROOM_EVENTS);
      return { row, ownerKey, role: 'owner' };
    }
    const id = clean(action === 'setRoom' ? (b.id || b.room || room) : (b.room || b.id || room), 24);
    const r = db.rooms.find((x) => x.id === id);
    if (!r) fail('no_room');
    if (action === 'claimRoom') {
      if (r.active === false) fail('no_room');
      await gate(r, b);
      if (r.ownerHash) fail('has_owner', '이미 방장이 있는 방이에요');
      const n = clean(b.ownerName || b.name, LIM.name);
      if (!n) fail('invalid', '방장 닉네임을 적어 주세요');
      const ownerKey = newKey(), sec = await newSecret(ownerKey);
      Object.assign(r, { ownerName: n, ownerHash: sec.hash, ownerSalt: sec.salt });
      return { row: r, ownerKey, role: 'owner' };
    }
    const role = await requireManager(r, key, action === 'setVice' || action === 'rekey');
    if (action === 'setVice') {
      const vn = clean(b.viceName != null ? b.viceName : b.name, LIM.name);
      if (!vn) { delete r.viceName; delete r.viceHash; delete r.viceSalt; return { row: r, role }; }
      const viceKey = newKey(), sec = await newSecret(viceKey);
      Object.assign(r, { viceName: vn, viceHash: sec.hash, viceSalt: sec.salt });
      return { row: r, viceKey, role };
    }
    if (action === 'rekey') {
      const ownerKey = newKey(), sec = await newSecret(ownerKey);
      Object.assign(r, { ownerName: clean(b.ownerName, LIM.name) || r.ownerName, ownerHash: sec.hash, ownerSalt: sec.salt });
      return { row: r, ownerKey, role };
    }
    if (action === 'setLock') {
      const p = lockPass(b.pass, true);
      if (p) Object.assign(r, await newLock(p)); else { delete r.lockHash; delete r.lockSalt; }
      return { row: r, role };
    }
    // setRoom
    if (b.name != null) { const n = clean(b.name, ROOM_LIM.name); if (!n) fail('invalid', '방 이름을 적어 주세요'); r.name = n; }
    if (b.subtitle != null) r.subtitle = clean(b.subtitle, ROOM_LIM.subtitle);
    if (b.color != null) { const c = normColor(b.color); if (!c) fail('invalid', '색은 orange, mustard, mint, lavender 중에서 골라 주세요'); r.color = c; }
    if (b.order != null) fail('owner_only', '판 순서는 시트에서 바꿔요');
    if (b.active != null) {
      if (role !== 'owner') fail('owner_only', '방을 닫는 건 방장만 할 수 있어요');
      r.active = b.active === true || /^(true|y|yes|1|o)$/i.test(String(b.active));
    }
    return { row: r, role };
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
      const res = { room: sanitize(db.data[r.id], voter), info: roomInfo(r), ticket };
      if (creds.key) { res.role = await roleOf(r, creds.key); if (!res.role) res.keyBad = true; }
      return res;
    },
    /** 체험 모드 문 앞: 이 기기에서 자물쇠 떼기 (비밀번호를 잊었을 때) */
    async unseal(room) {
      const db = JSON.parse(JSON.stringify(read()));
      const r = roomOf(db, room);
      delete r.lockHash; delete r.lockSalt;
      write(db);
      return { rooms: list(db), info: roomInfo(r) };
    },
    async send(action, payload, room) {
      await wait(220);
      mem = null;
      const db = JSON.parse(JSON.stringify(read()));
      const key = payload.key || payload.adminKey || '';
      if (ROOM_ACTIONS.includes(action)) {
        const out = await roomAction(db, action, payload, room);
        write(db);
        const res = { rooms: list(db), info: roomInfo(out.row) };
        ['ownerKey', 'viceKey', 'role'].forEach((k) => { if (out[k]) res[k] = out[k]; });
        return res;
      }
      if (action === 'managerCheck' || action === 'adminCheck') {
        const r = roomOf(db, room);
        return { role: await requireManager(r, key), info: roomInfo(r) };
      }
      const r = roomOf(db, room);
      await gate(r, payload);
      const role = key ? await roleOf(r, key) : '';
      const store = db.data[r.id];
      if (action === 'setCover') {
        // 방 커버는 방장·부방장, 곡 커버는 올린 사람 또는 방장·부방장 (서버와 같다)
        let obj = r;
        const b = { _role: role, _key: !!key };
        if (payload.target === 'song') {
          obj = store.songs.find((x) => x.id === payload.songId);
          if (!obj) fail('not_found');
          if (!(voter && obj.voter === voter)) needManager(b, 'not_owner');
        } else needManager(b);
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
      if (key && !role && ['setNotice', 'setEvent'].includes(action)) await wait(400);
      reduce(store, { ...payload, action, voter, _role: role, _key: !!key });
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
      return { room: data.room, info: data.info || null, ticket: data.ticket || '', role: data.role || '', keyBad: !!data.keyBad };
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
  const keys = () => readJson(KEYS_KEY);
  const keyFor = (id) => { const k = keys()[id]; return k && k.key ? k : null; };
  const saveKey = (id, key, role) => { const all = keys(); if (key) all[id] = { key, role: role || 'owner' }; else delete all[id]; writeJson(KEYS_KEY, all); };
  const api = {
    mode: impl.mode,
    voter,
    info: null,   // 지금 방 { id, name, subtitle, color, colorHex, order, locked, hasOwner, ownerName, viceName } — load/send 뒤에 채워진다
    rooms: null,  // 마지막으로 받은 방 목록
    keyDropped: '', // 열쇠가 더 안 맞아서 방금 잊은 방 id (화면이 한 번 알리고 비운다)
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
    /** 이 기기에 이 방 출입증이 있나 */
    hasPass(id) { return !!ticketFor(id || room); },
    /** 이 기기에서 잠그기(로그아웃) */
    forget(id) { remember(id || room, ''); },
    /** 이 기기가 가진 그 방 열쇠 { key, role } 또는 null */
    keyFor(id) { return keyFor(id || room); },
    /** 이 기기가 그 방에서 누구인가: 'owner' | 'vice' | 'master' | '' */
    role(id) { const k = keyFor(id || room); return k ? k.role : ''; },
    /** 이 기기에서 열쇠 빼기 */
    dropKey(id) { saveKey(id || room, ''); },
    /** 열쇠 넣기 (휴대폰을 바꿨을 때): 서버에 확인하고 맞으면 기억 → role */
    async useKey(key) {
      if (!room) throw new ApiError('no_room');
      const k = extractKey(key).slice(0, 200);
      if (!k) throw new ApiError('invalid', '열쇠를 붙여 주세요');
      const res = await impl.send('managerCheck', { key: k, ticket: ticketFor(room) || undefined }, room);
      saveKey(room, k, res.role);
      if (res.info && res.info.id === room) this.info = { ...(this.info || {}), ...res.info };
      return res.role;
    },
    /** 지금 방 데이터 (예전 room 모양 그대로). opts.pass: 잠금 화면에서 적은 비밀번호 */
    async load(opts = {}) {
      if (!room) throw new ApiError('no_room');
      const asked = room;
      const ticket = ticketFor(asked);
      const mine = keyFor(asked);
      const creds = {};
      if (opts.pass) creds.pass = opts.pass;
      else if (ticket) creds.ticket = ticket;
      if (mine) creds.key = mine.key; // 방장·부방장은 잠긴 방도 그냥 열린다
      let res;
      try {
        res = await impl.load(asked, creds);
      } catch (e) {
        if (e.code === 'locked' && creds.ticket) { remember(asked, ''); e.stale = true; } // 비밀번호가 바뀌었다
        if ((e.code === 'locked' || e.code === 'too_many') && e.info && asked === room) this.info = e.info;
        throw e;
      }
      if (res.ticket) remember(asked, res.ticket); else if (ticket && res.info && !res.info.locked) remember(asked, '');
      if (mine) {
        if (res.keyBad) { saveKey(asked, ''); this.keyDropped = asked; } // 새 열쇠로 바뀌었거나 해제됐다
        else if (res.role && res.role !== mine.role) saveKey(asked, mine.key, res.role);
      }
      if (asked === room && res.info) this.info = res.info;
      return res.room;
    },
    /** 쓰기. addRoom 이 아니면 지금 방에 쓴다. 잠긴 방이면 출입증, 방장·부방장이면 열쇠를 실어 보낸다. */
    async send(action, payload) {
      const fresh = action === 'addRoom';
      if (!fresh && !room) throw new ApiError('no_room');
      const body = { ...payload };
      const ticket = fresh ? '' : ticketFor(room);
      if (ticket && body.ticket == null) body.ticket = ticket;
      const mine = fresh ? null : keyFor(room);
      const auto = !!mine && body.key == null;
      if (auto) body.key = mine.key;
      const at = room;
      let res;
      try {
        res = await impl.send(action, body, room);
      } catch (e) {
        if (e.code === 'locked' && ticket) { remember(at, ''); e.stale = true; }
        if (e.code === 'bad_key' && auto) { saveKey(at, ''); this.keyDropped = at; e.keyDropped = true; }
        throw e;
      }
      if (action === 'setLock' && res && res.info && !res.info.locked) remember(res.info.id, '');
      // 방장 열쇠는 이 응답에 딱 한 번: 이 기기에 기억한다 (부방장 열쇠는 방장이 보낼 거라 기억하지 않는다)
      if (res && res.ownerKey && res.info && res.role === 'owner') saveKey(res.info.id, res.ownerKey, 'owner');
      if (res && res.rooms) this.rooms = res.rooms;
      if (res && res.info && res.info.id === room) {
        this.info = res.info;
        // 선반 목록에도 같은 방 정보(커버 포함)를 반영
        if (this.rooms && !res.rooms) this.rooms = this.rooms.map((r) => (r.id === room ? { ...r, ...res.info } : r));
      }
      return res;
    },
  };
  if (impl.unseal) api.demoUnseal = async () => { const res = await impl.unseal(room); api.rooms = res.rooms; return res; };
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
    bad_key: '방장 열쇠가 맞지 않아요. 새 열쇠로 바뀌었을 수 있어요',
    not_manager: '방장이나 부방장만 할 수 있어요',
    owner_only: '방장만 할 수 있어요',
    has_owner: '방금 다른 분이 이 방 방장이 됐어요',
    room_cap: '선반이 꽉 찼어요. 안 쓰는 방을 닫아야 새 방을 꽂을 수 있어요',
    too_many_rooms: '오늘은 방을 더 만들 수 없어요. 내일 다시 해 주세요',
    invalid: '입력을 다시 확인해 주세요',
    no_room: '없거나 닫힌 합주방이에요. 방을 다시 골라 주세요',
    quota: '이 기기에 사진을 더 담을 자리가 없어요. 다른 판의 사진을 되돌리고 다시 해 주세요',
    too_big: '사진이 너무 커요. 다른 사진으로 골라 주세요',
    bad_image: '사진을 읽지 못했어요. 다른 사진으로 골라 주세요',
    drive: '사진을 드라이브에 저장하지 못했어요. 방장에게 알려 주세요',
    locked: '잠긴 방이에요. 비밀번호를 아는 멤버만 들어올 수 있어요',
    too_many: '너무 여러 번 틀렸어요. 10분쯤 뒤에 다시 해 주세요',
  };
  if (['invalid', 'drive', 'owner_only', 'room_cap', 'too_many_rooms'].includes(code) && err.message && err.message !== code) return err.message;
  return map[code] || (err && err.message) || '알 수 없는 문제가 생겼어요';
}

/** 시드 데이터를 화면용 모양으로 (테스트·점검용) */
export function seedRoom() {
  return sanitize(seed(), '');
}
