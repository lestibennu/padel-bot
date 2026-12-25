// Падел-бот: игроки, игры, голоса и турниры лежат в этой Google-таблице, отсюда же идёт общение с Telegram.
// Карточки и турнирные расписания считает страница (docs/), здесь только хранение, права и Telegram.
// Права: организатор может всё. Участник чата падела смотрит турниры, создаёт свои и вносит счёт в свои и в те, где автор дал ему право.
// Как запустить: README.md, раздел «Запуск». Проверки: test/backend.test.js

const PROPS = () => PropertiesService.getScriptProperties();
const prop = (k) => PROPS().getProperty(k) || '';
const setProp = (k, v) => PROPS().setProperty(k, String(v));

const SCHEMA = {
  // hidden: «не играет», зашёл только посмотреть. Его нет в выборе участников, бота он смотрит как все
  // seen: день, когда впервые заметили, что человек открыл «Падел». Голос в опросе не считается
  // guest: «не салокот», не коллега и не чей-то +1. Играет как все, в рейтинге виден только с фильтром «Все игроки»
  players: ['id', 'name', 'tg_id', 'tg_name', 'username', 'avatar', 'hidden', 'seen', 'guest'],
  // on_card: номера вариантов опроса, выбравшие которые идут на карточку. Пусто у старых анонсов: первый вариант
  // remind_msgs: отправленные напоминания перед игрой [{ chat, msg, at }], чтобы их можно было удалить из чата
  // money: как считать деньги за эту игру { courts, hours, rate, total, own, add, drop }, правит только организатор (eventMoney)
  events: ['id', 'date', 'time', 'length', 'courts', 'third', 'question', 'options', 'caption', 'poll_id', 'poll_msg', 'card_msgs', 'color', 'cards_going', 'chat', 'on_card', 'remind_msgs', 'money'],
  // picked: какие варианты выбраны в опросе, как прислал Telegram. По нему going пересчитывается, когда меняют галочки
  votes: ['event_id', 'seq', 'player_id', 'going', 'source', 'at', 'picked'],
  tournaments: ['id', 'date', 'format', 'data', 'updated'],
  matches: ['tournament_id', 'date', 'format', 'round', 'court', 'a1', 'a2', 'b1', 'b2', 'score_a', 'score_b'],
  // Деньги, пишет только организатор. club: пополнение его депозита в клубе. pay: деньги игрока организатору,
  // минус значит организатор вернул. event_id: отдали на корте за эту игру, у человека одна такая запись на игру
  money: ['id', 'kind', 'player_id', 'date', 'amount', 'event_id', 'note', 'at'],
};
const CELL_MAX = 49000; // в ячейку Google Sheets помещается 50 тысяч символов

/* ---------- запуск ---------- */

// Запускать вручную из редактора после того, как заполнены свойства BOT_TOKEN, API_URL, PAGE_URL
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  if (!ss) throw new Error('Открой редактор из таблицы: Расширения, Apps Script, и запусти setup оттуда');
  setProp('SHEET_ID', ss.getId());
  // заголовки пишем заново: так в старой таблице появляются новые колонки, данные ниже не трогаем
  Object.keys(SCHEMA).forEach((name) => writeRow(sheet(name), 1, SCHEMA[name]));
  if (!prop('BOT_TOKEN')) throw new Error('Нет свойства BOT_TOKEN: Настройки проекта, Свойства скрипта');
  // ключ для GitHub Actions, который перерисовывает карточки без телефона: создаётся один раз, его копируют в секреты GitHub
  if (!prop('RENDER_KEY')) setProp('RENDER_KEY', Utilities.getUuid() + Utilities.getUuid());
  tg('deleteWebhook', {});
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(1).create();
  const page = prop('PAGE_URL'), api = prop('API_URL');
  if (page && api) {
    tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Падел', web_app: { url: page + '?api=' + encodeURIComponent(api) } } });
  }
  const me = tg('getMe', {});
  setProp('BOT_USERNAME', me.username);
  Logger.log('Готово, бот @' + me.username + (page && api ? '. Кнопка меню «Падел» настроена. Адрес для BotFather: ' + page + '?api=' + encodeURIComponent(api) : '. Нет PAGE_URL или API_URL, кнопку меню не настроил'));
}

// Раз в минуту по триггеру: забирает новые голоса и команды из Telegram.
// Новый голос в анонсе, чьи карточки уже в чате: просим GitHub их перерисовать
function sync() {
  BOOK = null;
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) return;
  try {
    syncUpdates();
    fillAvatars();
    if (prop('REDRAW')) {
      setProp('REDRAW', '');
      askRedraw();
    }
  } finally {
    lock.releaseLock();
  }
}

// Запускает на GitHub workflow «Карточки» (render/render.js). Только по новому голосу, поэтому пустых запусков нет.
// Без свойств GITHUB_REPO (владелец/репозиторий) и GITHUB_TOKEN молчит: карточки тогда обновляет страница
function askRedraw() {
  const repo = prop('GITHUB_REPO'), token = prop('GITHUB_TOKEN');
  if (!repo || !token) return;
  const res = UrlFetchApp.fetch('https://api.github.com/repos/' + repo + '/actions/workflows/cards.yml/dispatches', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' },
    payload: JSON.stringify({ ref: 'main' }),
  });
  const code = res.getResponseCode();
  if (code >= 200 && code < 300) return;
  console.error('GitHub ' + code + ': ' + res.getContentText().slice(0, 300));
  // чаще всего истёк или отозван токен: организатору в личку, но не чаще раза в 6 часов
  const cache = CacheService.getScriptCache();
  if (cache.get('ghfail') || !prop('ADMIN_ID')) return;
  cache.put('ghfail', '1', 21600);
  try {
    tg('sendMessage', { chat_id: prop('ADMIN_ID'), text: 'Карточки в чате сами не перерисовались: GitHub ответил ' + code + '. Скорее всего, истёк токен GITHUB_TOKEN. Как заменить: README, раздел «Карточки сами, без телефона». Пока что карточки обновятся, когда откроешь анонс' });
  } catch (err) {
    console.error('ghfail notify: ' + err);
  }
}

function doGet() {
  return ContentService.createTextOutput('Падел-бот работает');
}

