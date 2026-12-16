/**
 * (주)베로메로음향산업 합주예약시스템 — 구글 시트 서버 (Google Apps Script 웹 앱)
 *
 * 합주방이 여러 개예요. rooms 탭에 방 한 줄씩, 나머지 탭은 줄마다 room 칸(방 id)으로 나뉘어요.
 *
 * 읽기  GET  ?action=rooms                        → { ok:true, rooms:[{ id, name, subtitle, color, colorHex, order,
 *                                                        next:{id,name,date}|null, songs, confirmed, going }] }
 *       GET  ?action=room&room=<id>&voter=…       → { ok:true, room, info:{ id, name, subtitle, color, colorHex, order } }
 * 쓰기  POST body(JSON 문자열) { action, room, … } → { ok:true, room, info } 또는 { ok:false, error, message }
 *       방 관리(방장): { action:'addRoom', key, name, subtitle, color, id? }
 *                      { action:'setRoom', key, id, name?, subtitle?, color?, order?, active? } → { ok:true, rooms, info }
 *       room 을 빼면 기본 방(jamiro)으로 본다(예전 화면 호환). 없는 방·꺼진 방은 error:'no_room'.
 *       LP 꾸미기: { action:'setCover', room, target:'room'|'song', songId?, image?(base64 JPEG ≤ 400KB), meta, remove?, key?|voter }
 *                  방 커버는 방장(key), 곡 커버는 그 곡을 올린 사람(voter) 또는 방장. 사진은 구글 드라이브
 *                  '베로메로 합주예약 사진' 폴더에 저장하고(링크가 있는 사람 보기), 시트에는 파일 id 와 meta 만.
 *                  화면에는 cover:{ url:'https://drive.google.com/thumbnail?id=…&sz=w800', meta } 로 나간다
 *                  (방은 info.cover · rooms[].cover, 곡은 songs[].cover).
 *
 *
 * 자물쇠(방 비밀번호): 방장이 방마다 비밀번호(4~20자)를 걸 수 있다.
 *   시트에는 소금 친 SHA-256 해시(lockHash)와 소금(lockSalt)만. 화면으로는 절대 나가지 않는다.
 *   ?action=rooms 에서 잠긴 방은 { id, name, subtitle, color, colorHex, order, locked:true, next:null, cover:null } 만
 *   (곡 수·확정·참석·다음 날짜·커버 사진 주소를 숨긴다. 사진은 링크만 알면 보이니까).
 *   방 읽기는 POST { action:'room', room, voter, pass?|ticket?|key? } (text/plain 이라 preflight 없음, 비밀번호가 주소에 남지 않음).
 *   예전 GET ?action=room&room=…&pass=… 도 받지만 화면은 POST 를 쓴다.
 *   통과하면 응답에 ticket(비밀번호에서 나온 출입증)을 실어 보낸다. 화면은 그 기기에 ticket 만 기억하고
 *   다음부터는 ticket 으로 읽고 쓴다. 방장이 비밀번호를 바꾸면 ticket 이 달라져서 다시 물어본다.
 *   잠긴 방의 모든 쓰기도 pass / ticket / 방장 key 중 하나가 맞아야 한다. 아니면 { ok:false, error:'locked', wrong?, left?, info }.
 *   틀린 비밀번호는 CacheService 로 방+기기마다 10분에 10번(방 전체 10분에 40번)까지 → error:'too_many'.
 *   방장: { action:'setLock', key, room, pass } (pass 가 '' 이면 자물쇠 떼기), addRoom 에 pass 를 주면 잠긴 채로 만든다.
 *
 * 관리자 비밀번호는 코드에 두지 않는다: 프로젝트 설정 → 스크립트 속성 → ADMIN_KEY
 * 처음 한 번 setup() 을 실행하면 탭과 머리글을 만든다. 예전 시트에 다시 실행하면 room 칸을 더하고 jamiro 로 채운다.
 * 합주 날짜는 events 탭의 date(YYYY-MM-DD), 번개 투표 달은 flash 줄의 voteFrom/voteTo(YYYY-MM).
 */

var TZ = 'Asia/Seoul';
var PARTS = ['V', 'G1', 'G2', 'B', 'D', 'K'];
var LIM = { name: 12, title: 80, artist: 60, link: 300, text: 1000, place: 40, time: 30, status: 30, roomName: 20, subtitle: 30 };
var CACHE_KEY = 'jamiro_room_v2_';   // + 방 id
var ROOMS_CACHE = 'jamiro_rooms_v2';
var DEFAULT_ROOM = 'jamiro';
var COLORS = { orange: '#E4512B', mustard: '#D9A43A', mint: '#74BFA6', lavender: '#8E7CC3' };
var PHOTO_FOLDER = '베로메로 합주예약 사진';   // 판 커버 사진이 모이는 드라이브 폴더 (내 드라이브 맨 위)
var COVER_MAX_BYTES = 400 * 1024;              // 사진 한 장 최대 크기 (화면에서 800px JPEG 로 줄여 보낸다)
var BODY_MAX = 12000, BODY_MAX_COVER = 600000; // 요청 글 길이 (사진이 든 setCover 만 길게)
var COVER_FILTERS = ['none', 'warm', 'faded', 'mono', 'sun'];
var COVER_STICKERS = ['dot', 'bside', 'tape', 'live', 'star'];
var LOCK_MIN = 4, LOCK_MAX = 20;               // 방 비밀번호 길이
var LOCK_TRIES = 10, LOCK_TRIES_ROOM = 40, LOCK_WINDOW = 600; // 틀린 횟수: 기기마다 10번 · 방 전체 40번 / 10분
var LOCK_FAIL = 'jamiro_lockfail_';            // + 방 id (+ '_' + 기기)

