/*
 * 데이터 어댑터 — 화면(app.js)은 이 파일만 바라본다.
 *
 *  BAND_API_URL 이 비어 있으면  → 체험 모드. 이 브라우저 localStorage 안에서
 *                                   서버(Code.gs)와 같은 규칙으로 동작한다.
 *  BAND_API_URL 이 있으면        → Apps Script 웹 앱.
 *      읽기  GET  {URL}?action=room&voter=…
 *      쓰기  POST {URL}  Content-Type: text/plain;charset=utf-8  body: JSON {action, …}
 *            (text/plain 이라 CORS preflight 가 없다. Apps Script 의 302 는 fetch 가 따라간다.)
 *
 *  두 모드 모두 응답은 { ok:true, room } 또는 { ok:false, error:'code', message }.
 */

export const PARTS = ['V', 'G1', 'G2', 'B', 'D', 'K'];
export const PART_NAME = { V: '보컬', G1: '기타1', G2: '기타2', B: '베이스', D: '드럼', K: '키보드' };

export class ApiError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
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
  const KEY = 'bband-voter';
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

/* ------------------------------------------------------------------ 시드 데이터
 * 원래 사이트에서 옮긴 실제 데이터 (2026-12-16 기준). Code.gs setup() 과 같은 내용.
 */
function seed() {
  const t0 = Date.parse('2026-12-01T12:00:00+09:00');
  const song = (id, i, title, artist, by, need, slots) => ({
    id, eventId: 'r1', title, artist, link: ytSearch(artist + ' ' + title), by, voter: '',
    need, createdAt: new Date(t0 + i * 3600e3).toISOString(),
    slots: Object.fromEntries(Object.entries(slots).map(([p, name]) => [p, { name, transferable: false, voter: '' }])),
  });
  const all = ['V', 'G1', 'G2', 'B', 'D', 'K'];
  return {
    settings: { goal: 6, since: '2025-08', rankingNote: '지난 합주 60곡 기준' },
    events: [
      { id: 'r1', kind: 'regular', name: '정기 1회', season: '1분기 · 봄', date: '2027-03-20', time: '시간 미정', place: '어쿠스틱블루(잠정)', status: '곡 모으는 중' },
      { id: 'r2', kind: 'regular', name: '정기 2회', season: '2분기', date: '2027-06-12', time: '시간 미정', place: '장소 미정', status: '미정' },
      { id: 'r3', kind: 'regular', name: '정기 3회', season: '3분기', date: '2027-09-04', time: '시간 미정', place: '장소 미정', status: '미정' },
      { id: 'r4', kind: 'regular', name: '정기 4회', season: '4분기', date: '2027-11-13', time: '시간 미정', place: '장소 미정', status: '미정' },
      { id: 'flash', kind: 'flash', name: '번개 합주', season: '미니 합주', date: '', time: '', place: '장소 조율 중', status: '희망일 투표 중', voteFrom: '2027-01', voteTo: '2027-02' },
    ],
    songs: [
      song('s1', 0, '알루미늄', '브로큰발렌타인', '지미', all, { V: 'James', B: '지미' }),
      song('s2', 1, 'Smoke on the Water', 'Deep Purple', '랑랑', all, { V: 'James', G2: '제임스2', D: '랑랑' }),
      song('s3', 2, 'Two Minutes to Midnight', 'Iron Maiden', 'James', ['V', 'G1', 'G2', 'B', 'D'], { G1: 'James' }),
    ],
    attendance: [
      { date: '2027-03-20', name: '메가투스', status: 'go', voter: '' },
      { date: '2027-03-20', name: '헤이', status: 'go', voter: '' },
    ],
    votes: [],
    notices: {},
    suggestions: [],
    archive: SEED_ARCHIVE.map((g) => ({ ...g, songs: (g.songs || []).map((s, i) => ({ no: i + 1, title: s[0], artist: s[1] || '', lineup: s[2] || '' })) })),
    ranking: SEED_RANK.map(([name, count]) => ({ name, count })),
    updatedAt: new Date(t0).toISOString(),
  };
}

