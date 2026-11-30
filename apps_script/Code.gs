// Падел-бот: игроки, игры, голоса и турниры лежат в этой Google-таблице, отсюда же идёт общение с Telegram.
// Карточки и турнирные расписания считает страница (docs/), здесь только хранение и Telegram.
// Как запустить: README.md, раздел «Запуск». Проверки: test/backend.test.js

const PROPS = () => PropertiesService.getScriptProperties();
const prop = (k) => PROPS().getProperty(k) || '';
const setProp = (k, v) => PROPS().setProperty(k, String(v));

const SCHEMA = {
  players: ['id', 'name', 'tg_id', 'tg_name', 'username', 'avatar'],
  events: ['id', 'date', 'time', 'length', 'courts', 'third', 'question', 'options', 'caption', 'poll_id', 'poll_msg', 'card_msgs'],
  votes: ['event_id', 'seq', 'player_id', 'going', 'source', 'at'],
  tournaments: ['id', 'date', 'format', 'data', 'updated'],
  matches: ['tournament_id', 'date', 'format', 'round', 'court', 'a1', 'a2', 'b1', 'b2', 'score_a', 'score_b'],
};
const CELL_MAX = 49000; // в ячейку Google Sheets помещается 50 тысяч символов

/* ---------- запуск ---------- */

// Запускать вручную из редактора после того, как заполнены свойства BOT_TOKEN, API_URL, PAGE_URL
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Открой редактор из таблицы: Расширения, Apps Script, и запусти setup оттуда');
  setProp('SHEET_ID', ss.getId());
  Object.keys(SCHEMA).forEach(sheet);
  if (!prop('BOT_TOKEN')) throw new Error('Нет свойства BOT_TOKEN: Настройки проекта, Свойства скрипта');
  tg('deleteWebhook', {});
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(1).create();
  const page = prop('PAGE_URL'), api = prop('API_URL');
  if (page && api) {
    tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Падел', web_app: { url: page + '?api=' + encodeURIComponent(api) } } });
  }
  const me = tg('getMe', {});
  Logger.log('Готово, бот @' + me.username + (page && api ? '. Кнопка меню «Падел» настроена' : '. Нет PAGE_URL или API_URL, кнопку меню не настроил'));
}

// Раз в минуту по триггеру: забирает новые голоса и команды из Telegram
function sync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    syncUpdates();
  } finally {
    lock.releaseLock();
  }
}

function doGet() {
  return ContentService.createTextOutput('Падел-бот работает');
}

// Запросы страницы. Пускаем только организатора: подпись Telegram проверяется ключом бота
function doPost(e) {
  let out;
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const req = JSON.parse(e.postData.contents);
    const user = checkInit(req.initData);
    if (!prop('ADMIN_ID') || String(user.id) !== prop('ADMIN_ID')) throw new Error('Нет доступа. Если ты организатор, напиши боту /start');
    lock.waitLock(25000);
    locked = true;
    out = handle(req);
  } catch (err) {
    out = { error: String((err && err.message) || err) };
  } finally {
    if (locked) lock.releaseLock();
  }
  return ContentService.createTextOutput(JSON.stringify(out)).setMimeType(ContentService.MimeType.JSON);
}

function checkInit(initData) {
  if (!initData) throw new Error('Открой страницу кнопкой «Падел» в боте');
  const params = {};
  initData.split('&').forEach((kv) => {
    const i = kv.indexOf('=');
    const dec = (s) => decodeURIComponent(s.replace(/\+/g, ' '));
    params[dec(kv.slice(0, i))] = dec(kv.slice(i + 1));
  });
  const hash = params.hash;
  delete params.hash;
  const check = Object.keys(params).sort().map((k) => k + '=' + params[k]).join('\n');
  const secret = Utilities.computeHmacSha256Signature(prop('BOT_TOKEN'), 'WebAppData');
  const sign = Utilities.computeHmacSha256Signature(Utilities.newBlob(check).getBytes(), secret);
  const hex = sign.map((b) => ('0' + (b & 255).toString(16)).slice(-2)).join('');
  if (hex !== hash) throw new Error('Подпись Telegram не сошлась');
  if (Date.now() / 1000 - Number(params.auth_date) > 86400) throw new Error('Сессия устарела, открой страницу заново');
  return JSON.parse(params.user);
}

/* ---------- таблица ---------- */

function sheet(name) {
  const ss = SpreadsheetApp.openById(prop('SHEET_ID'));
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    writeRow(sh, 1, SCHEMA[name]);
  }
  return sh;
}