var TABS = {
  rooms:       ['id', 'name', 'subtitle', 'color', 'order', 'active', 'coverId', 'coverMeta', 'lockHash', 'lockSalt'],
  events:      ['id', 'kind', 'name', 'season', 'date', 'time', 'place', 'status', 'voteFrom', 'voteTo', 'room'],
  songs:       ['id', 'eventId', 'title', 'artist', 'link', 'need', 'by', 'voter', 'createdAt', 'room', 'coverId', 'coverMeta'],
  slots:       ['songId', 'part', 'name', 'transferable', 'voter', 'createdAt', 'room'],
  attendance:  ['date', 'name', 'status', 'voter', 'updatedAt', 'room'],
  votes:       ['date', 'name', 'voter', 'createdAt', 'room'],
  notices:     ['month', 'text', 'updatedAt', 'room'],
  suggestions: ['createdAt', 'name', 'text', 'private', 'room'],
  archive:     ['gigId', 'date', 'title', 'meta', 'count', 'partial', 'no', 'songTitle', 'artist', 'lineup', 'room'],
  ranking:     ['name', 'count', 'room'],
  settings:    ['key', 'value', 'room']
};

/* 새 방이 처음 갖는 합주 두 줄 (기본 방 jamiro 는 setup 에서 날짜까지 넣는다) */
function seedEvents_(date) {
  return [
    { id: 'r1', kind: 'regular', name: '다음 합주', season: '', date: date || '', time: '', place: '', status: '곡 모으는 중', voteFrom: '', voteTo: '' },
    { id: 'flash', kind: 'flash', name: '번개 합주', season: '미니 합주', date: '', time: '', place: '장소 조율 중', status: '희망일 투표 준비 중', voteFrom: '', voteTo: '' }
  ];
}

/* ================================================================ 입구 */

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    var action = p.action || 'room';
    if (action === 'rooms') return out_({ ok: true, rooms: roomsList_() });
    if (action !== 'room') return out_({ ok: false, error: 'invalid', message: '알 수 없는 요청이에요' });
    return out_(readRoom_(p));
  } catch (err) {
    return out_(errOut_(err));
  }
}

function doPost(e) {
  var body;
  try {
    var raw = (e && e.postData && e.postData.contents) || '';
    if (raw.length > BODY_MAX_COVER) throw fail_('too_big', '사진이 너무 커요');
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object') throw fail_('invalid');
    if (raw.length > BODY_MAX && body.action !== 'setCover') throw fail_('invalid', '내용이 너무 길어요');
  } catch (err) {
    return out_(err && err.code ? errOut_(err) : { ok: false, error: 'invalid', message: '요청을 읽지 못했어요' });
  }

  var voter = clean_(body.voter, 64);

  // 방 읽기 (POST): 비밀번호가 주소에 남지 않게. 잠금 없이.
  if (body.action === 'room') {
    try { return out_(readRoom_(body)); } catch (err) { return out_(errOut_(err)); }
  }

  // 읽기 전용 관리자 확인: 잠금 없이. 그 방의 건의만.
  if (body.action === 'adminCheck') {
    try {
      var ci = requireRoom_(body.room);
      requireAdmin_(body.key);
      var all = rows_('suggestions', ci.id).map(function (r) {
        return { name: r.name, text: r.text, private: bool_(r['private']), at: r.createdAt };
      }).reverse();
      return out_({ ok: true, suggestions: all });
    } catch (err) {
      return out_(errOut_(err));
    }
  }

  var lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return out_({ ok: false, error: 'busy' });
  try {
    var cache = CacheService.getScriptCache();
    if (body.action === 'addRoom' || body.action === 'setRoom' || body.action === 'setLock') {
      var changed = roomAdmin_(body);
      SpreadsheetApp.flush();
      cache.remove(ROOMS_CACHE);
      cache.remove(CACHE_KEY + changed.id);
      return out_({ ok: true, rooms: roomsList_(true), info: changed });
    }
    var info = requireRoom_(body.room);
    gate_(body.room, body, voter);    // 잠긴 방: pass / ticket / 방장 key
    dispatch_(body, voter, info.id);
    SpreadsheetApp.flush();
    if (body.action === 'setCover') info = requireRoom_(info.id); // 방 커버가 바뀌었을 수 있다
    cache.remove(CACHE_KEY + info.id);
    cache.remove(ROOMS_CACHE);
    return out_({ ok: true, room: sanitize_(store_(info.id, true), voter), info: info });
  } catch (err) {
    return out_(errOut_(err));
  } finally {
    lock.releaseLock();
  }
}

/* ================================================================ 합주방 */

function normColor_(v) {
  var s = String(v == null ? '' : v).trim().toLowerCase();
  if (COLORS[s]) return s;
  for (var k in COLORS) if (COLORS[k].toLowerCase() === s) return k;
  return '';
}
function isActive_(v) { return !/^(false|n|no|0|x)$/i.test(String(v == null ? '' : v).trim()); } // 비우면 켜짐

function roomInfo_(r) {
  var color = normColor_(r.color) || 'orange';
  return { id: r.id, name: r.name || r.id, subtitle: r.subtitle || '', color: color, colorHex: COLORS[color], order: Number(r.order) || 0, active: isActive_(r.active), cover: coverOf_(r.coverId, r.coverMeta), locked: !!String(r.lockHash || '').trim() };
}

/** rooms 탭 → 방 목록(꺼진 방 포함). 탭이 아직 없으면(setup 전) 기본 방 하나. */
function roomsAll_() {
  var sh = ss_().getSheetByName('rooms');
  var rows = sh ? readTab_('rooms') : [{ id: DEFAULT_ROOM, name: '자미로콰이방', subtitle: '자미로콰이 커버 밴드방', color: 'orange', order: '1', active: 'TRUE' }];
  return rows.filter(function (r) { return r.id; }).map(function (r) { var o = roomInfo_(r); o._row = r._row; o._lockHash = String(r.lockHash || '').trim(); o._lockSalt = String(r.lockSalt || '').trim(); return o; })
    .sort(function (a, b) { return a.order - b.order || (a.name < b.name ? -1 : 1); });
}