// Запросы страницы. Подпись Telegram проверяется ключом бота, дальше роль: организатор или участник чата падела.
// В очередь (блокировку) встаёт только запись. Открытие страницы (state) и турнир раз в 20 секунд её не ждут:
// 20 человек, открывших «Падел» разом, читают таблицу параллельно, а не друг за другом по 25 секунд ожидания.
// Не дождался очереди: отвечаем busy, страница повторит сама
const BUSY = new Error('busy');
function doPost(e) {
  const t0 = Date.now();
  BOOK = null;
  let out, action = '';
  const lock = LockService.getScriptLock();
  let locked = false;
  try {
    const req = JSON.parse(e.postData.contents);
    action = req.action;
    if (req.key !== undefined) {
      // GitHub Actions перерисовывает карточки по расписанию: входит по общему секрету, а не подписью Telegram
      checkKey(req.key);
      const f = ROBOT[req.action];
      if (!f) throw new Error('Неизвестное действие ' + req.action);
      lock.waitLock(25000);
      locked = true;
      out = f(req);
    } else {
      const user = checkInit(req.initData);
      // старая страница пишет турнир целиком и затёрла бы чужой счёт, поэтому её не пускаем
      if (!(Number(req.v) >= 4)) throw new Error('Страница устарела: закрой «Падел» и открой заново');
      // soft: встать в очередь, только если она свободна, без ожидания и без busy. Для необязательной записи
      const write = (soft) => {
        if (locked) return true;
        if (!lock.tryLock(soft ? 0 : 25000)) {
          if (soft) return false;
          throw BUSY;
        }
        return (locked = true);
      };
      const who = whoIs(user, write);
      // state пишет только у организатора: он забирает свежие голоса из Telegram
      if (req.action !== 'getTournament' && !(req.action === 'state' && !who.admin)) write();
      out = handle(req, who);
    }
  } catch (err) {
    out = err === BUSY ? { error: 'Сервер занят, попробуй ещё раз', busy: true } : { error: String((err && err.message) || err) };
  } finally {
    if (locked) lock.releaseLock();
    console.log(action + ': ' + (Date.now() - t0) + ' мс' + (locked ? ', с очередью' : '') + (out && out.error ? ', ошибка: ' + out.error : ''));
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

// Пустое свойство не пускает никого: иначе подошёл бы пустой ключ
function checkKey(key) {
  if (!prop('RENDER_KEY') || String(key) !== prop('RENDER_KEY')) throw new Error('Неверный ключ');
}

// Организатор или участник чата падела. Членство спрашиваем у Telegram раз в 6 часов на человека:
// вышедший из чата теряет доступ не сразу, а в пределах этих 6 часов.
// write(): встать в очередь на запись. Нужна, только если человека ещё нет в «Игроках»: проверка раз в 6 часов
// у всех истекает к утру, и без этого вся компания перед турниром снова стояла бы в очереди
// Админы кроме организатора: tg_id через запятую в свойстве ADMINS. Им можно всё, что организатору, кроме назначения админов и команд бота
const adminIds = () => prop('ADMINS').split(',').filter(Boolean);

function whoIs(user, write) {
  const id = String(user.id), owner = id === prop('ADMIN_ID'), admin = owner || adminIds().indexOf(id) >= 0, cache = CacheService.getScriptCache();
  if (!cache.get('u' + id)) {
    if (!admin && !inList(user) && !isChatMember(id)) throw new Error(prop('ADMIN_ID') ? 'Нет доступа: «Падел» открыт только участникам чата падела' : 'Нет доступа. Если ты организатор, напиши боту /start');
    const p = rows('players').find((x) => x.tg_id === id);
    if (!p) {
      write();
      ensurePlayer(user, true);
    } else if (!p.seen && write(true)) {
      // отметка «в боте» у тех, кто есть в «Игроках» раньше неё: один раз на человека. Очередь занята, отметим через 6 часов
      const fresh = rows('players').find((x) => x.tg_id === id);
      if (fresh && !fresh.seen) upsert('players', Object.assign(fresh, { seen: today() }));
    }
    cache.put('u' + id, '1', 21600);
  }
  return { id, admin, owner };
}

// Есть в «Игроках»: уже привязан по Telegram или организатор заранее вписал его @ник. Таких пускаем и без чата.
// Ничего не отправляем: человек узнает о доступе, только если сам откроет «Падел»
function inList(user) {
  const id = String(user.id), nick = cleanNick(user.username);
  return rows('players').some((p) => p.tg_id === id || (!!nick && !p.tg_id && cleanNick(p.username) === nick));
}

// Участник хотя бы одного привязанного чата. Telegram отвечает про чужих людей, только если бот админ в чате
function isChatMember(id) {
  return chats().some((c) => {
    try {
      const m = tg('getChatMember', { chat_id: String(c.id), user_id: Number(id) });
      return ['creator', 'administrator', 'member'].indexOf(m.status) >= 0 || (m.status === 'restricted' && m.is_member === true);
    } catch (err) {
      console.error('getChatMember ' + c.id + ' ' + id + ': ' + err);
      return false;
    }
  });
}

/* ---------- таблица ---------- */

// Таблицу открываем один раз за запуск: openById медленный, а за один вход листов читается пять-восемь
let BOOK = null;
function sheet(name) {
  const ss = BOOK || (BOOK = SpreadsheetApp.openById(prop('SHEET_ID')));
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

// Перезаписать лист целиком: для удаления и массовой замены, строк у нас сотни, не миллионы.
// Сначала новое поверх старого, потом стираем лишний хвост: чтение без очереди не застанет лист пустым
function rewrite(name, list) {
  const sh = sheet(name), n = sh.getLastRow() - 1, w = SCHEMA[name].length;
  if (list.length) {
    if (list.length + 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), list.length + 200);
    sh.getRange(2, 1, list.length, w).setNumberFormat('@').setValues(list.map((r) => toRow(name, r)));
  }
  if (n > list.length) sh.getRange(list.length + 2, 1, n - list.length, w).clearContent();
}

const newId = (prefix) => prefix + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

const json = (s, d) => {
  try {
    return s ? JSON.parse(s) : d;
  } catch (_) {
    return d;
  }
};

const parseEvent = (e) => Object.assign({}, e, { courts: Number(e.courts) || 2, third: e.third === 'true', options: json(e.options, []), card_msgs: json(e.card_msgs, []), on_card: json(e.on_card, [0]), remind_msgs: json(e.remind_msgs, []), money: json(e.money, {}) });
// Идёт, если выбрал хотя бы один вариант с галочкой «на карточку»
const goes = (picked, onCard) => picked.some((i) => onCard.indexOf(Number(i)) >= 0);

function findEvent(id) {
  const e = rows('events').find((r) => r.id === String(id));
  if (!e) throw new Error('Игра не найдена');
  return parseEvent(e);
}

// У турниров до прав автора нет: считаем их турнирами организатора
function parseTour(r) {
  const t = json(r.data, null);
  if (t) t.owner = String(t.owner || prop('ADMIN_ID'));
  return t;
}

function findTour(id) {
  const r = rows('tournaments').find((x) => x.id === String(id));
  return r ? parseTour(r) : null;
}

const canManage = (t, who) => who.admin || t.owner === who.id;
const canEdit = (t, who) => canManage(t, who) || (t.editors || []).indexOf(who.id) >= 0;

function mustEdit(t, who) {
  if (!t) throw new Error('Турнир не найден, его могли удалить');
  if (!canEdit(t, who)) throw new Error('Менять этот турнир могут только автор и те, кому он дал право');
}

const hasScore = (t) => (t.rounds || []).some((r) => r.matches.some((m) => m.sa != null || m.sb != null));
const sameMatch = (x, y) => !!x && !!y && String(x.a) === String(y.a) && String(x.b) === String(y.b);

// Турнир целиком лежит JSON в одной ячейке, а матчи ещё и плоской таблицей с именами: её удобно смотреть и считать
function writeTour(t) {
  const data = JSON.stringify(t);
  if (data.length >= CELL_MAX) throw new Error('Турнир слишком большой для одной ячейки');
  upsert('tournaments', { id: t.id, date: t.date, format: t.format, data, updated: new Date().toISOString() });
  const names = {};
  rows('players').forEach((p) => (names[p.id] = p.name));
  const flat = [];
  t.rounds.forEach((r, i) => r.matches.forEach((m) => flat.push({
    tournament_id: t.id, date: t.date, format: t.format, round: i + 1, court: m.court,
    a1: names[m.a[0]], a2: names[m.a[1]], b1: names[m.b[0]], b2: names[m.b[1]], score_a: m.sa, score_b: m.sb,
  })));
  // shortcut: лист matches переписывается целиком на каждый счёт; если станет медленно (тысячи матчей), писать только строки этого турнира
  rewrite('matches', rows('matches').filter((m) => m.tournament_id !== String(t.id)).concat(flat));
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

// Привязанные чаты: [{ id, thread, title }], по одному на каждый чат, где писали /here. Последний /here делает чат основным
// (CHAT_ID): туда по умолчанию идут новые анонсы и тексты турниров. До списка чатов был один CHAT_ID, его читаем как список из одного
function chats() {
  const list = json(prop('CHATS'), null);
  if (list) return list;
  return prop('CHAT_ID') ? [{ id: prop('CHAT_ID'), thread: prop('CHAT_THREAD'), title: prop('CHAT_TITLE') }] : [];
}

// Для страницы: label это название, которое дал организатор («Тестовый», «Прод»), title как в Telegram
const chatList = () => chats().map((c) => ({ id: String(c.id), title: c.title || String(c.id), label: c.label || '', main: String(c.id) === prop('CHAT_ID'), remind: c.remind || '', places: placesOf(c) }));

// Темы чата, куда можно отправить напоминание: где писали /here и /remind. Список тем Telegram боту не отдаёт,
// поэтому бот знает только их. id: номер темы или general (General и группа без тем)
function placesOf(c) {
  const first = c.thread || 'general', t = Object.assign({ [first]: c.thread ? 'тема опросов' : 'General' }, c.remind ? { [c.remind]: 'тема напоминаний' } : {}, c.topics);
  // тема опросов первой, дальше по номеру
  return [first].concat(Object.keys(t).filter((id) => id !== first)).map((id) => ({ id, name: t[id] }));
}

function findChat(id) {
  const want = String(id || prop('CHAT_ID')), c = chats().find((x) => String(x.id) === want);
  if (!c) throw new Error(want ? 'Этот чат отвязан: выбери другой или напиши /here в нужном чате' : 'Чат не привязан: добавь бота в чат падела и напиши там /here');
  return c;
}

// Куда писать. В группе с темами Telegram без номера темы кладёт сообщение в General,
// поэтому у каждого чата помним тему, где написали /here, и шлём туда всё: опросы, карточки, расписания, итоги
function toChat(payload, chatId) {
  const c = findChat(chatId), out = Object.assign({ chat_id: String(c.id) }, payload);
  if (c.thread) out.message_thread_id = String(c.thread);
  return out;
}

// Тема, где написали команду. General и группа без тем: пусто, туда пишем без номера темы:
// так бот уже писал туда, а номер 1 у General Telegram может не принять
const topic = (m) => (m.is_topic_message && m.message_thread_id && String(m.message_thread_id) !== '1' ? String(m.message_thread_id) : '');
// Название темы: сообщение в теме Telegram присылает ответом на её создание. Ответил на чужое сообщение: названия нет
const topicName = (m, thread) => (thread ? ((m.reply_to_message || {}).forum_topic_created || {}).name || 'тема ' + thread : 'General');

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

// Записанным считается тот, кто выбрал вариант с галочкой «на карточку» (у старых анонсов первый). Порядок записи держит счётчик seq
function onVote(a) {
  const ev = rows('events').find((e) => e.poll_id === String(a.poll_id));
  if (!ev || !a.user) return;
  const p = ensurePlayer(a.user);
  append('votes', { event_id: ev.id, seq: nextSeq(), player_id: p.id, going: goes(a.option_ids, parseEvent(ev).on_card) ? 1 : 0, source: 'poll', at: new Date().toISOString(), picked: a.option_ids });
  // карточки этого анонса уже в чате: sync попросит GitHub перерисовать
  if (json(ev.card_msgs, []).length && ev.date >= sinceDay()) setProp('REDRAW', '1');
}

// @Nick, t.me/nick и nick это один ник: регистр Telegram не различает
const cleanNick = (s) => String(s || '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '').toLowerCase();

// Вчера по UTC: так сегодняшний анонс не теряется ни в каком поясе
const sinceDay = () => new Date(Date.now() - 864e5).toISOString().slice(0, 10);
const today = () => new Date().toISOString().slice(0, 10);

// Новый голосующий становится игроком с именем и фото из Telegram. Имя потом можно поменять на странице.
// Если организатор заранее вписал его @ник игроку без Telegram, голос попадает этому игроку: имя и фото остаются его
// quick: человек открыл «Падел» впервые. Фото не качаем, это три запроса к Telegram: его подтянет sync в ближайшую минуту
function ensurePlayer(u, quick) {
  const all = rows('players'), found = all.find((p) => p.tg_id === String(u.id));
  const photo = () => (quick ? '' : tgAvatar(u.id));
  if (found) return found;
  const tgName = [u.first_name, u.last_name].filter(Boolean).join(' ');
  const nick = cleanNick(u.username), waiting = nick && all.find((p) => !p.tg_id && cleanNick(p.username) === nick);
  const seen = quick ? today() : '';
  if (waiting) {
    Object.assign(waiting, { tg_id: String(u.id), tg_name: tgName, username: u.username, avatar: waiting.avatar || photo(), seen: waiting.seen || seen });
    upsert('players', waiting);
    if (!waiting.avatar) setProp('AVNEW', '1');
    return waiting;
  }
  const p = { id: 'tg' + u.id, name: tgName, tg_id: String(u.id), tg_name: tgName, username: u.username || '', avatar: photo(), seen };
  append('players', p);
  // флаг после записи: sync, увидев его, точно найдёт человека в листе
  if (!p.avatar) setProp('AVNEW', '1');
  return p;
}

// Фото тех, кто остался без него (ensurePlayer ставит AVNEW). По три за раз, у кого фото скрыто, пробуем раз в 6 часов.
// Лист игроков читаем, только когда есть AVNEW, и раз в 6 часов на всякий: чтение листа самая долгая часть запуска,
// когда в чате тихо, а лимит Google на запуски по расписанию 90 минут в сутки
function fillAvatars() {
  const cache = CacheService.getScriptCache();
  if (!prop('AVNEW') && cache.get('avscan')) return;
  setProp('AVNEW', '');
  cache.put('avscan', '1', 21600);
  const todo = rows('players').filter((p) => p.tg_id && !p.avatar && !cache.get('av' + p.tg_id));
  if (todo.length > 3) setProp('AVNEW', '1'); // остальных в следующую минуту
  todo.slice(0, 3).forEach((p) => {
    cache.put('av' + p.tg_id, '1', 21600);
    const avatar = tgAvatar(p.tg_id);
    if (avatar) upsert('players', Object.assign(p, { avatar }));
  });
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

const sheetUrl = () => (prop('SHEET_ID') ? 'https://docs.google.com/spreadsheets/d/' + prop('SHEET_ID') + '/edit' : '');

// Ссылка на таблицу кнопкой под сообщением: с телефона открывается сразу
function sendSheetLink(chatId, text) {
  tg('sendMessage', { chat_id: chatId, text, reply_markup: { inline_keyboard: [[{ text: 'Таблица с данными', url: sheetUrl() }]] } });
}

function onMessage(m) {
  const text = (m.text || '').trim(), from = m.from || {};
  const admin = () => prop('ADMIN_ID') === String(from.id);
  if (/^\/start/.test(text) && m.chat.type === 'private') {
    if (!prop('ADMIN_ID')) setProp('ADMIN_ID', from.id);
    if (!admin()) return tg('sendMessage', { chat_id: m.chat.id, text: 'Привет! Турниры и итоги в «Падел»: кнопка меню слева от поля ввода. Открывается участникам чата падела' });
    // команда /table видна только организатору, в его личке с ботом
    try {
      tg('setMyCommands', { commands: [{ command: 'table', description: 'Таблица с данными' }], scope: { type: 'chat', chat_id: m.chat.id } });
    } catch (err) {
      console.error('setMyCommands: ' + err);
    }
    sendSheetLink(m.chat.id, 'Готово, ты организатор. Открывай «Падел» кнопкой меню рядом с полем ввода. Таблица с данными по кнопке ниже или командой /table');
  } else if (/^\/table/.test(text) && m.chat.type === 'private' && admin()) {
    sendSheetLink(m.chat.id, 'Здесь все игроки, игры, голоса и турниры. Лист matches: каждый матч строкой со счётом');
  } else if (/^\/here/.test(text) && m.chat.type !== 'private' && String(from.id) === prop('ADMIN_ID')) {
    // в группе с темами запоминаем тему; /here в General или в обычной группе тему сбрасывает
    const thread = topic(m);
    const id = String(m.chat.id), title = (m.chat.title || '') + (thread ? ', тема, где написали /here' : '');
    // анонсы до списка чатов не помнят свой чат: закрепляем их за прежним основным, иначе правка карточек уйдёт в новый
    if (prop('CHAT_ID') && prop('CHAT_ID') !== id) {
      const evs = rows('events'), sent = (e) => !e.chat && (e.poll_id || json(e.card_msgs, []).length);
      if (evs.some(sent)) rewrite('events', evs.map((e) => (sent(e) ? Object.assign(e, { chat: prop('CHAT_ID') }) : e)));
    }
    const was = chats().find((c) => String(c.id) === id) || {};
    const topics = Object.assign({}, was.topics, { [thread || 'general']: topicName(m, thread) });
    setProp('CHATS', JSON.stringify(chats().filter((c) => String(c.id) !== id).concat({ id, thread, title, label: was.label || '', remind: was.remind || '', topics })));
    setProp('CHAT_ID', id);
    setProp('CHAT_THREAD', thread);
    setProp('CHAT_TITLE', title);
    tg('sendMessage', toChat({ text: 'Буду публиковать опросы и карточки сюда. Турниры и итоги в «Падел», в личке с ботом. Чтобы бот пускал участников чата, сделай его админом чата' }));
  } else if (/^\/remind/.test(text) && m.chat.type !== 'private' && admin()) {
    // тема попадает в список, куда можно отправить напоминание, и выбрана там первой. remind: её id из placesOf
    const id = String(m.chat.id), thread = topic(m), key = thread || 'general', off = /\boff\b/i.test(text), here = { chat_id: id };
    if (thread) here.message_thread_id = thread;
    if (!chats().some((c) => String(c.id) === id)) return tg('sendMessage', Object.assign(here, { text: 'Сначала привяжи чат: напиши /here в теме, где опросы и карточки' }));
    setProp('CHATS', JSON.stringify(chats().map((c) => {
      if (String(c.id) !== id) return c;
      const topics = Object.assign({}, c.topics);
      if (off) delete topics[key];
      else topics[key] = topicName(m, thread);
      return Object.assign(c, { topics, remind: off ? (c.remind === key ? '' : c.remind || '') : key });
    })));
    tg('sendMessage', Object.assign(here, { text: off ? 'Убрал эту тему из списка для напоминаний'
      : 'Эта тема теперь в списке, куда можно отправить напоминание перед игрой: кнопка «Напомнить в чат» в анонсе, в «Падел». Убрать: /remind off' }));
  }
}

/* ---------- напоминание перед игрой ---------- */

const html = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// С ником @ник: так уведомление приходит точно. Без ника ссылка на человека, без Telegram просто имя
const mention = (p) => (p.username ? '@' + html(cleanNick(p.username)) : p.tg_id ? '<a href="tg://user?id=' + html(p.tg_id) + '">' + html(p.name) + '</a>' : html(p.name));

/* ---------- действия страницы ---------- */

const ACTIONS = {
  state: (req, who) => {
    // свежие голоса нужны организатору для опросов, остальным хватает триггера раз в минуту
    if (who.admin) syncUpdates();
    // читаем без очереди: пустые строки, если застали стирание хвоста листа, пропускаем
    const players = rows('players').filter((p) => p.id), tournaments = rows('tournaments').map(parseTour).filter(Boolean);
    return {
      // played: страница прячет кнопки создания и правки у того, кто ещё не играл; запрещает это сервер, в handle
      me: Object.assign({}, who, { played: who.admin || played(who, players, tournaments) }),
      players,
      events: rows('events').filter((e) => e.id).map(parseEvent),
      votes: rows('votes').filter((v) => v.event_id),
      tournaments,
      // деньги видят все: кто сколько должен, у кого сколько на балансе. org: игрок-организатор, его доля из депозита
      money: rows('money').filter((m) => m.id),
      org: (players.find((p) => p.tg_id === prop('ADMIN_ID')) || {}).id || '',
      chat: prop('CHAT_TITLE') || (prop('CHAT_ID') ? 'привязан' : ''),
      chats: who.admin ? chatList() : [],
      sheet: who.admin ? sheetUrl() : '',
      admins: who.admin ? players.filter((p) => p.tg_id && adminIds().indexOf(p.tg_id) >= 0).map((p) => p.id) : [],
    };
  },

  setAdmin: ({ id, on }, who) => {
    if (!who.owner) throw new Error('Назначает админов только организатор');
    const p = findPlayer(id);
    if (!p.tg_id) throw new Error('Админом можно сделать только того, кто открывал «Падел» в Telegram');
    if (p.tg_id === prop('ADMIN_ID')) throw new Error('Организатор и так админ');
    setProp('ADMINS', adminIds().filter((x) => x !== p.tg_id).concat(on ? [p.tg_id] : []).join(','));
    return { admins: rows('players').filter((x) => x.tg_id && adminIds().indexOf(x.tg_id) >= 0).map((x) => x.id) };
  },

  // Своё имя и фото меняет каждый, кто есть в «Игроках». Имя не должно совпасть с чужим: иначе в таблицах не различить
  saveMe: ({ name, avatar }, who) => {
    const all = rows('players'), p = all.find((x) => x.tg_id === who.id);
    if (!p) throw new Error('Тебя ещё нет в «Игроках»: открой «Падел» заново');
    if (name != null) {
      const n = String(name).trim().replace(/\s+/g, ' ');
      if (!n) throw new Error('Имя пустое');
      if (n.length > 30) throw new Error('Имя длиннее 30 букв');
      const twin = all.find((x) => x.id !== p.id && String(x.name).trim().toLowerCase() === n.toLowerCase());
      if (twin) throw new Error('Имя «' + n + '» уже занято, выбери другое');
      p.name = n;
    }
    if (avatar != null) {
      if (String(avatar).length >= CELL_MAX) throw new Error('Фото слишком большое');
      p.avatar = String(avatar);
    }
    upsert('players', p);
    return { player: p };
  },

  getTournament: ({ id }) => ({ tournament: findTour(id) }),

  // fresh: перед отправкой карточек. Заодно забираем голоса из Telegram и отдаём только голоса и голосующих,
  // а не весь state с фото всех игроков: на отправку уходит два запроса к серверу вместо трёх
  saveEvent: ({ event, fresh }) => {
    const ev = Object.assign({}, event);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.date || '') || !/^\d{2}:\d{2}$/.test(ev.time || '')) throw new Error('Проверь дату и время');
    if (!ev.id) ev.id = newId('e');
    const old = rows('events').find((r) => r.id === ev.id);
    // id опроса и сообщений с карточками знает только сервер, страница их не перетирает
    ev.poll_id = old ? old.poll_id : '';
    ev.poll_msg = old ? old.poll_msg : '';
    ev.card_msgs = old ? json(old.card_msgs, []) : [];
    ev.cards_going = old ? old.cards_going : '';
    ev.remind_msgs = old ? json(old.remind_msgs, []) : [];
    ev.money = old ? json(old.money, {}) : {};
    // после публикации опроса чат и тексты вариантов не меняются: опрос уже там, а Telegram его не правит
    if (old && old.poll_id) {
      ev.chat = old.chat;
      ev.options = json(old.options, []);
    } else if (ev.chat) ev.chat = String(findChat(ev.chat).id);
    // галочки «на карточку» меняются всегда: номера вариантов без повторов, хотя бы один
    const n = (ev.options || []).length, want = Array.isArray(ev.on_card) ? ev.on_card.map(Number) : [0];
    ev.on_card = want.filter((i, k) => Number.isInteger(i) && i >= 0 && i < n && want.indexOf(i) === k).sort((a, b) => a - b);
    if (!ev.on_card.length) throw new Error('Отметь хотя бы один вариант «на карточку»');
    upsert('events', ev);
    // галочки поменяли после голосов: пересчитываем голоса из опроса, переголосовывать никому не нужно
    let votes = null;
    if (old && parseEvent(old).on_card.join() !== ev.on_card.join()) {
      const all = rows('votes');
      let changed = false;
      all.forEach((v) => {
        if (v.event_id !== ev.id || v.source !== 'poll' || !v.picked) return;
        const g = goes(json(v.picked, []), ev.on_card) ? '1' : '0';
        if (v.going !== g) {
          v.going = g;
          changed = true;
        }
      });
      if (changed) {
        rewrite('votes', all);
        if (ev.card_msgs.length && ev.date >= sinceDay()) setProp('REDRAW', '1');
      }
      votes = all.filter((v) => v.event_id);
    }
    if (!fresh) return votes ? { event: findEvent(ev.id), votes } : { event: findEvent(ev.id) };
    syncUpdates();
    votes = rows('votes');
    const voters = votes.filter((v) => v.event_id === ev.id).map((v) => v.player_id);
    return { event: findEvent(ev.id), votes, players: rows('players').filter((p) => voters.indexOf(p.id) >= 0) };
  },

  // Отвязать чат: бот перестаёт туда писать и пускать его участников. Сам бот из чата не выходит
  forgetChat: ({ id }) => {
    const left = chats().filter((c) => String(c.id) !== String(id)), main = left[left.length - 1];
    setProp('CHATS', JSON.stringify(left));
    if (prop('CHAT_ID') === String(id)) {
      setProp('CHAT_ID', main ? main.id : '');
      setProp('CHAT_THREAD', main ? main.thread || '' : '');
      setProp('CHAT_TITLE', main ? main.title || '' : '');
    }
    return { chats: chatList() };
  },

  // Своё название чата, например «Тестовый» и «Прод»: его показывает страница при выборе, куда отправлять
  labelChat: ({ id, label }) => {
    findChat(id);
    setProp('CHATS', JSON.stringify(chats().map((c) => (String(c.id) === String(id) ? Object.assign(c, { label: String(label || '').trim().slice(0, 30) }) : c))));
    return { chats: chatList() };
  },

  deleteEvent: ({ id }) => {
    rewrite('events', rows('events').filter((r) => r.id !== String(id)));
    rewrite('votes', rows('votes').filter((r) => r.event_id !== String(id)));
    return { ok: true };
  },

  vote: ({ eventId, playerId, going }) => {
    syncUpdates();
    const ev = findEvent(eventId);
    findPlayer(playerId);
    append('votes', { event_id: eventId, seq: nextSeq(), player_id: playerId, going: going ? 1 : 0, source: 'manual', at: new Date().toISOString() });
    // ручная правка идёт в журнал после голосов из опроса и перекрывает их; карточки в чате перерисует GitHub, как после голоса
    if (ev.card_msgs.length && ev.date >= sinceDay()) setProp('REDRAW', '1');
    return { votes: rows('votes') };
  },

  publishPoll: ({ eventId }) => {
    const ev = findEvent(eventId);
    if (ev.poll_id) throw new Error('Опрос уже опубликован');
    if (ev.options.length < 2) throw new Error('Нужно хотя бы 2 варианта ответа');
    // имена видны, можно выбрать несколько и передумать, свои варианты добавлять нельзя
    const target = toChat({ question: ev.question, options: ev.options.map((text) => ({ text })), is_anonymous: false, allows_multiple_answers: true, allows_revoting: true, allow_adding_options: false }, ev.chat);
    const msg = tg('sendPoll', target);
    ev.chat = target.chat_id;
    ev.poll_id = msg.poll.id;
    ev.poll_msg = msg.message_id;
    upsert('events', ev);
    return { event: ev };
  },

  // going: кто нарисован на карточках. По нему страница понимает, что состав поменялся и карточки пора перерисовать
  // to: чат, выбранный при подтверждении. Работает, только пока опроса и карточек ещё нет: потом чат анонса не меняется
  sendCards: ({ eventId, images, caption, edit, going, to }) => {
    // карточки правим там, куда их отправили: у анонса свой чат
    const ev = findEvent(eventId), chat = String(findChat(to && !ev.poll_id && !ev.card_msgs.length ? to : ev.chat).id);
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
      const payload = toChat({ media: JSON.stringify(blobs.map((b, i) => (i === 0 && caption ? { type: 'photo', media: 'attach://p0', caption } : { type: 'photo', media: 'attach://p' + i }))) }, chat);
      blobs.forEach((b, i) => (payload['p' + i] = b));
      ev.card_msgs = tg('sendMediaGroup', payload).map((m) => m.message_id);
    }
    ev.chat = chat;
    ev.caption = caption || '';
    ev.cards_going = (going || []).join(',');
    upsert('events', ev);
    return { event: ev };
  },

  // Убрать из чата карточки (what: 'cards') или опрос ('poll'). Анонс и голоса в «Падел» остаются.
  // Удалённые руками пропускаем. Telegram даёт боту удалять только сообщения моложе 48 часов, если бот не админ чата с правом удалять
  // Напоминание перед игрой в выбранные чат и тему (to: «чат|тема», тема из placesOf). Текст и состав присылает страница,
  // ровно как в предпоказе; отметки ставит сервер. forward: ['poll', 'cards'] пересылает их следом за текстом.
  // Пересланный опрос тот же самый, голоса в нём идут в общий. Пересланные помечены fwd: удаляются вместе с напоминанием
  sendReminder: ({ eventId, text, going, to, forward }) => {
    const ev = findEvent(eventId), [chatId, key] = String(to || '').split('|'), c = findChat(chatId), players = rows('players');
    if (!placesOf(c).some((t) => t.id === key)) throw new Error('Этой темы нет в списке: напиши /remind@' + prop('BOT_USERNAME') + ' в нужной теме');
    const body = String(text || '').trim().slice(0, 1000), who = (going || []).map((id) => players.find((p) => p.id === String(id))).filter(Boolean);
    if (!body || !who.length) throw new Error('Нечего отправлять: пустой текст или никто не идёт');
    const msg = { chat_id: String(c.id) }, full = (esc, tag) => esc(body) + '\n\n' + who.map(tag).join(', ');
    if (key !== 'general') msg.message_thread_id = key;
    let sent;
    try {
      sent = tg('sendMessage', Object.assign({ text: full(html, mention), parse_mode: 'HTML' }, msg));
    } catch (err) {
      // ссылку на человека без ника Telegram может не принять: тогда те же люди просто именами
      if (!/Bad Request/.test(err.message)) throw err;
      console.error('sendReminder ' + ev.id + ': ' + err);
      sent = tg('sendMessage', Object.assign({ text: full(String, (p) => (p.username ? '@' + cleanNick(p.username) : p.name)) }, msg));
    }
    const at = new Date().toISOString(), fw = forward || [];
    ev.remind_msgs.push({ chat: String(c.id), msg: sent.message_id, at });
    // номера по возрастанию: так Telegram сохраняет альбом карточек альбомом
    const ids = [].concat(fw.includes('poll') && ev.poll_msg ? [Number(ev.poll_msg)] : [], fw.includes('cards') ? ev.card_msgs.map(Number) : []).sort((a, b) => a - b);
    let warn = '';
    if (ids.length) {
      try {
        tg('forwardMessages', Object.assign({ from_chat_id: String(ev.chat || prop('CHAT_ID')), message_ids: ids }, msg))
          .forEach((m) => ev.remind_msgs.push({ chat: String(c.id), msg: m.message_id, at, fwd: 1 }));
      } catch (err) {
        // текст уже ушёл: напоминание не теряем, только говорим, что переслать не вышло
        console.error('sendReminder forward ' + ev.id + ': ' + err);
        warn = 'Текст ушёл, а переслать опрос и карточки не вышло: ' + err.message + '. Может, их удалили из чата';
      }
    }
    upsert('events', ev);
    return { event: ev, warn };
  },

  deleteFromChat: ({ eventId, what }) => {
    const ev = findEvent(eventId), poll = what === 'poll', remind = what === 'remind', chat = String(ev.chat || prop('CHAT_ID'));
    // напоминания могли уйти в разные чаты, поэтому у каждого свой
    const msgs = remind ? ev.remind_msgs : (poll ? [ev.poll_msg].filter(Boolean) : ev.card_msgs).map((msg) => ({ chat, msg }));
    if (!msgs.length) throw new Error(remind ? 'Напоминаний этого анонса в чате нет' : poll ? 'Опроса этого анонса в чате нет' : 'Карточек этого анонса в чате нет');
    msgs.forEach((m) => {
      try {
        tg('deleteMessage', { chat_id: String(m.chat), message_id: Number(m.msg) });
      } catch (err) {
        if (/not found/.test(err.message)) return;
        throw new Error('Telegram не дал удалить (' + err.message + '). Бот удаляет сообщения моложе 48 часов, а старше, только если он админ чата с правом удалять. Можно удалить руками в чате');
      }
    });
    // опрос удалён: новых голосов из него не будет, а опубликовать заново можно
    Object.assign(ev, remind ? { remind_msgs: [] } : poll ? { poll_id: '', poll_msg: '' } : { card_msgs: [], cards_going: '' });
    upsert('events', ev);
    return { event: ev };
  },

  addPlayer: ({ name }) => {
    const p = { id: newId('p'), name: String(name || '').trim() };
    if (!p.name) throw new Error('Впиши имя');
    append('players', p);
    return { player: findPlayer(p.id) };
  },

  // Несколько игроков одним запросом: каждый запрос к Apps Script идёт секунды
  addPlayers: ({ names }) => {
    const list = (names || []).map((n) => String(n).trim()).filter(Boolean);
    if (!list.length) throw new Error('Впиши имя');
    const sh = sheet('players'), start = sh.getLastRow() + 1;
    const players = list.map((name) => ({ id: newId('p'), name }));
    if (start + players.length - 1 > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), players.length + 200);
    sh.getRange(start, 1, players.length, SCHEMA.players.length).setNumberFormat('@').setValues(players.map((p) => toRow('players', p)));
    return { players: players.map((p) => Object.assign({ tg_id: '', tg_name: '', username: '', avatar: '', hidden: '', seen: '', guest: '' }, p)) };
  },
  // username: @ник для игрока без Telegram, по нему бот узнает человека, когда тот проголосует или откроет «Падел»
  savePlayer: ({ player }) => {
    const p = findPlayer(player.id);
    if (player.name != null && String(player.name).trim()) p.name = String(player.name).trim();
    if (player.username != null && !p.tg_id) {
      const nick = cleanNick(player.username), twin = nick && rows('players').find((x) => x.id !== p.id && cleanNick(x.username) === nick);
      if (twin) throw new Error('@' + nick + ' уже у игрока «' + twin.name + '»' + (twin.tg_id ? ': это он и есть, объедини через «Это тот же, что…»' : ''));
      p.username = nick;
    }
    if (player.avatar != null) {
      if (String(player.avatar).length >= CELL_MAX) throw new Error('Фото слишком большое');
      p.avatar = player.avatar;
    }
    if (player.hidden != null) p.hidden = player.hidden ? '1' : '';
    if (player.guest != null) p.guest = player.guest ? '1' : '';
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

  // Удалить можно того, кого нет ни в одной игре и турнире: иначе пропали бы матчи у остальных. Его голоса удаляются.
  // Проголосует снова или откроет «Падел», появится заново
  deletePlayer: ({ id }) => {
    const p = findPlayer(id), n = rows('tournaments').filter((x) => x.data.indexOf('"' + p.id + '"') >= 0).length;
    if (n) throw new Error('«' + p.name + '» есть в играх и турнирах (' + n + '). Удали их или объедини игрока с другим: «Это тот же, что…»');
    if (rows('money').some((m) => m.player_id === p.id) || rows('events').some((e) => (e.money || '').indexOf('"' + p.id + '"') >= 0)) {
      throw new Error('У «' + p.name + '» есть записи в «Деньгах». Объедини игрока с другим: «Это тот же, что…»');
    }
    const votes = rows('votes'), left = votes.filter((v) => v.player_id !== p.id);
    rewrite('players', rows('players').filter((x) => x.id !== p.id));
    if (left.length < votes.length) {
      rewrite('votes', left);
      setProp('REDRAW', '1'); // мог быть на карточках в чате
    }
    return { players: rows('players'), votes: left };
  },

  // Один человек записан дважды (например, вручную и из опроса): оставляем into, голоса и Telegram переносим
  mergePlayer: ({ from, into }) => {
    const f = findPlayer(from), t = findPlayer(into);
    if (f.tg_id && t.tg_id) throw new Error('У обоих есть Telegram, это разные люди');
    ['tg_id', 'tg_name', 'username', 'avatar', 'seen'].forEach((k) => (t[k] = t[k] || f[k]));
    rewrite('players', rows('players').filter((p) => p.id !== f.id).map((p) => (p.id === t.id ? t : p)));
    rewrite('votes', rows('votes').map((v) => (v.player_id === f.id ? Object.assign(v, { player_id: t.id }) : v)));
    // rev растёт: открытая до объединения страница турнира заберёт его целиком, а не запишет старый id обратно
    rewrite('tournaments', rows('tournaments').map((x) => {
      const d = x.data.split('"' + f.id + '"').join('"' + t.id + '"'), tour = d !== x.data && json(d, null);
      return Object.assign(x, { data: tour ? JSON.stringify(Object.assign(tour, { rev: Number(tour.rev || 0) + 1 })) : d });
    }));
    // деньги идут за человеком: его платежи и своя цена, добавлен или убран в игре
    const money = rows('money');
    if (money.some((m) => m.player_id === f.id)) rewrite('money', money.map((m) => (m.player_id === f.id ? Object.assign(m, { player_id: t.id }) : m)));
    const evs = rows('events');
    if (evs.some((e) => (e.money || '').indexOf('"' + f.id + '"') >= 0)) rewrite('events', evs.map((e) => Object.assign(e, { money: (e.money || '').split('"' + f.id + '"').join('"' + t.id + '"') })));
    return { players: rows('players'), votes: rows('votes') };
  },

  // Расписание, дата, права. Счёт здесь не меняется: его пишет setScore по одному матчу, поэтому у совпавших матчей
  // счёт берём из таблицы, а не со страницы. Кроме reset: перемешали заново, счёт стёрт намеренно.
  // rev растёт с каждым сохранением: кто правил старую версию, получает свежую вместо записи поверх чужой
  saveTournament: ({ tournament, reset }, who) => {
    const t = tournament;
    if (!t || !t.id) throw new Error('У турнира нет id');
    const old = findTour(t.id);
    if (old) {
      mustEdit(old, who);
      if (old.finished) throw new Error('Турнир завершён. Чтобы что-то поменять, автор или организатор нажимает «Вернуть турнир»');
      if (Number(t.rev || 0) !== Number(old.rev || 0)) return { conflict: true, tournament: old };
      t.owner = old.owner;
      // название меняется только через renameTour: там проверка, что это автор или организатор
      t.name = old.name || '';
      if (!canManage(old, who)) t.editors = old.editors || [];
      // По чему первое место, выбирают при создании и дальше не меняют: иначе победителя можно назначить задним числом.
      // Правила счёта меняют только автор и организатор и только до первого счёта: старый счёт с новыми не сойдётся
      t.rankBy = old.rankBy || '';
      if (!canManage(old, who) || hasScore(old)) t.scoring = old.scoring;
      if (!reset) {
        t.rounds.forEach((r, ri) => r.matches.forEach((m, mi) => {
          const o = old.rounds[ri] && old.rounds[ri].matches[mi];
          if (sameMatch(m, o)) Object.assign(m, { sa: o.sa, sb: o.sb });
        }));
      }
    } else t.owner = who.id;
    // анонс задаётся при создании, дальше его меняет только организатор через linkTour: страница с устаревшим турниром не затрёт
    t.event = old ? old.event || '' : String(t.event || '');
    if (!old) t.rankBy = ['points', 'wins', 'level'].indexOf(t.rankBy) >= 0 ? t.rankBy : '';
    t.finished = false; // завершают только через finishTour
    // начало ставит страница при создании турнира, дальше время меняет только setTimes
    t.started = old ? old.started || '' : Date.parse(t.started) > 0 ? new Date(Date.parse(t.started)).toISOString() : '';
    t.ended = old ? old.ended || '' : '';
    t.editors = (t.editors || []).map(String).filter((x, i, a) => x !== t.owner && a.indexOf(x) === i);
    t.rev = Number(old ? old.rev || 0 : 0) + 1;
    writeTour(t);
    if (old) notifyOwner(t, who, 'меняет расписание, состав или дату');
    return { tournament: t };
  },

  // Привязка турнира или игры к анонсу: по составу привязанных считаются часы. Пустой event отвязывает.
  // Только организатор (нет в MEMBER_ACTIONS), автору турнира уведомление не шлём: расписание не меняется
  linkTour: ({ id, event }) => {
    const t = findTour(id);
    if (!t) throw new Error('Турнир не найден');
    t.event = event ? String(findEvent(event).id) : '';
    writeTour(t);
    return { tournament: t };
  },

  // Деньги: все три действия только у организатора (нет в MEMBER_ACTIONS). Считает страница (engine.js, ledger),
  // здесь только проверка и хранение. Сумма целым числом бат, у игрока минус значит организатор вернул деньги
  savePay: ({ pay }) => {
    // charge: списание с баланса игрока мимо депозита (тренер и т.п.), всегда минус
    const p = pay || {}, kind = ['club', 'charge'].indexOf(p.kind) >= 0 ? p.kind : 'pay', raw = Math.round(Number(p.amount)), amount = kind === 'charge' ? -Math.abs(raw) : raw;
    if (!isFinite(amount) || !amount || Math.abs(amount) > 1e7) throw new Error('Сумма: целое число бат, не ноль');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.date || '')) throw new Error('Проверь дату');
    const all = rows('money').filter((m) => m.id);
    const m = { id: '', kind, player_id: '', date: p.date, amount: String(amount), event_id: '', note: String(p.note || '').trim().slice(0, 200), at: new Date().toISOString() };
    if (kind !== 'club') {
      m.player_id = findPlayer(p.player_id).id;
      if (p.event_id && kind === 'pay') m.event_id = findEvent(p.event_id).id;
    }
    // на корте за игру у человека одна запись: вторая галочка или новая сумма правят её, а не добавляют
    const same = m.event_id && all.find((x) => x.kind === 'pay' && x.event_id === m.event_id && x.player_id === m.player_id);
    if (p.id && !all.some((x) => x.id === String(p.id))) throw new Error('Запись не найдена, обнови страницу');
    m.id = p.id ? String(p.id) : same ? same.id : newId('m');
    upsert('money', m);
    return { money: rows('money').filter((x) => x.id) };
  },

  deletePay: ({ id }) => {
    const all = rows('money').filter((m) => m.id), left = all.filter((m) => m.id !== String(id));
    if (left.length === all.length) throw new Error('Запись не найдена, обнови страницу');
    rewrite('money', left);
    return { money: left };
  },

  // Как считать деньги за игру. Пустое поле значит «как по анонсу»: корты и часы из анонса, корт 600 бат в час
  eventMoney: ({ id, money }) => {
    const ev = findEvent(id), s = money || {}, out = {}, ids = rows('players').map((p) => p.id);
    const num = (x, lo, hi, step) => {
      const n = Number(x);
      return x === null || x === undefined || x === '' || !isFinite(n) || n < lo || n > hi || Math.round(n / step) * step !== n ? null : n;
    };
    [['courts', 1, 8, 1], ['hours', 0.5, 6, 0.5], ['rate', 0, 1e5, 1], ['total', 0, 1e6, 1]].forEach(([k, lo, hi, step]) => {
      const n = num(s[k], lo, hi, step);
      if (n != null) out[k] = n;
    });
    const own = {};
    Object.keys(s.own || {}).forEach((p) => {
      const n = num(s.own[p], 0, 1e5, 1);
      if (n != null && ids.indexOf(p) >= 0) own[p] = n;
    });
    if (Object.keys(own).length) out.own = own;
    ['add', 'drop'].forEach((k) => {
      const list = (Array.isArray(s[k]) ? s[k] : []).map(String).filter((p, i, a) => ids.indexOf(p) >= 0 && a.indexOf(p) === i);
      if (list.length) out[k] = list;
    });
    ev.money = out;
    upsert('events', ev);
    return { event: ev };
  },

  // Счёт одного матча: двое на разных кортах вносят одновременно и не затирают друг друга.
  // Игроки матча приходят со страницы: если расписание успели поменять, счёт не пишем
  setScore: ({ id, ri, mi, a, b, sa, sb }, who) => {
    const t = findTour(id);
    mustEdit(t, who);
    if (t.finished) throw new Error('Турнир завершён, счёт не меняется. Вернуть турнир может автор или организатор');
    const m = t.rounds[ri] && t.rounds[ri].matches[mi];
    if (!sameMatch(m, { a, b })) return { conflict: true, tournament: t };
    const score = (x) => (x == null || x === '' ? null : Math.min(99, Math.max(0, parseInt(x, 10) || 0)));
    m.sa = score(sa);
    m.sb = score(sb);
    writeTour(t);
    notifyOwner(t, who, 'вносит счёт ' + (m.sa == null ? '?' : m.sa) + ':' + (m.sb == null ? '?' : m.sb) + ' (матч ' + (Number(ri) + 1) + ', корт ' + m.court + ')');
    return { tournament: t };
  },

  // «Завершить турнир»: у всех пьедестал, счёт и расписание больше не меняются. finished: false возвращает турнир.
  // rev растёт, чтобы открытые страницы забрали турнир целиком, а не только счёт
  finishTour: ({ id, finished }, who) => {
    const t = findTour(id);
    if (!t) throw new Error('Турнир не найден, его могли удалить');
    if (!canManage(t, who)) throw new Error('Завершить или вернуть турнир могут только автор и организатор');
    t.finished = !!finished;
    // конец турнира для темпа в «Сколько успеем»; поправленное вручную время не затираем
    if (t.finished && !t.ended) t.ended = new Date().toISOString();
    t.rev = Number(t.rev || 0) + 1;
    writeTour(t);
    notifyOwner(t, who, t.finished ? 'завершает турнир' : 'возвращает турнир, счёт снова можно менять');
    return { tournament: t };
  },

  // Начало и конец турнира: по ним считается темп в «Сколько успеем». Правят автор и организатор, и у завершённого тоже
  setTimes: ({ id, started, ended }, who) => {
    const t = findTour(id);
    if (!t) throw new Error('Турнир не найден, его могли удалить');
    if (!canManage(t, who)) throw new Error('Время турнира правят только автор и организатор');
    const s = Date.parse(started), e = Date.parse(ended);
    if (!(s > 0) || !(e > s) || e - s > 12 * 36e5) throw new Error('Конец должен быть позже начала и не дальше 12 часов от него');
    t.started = new Date(s).toISOString();
    t.ended = new Date(e).toISOString();
    t.rev = Number(t.rev || 0) + 1;
    writeTour(t);
    return { tournament: t };
  },

  // Название меняют автор и организатор, и у завершённого турнира тоже: на счёт и места оно не влияет.
  // Пустое название значит «по формату и дате». rev растёт, чтобы страница со старой версией не вернула прежнее
  renameTour: ({ id, name }, who) => {
    const t = findTour(id);
    if (!t) throw new Error('Турнир не найден, его могли удалить');
    if (!canManage(t, who)) throw new Error('Переименовать могут только автор и организатор');
    const was = tourTitle(t);
    t.name = String(name == null ? '' : name).trim().slice(0, 60);
    t.rev = Number(t.rev || 0) + 1;
    writeTour(t);
    notifyOwner(t, who, 'меняет название, было «' + was + '»');
    return { tournament: t };
  },

  deleteTournament: ({ id }, who) => {
    const t = findTour(id);
    if (!t) return { ok: true };
    if (!canManage(t, who)) throw new Error('Удалить турнир могут только автор и организатор');
    rewrite('tournaments', rows('tournaments').filter((r) => r.id !== String(id)));
    rewrite('matches', rows('matches').filter((m) => m.tournament_id !== String(id)));
    notifyOwner(t, who, '', true);
    return { ok: true };
  },

  // Расписание или итоги турнира в чат, с кнопкой, которая открывает этот турнир
  // Организатор выбирает чат, остальные пишут в основной
  sendText: ({ text, tournamentId, chat }, who) => {
    const t = findTour(tournamentId);
    mustEdit(t, who);
    const msg = toChat({ text: String(text).slice(0, 4096) }, chat);
    if (botName()) msg.reply_markup = { inline_keyboard: [[{ text: 'Открыть турнир', url: 'https://t.me/' + botName() + '?startapp=' + t.id }]] };
    tg('sendMessage', msg);
    return { ok: true };
  },
};