// Всё храним текстом (формат @), иначе таблица превращает «2026-12-08» и «09:30» в даты
function writeRow(sh, r, values) {
  if (r > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 200);
  sh.getRange(r, 1, 1, values.length).setNumberFormat('@').setValues([values]);
}

function rows(name) {
  const sh = sheet(name), n = sh.getLastRow() - 1, cols = SCHEMA[name];
  if (n <= 0) return [];
  return sh.getRange(2, 1, n, cols.length).getValues().map((r) => {
    const o = {};
    cols.forEach((c, i) => (o[c] = String(r[i])));
    return o;
  });
}

function toRow(name, obj) {
  return SCHEMA[name].map((c) => (obj[c] == null ? '' : typeof obj[c] === 'object' ? JSON.stringify(obj[c]) : String(obj[c])));
}

function append(name, obj) {
  const sh = sheet(name);
  writeRow(sh, sh.getLastRow() + 1, toRow(name, obj));
}

function upsert(name, obj) {
  const sh = sheet(name), i = rows(name).findIndex((r) => r.id === String(obj.id));
  writeRow(sh, i < 0 ? sh.getLastRow() + 1 : i + 2, toRow(name, obj));
}

// Перезаписать лист целиком: для удаления и массовой замены, строк у нас сотни, не миллионы
function rewrite(name, list) {
  const sh = sheet(name), n = sh.getLastRow() - 1, w = SCHEMA[name].length;
  if (n > 0) sh.getRange(2, 1, n, w).clearContent();
  if (!list.length) return;
  if (list.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), list.length + 200);
  sh.getRange(2, 1, list.length, w).setNumberFormat('@').setValues(list.map((r) => toRow(name, r)));
}

const newId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const json = (s, d) => {
  try {
    return s ? JSON.parse(s) : d;
  } catch (_) {
    return d;
  }
};

const parseEvent = (e) => Object.assign({}, e, { courts: Number(e.courts) || 2, third: e.third === 'true', options: json(e.options, []), card_msgs: json(e.card_msgs, []) });

function findEvent(id) {
  const e = rows('events').find((r) => r.id === String(id));
  if (!e) throw new Error('Игра не найдена');
  return parseEvent(e);
}

function findPlayer(id) {
  const p = rows('players').find((r) => r.id === String(id));
  if (!p) throw new Error('Игрок не найден');
  return p;
}

/* ---------- Telegram ---------- */

function tg(method, payload) {
  const multipart = Object.keys(payload).some((k) => payload[k] && typeof payload[k].getBytes === 'function');
  const opt = { method: 'post', muteHttpExceptions: true };
  if (multipart) opt.payload = payload;
  else {
    opt.contentType = 'application/json';
    opt.payload = JSON.stringify(payload);
  }
  const res = JSON.parse(UrlFetchApp.fetch('https://api.telegram.org/bot' + prop('BOT_TOKEN') + '/' + method, opt).getContentText());
  if (!res.ok) throw new Error('Telegram ' + method + ': ' + res.description);
  return res.result;
}

function needChat() {
  const chat = prop('CHAT_ID');
  if (!chat) throw new Error('Чат не привязан: добавь бота в чат падела и напиши там /here');
  return chat;
}

// Голоса и команды забираем сами (getUpdates), без вебхука: так надёжнее с Apps Script
function syncUpdates() {
  let offset = Number(prop('OFFSET') || 0), batch;
  do {
    batch = tg('getUpdates', { offset, timeout: 0, allowed_updates: ['message', 'poll_answer'] });
    batch.forEach((u) => {
      try {
        if (u.poll_answer) onVote(u.poll_answer);
        else if (u.message) onMessage(u.message);
      } catch (err) {
        console.error('update ' + u.update_id + ': ' + err);
      }
      offset = u.update_id + 1;
      setProp('OFFSET', offset);
    });
  } while (batch.length === 100);
}

function nextSeq() {
  const n = Number(prop('SEQ') || 0) + 1;
  setProp('SEQ', n);
  return n;
}

// Записанным считается тот, кто выбрал первый вариант. Порядок записи держит счётчик seq
function onVote(a) {
  const ev = rows('events').find((e) => e.poll_id === String(a.poll_id));
  if (!ev || !a.user) return;
  const p = ensurePlayer(a.user);
  append('votes', { event_id: ev.id, seq: nextSeq(), player_id: p.id, going: a.option_ids.indexOf(0) >= 0 ? 1 : 0, source: 'poll', at: new Date().toISOString() });
}