function pub_(info) {
  return { id: info.id, name: info.name, subtitle: info.subtitle, color: info.color, colorHex: info.colorHex, order: info.order, cover: info.cover || null, locked: !!info.locked };
}

/** 잠긴 방 밖에서 보이는 것: 이름·소개·색·순서만 (커버 사진 주소·숫자 없이) */
function sealed_(info) {
  return { id: info.id, name: info.name, subtitle: info.subtitle, color: info.color, colorHex: info.colorHex, order: info.order, cover: null, locked: true };
}

/** 켜진 방만 통과. room 이 비면 기본 방. */
function requireRoom_(id, allowInactive) {
  var rid = clean_(id, 24) || DEFAULT_ROOM;
  var r = find_(roomsAll_(), function (x) { return x.id === rid; });
  if (!r || (!r.active && !allowInactive)) throw fail_('no_room', '없는 합주방이에요');
  return pub_(r);
}

/** 켜진 방 목록 + 이번 합주 기준 가벼운 숫자 */
function roomsList_(fresh) {
  var cache = CacheService.getScriptCache();
  if (!fresh) {
    var hit = cache.get(ROOMS_CACHE);
    if (hit) { try { return JSON.parse(hit); } catch (e) { /* 다시 읽기 */ } }
  }
  var t = tabReader_();
  var list = roomsAll_().filter(function (r) { return r.active; }).map(function (r) {
    if (r.locked) { var so = sealed_(r); so.next = null; return so; } // 잠긴 방: 숫자·날짜·사진 없이
    var s = buildStore_(r.id, t), o = pub_(r);
    var today = today_();
    var dated = s.events.filter(function (e) { return e.kind !== 'flash' && e.date && e.date >= today; })
      .sort(function (a, b) { return a.date < b.date ? -1 : 1; });
    var cur = dated[0] || find_(s.events, function (e) { return e.kind !== 'flash' && !e.date; });
    var songs = cur ? s.songs.filter(function (x) { return x.eventId === cur.id; }) : [];
    o.next = cur ? { id: cur.id, name: cur.name, date: cur.date || '' } : null;
    o.songs = songs.length;
    o.confirmed = songs.filter(function (x) { return x.need.length && x.need.every(function (p) { return x.slots[p]; }); }).length;
    o.going = cur && cur.date ? s.attendance.filter(function (a) { return a.date === cur.date && a.status === 'go'; }).length : 0;
    return o;
  });
  try { cache.put(ROOMS_CACHE, JSON.stringify(list), 30); } catch (e) { /* 무시 */ }
  return list;
}

/** addRoom / setRoom (방장). 바뀐 방 정보를 돌려준다. */
function roomAdmin_(b) {
  requireAdmin_(b.key);
  var sh = tab_('rooms'), all = roomsAll_();
  if (b.action === 'setLock') {
    var lr = find_(readTab_('rooms'), function (x) { return x.id === clean_(b.room || b.id, 24); });
    if (!lr) throw fail_('no_room', '없는 합주방이에요');
    var lp = lockPass_(b.pass, true);
    if (lp) { var lk = newLock_(lp); lr.lockHash = lk.hash; lr.lockSalt = lk.salt; }
    else { lr.lockHash = ''; lr.lockSalt = ''; }
    writeRow_(sh, lr._row, 'rooms', lr);
    clearFails_(lr.id);
    return pub_(roomInfo_(lr));
  }
  if (b.action === 'addRoom') {
    var name = clean_(b.name, LIM.roomName);
    if (!name) throw fail_('invalid', '방 이름을 적어 주세요');
    var color = b.color ? normColor_(b.color) : 'orange';
    if (!color) throw fail_('invalid', '색은 orange, mustard, mint, lavender 중에서 골라 주세요');
    var id = clean_(b.id, 24).toLowerCase();
    if (id && !/^[a-z0-9][a-z0-9-]{1,23}$/.test(id)) throw fail_('invalid', '방 id 는 영문 소문자·숫자·- 로 2~24자예요');
    if (!id) id = 'room-' + Utilities.getUuid().replace(/-/g, '').slice(0, 6);
    if (find_(all, function (r) { return r.id === id; })) throw fail_('invalid', '이미 있는 방 id 예요');
    var order = all.reduce(function (m, r) { return Math.max(m, r.order); }, 0) + 1;
    var row = { id: id, name: name, subtitle: clean_(b.subtitle, LIM.subtitle), color: color, order: String(order), active: 'TRUE' };
    var ap = lockPass_(b.pass, true);
    if (ap) { var nk = newLock_(ap); row.lockHash = nk.hash; row.lockSalt = nk.salt; }
    appendObj_(sh, 'rooms', row);
    seedRoom_(id, seedEvents_(''));
    return pub_(roomInfo_(row));
  }
  // setRoom
  var r = find_(readTab_('rooms'), function (x) { return x.id === clean_(b.id, 24); });
  if (!r) throw fail_('no_room', '없는 합주방이에요');
  if (b.name != null) { var nn = clean_(b.name, LIM.roomName); if (!nn) throw fail_('invalid', '방 이름을 적어 주세요'); r.name = nn; }
  if (b.subtitle != null) r.subtitle = clean_(b.subtitle, LIM.subtitle);
  if (b.color != null) { var c = normColor_(b.color); if (!c) throw fail_('invalid', '색은 orange, mustard, mint, lavender 중에서 골라 주세요'); r.color = c; }
  if (b.order != null) { var on = Number(b.order); if (!isFinite(on)) throw fail_('invalid'); r.order = String(on); }
  if (b.active != null) r.active = (b.active === true || bool_(b.active)) ? 'TRUE' : 'FALSE';
  writeRow_(sh, r._row, 'rooms', r);
  return pub_(roomInfo_(r));
}

/* ================================================================ 자물쇠 (방 비밀번호) */

