// Code.gs на подделках Google и Telegram: опрос, порядок голосов, карточки, турниры, доступ
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const Fakes = require('./fakes.js');
const C = require('../docs/cards.js');

const SRC = fs.readFileSync(path.join(__dirname, '../apps_script/Code.gs'), 'utf8');
const TOKEN = '123:test-token';

function boot() {
  const f = Fakes.create({ crypto });
  const gs = Fakes.load(SRC, f.globals);
  f.props.BOT_TOKEN = TOKEN;
  f.props.PAGE_URL = 'https://example.github.io/padel';
  f.props.API_URL = 'https://script.google.com/macros/s/x/exec';
  gs.setup();
  let uid = 1;
  const push = (u) => f.tg.updates.push(Object.assign({ update_id: 1000 + uid++ }, u));
  return { f, gs, push };
}

function initData(user, authDate, token) {
  const params = { auth_date: String(authDate || Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify(user) };
  const check = Object.keys(params).sort().map((k) => k + '=' + params[k]).join('\n');
  const secret = crypto.createHmac('sha256', 'WebAppData').update(token || TOKEN).digest();
  const hash = crypto.createHmac('sha256', secret).update(check).digest('hex');
  return Object.entries(Object.assign(params, { hash })).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
}

const post = (gs, body) => JSON.parse(gs.doPost({ postData: { contents: JSON.stringify(body) } }).text);
const ADMIN = { id: 777, first_name: 'Костя', last_name: 'Тест' };

function adminReady() {
  const b = boot();
  b.push({ message: { text: '/start', chat: { id: 777, type: 'private' }, from: ADMIN } });
  b.push({ message: { text: '/here@test_padel_bot', chat: { id: -100, type: 'supergroup', title: 'Падел' }, from: ADMIN } });
  b.gs.sync();
  return b;
}

test('setup: листы, триггер раз в минуту, кнопка меню с адресом бэкенда', () => {
  const { f } = boot();
  assert.deepEqual(Object.keys(f.sheets).sort(), ['events', 'matches', 'players', 'tournaments', 'votes']);
  assert.deepEqual(f.triggers, [{ fn: 'sync', n: 1 }]);
  const menu = f.tg.calls.find((c) => c.method === 'setChatMenuButton').payload.menu_button;
  assert.equal(menu.web_app.url, 'https://example.github.io/padel?api=' + encodeURIComponent('https://script.google.com/macros/s/x/exec'));
});

test('первый /start становится организатором, /here привязывает чат, чужие команды не работают', () => {
  const { f, gs, push } = adminReady();
  assert.equal(f.props.ADMIN_ID, '777');
  assert.equal(f.props.CHAT_ID, '-100');
  push({ message: { text: '/start', chat: { id: 5, type: 'private' }, from: { id: 5 } } });
  push({ message: { text: '/here', chat: { id: -200, type: 'group', title: 'Чужой' }, from: { id: 5 } } });
  gs.sync();
  assert.equal(f.props.ADMIN_ID, '777');
  assert.equal(f.props.CHAT_ID, '-100');
  assert.match(f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload.text, /только у организатора/);
});

test('доступ: подпись Telegram и только организатор', () => {
  const { gs } = adminReady();
  assert.ok(post(gs, { action: 'state', initData: initData(ADMIN) }).players);
  assert.match(post(gs, { action: 'state', initData: initData(ADMIN, null, '999:other') }).error, /Подпись/);
  assert.match(post(gs, { action: 'state', initData: initData({ id: 5, first_name: 'Чужой' }) }).error, /Нет доступа/);
  assert.match(post(gs, { action: 'state', initData: initData(ADMIN, 1000) }).error, /устарела/);
  assert.match(post(gs, { action: 'state' }).error, /кнопкой/);
});

test('опрос, порядок голосов, отмена голоса, фото из Telegram, ручное добавление', () => {
  const { f, gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data));
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, third: true, question: 'Вторник 8.12, 9:30-11:00', options: ['Иду', 'Не смогу'] } });
  assert.equal(event.third, true);
  assert.equal(event.courts, 2);
  const { event: ev } = H('publishPoll', { eventId: event.id });
  const poll = f.tg.calls.find((c) => c.method === 'sendPoll').payload;
  assert.deepEqual(poll.options, [{ text: 'Иду' }, { text: 'Не смогу' }]);
  assert.equal(poll.is_anonymous, false);
  assert.equal(poll.chat_id, '-100');
  assert.throws(() => H('publishPoll', { eventId: event.id }), /уже опубликован/);

  f.tg.photos[11] = [1, 2, 3, -1];
  const vote = (id, first, opt) => push({ poll_answer: { poll_id: ev.poll_id, user: { id, first_name: first, username: 'u' + id }, option_ids: opt } });
  vote(11, 'Anna', [0]);
  vote(12, 'Boris', [0]);
  vote(13, 'Vera', [1]);
  vote(11, 'Anna', []);
  vote(14, 'Gleb', [0]);
  vote(11, 'Anna', [0]);
  push({ poll_answer: { poll_id: 'other', user: { id: 99, first_name: 'X' }, option_ids: [0] } });
  const s = H('state');
  assert.deepEqual(C.going(s.votes, ev.id), ['tg12', 'tg14', 'tg11']);
  const anna = s.players.find((p) => p.id === 'tg11');
  assert.equal(anna.avatar, 'data:image/jpeg;base64,AQID/w==');
  assert.equal(s.players.find((p) => p.id === 'tg12').avatar, '');
  assert.ok(!s.players.find((p) => p.id === 'tg99'), 'голос в чужом опросе не создаёт игрока');

  const { player } = H('addPlayer', { name: 'Миша' });
  const after = H('vote', { eventId: ev.id, playerId: player.id, going: 1 }).votes;
  assert.deepEqual(C.going(after, ev.id), ['tg12', 'tg14', 'tg11', player.id]);
  H('saveEvent', { event: Object.assign({}, ev, { poll_id: 'hack', time: '10:00' }) });
  assert.equal(H('state').events[0].poll_id, ev.poll_id, 'страница не перетирает id опроса');
});

