/**
 * 자미로콰이방 합주예약 시스템 — 구글 시트 서버 (Google Apps Script 웹 앱)
 *
 * 읽기  GET  ?action=room&voter=…            → { ok:true, room }
 * 쓰기  POST body(JSON 문자열) { action, … }  → { ok:true, room } 또는 { ok:false, error, message }
 *
 * 관리자 비밀번호는 코드에 두지 않는다: 프로젝트 설정 → 스크립트 속성 → ADMIN_KEY
 * 처음 한 번 setup() 을 실행하면 탭과 머리글을 만든다. 새 방이라 데이터는 비어서 시작한다.
 * 합주 날짜는 events 탭의 date(YYYY-MM-DD), 번개 투표 달은 flash 줄의 voteFrom/voteTo(YYYY-MM).
 */

var TZ = 'Asia/Seoul';
var PARTS = ['V', 'G1', 'G2', 'B', 'D', 'K'];
var LIM = { name: 12, title: 80, artist: 60, link: 300, text: 1000, place: 40, time: 30, status: 30 };
var CACHE_KEY = 'jamiro_room_v1';

var TABS = {
  events:      ['id', 'kind', 'name', 'season', 'date', 'time', 'place', 'status', 'voteFrom', 'voteTo'],
  songs:       ['id', 'eventId', 'title', 'artist', 'link', 'need', 'by', 'voter', 'createdAt'],
  slots:       ['songId', 'part', 'name', 'transferable', 'voter', 'createdAt'],
  attendance:  ['date', 'name', 'status', 'voter', 'updatedAt'],
  votes:       ['date', 'name', 'voter', 'createdAt'],
  notices:     ['month', 'text', 'updatedAt'],
  suggestions: ['createdAt', 'name', 'text', 'private'],
  archive:     ['gigId', 'date', 'title', 'meta', 'count', 'partial', 'no', 'songTitle', 'artist', 'lineup'],
  ranking:     ['name', 'count'],
  settings:    ['key', 'value']
};

/* ================================================================ 입구 */

function doGet(e) {
  try {
    var p = (e && e.parameter) || {};
    if ((p.action || 'room') !== 'room') return out_({ ok: false, error: 'invalid', message: '알 수 없는 요청이에요' });
    return out_({ ok: true, room: sanitize_(store_(), clean_(p.voter, 64)) });
  } catch (err) {
    return out_(errOut_(err));
  }
}