/** 비밀번호 칸 정리. optional 이면 빈 값 허용(''). 4~20자. */
function lockPass_(v, optional) {
  var p = String(v == null ? '' : v).replace(/[\u0000-\u001F\u007F]/g, '').trim();
  if (!p) { if (optional) return ''; throw fail_('invalid', '비밀번호를 적어 주세요'); }
  var n = p.length;
  if (n < LOCK_MIN || n > LOCK_MAX) throw fail_('invalid', '방 비밀번호는 ' + LOCK_MIN + '~' + LOCK_MAX + '자로 정해 주세요');
  return p;
}

function hex_(bytes) {
  return bytes.map(function (b) { var h = (b & 255).toString(16); return h.length < 2 ? '0' + h : h; }).join('');
}
function sha256_(s) {
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));
}
function lockHashOf_(salt, pass) { return sha256_(salt + ':' + pass); }
function newLock_(pass) {
  var salt = Utilities.getUuid().replace(/-/g, '');
  return { salt: salt, hash: lockHashOf_(salt, pass) };
}
/** 출입증: 해시에서 한 번 더 뽑은 값. 비밀번호를 바꾸면(소금이 새로 생기면) 달라진다. */
function ticketOf_(r) { return sha256_('ticket:' + r._lockHash + ':' + r._lockSalt); }