const SEED_ARCHIVE = [
  { id: 'g8', date: '2026-12-05', title: '8차 정기 합주', meta: '15:00~18:00 · 어쿠스틱블루', count: 11, partial: false, songs: [
    ['Wake Me Up When September Ends', 'Green Day', 'V 나무 · 기타1 한솥 · 기타2 채페리 · B 베로 · D 레니 · K 워니(양보 가능)'],
    ['불꽃처럼', '이선희 (구수경 커버)', 'V 동동 · 기타1 랜디김 · B 베로 · D 겐또 · K 워니'],
    ['Panic Station', 'Muse', 'V 뮬 · 기타1 랜디김 · B 베로 · D 철철 · K 워니'],
    ['Hysteria', 'Muse', 'V 므스, 고고 · 기타1 플러쉬 · B 베로 · D J코드 · K 워니(양보 가능)'],
    ['With or Without You', 'U2', 'V 므스 · 기타1 한솥 · 기타2 랜디김 · B 베로 · D J코드 · K 워니'],
    ['Storytime', 'Nightwish', 'V 동동, Hey · 기타1 랜디김 · B 물병자리 · D RacerX · K 워니'],
    ['Welcome to the Black Parade', 'My Chemical Romance', 'V 메가투스 · 기타1 한솥 · 기타2 채페리 · B 베로 · D J코드 · K 워니'],
    ['Welcome to the Jungle', "Guns N' Roses", 'V Hey · 기타1 랜디김 · 기타2 James · B 베로 · D 철철'],
    ['Night Train', "Guns N' Roses", 'V 나무 · 기타1 랜디김 · 기타2 채페리 · B 물병자리 · D 철철'],
    ['She Sells Sanctuary', 'The Cult', 'V 고고 · 기타1 한솥 · B 시락 · D 레니 (기타2 있으면 좋음)'],
    ['Champagne Supernova', '백예린 (E키)', 'V 뮬 · 기타1 한솥 · 기타2 랜디김 · B 시락 · D 철철'],
  ] },
  { id: 'g7', date: '2026-10-03', title: '7차 정기 합주', meta: '', count: 6, partial: false },
  { id: 'g6', date: '2026-07-04', title: '6차 정기 합주', meta: '', count: 12, partial: false },
  { id: 'g5', date: '2026-04-25', title: '5차 · 8090 연합 합주', meta: '', count: 15, partial: true, songs: [
    ["Don't Look Back In Anger", 'Oasis', 'V 나무 · 기타1 채페리 · 기타2 랜디김 · B 클락 · D 여유 · K 워니'],
    ['Soldier of Fortune', 'Deep Purple'], ['거리에 서서', '제니스'], ['나는 외로움 그댄 그리움', '뷰렛'],
    ["I Love Rock n Roll", 'Joan Jett'], ['칼', 'YB'], ['Fight', 'The dirty youth'], ['Crazy', 'Aerosmith'],
    ['Nightmare', 'Avenged Sevenfold'], ['얘기할 수 없어요', '사랑과 평화'], ['Steelbound', ''], ['Barracuda', 'Adrenaline Mob'],
  ] },
  { id: 'g4', date: '2026-03-14', title: '4차 정기 합주', meta: '', count: 12, partial: false },
  { id: 'gp', date: '2026-02-07', title: '쁘띠 합주', meta: '', count: 6, partial: false, songs: [
    ["Nobody's Wife", 'Anouk'], ['사건의 지평선', '윤하'], ['Wasted Time', 'Skid Row'], ['Trash', 'Suede'], ['Creep', 'Radiohead'], ['I Will Survive', 'Demi Lovato'],
  ] },
  { id: 'g3', date: '2025-12-13', title: '3차 정기 합주', meta: '', count: 10, partial: false, songs: [
    ['Bullet With Butterfly Wings', 'Smashing Pumpkins'], ['To Hell With the Devil', 'Stryper'], ['High Enough', 'Damn Yankees'],
    ['Smells Like Teen Spirit', 'Nirvana'], ["Don't Look Back", 'Boston'], ['Gravity', 'John Mayer'], ['Colors', 'Black Pumas'],
    ['Armed and Ready', 'MSG'], ['Home Sweet Home', 'Mötley Crüe'], ["She's Gone", 'Steelheart'],
  ] },
  { id: 'g2', date: '2025-09-27', title: '2차 정기 합주', meta: '', count: 9, partial: false },
  { id: 'g1', date: '2025-08-22', title: '1차 정기 합주', meta: '', count: 11, partial: false },
];

const SEED_RANK = [['워니', 32], ['지미', 23], ['채페리', 21], ['랜디김', 18], ['레미', 14], ['헝그리', 14], ['김스타', 12], ['동동', 10], ['클락', 10], ['그린', 9], ['나무', 9], ['James', 9]];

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
function fail(code, message) { throw new ApiError(code, message); }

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

/* ------------------------------------------------------------------ 어댑터 */

const DEMO_KEY = 'bband-demo-room-v2';

function createDemo(voter) {
  let mem = null;
  const read = () => {
    if (mem) return mem;
    try { mem = JSON.parse(localStorage.getItem(DEMO_KEY)); } catch (e) { mem = null; }
    if (!mem || !Array.isArray(mem.songs)) mem = seed();
    return mem;
  };
  const write = (s) => {
    mem = s;
    try { localStorage.setItem(DEMO_KEY, JSON.stringify(s)); } catch (e) { /* 저장 공간 없음: 메모리로만 */ }
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  return {
    mode: 'demo',
    async load() {
      await wait(160);
      mem = null; // 다른 탭에서 바꾼 것도 읽는다
      return sanitize(read(), voter);
    },
    async send(action, payload) {
      await wait(220);
      const store = JSON.parse(JSON.stringify(read()));
      reduce(store, { ...payload, action, voter });
      store.updatedAt = new Date().toISOString();
      write(store);
      return { room: sanitize(store, voter) };
    },
  };
}

async function fetchJson(url, init) {
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), TIMEOUT_MS) : null;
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
  if (!data || data.ok === false) throw new ApiError((data && data.error) || 'bad_response', data && data.message);
  return data;
}

function createLive(baseUrl, voter) {
  return {
    mode: 'live',
    async load() {
      const sep = baseUrl.includes('?') ? '&' : '?';
      const url = baseUrl + sep + 'action=room&voter=' + encodeURIComponent(voter) + '&t=' + Date.now();
      const data = await fetchJson(url, { method: 'GET', cache: 'no-store' });
      return data.room;
    },
    async send(action, payload) {
      const body = JSON.stringify({ ...payload, action, voter });
      const data = await fetchJson(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body,
      });
      return data; // { ok, room?, ... }
    },
  };
}

export function createApi(url) {
  const voter = getVoter();
  const u = String(url || "").trim();
  const api = u ? createLive(u, voter) : createDemo(voter);
  api.voter = voter;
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
  };
  if (code === 'invalid' && err.message && err.message !== 'invalid') return err.message;
  return map[code] || (err && err.message) || '알 수 없는 문제가 생겼어요';
}

/** 시드 데이터를 화면용 모양으로 (테스트·점검용) */
export function seedRoom() {
  return sanitize(seed(), '');
}