// Новый голосующий становится игроком с именем и фото из Telegram. Имя потом можно поменять на странице
function ensurePlayer(u) {
  const found = rows('players').find((p) => p.tg_id === String(u.id));
  if (found) return found;
  const tgName = [u.first_name, u.last_name].filter(Boolean).join(' ');
  const p = { id: 'tg' + u.id, name: tgName, tg_id: String(u.id), tg_name: tgName, username: u.username || '', avatar: tgAvatar(u.id) };
  append('players', p);
  return p;
}

function tgAvatar(userId) {
  try {
    const photos = tg('getUserProfilePhotos', { user_id: Number(userId), limit: 1 }).photos;
    if (!photos.length) return '';
    const sizes = photos[0], size = sizes.find((s) => s.width >= 150) || sizes[sizes.length - 1];
    const path = tg('getFile', { file_id: size.file_id }).file_path;
    const bytes = UrlFetchApp.fetch('https://api.telegram.org/file/bot' + prop('BOT_TOKEN') + '/' + path).getBlob().getBytes();
    const url = 'data:image/jpeg;base64,' + Utilities.base64Encode(bytes);
    return url.length < CELL_MAX ? url : '';
  } catch (err) {
    console.error('avatar ' + userId + ': ' + err);
    return '';
  }
}

function onMessage(m) {
  const text = (m.text || '').trim(), from = m.from || {};
  if (/^\/start/.test(text) && m.chat.type === 'private') {
    if (!prop('ADMIN_ID')) setProp('ADMIN_ID', from.id);
    const admin = prop('ADMIN_ID') === String(from.id);
    tg('sendMessage', { chat_id: m.chat.id, text: admin ? 'Готово, ты организатор. Открывай «Падел» кнопкой меню рядом с полем ввода' : 'Этот бот работает только у организатора' });
  } else if (/^\/here/.test(text) && m.chat.type !== 'private' && String(from.id) === prop('ADMIN_ID')) {
    setProp('CHAT_ID', m.chat.id);
    setProp('CHAT_TITLE', m.chat.title || '');
    tg('sendMessage', { chat_id: m.chat.id, text: 'Буду публиковать опросы и карточки сюда' });
  }
}

/* ---------- действия страницы ---------- */