/** 길이가 같을 때 끝까지 비교 */
function same_(a, b) {
  a = String(a); b = String(b);
  if (a.length !== b.length) return false;
  var d = 0;
  for (var i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

function failKeys_(room, voter) { return [LOCK_FAIL + room + '_' + (clean_(voter, 64) || 'anon'), LOCK_FAIL + room]; }
function clearFails_(room) { try { CacheService.getScriptCache().remove(LOCK_FAIL + room); } catch (e) { /* 무시 */ } }

/**
 * 잠긴 방 문 앞. 열려 있으면 ''. 통과하면 출입증(ticket). 아니면 error 'locked' / 'too_many'.
 * creds: { pass?, ticket?, key?, adminKey? }
 */
function gate_(roomId, creds, voter) {
  var rid = clean_(roomId, 24) || DEFAULT_ROOM;
  var r = find_(roomsAll_(), function (x) { return x.id === rid; });
  if (!r || !r.active) throw fail_('no_room', '없는 합주방이에요');
  if (!r.locked) return '';
  var c = creds || {};
  var ticket = ticketOf_(r);
  if (c.ticket && same_(c.ticket, ticket)) return ticket;
  if ((c.key && isAdmin_(c.key)) || (c.adminKey && isAdmin_(c.adminKey))) return ticket;
  var pass = String(c.pass == null ? '' : c.pass).replace(/[\u0000-\u001F\u007F]/g, '').trim().slice(0, 64);
  var door = sealed_(r);
  if (!pass) throw fail_('locked', '잠긴 방이에요. 비밀번호를 아는 멤버만 들어올 수 있어요', { info: door, stale: !!c.ticket });
  if (isAdmin_(pass)) return ticket; // 방장은 방장 비밀번호로도 들어온다

  var cache = CacheService.getScriptCache(), keys = failKeys_(rid, voter);
  var mine = Number(cache.get(keys[0])) || 0, all = Number(cache.get(keys[1])) || 0;
  if (mine >= LOCK_TRIES || all >= LOCK_TRIES_ROOM) throw fail_('too_many', '너무 여러 번 틀렸어요. 10분쯤 뒤에 다시 해 주세요', { info: door });
  if (same_(lockHashOf_(r._lockSalt, pass), r._lockHash)) { cache.remove(keys[0]); return ticket; }
  mine++; all++;
  try { cache.put(keys[0], String(mine), LOCK_WINDOW); cache.put(keys[1], String(all), LOCK_WINDOW); } catch (e) { /* 무시 */ }
  Utilities.sleep(400);
  if (mine >= LOCK_TRIES) throw fail_('too_many', '너무 여러 번 틀렸어요. 10분쯤 뒤에 다시 해 주세요', { info: door });
  throw fail_('locked', '비밀번호가 달라요', { info: door, wrong: true, left: LOCK_TRIES - mine });
}

/** 방 읽기 (GET 또는 POST). 잠긴 방이면 문 앞에서 확인하고, 통과하면 ticket 을 같이 준다. */
function readRoom_(p) {
  var info = requireRoom_(p.room);
  var voter = clean_(p.voter, 64);
  var ticket = gate_(info.id, p, voter);
  var res = { ok: true, room: sanitize_(store_(info.id), voter), info: info };
  if (ticket) res.ticket = ticket;
  return res;
}

/** 방에 합주 줄·목표 곡 수가 없으면 채운다 (있으면 건드리지 않음) */
function seedRoom_(id, events) {
  var added = [];
  if (!rows_('events', id).length) {
    var esh = tab_('events');
    events.forEach(function (e) { e.room = id; appendObj_(esh, 'events', e); });
    added.push('events');
  }
  if (!find_(rows_('settings', id), function (r) { return r.key === 'goal'; })) {
    appendObj_(tab_('settings'), 'settings', { key: 'goal', value: '6', room: id });
    added.push('settings');
  }
  return added;
}

/* ================================================================ 쓰기 (한 방 안에서) */

function dispatch_(b, voter, room) {
  var admin = b.adminKey ? isAdmin_(b.adminKey) : false;
  var name = clean_(b.name, LIM.name);

  switch (b.action) {
    case 'rsvp': {
      var date = clean_(b.date, 10), status = clean_(b.status, 8);
      if (!isDate_(date) || date < today_()) throw fail_('invalid', '지난 날짜에는 응답할 수 없어요');
      if (['go', 'no', 'maybe', ''].indexOf(status) < 0 || !voter) throw fail_('invalid');
      var sh = tab_('attendance'), rows = rows_('attendance', room);
      var mine = find_(rows, function (r) { return r.date === date && r.voter === voter; });
      if (!status) { if (mine) sh.deleteRow(mine._row); return; }
      if (!name) throw fail_('invalid', '닉네임이 필요해요');
      var same = find_(rows, function (r) { return r.date === date && r.name === name; });
      if (same && (!mine || same._row !== mine._row)) {
        if (same.voter) throw fail_('name_taken');
        // 옮겨 온 기록(주인 없음)은 같은 이름이 가져간다
        if (mine) { sh.deleteRow(Math.max(same._row, mine._row)); sh.deleteRow(Math.min(same._row, mine._row)); mine = null; }
        else { sh.deleteRow(same._row); }
      }
      var arow = { date: date, name: name, status: status, voter: voter, updatedAt: now_(), room: room };
      if (mine) writeRow_(sh, mine._row, 'attendance', arow);
      else appendObj_(sh, 'attendance', arow);
      return;
    }

    case 'vote': {
      var vdate = clean_(b.date, 10);
      if (!isDate_(vdate) || vdate < today_() || new Date(vdate + 'T00:00:00Z').getUTCDay() !== 6) throw fail_('invalid', '앞으로 올 토요일만 고를 수 있어요');
      if (!voter) throw fail_('invalid');
      var vsh = tab_('votes'), vrows = rows_('votes', room);
      var vm = find_(vrows, function (r) { return r.date === vdate && r.voter === voter; });
      if (!b.selected) { if (vm) vsh.deleteRow(vm._row); return; }
      if (!name) throw fail_('invalid', '닉네임이 필요해요');
      if (find_(vrows, function (r) { return r.date === vdate && r.name === name && r.voter !== voter; })) throw fail_('name_taken');
      if (vm) writeRow_(vsh, vm._row, 'votes', { date: vdate, name: name, voter: voter, createdAt: vm.createdAt, room: room });
      else appendObj_(vsh, 'votes', { date: vdate, name: name, voter: voter, createdAt: now_(), room: room });
      return;
    }

    case 'apply': {
      var song = find_(rows_('songs', room), function (r) { return r.id === String(b.songId || ''); });
      if (!song) throw fail_('not_found');
      var need = splitNeed_(song.need);
      var parts = uniq_((Array.isArray(b.parts) ? b.parts : []).map(String));
      if (!name || !voter || !parts.length || parts.some(function (p) { return need.indexOf(p) < 0; })) throw fail_('invalid');
      var taken = rows_('slots', room).filter(function (r) { return r.songId === song.id; }).map(function (r) { return r.part; });
      if (parts.some(function (p) { return taken.indexOf(p) > -1; })) throw fail_('taken');
      var ssh = tab_('slots');
      parts.forEach(function (p) {
        appendObj_(ssh, 'slots', { songId: song.id, part: p, name: name, transferable: b.transferable ? 'TRUE' : 'FALSE', voter: voter, createdAt: now_(), room: room });
      });
      return;
    }

    case 'cancel': {
      var slot = find_(rows_('slots', room), function (r) { return r.songId === String(b.songId || '') && r.part === String(b.part || ''); });
      if (!slot) throw fail_('not_found');
      if (!admin && !(voter && slot.voter === voter)) throw fail_('not_owner');
      tab_('slots').deleteRow(slot._row);
      return;
    }

    case 'addSong': {
      var title = clean_(b.title, LIM.title), artist = clean_(b.artist, LIM.artist), link = clean_(b.link, LIM.link);
      var by = clean_(b.by, LIM.name) || name;
      var needIn = Array.isArray(b.need) ? b.need.map(String) : [];
      var needOk = PARTS.filter(function (p) { return needIn.indexOf(p) > -1; });
      var evId = clean_(b.eventId, 20);
      if (!find_(rows_('events', room), function (r) { return r.id === evId; })) throw fail_('invalid', '합주를 다시 골라 주세요');
      if (!title || !artist || !needOk.length || !by || !voter) throw fail_('invalid');
      if (link && !/^https?:\/\//i.test(link)) throw fail_('invalid', '링크는 https:// 로 시작해야 해요');
      if (!link) link = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(artist + ' ' + title);
      appendObj_(tab_('songs'), 'songs', {
        id: 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), eventId: evId, title: title, artist: artist,
        link: link, need: needOk.join(','), by: by, voter: voter, createdAt: now_(), room: room
      });
      return;
    }

    case 'removeSong': {
      var rs = find_(rows_('songs', room), function (r) { return r.id === String(b.songId || ''); });
      if (!rs) throw fail_('not_found');
      if (!admin && !(voter && rs.voter === voter)) throw fail_('not_owner');
      var slsh = tab_('slots');
      rows_('slots', room).filter(function (r) { return r.songId === rs.id; })
        .sort(function (a, c) { return c._row - a._row; })
        .forEach(function (r) { slsh.deleteRow(r._row); });
      tab_('songs').deleteRow(rs._row);
      trashCover_(rs.coverId);
      return;
    }

    case 'setCover': {
      setCover_(b, voter, room);
      return;
    }

    case 'suggest': {
      var text = clean_(b.text, LIM.text);
      if (!text) throw fail_('invalid', '내용을 적어 주세요');
      appendObj_(tab_('suggestions'), 'suggestions', { createdAt: now_(), name: name || '익명', text: text, 'private': b['private'] ? 'TRUE' : 'FALSE', room: room });
      return;
    }

    case 'setNotice': {
      requireAdmin_(b.key);
      var month = clean_(b.month, 7), ntext = clean_(b.text, LIM.text);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw fail_('invalid');
      var nsh = tab_('notices');
      var nrow = find_(rows_('notices', room), function (r) { return r.month === month; });
      if (!ntext) { if (nrow) nsh.deleteRow(nrow._row); return; }
      var no = { month: month, text: ntext, updatedAt: now_(), room: room };
      if (nrow) writeRow_(nsh, nrow._row, 'notices', no);
      else appendObj_(nsh, 'notices', no);
      return;
    }

    case 'setEvent': {
      requireAdmin_(b.key);
      var ev = find_(rows_('events', room), function (r) { return r.id === String(b.id || ''); });
      if (!ev) throw fail_('not_found');
      var nd = clean_(b.date, 10);
      if (ev.kind !== 'flash' && nd && !isDate_(nd)) throw fail_('invalid', '날짜를 확인해 주세요'); // 비우면 '날짜를 정하는 중'
      ev.date = ev.kind === 'flash' ? ev.date : nd;
      if (ev.kind === 'flash' && b.voteFrom != null) {
        var vf = clean_(b.voteFrom, 7), vt = clean_(b.voteTo, 7) || vf;
        var okM = function (m) { return !m || /^\d{4}-(0[1-9]|1[0-2])$/.test(m); };
        if (!okM(vf) || !okM(vt) || (vf && vt < vf)) throw fail_('invalid', '투표 달을 확인해 주세요');
        ev.voteFrom = vf; ev.voteTo = vf ? vt : '';
      }
      ev.time = clean_(b.time, LIM.time);
      ev.place = clean_(b.place, LIM.place);
      ev.status = clean_(b.status, LIM.status);
      ev.room = room;
      writeRow_(tab_('events'), ev._row, 'events', ev);
      return;
    }

    default:
      throw fail_('invalid', '알 수 없는 요청이에요');
  }
}

/* ================================================================ LP 꾸미기 (판 커버 사진) */

/** 커버 꾸밈 정보 정리: 필름·제목·스티커. 모르는 값은 기본값으로. */
function normCoverMeta_(m) {
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch (e) { m = null; } }
  m = m && typeof m === 'object' ? m : {};
  var num = function (v, lo, hi, d) { v = Number(v); return isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v * 10) / 10)) : d; };
  var seen = {};
  var stickers = (Array.isArray(m.stickers) ? m.stickers : []).filter(function (s) {
    if (!s || COVER_STICKERS.indexOf(String(s.k)) < 0 || seen[s.k]) return false;
    seen[s.k] = true;
    return true;
  }).slice(0, 3).map(function (s) { return { k: String(s.k), x: num(s.x, 0, 100, 50), y: num(s.y, 0, 100, 50), r: num(s.r, -45, 45, 0) }; });
  return {
    filter: COVER_FILTERS.indexOf(String(m.filter)) > -1 ? String(m.filter) : 'none',
    title: m.title !== false,
    pos: m.pos === 'bottom' ? 'bottom' : 'top',
    ink: m.ink === 'ink' ? 'ink' : 'paper',
    stickers: stickers
  };
}