// Перерисовка карточек без телефона: render/render.js в GitHub Actions, его запускает askRedraw по новому голосу.
// Рисует он, правим здесь: токен бота есть только тут. Устарели ли карточки, решает render.js по docs/cards.js, как и страница
const ROBOT = {
  // Анонсы с карточками в чате: с вчерашнего дня по UTC, чат ещё привязан.
  // tried: состав, на котором правка уже упала, его не повторяем 6 часов
  cardsTodo: () => {
    syncUpdates();
    // голоса, пришедшие до этой минуты, рисует этот же запуск: второй не нужен
    setProp('REDRAW', '');
    const since = sinceDay(), linked = chats().map((c) => String(c.id));
    const cache = CacheService.getScriptCache();
    const events = rows('events').map(parseEvent)
      .filter((e) => e.card_msgs.length && e.date >= since && linked.indexOf(String(e.chat || prop('CHAT_ID'))) >= 0)
      .map((e) => Object.assign(e, { tried: cache.get('cf' + e.id) || '' }));
    const ids = events.map((e) => e.id), votes = rows('votes').filter((v) => ids.indexOf(v.event_id) >= 0);
    const voters = votes.map((v) => v.player_id);
    const players = rows('players').filter((p) => voters.indexOf(p.id) >= 0).map((p) => ({ id: p.id, name: p.name, avatar: p.avatar }));
    return { events, votes, players };
  },

  // Только правка уже отправленных (editMessageMedia): новое сообщение пришло бы ребятам уведомлением
  cardsUpdate: ({ eventId, images, going }) => {
    const ev = findEvent(eventId);
    if (!ev.card_msgs.length) throw new Error('Карточки этого анонса ещё не отправлялись');
    if (!Array.isArray(images) || images.length !== ev.card_msgs.length) throw new Error('Картинок должно быть столько же, сколько карточек в чате');
    try {
      ACTIONS.sendCards({ eventId, images, caption: ev.caption, edit: true, going });
    } catch (err) {
      CacheService.getScriptCache().put('cf' + ev.id, (going || []).join(','), 21600);
      throw err;
    }
    return { ok: true };
  },
};