test('карточки: альбом из двух фото, потом правка тех же сообщений', () => {
  const { f, gs } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data));
  const { event } = H('saveEvent', { event: { date: '2026-12-11', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  const sent = H('sendCards', { eventId: event.id, images: [png, png], caption: 'Пятница 11.12' }).event;
  const call = f.tg.calls.find((c) => c.method === 'sendMediaGroup');
  assert.ok(call.multipart);
  assert.deepEqual(JSON.parse(call.payload.media), [{ type: 'photo', media: 'attach://p0', caption: 'Пятница 11.12' }, { type: 'photo', media: 'attach://p1' }]);
  assert.deepEqual(call.payload.p0.getBytes(), Array.from(Buffer.from('png')));
  assert.equal(sent.card_msgs.length, 2);
  H('sendCards', { eventId: event.id, images: [png, png], caption: 'Новый текст', edit: true });
  const edits = f.tg.calls.filter((c) => c.method === 'editMessageMedia');
  assert.deepEqual(edits.map((c) => c.payload.message_id), sent.card_msgs.map(String));
  assert.equal(JSON.parse(edits[0].payload.media).caption, 'Новый текст');
});

test('объединение игроков переносит голоса, Telegram и ссылки в турнирах', () => {
  const { gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data));
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const ev = H('publishPoll', { eventId: event.id }).event;
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 21, first_name: 'Mikhail', last_name: 'Tarasov' }, option_ids: [0] } });
  H('state');
  const misha = H('addPlayer', { name: 'Миша' }).player;
  H('saveTournament', { tournament: { id: 't1', date: '2026-12-08', format: 'americano', players: ['tg21'], rounds: [] } });
  const r = H('mergePlayer', { from: 'tg21', into: misha.id });
  assert.deepEqual(r.players.map((p) => [p.id, p.name, p.tg_id, p.tg_name]), [[misha.id, 'Миша', '21', 'Mikhail Tarasov']]);
  assert.deepEqual(C.going(r.votes, ev.id), [misha.id]);
  assert.deepEqual(H('state').tournaments[0].players, [misha.id]);
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 21, first_name: 'Mikhail' }, option_ids: [] } });
  assert.deepEqual(C.going(H('state').votes, ev.id), [], 'новые голоса того же Telegram идут к объединённому игроку');
});

test('турнир: JSON целиком и плоская таблица матчей с именами', () => {
  const { f, gs } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data));
  const ids = ['А', 'Б', 'В', 'Г'].map((n) => H('addPlayer', { name: n }).player.id);
  const t = { id: 't9', date: '2026-12-01', format: 'americano', players: ids, rounds: [{ matches: [{ court: 1, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 10, sb: 6 }], rest: [] }] };
  H('saveTournament', { tournament: t });
  t.rounds[0].matches[0].sa = 9;
  t.rounds[0].matches[0].sb = 7;
  H('saveTournament', { tournament: t });
  const m = f.sheets.matches.data.slice(1).filter((r) => r[0]);
  assert.deepEqual(m, [['t9', '2026-12-01', 'americano', '1', '1', 'А', 'Б', 'В', 'Г', '9', '7']]);
  assert.equal(H('state').tournaments[0].rounds[0].matches[0].sa, 9);
  H('deleteTournament', { id: 't9' });
  assert.equal(H('state').tournaments.length, 0);
  assert.equal(f.sheets.matches.getLastRow(), 1);
});

test('всё пишется текстом, даты не превращаются в числа', () => {
  const { f, gs } = adminReady();
  gs.handle({ action: 'saveEvent', event: { date: '2026-12-08', time: '09:30', length: '2 часа', courts: 1, options: ['Иду', 'Нет'] } });
  const row = f.sheets.events.data[1];
  assert.ok(row.every((v) => typeof v === 'string'));
  assert.equal(row[1], '2026-12-08');
  assert.throws(() => gs.handle({ action: 'nope' }), /Неизвестное действие/);
});