/** 시트 칸 → 화면용 커버 (사진이 없으면 null) */
function coverOf_(id, meta) {
  id = String(id || '').trim();
  if (!id) return null;
  return { url: 'https://drive.google.com/thumbnail?id=' + encodeURIComponent(id) + '&sz=w800', meta: normCoverMeta_(meta) };
}

/** 사진 폴더 (없으면 만든다) */
function photoFolder_() {
  var it = DriveApp.getFoldersByName(PHOTO_FOLDER);
  return it.hasNext() ? it.next() : DriveApp.createFolder(PHOTO_FOLDER);
}

/** base64 JPEG → 드라이브 파일 id. 크기·형식 확인. */
function saveCoverFile_(image, name) {
  var b64 = String(image || '').replace(/^data:image\/jpe?g;base64,/i, '').replace(/\s+/g, '');
  if (!b64) throw fail_('invalid', '사진을 골라 주세요');
  if (!/^[A-Za-z0-9+\/]+=*$/.test(b64)) throw fail_('bad_image', '사진을 읽지 못했어요');
  if (b64.length > Math.ceil(COVER_MAX_BYTES / 3) * 4) throw fail_('too_big', '사진이 너무 커요');
  var bytes;
  try { bytes = Utilities.base64Decode(b64); } catch (e) { throw fail_('bad_image', '사진을 읽지 못했어요'); }
  if (!bytes || bytes.length < 100 || bytes.length > COVER_MAX_BYTES) throw fail_(bytes && bytes.length > COVER_MAX_BYTES ? 'too_big' : 'bad_image');
  // JPEG 머리 FF D8 FF (Apps Script 바이트는 부호가 있다)
  if ((bytes[0] & 255) !== 0xFF || (bytes[1] & 255) !== 0xD8 || (bytes[2] & 255) !== 0xFF) throw fail_('bad_image', 'JPEG 사진만 받을 수 있어요');
  try {
    var file = photoFolder_().createFile(Utilities.newBlob(bytes, 'image/jpeg', name + '.jpg'));
    try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (e) { console.warn('공유 설정 실패: ' + e); }
    return file.getId();
  } catch (err) {
    console.error(err);
    throw fail_('drive', '사진을 드라이브에 저장하지 못했어요. 방장이 setup() 을 한 번 더 실행해 드라이브 권한을 허락해 주세요');
  }
}

/** 예전 사진은 휴지통으로 (실패해도 진행) */
function trashCover_(id) {
  id = String(id || '').trim();
  if (!id) return;
  try { DriveApp.getFileById(id).setTrashed(true); } catch (e) { console.warn('사진 정리 실패 ' + id + ': ' + e); }
}

/** setCover: 방 커버는 방장, 곡 커버는 올린 사람 또는 방장 */
function setCover_(b, voter, room) {
  var target = b.target === 'song' ? 'song' : 'room';
  var admin = isAdmin_(b.key || b.adminKey);
  var sh, row, name;
  if (target === 'room') {
    requireAdmin_(b.key || b.adminKey);
    sh = tab_('rooms');
    row = find_(readTab_('rooms'), function (r) { return r.id === room; });
    if (!row) throw fail_('no_room', '없는 합주방이에요');
    name = 'room-' + room;
  } else {
    sh = tab_('songs');
    row = find_(rows_('songs', room), function (r) { return r.id === String(b.songId || ''); });
    if (!row) throw fail_('not_found');
    if (!admin && !(voter && row.voter === voter)) throw fail_('not_owner');
    name = 'song-' + room + '-' + row.id;
  }
  var old = row.coverId || '';
  if (b.remove) {
    if (!old && !row.coverMeta) return;
    row.coverId = ''; row.coverMeta = '';
    writeRow_(sh, row._row, target === 'room' ? 'rooms' : 'songs', row);
    trashCover_(old);
    return;
  }
  var meta = JSON.stringify(normCoverMeta_(b.meta));
  if (b.image) {
    row.coverId = saveCoverFile_(b.image, name + '-' + Utilities.formatDate(new Date(), TZ, 'yyMMdd-HHmmss'));
  } else if (!old) {
    throw fail_('invalid', '사진을 골라 주세요');
  }
  row.coverMeta = meta;
  writeRow_(sh, row._row, target === 'room' ? 'rooms' : 'songs', row);
  if (b.image && old && old !== row.coverId) trashCover_(old);
}