const ACTIONS = {
  state: () => {
    syncUpdates();
    return {
      players: rows('players'),
      events: rows('events').map(parseEvent),
      votes: rows('votes'),
      tournaments: rows('tournaments').map((t) => json(t.data, null)).filter(Boolean),
      chat: prop('CHAT_TITLE') || (prop('CHAT_ID') ? 'привязан' : ''),
    };
  },

  saveEvent: ({ event }) => {
    const ev = Object.assign({}, event);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date || '') || !/^\d{2}:\d{2}$/.test(ev.time || '')) throw new Error('Проверь дату и время');
    if (!ev.id) ev.id = newId('e');
    const old = rows('events').find((r) => r.id === ev.id);
    // id опроса и сообщений с карточками знает только сервер, страница их не перетирает
    ev.poll_id = old ? old.poll_id : '';
    ev.poll_msg = old ? old.poll_msg : '';
    ev.card_msgs = old ? json(old.card_msgs, []) : [];
    upsert('events', ev);
    return { event: findEvent(ev.id) };
  },

  deleteEvent: ({ id }) => {
    rewrite('events', rows('events').filter((r) => r.id !== String(id)));
    rewrite('votes', rows('votes').filter((r) => r.event_id !== String(id)));
    return { ok: true };
  },

  vote: ({ eventId, playerId, going }) => {
    syncUpdates();
    findEvent(eventId);
    findPlayer(playerId);
    append('votes', { event_id: eventId, seq: nextSeq(), player_id: playerId, going: going ? 1 : 0, source: 'manual', at: new Date().toISOString() });
    return { votes: rows('votes') };
  },

  publishPoll: ({ eventId }) => {
    const ev = findEvent(eventId);
    if (ev.poll_id) throw new Error('Опрос уже опубликован');
    if (ev.options.length < 2) throw new Error('Нужно хотя бы 2 варианта ответа');
    const msg = tg('sendPoll', { chat_id: needChat(), question: ev.question, options: ev.options.map((text) => ({ text })), is_anonymous: false });
    ev.poll_id = msg.poll.id;
    ev.poll_msg = msg.message_id;
    upsert('events', ev);
    return { event: ev };
  },

  sendCards: ({ eventId, images, caption, edit }) => {
    const ev = findEvent(eventId), chat = String(needChat());
    const blobs = images.map((d, i) => Utilities.newBlob(Utilities.base64Decode(d.split(',')[1]), 'image/png', 'card' + (i + 1) + '.png'));
    if (edit && ev.card_msgs.length) {
      ev.card_msgs.forEach((id, i) => {
        try {
          tg('editMessageMedia', { chat_id: chat, message_id: String(id), media: JSON.stringify({ type: 'photo', media: 'attach://p', caption: i === 0 ? caption || '' : '' }), p: blobs[i] });
        } catch (err) {
          if (!/not modified/.test(err.message)) throw err;
        }
      });
    } else {
      const payload = { chat_id: chat, media: JSON.stringify(blobs.map((b, i) => (i === 0 && caption ? { type: 'photo', media: 'attach://p0', caption } : { type: 'photo', media: 'attach://p' + i }))) };
      blobs.forEach((b, i) => (payload['p' + i] = b));
      ev.card_msgs = tg('sendMediaGroup', payload).map((m) => m.message_id);
    }
    ev.caption = caption || '';
    upsert('events', ev);
    return { event: ev };
  },

  addPlayer: ({ name }) => {
    const p = { id: newId('p'), name: String(name || '').trim() };
    if (!p.name) throw new Error('Впиши имя');
    append('players', p);
    return { player: findPlayer(p.id) };
  },

  savePlayer: ({ player }) => {
    const p = findPlayer(player.id);
    if (player.name != null && String(player.name).trim()) p.name = String(player.name).trim();
    if (player.avatar != null) {
      if (String(player.avatar).length >= CELL_MAX) throw new Error('Фото слишком большое');
      p.avatar = player.avatar;
    }
    upsert('players', p);
    return { player: p };
  },

  refreshAvatar: ({ id }) => {
    const p = findPlayer(id);
    if (!p.tg_id) throw new Error('У игрока нет Telegram');
    const a = tgAvatar(p.tg_id);
    if (!a) throw new Error('Фото в Telegram не видно: его нет или оно скрыто настройками приватности');
    p.avatar = a;
    upsert('players', p);
    return { player: p };
  },

  // Один человек записан дважды (например, вручную и из опроса): оставляем into, голоса и Telegram переносим
  mergePlayer: ({ from, into }) => {
    const f = findPlayer(from), t = findPlayer(into);
    if (f.tg_id && t.tg_id) throw new Error('У обоих есть Telegram, это разные люди');
    ['tg_id', 'tg_name', 'username', 'avatar'].forEach((k) => (t[k] = t[k] || f[k]));
    rewrite('players', rows('players').filter((p) => p.id !== f.id).map((p) => (p.id === t.id ? t : p)));
    rewrite('votes', rows('votes').map((v) => (v.player_id === f.id ? Object.assign(v, { player_id: t.id }) : v)));
    rewrite('tournaments', rows('tournaments').map((x) => Object.assign(x, { data: x.data.split('"' + f.id + '"').join('"' + t.id + '"') })));
    return { players: rows('players'), votes: rows('votes') };
  },

  // Турнир целиком лежит JSON в одной ячейке, а матчи ещё и плоской таблицей с именами: её удобно смотреть и считать
  saveTournament: ({ tournament }) => {
    const t = tournament, data = JSON.stringify(t);
    if (!t.id) throw new Error('У турнира нет id');
    if (data.length >= CELL_MAX) throw new Error('Турнир слишком большой для одной ячейки');
    upsert('tournaments', { id: t.id, date: t.date, format: t.format, data, updated: new Date().toISOString() });
    const names = {};
    rows('players').forEach((p) => (names[p.id] = p.name));
    const flat = [];
    t.rounds.forEach((r, i) => r.matches.forEach((m) => flat.push({
      tournament_id: t.id, date: t.date, format: t.format, round: i + 1, court: m.court,
      a1: names[m.a[0]], a2: names[m.a[1]], b1: names[m.b[0]], b2: names[m.b[1]], score_a: m.sa, score_b: m.sb,
    })));
    rewrite('matches', rows('matches').filter((m) => m.tournament_id !== String(t.id)).concat(flat));
    return { ok: true };
  },

  deleteTournament: ({ id }) => {
    rewrite('tournaments', rows('tournaments').filter((r) => r.id !== String(id)));
    rewrite('matches', rows('matches').filter((m) => m.tournament_id !== String(id)));
    return { ok: true };
  },

  sendText: ({ text }) => {
    tg('sendMessage', { chat_id: needChat(), text });
    return { ok: true };
  },
};

function handle(req) {
  const f = ACTIONS[req.action];
  if (!f) throw new Error('Неизвестное действие ' + req.action);
  return f(req);
}