function doPost(e) {
  var body;
  try {
    var raw = (e && e.postData && e.postData.contents) || '';
    if (raw.length > 12000) throw fail_('invalid', '내용이 너무 길어요');
    body = JSON.parse(raw);
    if (!body || typeof body !== 'object') throw fail_('invalid');
  } catch (err) {
    return out_(err && err.code ? errOut_(err) : { ok: false, error: 'invalid', message: '요청을 읽지 못했어요' });
  }

  var voter = clean_(body.voter, 64);

  // 읽기 전용 관리자 확인: 잠금 없이
  if (body.action === 'adminCheck') {
    try {
      requireAdmin_(body.key);
      var all = readTab_('suggestions').map(function (r) {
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
    dispatch_(body, voter);
    SpreadsheetApp.flush();
    CacheService.getScriptCache().remove(CACHE_KEY);
    return out_({ ok: true, room: sanitize_(store_(true), voter) });
  } catch (err) {
    return out_(errOut_(err));
  } finally {
    lock.releaseLock();
  }
}

/* ================================================================ 쓰기 */

function dispatch_(b, voter) {
  var admin = b.adminKey ? isAdmin_(b.adminKey) : false;
  var name = clean_(b.name, LIM.name);

  switch (b.action) {
    case 'rsvp': {
      var date = clean_(b.date, 10), status = clean_(b.status, 8);
      if (!isDate_(date) || date < today_()) throw fail_('invalid', '지난 날짜에는 응답할 수 없어요');
      if (['go', 'no', 'maybe', ''].indexOf(status) < 0 || !voter) throw fail_('invalid');
      var sh = tab_('attendance'), rows = readTab_('attendance');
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
      if (mine) writeRow_(sh, mine._row, 'attendance', { date: date, name: name, status: status, voter: voter, updatedAt: now_() });
      else appendObj_(sh, 'attendance', { date: date, name: name, status: status, voter: voter, updatedAt: now_() });
      return;
    }

    case 'vote': {
      var vdate = clean_(b.date, 10);
      if (!isDate_(vdate) || vdate < today_() || new Date(vdate + 'T00:00:00Z').getUTCDay() !== 6) throw fail_('invalid', '앞으로 올 토요일만 고를 수 있어요');
      if (!voter) throw fail_('invalid');
      var vsh = tab_('votes'), vrows = readTab_('votes');
      var vm = find_(vrows, function (r) { return r.date === vdate && r.voter === voter; });
      if (!b.selected) { if (vm) vsh.deleteRow(vm._row); return; }
      if (!name) throw fail_('invalid', '닉네임이 필요해요');
      if (find_(vrows, function (r) { return r.date === vdate && r.name === name && r.voter !== voter; })) throw fail_('name_taken');
      if (vm) writeRow_(vsh, vm._row, 'votes', { date: vdate, name: name, voter: voter, createdAt: vm.createdAt });
      else appendObj_(vsh, 'votes', { date: vdate, name: name, voter: voter, createdAt: now_() });
      return;
    }

    case 'apply': {
      var song = find_(readTab_('songs'), function (r) { return r.id === String(b.songId || ''); });
      if (!song) throw fail_('not_found');
      var need = splitNeed_(song.need);
      var parts = uniq_((Array.isArray(b.parts) ? b.parts : []).map(String));
      if (!name || !voter || !parts.length || parts.some(function (p) { return need.indexOf(p) < 0; })) throw fail_('invalid');
      var taken = readTab_('slots').filter(function (r) { return r.songId === song.id; }).map(function (r) { return r.part; });
      if (parts.some(function (p) { return taken.indexOf(p) > -1; })) throw fail_('taken');
      var ssh = tab_('slots');
      parts.forEach(function (p) {
        appendObj_(ssh, 'slots', { songId: song.id, part: p, name: name, transferable: b.transferable ? 'TRUE' : 'FALSE', voter: voter, createdAt: now_() });
      });
      return;
    }

    case 'cancel': {
      var slot = find_(readTab_('slots'), function (r) { return r.songId === String(b.songId || '') && r.part === String(b.part || ''); });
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
      if (!find_(readTab_('events'), function (r) { return r.id === evId; })) throw fail_('invalid', '합주를 다시 골라 주세요');
      if (!title || !artist || !needOk.length || !by || !voter) throw fail_('invalid');
      if (link && !/^https?:\/\//i.test(link)) throw fail_('invalid', '링크는 https:// 로 시작해야 해요');
      if (!link) link = 'https://www.youtube.com/results?search_query=' + encodeURIComponent(artist + ' ' + title);
      appendObj_(tab_('songs'), 'songs', {
        id: 's' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), eventId: evId, title: title, artist: artist,
        link: link, need: needOk.join(','), by: by, voter: voter, createdAt: now_()
      });
      return;
    }

    case 'removeSong': {
      var rs = find_(readTab_('songs'), function (r) { return r.id === String(b.songId || ''); });
      if (!rs) throw fail_('not_found');
      if (!admin && !(voter && rs.voter === voter)) throw fail_('not_owner');
      var slsh = tab_('slots');
      readTab_('slots').filter(function (r) { return r.songId === rs.id; })
        .sort(function (a, c) { return c._row - a._row; })
        .forEach(function (r) { slsh.deleteRow(r._row); });
      tab_('songs').deleteRow(rs._row);
      return;
    }

    case 'suggest': {
      var text = clean_(b.text, LIM.text);
      if (!text) throw fail_('invalid', '내용을 적어 주세요');
      appendObj_(tab_('suggestions'), 'suggestions', { createdAt: now_(), name: name || '익명', text: text, 'private': b['private'] ? 'TRUE' : 'FALSE' });
      return;
    }

    case 'setNotice': {
      requireAdmin_(b.key);
      var month = clean_(b.month, 7), ntext = clean_(b.text, LIM.text);
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw fail_('invalid');
      var nsh = tab_('notices');
      var nrow = find_(readTab_('notices'), function (r) { return r.month === month; });
      if (!ntext) { if (nrow) nsh.deleteRow(nrow._row); return; }
      if (nrow) writeRow_(nsh, nrow._row, 'notices', { month: month, text: ntext, updatedAt: now_() });
      else appendObj_(nsh, 'notices', { month: month, text: ntext, updatedAt: now_() });
      return;
    }

    case 'setEvent': {
      requireAdmin_(b.key);
      var ev = find_(readTab_('events'), function (r) { return r.id === String(b.id || ''); });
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
      writeRow_(tab_('events'), ev._row, 'events', ev);
      return;
    }

    default:
      throw fail_('invalid', '알 수 없는 요청이에요');
  }
}

/* ================================================================ 읽기 */

/** 시트 전체 → 방 데이터 (투표자 id 포함, 서버 안에서만) */
function store_(fresh) {
  var cache = CacheService.getScriptCache();
  if (!fresh) {
    var hit = cache.get(CACHE_KEY);
    if (hit) { try { return JSON.parse(hit); } catch (e) { /* 다시 읽기 */ } }
  }
  var settings = {};
  readTab_('settings').forEach(function (r) { if (r.key) settings[r.key] = r.value; });
  settings.goal = Number(settings.goal) || 6;

  var songs = readTab_('songs').map(function (r) {
    return { id: r.id, eventId: r.eventId, title: r.title, artist: r.artist, link: r.link, need: splitNeed_(r.need), by: r.by, voter: r.voter, createdAt: r.createdAt, slots: {} };
  });
  var byId = {};
  songs.forEach(function (s) { byId[s.id] = s; });
  readTab_('slots').forEach(function (r) {
    var s = byId[r.songId];
    if (s && s.need.indexOf(r.part) > -1 && !s.slots[r.part]) s.slots[r.part] = { name: r.name, transferable: bool_(r.transferable), voter: r.voter };
  });

  var notices = {};
  readTab_('notices').forEach(function (r) { if (r.month && r.text) notices[r.month] = r.text; });

  var gigs = [], gmap = {};
  readTab_('archive').forEach(function (r) {
    if (!r.gigId) return;
    var g = gmap[r.gigId];
    if (!g) {
      g = gmap[r.gigId] = { id: r.gigId, date: r.date, title: r.title, meta: r.meta, count: Number(r.count) || 0, partial: bool_(r.partial), songs: [] };
      gigs.push(g);
    }
    if (r.songTitle) g.songs.push({ no: Number(r.no) || g.songs.length + 1, title: r.songTitle, artist: r.artist, lineup: r.lineup });
  });

  var room = {
    settings: settings,
    events: readTab_('events').map(function (r) {
      return { id: r.id, kind: r.kind || 'regular', name: r.name, season: r.season, date: r.date, time: r.time, place: r.place, status: r.status, voteFrom: r.voteFrom, voteTo: r.voteTo };
    }),
    songs: songs,
    attendance: readTab_('attendance').map(function (r) { return { date: r.date, name: r.name, status: r.status, voter: r.voter }; }),
    votes: readTab_('votes').map(function (r) { return { date: r.date, name: r.name, voter: r.voter }; }),
    notices: notices,
    suggestions: readTab_('suggestions').map(function (r) { return { name: r.name, text: r.text, 'private': bool_(r['private']), at: r.createdAt }; }).reverse(),
    archive: gigs,
    ranking: readTab_('ranking').filter(function (r) { return r.name; }).map(function (r) { return { name: r.name, count: Number(r.count) || 0 }; }),
    updatedAt: now_()
  };
  try { cache.put(CACHE_KEY, JSON.stringify(room), 30); } catch (e) { /* 캐시 용량 초과 등은 무시 */ }
  return room;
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
      return { id: x.id, eventId: x.eventId, title: x.title, artist: x.artist, link: x.link, by: x.by, need: x.need, createdAt: x.createdAt, mine: me(x.voter), slots: slots };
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

function readTab_(name) {
  var sh = tab_(name), cols = TABS[name], last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, cols.length).getDisplayValues();
  var out = [];
  for (var i = 0; i < vals.length; i++) {
    var o = { _row: i + 2 }, empty = true;
    for (var c = 0; c < cols.length; c++) { o[cols[c]] = String(vals[i][c]).trim(); if (o[cols[c]]) empty = false; }
    if (!empty) out.push(o);
  }
  return out;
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
function fail_(code, message) { return { code: code, message: message || code }; }
function errOut_(err) {
  if (err && err.code) return { ok: false, error: err.code, message: err.message };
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

/* ================================================================ 처음 한 번: setup() */

function setup() {
  var ss = ss_();
  Object.keys(TABS).forEach(function (name) {
    var sh = ss.getSheetByName(name) || ss.insertSheet(name);
    var cols = TABS[name];
    sh.getRange(1, 1, sh.getMaxRows(), cols.length).setNumberFormat('@');
    sh.getRange(1, 1, 1, cols.length).setValues([cols]).setFontWeight('bold');
    sh.setFrozenRows(1);
  });
  // 빈 기본 시트 정리
  var def = ss.getSheetByName('Sheet1') || ss.getSheetByName('시트1');
  if (def && ss.getSheets().length > 1 && def.getLastRow() === 0) ss.deleteSheet(def);

  var seeded = [];
  function seedTab(name, rows) {
    var sh = ss.getSheetByName(name);
    if (sh.getLastRow() > 1 || !rows.length) return; // 이미 데이터가 있으면 건드리지 않는다
    var vals = rows.map(function (o) { return rowOf_(name, o); });
    sh.getRange(2, 1, vals.length, TABS[name].length).setNumberFormat('@').setValues(vals);
    seeded.push(name + ' ' + rows.length + '줄');
  }

  // 새 방: 곡·파트·출석·투표·공지·기록·순위는 비워 둔다.
  seedTab('settings', [
    { key: 'goal', value: '6' }
  ]);
  // ★ 합주 날짜는 이 탭에서 정해요 ★
  //   정기: date 에 'YYYY-MM-DD' (비우면 화면에 '날짜를 정하는 중이에요')
  //   번개: voteFrom / voteTo 에 'YYYY-MM' (비우면 투표가 숨겨져요)
  //   id 는 바꾸지 마세요. 정기 합주를 더 하려면 r2, r3 … 줄을 더해요.
  seedTab('events', [
    { id: 'r1', kind: 'regular', name: '다음 합주', season: '', date: '2027-01-29', time: '', place: '', status: '곡 모으는 중', voteFrom: '', voteTo: '' },
    { id: 'flash', kind: 'flash', name: '번개 합주', season: '미니 합주', date: '', time: '', place: '장소 조율 중', status: '희망일 투표 준비 중', voteFrom: '', voteTo: '' }
  ]);

  CacheService.getScriptCache().remove(CACHE_KEY);
  var hasKey = !!PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  var msg = '준비 끝. ' + (seeded.length ? '채운 탭: ' + seeded.join(', ') : '이미 데이터가 있어서 그대로 뒀어요') +
    (hasKey ? '' : ' / 주의: ADMIN_KEY 가 아직 없어요 (프로젝트 설정 → 스크립트 속성)');
  console.log(msg);
  return msg;
}