// Названия форматов как в docs/engine.js, FORMATS: нужны только для текста уведомления
const FORMAT_TITLES = { americano: 'Американо', mexicano: 'Мексиканка', rotation: 'Ротация по рейтингу', roundrobin: 'Круговой парами', king: 'Король корта', fixed: 'Фиксированные пары' };

function tourTitle(t) {
  const d = String(t.date || '').split('-');
  return t.name || (FORMAT_TITLES[t.format] || 'Игра') + (d.length === 3 ? ', ' + Number(d[2]) + '.' + Number(d[1]) : '');
}

// Автору в личку, когда его игру или турнир меняет кто-то другой. Про счёт и расписание не чаще раза в 30 минут
// на человека и турнир, иначе за вечер придут десятки сообщений. Про удаление всегда.
// Не дошло (человек не писал боту /start), значит, не дошло: правку это не отменяет
function notifyOwner(t, who, what, always) {
  if (t.owner === who.id) return;
  const cache = CacheService.getScriptCache(), key = 'n' + t.id + ':' + who.id;
  if (!always && cache.get(key)) return;
  cache.put(key, '1', 1800);
  const p = rows('players').find((x) => x.tg_id === who.id), name = p ? p.name : 'кто-то из чата';
  // глаголы без рода: имя не говорит, «внёс» или «внесла»
  const text = always ? 'Удалили «' + tourTitle(t) + '». Кто: ' + name : '«' + tourTitle(t) + '»: ' + name + ' ' + what + '. Дальнейшие правки этого человека 30 минут сюда не присылаю';
  const msg = { chat_id: t.owner, text };
  if (!always && botName()) msg.reply_markup = { inline_keyboard: [[{ text: 'Открыть', url: 'https://t.me/' + botName() + '?startapp=' + t.id }]] };
  try {
    tg('sendMessage', msg);
  } catch (err) {
    console.error('notify ' + t.owner + ': ' + err);
  }
}