/* ================================================================ 읽기 */

/** 탭을 요청 안에서 한 번씩만 읽는 도우미 */
function tabReader_() {
  var memo = {};
  return function (name) { return memo[name] || (memo[name] = readTab_(name)); };
}

/** 한 방의 데이터 (투표자 id 포함, 서버 안에서만) */
function store_(room, fresh) {
  var cache = CacheService.getScriptCache();
  if (!fresh) {
    var hit = cache.get(CACHE_KEY + room);
    if (hit) { try { return JSON.parse(hit); } catch (e) { /* 다시 읽기 */ } }
  }
  var s = buildStore_(room, tabReader_());
  try { cache.put(CACHE_KEY + room, JSON.stringify(s), 30); } catch (e) { /* 캐시 용량 초과 등은 무시 */ }
  return s;
}

function buildStore_(room, t) {
  var of = function (name) { return t(name).filter(function (r) { return r.room === room; }); };
  var settings = {};
  of('settings').forEach(function (r) { if (r.key) settings[r.key] = r.value; });
  settings.goal = Number(settings.goal) || 6;

  var songs = of('songs').map(function (r) {
    return { id: r.id, eventId: r.eventId, title: r.title, artist: r.artist, link: r.link, need: splitNeed_(r.need), by: r.by, voter: r.voter, createdAt: r.createdAt, coverId: r.coverId || '', coverMeta: r.coverMeta || '', slots: {} };
  });
  var byId = {};
  songs.forEach(function (s) { byId[s.id] = s; });
  of('slots').forEach(function (r) {
    var s = byId[r.songId];
    if (s && s.need.indexOf(r.part) > -1 && !s.slots[r.part]) s.slots[r.part] = { name: r.name, transferable: bool_(r.transferable), voter: r.voter };
  });

  var notices = {};
  of('notices').forEach(function (r) { if (r.month && r.text) notices[r.month] = r.text; });

  var gigs = [], gmap = {};
  of('archive').forEach(function (r) {
    if (!r.gigId) return;
    var g = gmap[r.gigId];
    if (!g) {
      g = gmap[r.gigId] = { id: r.gigId, date: r.date, title: r.title, meta: r.meta, count: Number(r.count) || 0, partial: bool_(r.partial), songs: [] };
      gigs.push(g);
    }
    if (r.songTitle) g.songs.push({ no: Number(r.no) || g.songs.length + 1, title: r.songTitle, artist: r.artist, lineup: r.lineup });
  });

  return {
    settings: settings,
    events: of('events').map(function (r) {
      return { id: r.id, kind: r.kind || 'regular', name: r.name, season: r.season, date: r.date, time: r.time, place: r.place, status: r.status, voteFrom: r.voteFrom, voteTo: r.voteTo };
    }),
    songs: songs,
    attendance: of('attendance').map(function (r) { return { date: r.date, name: r.name, status: r.status, voter: r.voter }; }),
    votes: of('votes').map(function (r) { return { date: r.date, name: r.name, voter: r.voter }; }),
    notices: notices,
    suggestions: of('suggestions').map(function (r) { return { name: r.name, text: r.text, 'private': bool_(r['private']), at: r.createdAt }; }).reverse(),
    archive: gigs,
    ranking: of('ranking').filter(function (r) { return r.name; }).map(function (r) { return { name: r.name, count: Number(r.count) || 0 }; }),
    updatedAt: now_()
  };
}

/** 투표자 id 는 내보내지 않고, 요청한 사람 것만 mine 으로 표시. 방장만 보기 건의는 빼고. */
function sanitize_(s, voter) {
  function me(v) { return !!(voter && v && v === voter); }
  return {
    settings: s.settings,
    events: s.events,
    songs: s.songs.map(function (x) {
      var slots = {};
      Object.keys(x.slots).forEach(function (p) { var sl = x.slots[p]; slots[p] = { name: sl.name, transferable: sl.transferable, mine: me(sl.voter) }; });
      return { id: x.id, eventId: x.eventId, title: x.title, artist: x.artist, link: x.link, by: x.by, need: x.need, createdAt: x.createdAt, mine: me(x.voter), slots: slots, cover: coverOf_(x.coverId, x.coverMeta) };
    }),
    attendance: s.attendance.map(function (a) { return { date: a.date, name: a.name, status: a.status, mine: me(a.voter) }; }),
    votes: s.votes.map(function (v) { return { date: v.date, name: v.name, mine: me(v.voter) }; }),
    notices: s.notices,
    suggestions: s.suggestions.filter(function (x) { return !x['private']; }).slice(0, 50).map(function (x) { return { name: x.name, text: x.text, at: x.at }; }),
    archive: s.archive,
    ranking: s.ranking,
    updatedAt: s.updatedAt
  };
}

/* ================================================================ 시트 도우미 */

function ss_() { return SpreadsheetApp.getActiveSpreadsheet(); }

function tab_(name) {
  var sh = ss_().getSheetByName(name);
  if (!sh) throw fail_('setup', name + ' 탭이 없어요. setup() 을 먼저 실행해 주세요');
  return sh;
}

/** 탭 전체 → 줄 객체. room 칸이 빈 줄은 기본 방(jamiro) 것으로 본다. */
function readTab_(name) {
  var sh = tab_(name), cols = TABS[name], last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, cols.length).getDisplayValues();
  var hasRoom = cols.indexOf('room') > -1;
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var o = { _row: i + 2 }, empty = true;
    for (var c = 0; c < cols.length; c++) { o[cols[c]] = String(vals[i][c]).trim(); if (o[cols[c]]) empty = false; }
    if (empty) continue;
    if (hasRoom && !o.room) o.room = DEFAULT_ROOM;
    out.push(o);
  }
  return out;
}

/** 한 방의 줄만 */
function rows_(name, room) {
  return readTab_(name).filter(function (r) { return r.room === room; });
}

function rowOf_(name, obj) {
  return TABS[name].map(function (k) { return safe_(obj[k] == null ? '' : obj[k]); });
}

function appendObj_(sh, name, obj) {
  var r = sh.getLastRow() + 1, row = rowOf_(name, obj);
  var rng = sh.getRange(r, 1, 1, row.length);
  rng.setNumberFormat('@');
  rng.setValues([row]);
}

function writeRow_(sh, r, name, obj) {
  var row = rowOf_(name, obj);
  var rng = sh.getRange(r, 1, 1, row.length);
  rng.setNumberFormat('@');
  rng.setValues([row]);
}

/** 수식 주입 막기: = + - @ 로 시작하는 글은 앞에 ' 를 붙여 글자로 저장 */
function safe_(v) {
  var s = String(v);
  return /^[=+\-@]/.test(s) ? "'" + s : s;
}

/* ================================================================ 작은 도우미 */

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
function fail_(code, message, extra) { return { code: code, message: message || code, extra: extra || null }; }
function errOut_(err) {
  if (err && err.code) {
    var o = { ok: false, error: err.code, message: err.message };
    if (err.extra) for (var k in err.extra) o[k] = err.extra[k];
    return o;
  }
  console.error(err);
  return { ok: false, error: 'server', message: '서버에서 문제가 생겼어요' };
}
function clean_(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}
function isDate_(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(new Date(s + 'T00:00:00Z').getTime()); }
function today_() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function now_() { return new Date().toISOString(); }
function bool_(v) { return /^(true|y|yes|1|o)$/i.test(String(v)); }
function splitNeed_(v) { var a = String(v || '').split(/[,\s]+/); return PARTS.filter(function (p) { return a.indexOf(p) > -1; }); }
function uniq_(a) { return a.filter(function (x, i) { return a.indexOf(x) === i; }); }
function find_(rows, fn) { for (var i = 0; i < rows.length; i++) if (fn(rows[i])) return rows[i]; return null; }

function isAdmin_(key) {
  var k = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  return !!(k && key && String(key) === k);
}
function requireAdmin_(key) {
  var k = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!k) throw fail_('no_admin_key');
  if (!key || String(key) !== k) { Utilities.sleep(800); throw fail_('bad_key'); }
}

/* ================================================================ 처음 한 번: setup() (다시 실행해도 안전) */

function setup() {
  var ss = ss_();
  var migrated = [];
  Object.keys(TABS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var cols = TABS[name];
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
    // 예전 시트: room 칸(맨 끝)이 빈 줄은 jamiro 로 채운다
    var ri = cols.indexOf('room'), last = sh.getLastRow();
    if (ri < 0 || last < 2) return;
    var vals = sh.getRange(2, 1, last - 1, cols.length).getDisplayValues();
    var filled = 0;
    var col = vals.map(function (row) {
      var any = row.some(function (v, j) { return j !== ri && String(v).trim(); });
      if (any && !String(row[ri]).trim()) { filled++; return [DEFAULT_ROOM]; }
      return [row[ri]];
    });
    if (filled) { sh.getRange(2, ri + 1, col.length, 1).setNumberFormat('@').setValues(col); migrated.push(name + ' ' + filled + '줄'); }
  });
  // 빈 기본 시트 정리
  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('시트1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);

  // 합주방: 하나도 없으면 기본 방
  if (!readTab_('rooms').length) {
    appendObj_(tab_('rooms'), 'rooms', { id: DEFAULT_ROOM, name: '자미로콰이방', subtitle: '자미로콰이 커버 밴드방', color: 'orange', order: '1', active: 'TRUE' });
  }

  // 방마다 합주 줄·목표 곡 수가 없으면 채운다. 있으면 건드리지 않는다.
  // ★ 합주 날짜는 events 탭에서 정해요 ★
  //   정기: date 에 'YYYY-MM-DD' (비우면 화면에 '날짜를 정하는 중이에요')
  //   번개: voteFrom / voteTo 에 'YYYY-MM' (비우면 투표가 숨겨져요)
  //   id 는 바꾸지 마세요. 정기 합주를 더 하려면 같은 room 으로 r2, r3 … 줄을 더해요.
  var seeded = [];
  var cache = CacheService.getScriptCache();
  roomsAll_().forEach(function (r) {
    var added = seedRoom_(r.id, seedEvents_(r.id === DEFAULT_ROOM ? '2027-01-29' : ''));
    if (added.length) seeded.push(r.id + '(' + added.join('·') + ')');
    cache.remove(CACHE_KEY + r.id);
  });
  cache.remove(ROOMS_CACHE);

  // 판 커버 사진 폴더: 여기서 한 번 만들어 두면 드라이브 권한도 이때 같이 묻는다
  var photo = '';
  try { photo = ' / 사진 폴더: 내 드라이브 > ' + photoFolder_().getName(); } catch (e) { photo = ' / 주의: 드라이브 사진 폴더를 만들지 못했어요 (' + e + ')'; }

  var hasKey = !!PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  var msg = '준비 끝. ' + (seeded.length ? '채운 방: ' + seeded.join(', ') : '이미 데이터가 있어서 그대로 뒀어요') +
    (migrated.length ? ' / room 칸을 jamiro 로 채움: ' + migrated.join(', ') : '') + photo +
    (hasKey ? '' : ' / 주의: ADMIN_KEY 가 아직 없어요 (프로젝트 설정 → 스크립트 속성)');
  console.log(msg);
  return msg;
}