function botName() {
  if (!prop('BOT_USERNAME')) setProp('BOT_USERNAME', tg('getMe', {}).username || '');
  return prop('BOT_USERNAME');
}

// Участнику чата можно только это, остальное только организатору
// Писать в чаты (расписания, итоги, опросы, карточки) может только организатор
const MEMBER_ACTIONS = ['state', 'getTournament', 'saveMe', 'addPlayers', 'saveTournament', 'setScore', 'finishTour', 'setTimes', 'renameTour', 'deleteTournament'];
const READ_ACTIONS = ['state', 'getTournament'];

// Сыграл хотя бы в одном турнире или игре: только такие участники создают турниры и вносят счёт
function played(who, players, tours) {
  const p = (players || rows('players')).find((x) => x.tg_id === who.id);
  return !!p && (tours || rows('tournaments').map(parseTour).filter(Boolean)).some((t) => (t.players || []).indexOf(p.id) >= 0);
}

function handle(req, who) {
  const f = ACTIONS[req.action];
  if (!f) throw new Error('Неизвестное действие ' + req.action);
  if (!who || (!who.admin && MEMBER_ACTIONS.indexOf(req.action) < 0)) throw new Error('Это может только организатор');
  // кто ещё ни разу не играл, только смотрит: ничего не создаёт и не правит
  if (!who.admin && READ_ACTIONS.concat('saveMe').indexOf(req.action) < 0 && !played(who)) throw new Error('Смотреть можно, а создавать турниры и вносить счёт можно после первой игры');
  return f(req, who);
}
