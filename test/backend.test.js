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

const post = (gs, body) => JSON.parse(gs.doPost({ postData: { contents: JSON.stringify(Object.assign({ v: 4 }, body)) } }).text);
const ADMIN = { id: 777, first_name: 'Костя', last_name: 'Тест' };
const BOSS = { id: '777', admin: true };
const asAdmin = (gs, req) => gs.handle(req, BOSS);

function adminReady() {
  const b = boot();
  b.push({ message: { text: '/start', chat: { id: 777, type: 'private' }, from: ADMIN } });
  b.push({ message: { text: '/here@test_padel_bot', chat: { id: -100, type: 'supergroup', title: 'Падел' }, from: ADMIN } });
  b.gs.sync();
  return b;
}

test('setup: листы, триггер раз в минуту, кнопка меню с адресом бэкенда', () => {
  const { f } = boot();
  assert.deepEqual(Object.keys(f.sheets).sort(), ['events', 'matches', 'money', 'players', 'tournaments', 'votes']);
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
  assert.match(f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload.text, /Открывается участникам чата падела/);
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
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, third: true, question: 'Вторник 8.12, 9:30-11:00', options: ['Иду', 'Не смогу'] } });
  assert.equal(event.third, true);
  assert.equal(event.courts, 2);
  const { event: ev } = H('publishPoll', { eventId: event.id });
  const poll = f.tg.calls.find((c) => c.method === 'sendPoll').payload;
  assert.deepEqual(poll.options, [{ text: 'Иду' }, { text: 'Не смогу' }]);
  assert.equal(poll.is_anonymous, false);
  assert.equal(poll.allows_multiple_answers, true, 'можно выбрать несколько вариантов');
  assert.equal(poll.allows_revoting, true, 'ответ можно поменять');
  assert.equal(poll.allow_adding_options, false, 'свои варианты добавлять нельзя');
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
  vote(15, 'Dina', [0, 1]);
  push({ poll_answer: { poll_id: 'other', user: { id: 99, first_name: 'X' }, option_ids: [0] } });
  const s = H('state');
  assert.deepEqual(C.going(s.votes, ev.id), ['tg11', 'tg12', 'tg14', 'tg15'], 'Анна отменила голос и сразу проголосовала снова: место сохраняется; Дина выбрала два варианта и тоже идёт');
  const anna = s.players.find((p) => p.id === 'tg11');
  assert.equal(anna.avatar, 'data:image/jpeg;base64,AQID/w==');
  assert.equal(s.players.find((p) => p.id === 'tg12').avatar, '');
  assert.ok(!s.players.find((p) => p.id === 'tg99'), 'голос в чужом опросе не создаёт игрока');

  const { player } = H('addPlayer', { name: 'Миша' });
  const after = H('vote', { eventId: ev.id, playerId: player.id, going: 1 }).votes;
  assert.deepEqual(C.going(after, ev.id), ['tg11', 'tg12', 'tg14', 'tg15', player.id]);
  H('saveEvent', { event: Object.assign({}, ev, { poll_id: 'hack', time: '10:00' }) });
  assert.equal(H('state').events[0].poll_id, ev.poll_id, 'страница не перетирает id опроса');
});

test('карточки: альбом из двух фото, потом правка тех же сообщений', () => {
  const { f, gs } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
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
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const ev = H('publishPoll', { eventId: event.id }).event;
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 21, first_name: 'Mikhail', last_name: 'Tarasov' }, option_ids: [0] } });
  H('state');
  const misha = H('addPlayer', { name: 'Миша' }).player;
  H('saveTournament', { tournament: { id: 't1', date: '2026-12-08', format: 'americano', players: ['tg21'], rounds: [] } });
  const stale = H('state').tournaments[0];
  const r = H('mergePlayer', { from: 'tg21', into: misha.id });
  assert.deepEqual(r.players.map((p) => [p.id, p.name, p.tg_id, p.tg_name]), [[misha.id, 'Миша', '21', 'Mikhail Tarasov']]);
  assert.deepEqual(C.going(r.votes, ev.id), [misha.id]);
  assert.deepEqual(H('state').tournaments[0].players, [misha.id]);
  assert.equal(H('saveTournament', { tournament: stale }).conflict, true, 'страница, открытая до объединения, не вернёт старый id');
  assert.deepEqual(H('state').tournaments[0].players, [misha.id]);
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 21, first_name: 'Mikhail' }, option_ids: [] } });
  assert.deepEqual(C.going(H('state').votes, ev.id), [], 'новые голоса того же Telegram идут к объединённому игроку');
});

test('ник заранее: игрок без Telegram с @ником получает голос этого человека, нового игрока нет', () => {
  const { gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const alena = H('addPlayer', { name: 'Алёна' }).player, other = H('addPlayer', { name: 'Боря' }).player;
  H('savePlayer', { player: { id: alena.id, avatar: 'data:image/jpeg;base64,AAAA' } });
  assert.equal(H('savePlayer', { player: { id: alena.id, username: ' https://t.me/TvoyaYoyo ' } }).player.username, 'tvoyayoyo');
  assert.throws(() => H('savePlayer', { player: { id: other.id, username: '@tvoyayoyo' } }), /уже у игрока «Алёна»/);

  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const ev = H('publishPoll', { eventId: event.id }).event;
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 31, first_name: 'алёна', username: 'TvoyaYoyo' }, option_ids: [0] } });
  const st = H('state');
  assert.equal(st.players.length, 2, 'Алёна и Боря: новый игрок не создан');
  const a = st.players.find((p) => p.id === alena.id);
  assert.deepEqual([a.name, a.tg_id, a.tg_name, a.avatar], ['Алёна', '31', 'алёна', 'data:image/jpeg;base64,AAAA'], 'имя и фото организатора остаются');
  assert.deepEqual(C.going(st.votes, ev.id), [alena.id]);
  assert.throws(() => H('savePlayer', { player: { id: other.id, username: 'tvoyayoyo' } }), /объедини/, 'ник уже у человека из Telegram');
});

test('«не играет»: галочку ставит и снимает только организатор, игрок остаётся в «Игроках»', () => {
  const { gs, as } = chatReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const zoya = H('addPlayers', { names: ['Зоя'] }).players[0];
  assert.equal(zoya.hidden, '');
  assert.equal(H('savePlayer', { player: { id: zoya.id, hidden: true } }).player.hidden, '1');
  assert.equal(H('state').players.find((p) => p.id === zoya.id).hidden, '1', 'хранится в таблице');
  assert.equal(H('savePlayer', { player: { id: zoya.id, name: 'Зоя К.' } }).player.hidden, '1', 'смена имени галочку не снимает');
  assert.match(as(MISHA, 'savePlayer', { player: { id: zoya.id, hidden: false } }).error, /только организатор/);
  assert.equal(H('savePlayer', { player: { id: zoya.id, hidden: false } }).player.hidden, '');
  assert.equal(H('savePlayer', { player: { id: zoya.id, guest: true } }).player.guest, '1');
  assert.equal(H('state').players.find((p) => p.id === zoya.id).guest, '1', '«не салокот» хранится в таблице');
  assert.equal(H('savePlayer', { player: { id: zoya.id, hidden: true } }).player.guest, '1', 'другая галочка эту не снимает');
  assert.match(as(MISHA, 'savePlayer', { player: { id: zoya.id, guest: false } }).error, /только организатор/);
});

test('отметка «в боте»: новому сразу, проголосовавшему при входе один раз и без ожидания очереди', () => {
  const { f, gs, push } = adminReady();
  const as = (user, action, data) => post(gs, Object.assign({ action, initData: initData(user) }, data));
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const NEW = { id: 41, first_name: 'Новый' }, VOTER = { id: 42, first_name: 'Голос' };
  [41, 42].forEach((id) => (f.tg.members['-100:' + id] = 'member'));
  const seen = (id) => H('state').players.find((p) => p.tg_id === String(id)).seen;
  as(NEW, 'state');
  assert.match(seen(41), /^\d{4}-\d{2}-\d{2}$/, 'открыл «Падел» впервые');

  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const ev = H('publishPoll', { eventId: event.id }).event;
  push({ poll_answer: { poll_id: ev.poll_id, user: VOTER, option_ids: [0] } });
  assert.equal(seen(42), '', 'голос в опросе не вход в бота');

  f.lock.busy = true;
  assert.ok(as(VOTER, 'state').players, 'очередь занята: входит без ожидания и без busy');
  f.lock.busy = false;
  assert.equal(seen(42), '', 'отметим при следующем входе');
  delete f.cache.u42;
  f.lock.taken = 0;
  as(VOTER, 'state');
  assert.match(seen(42), /^\d{4}/);
  assert.equal(f.lock.taken, 1);
  delete f.cache.u42;
  as(VOTER, 'state');
  assert.equal(f.lock.taken, 1, 'отметка уже есть: в очередь больше не встаёт');
});

test('удаление игрока: вместе с голосами; кто есть в турнире, того не удалить', () => {
  const { gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const ev = H('publishPoll', { eventId: event.id }).event;
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 41, first_name: 'Тест' }, option_ids: [0] } });
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 42, first_name: 'Вася' }, option_ids: [0] } });
  H('state');
  H('saveTournament', { tournament: { id: 't1', date: '2026-12-08', format: 'americano', players: ['tg42'], rounds: [] } });
  const r = H('deletePlayer', { id: 'tg41' });
  assert.deepEqual(r.players.map((p) => p.id), ['tg42']);
  assert.deepEqual(C.going(r.votes, ev.id), ['tg42']);
  assert.throws(() => H('deletePlayer', { id: 'tg42' }), /есть в играх и турнирах \(1\)/);
  assert.match(post(gs, { action: 'deletePlayer', id: 'tg42', initData: 'x' }).error, /./, 'без подписи организатора нельзя');
});

test('перед отправкой карточек: сохранение анонса сразу отдаёт свежие голоса и только голосующих', () => {
  const { gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  H('addPlayer', { name: 'Без голоса' });
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  assert.equal(event.id.length > 0, true);
  const ev = H('publishPoll', { eventId: event.id }).event;
  push({ poll_answer: { poll_id: ev.poll_id, user: { id: 51, first_name: 'Анна' }, option_ids: [0] } });
  const plain = H('saveEvent', { event: Object.assign({}, ev, { caption: 'x' }) });
  assert.equal(plain.votes, undefined, 'обычное сохранение без Telegram и голосов');
  const r = H('saveEvent', { event: Object.assign({}, ev, { caption: 'y' }), fresh: true });
  assert.deepEqual(C.going(r.votes, ev.id), ['tg51'], 'голос забран из Telegram в этом же запросе');
  assert.deepEqual(r.players.map((p) => p.name), ['Анна']);
  assert.equal(r.event.caption, 'y');
});

test('турнир: JSON целиком и плоская таблица матчей с именами', () => {
  const { f, gs } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const ids = ['А', 'Б', 'В', 'Г'].map((n) => H('addPlayer', { name: n }).player.id);
  const t = { id: 't9', date: '2026-12-01', format: 'americano', players: ids, rounds: [{ matches: [{ court: 1, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 10, sb: 6 }], rest: [] }] };
  assert.equal(H('saveTournament', { tournament: t }).tournament.rev, 1);
  H('setScore', { id: 't9', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 9, sb: 7 });
  const m = f.sheets.matches.data.slice(1).filter((r) => r[0]);
  assert.deepEqual(m, [['t9', '2026-12-01', 'americano', '1', '1', 'А', 'Б', 'В', 'Г', '9', '7']]);
  assert.equal(H('state').tournaments[0].rounds[0].matches[0].sa, 9);
  H('deleteTournament', { id: 't9' });
  assert.equal(H('state').tournaments.length, 0);
  assert.equal(f.sheets.matches.getLastRow(), 1);
});

test('всё пишется текстом, даты не превращаются в числа', () => {
  const { f, gs } = adminReady();
  asAdmin(gs, { action: 'saveEvent', event: { date: '2026-12-08', time: '09:30', length: '2 часа', courts: 1, options: ['Иду', 'Нет'] } });
  const row = f.sheets.events.data[1];
  assert.ok(row.every((v) => typeof v === 'string'));
  assert.equal(row[1], '2026-12-08');
  assert.throws(() => asAdmin(gs, { action: 'nope' }), /Неизвестное действие/);
});

test('ссылка на таблицу: в state, в ответе на /start и по /table только организатору', () => {
  const { f, gs, push } = adminReady();
  const url = asAdmin(gs, { action: 'state' }).sheet;
  assert.match(url, /^https:\/\/docs\.google\.com\/spreadsheets\/d\/.+\/edit$/);
  const cmds = f.tg.calls.find((c) => c.method === 'setMyCommands').payload;
  assert.deepEqual(cmds.scope, { type: 'chat', chat_id: 777 });
  const startMsg = f.tg.calls.find((c) => c.method === 'sendMessage' && c.payload.chat_id === 777).payload;
  assert.equal(startMsg.reply_markup.inline_keyboard[0][0].url, url);
  const before = f.tg.calls.length;
  push({ message: { text: '/table', chat: { id: 5, type: 'private' }, from: { id: 5 } } });
  push({ message: { text: '/table', chat: { id: 777, type: 'private' }, from: ADMIN } });
  gs.sync();
  const sent = f.tg.calls.slice(before).filter((c) => c.method === 'sendMessage');
  assert.deepEqual(sent.map((c) => c.payload.chat_id), [777]);
  assert.equal(sent[0].payload.reply_markup.inline_keyboard[0][0].url, url);
});

test('несколько игроков одним запросом', () => {
  const { gs } = adminReady();
  const { players } = asAdmin(gs, { action: 'addPlayers', names: ['Валя', ' Max ', '', 'Руслан'] });
  assert.deepEqual(players.map((p) => p.name), ['Валя', 'Max', 'Руслан']);
  assert.deepEqual(asAdmin(gs, { action: 'state' }).players.map((p) => p.name), ['Валя', 'Max', 'Руслан']);
  assert.throws(() => asAdmin(gs, { action: 'addPlayers', names: [' '] }), /Впиши имя/);
});

/* ---------- участники чата и права на турниры ---------- */

const MISHA = { id: 5, first_name: 'Миша' }, GLEB = { id: 6, first_name: 'Глеб' }, STRANGER = { id: 9, first_name: 'Чужой' };

function chatReady() {
  const b = adminReady();
  b.f.tg.members[5] = 'member';
  b.f.tg.members[6] = 'administrator';
  b.f.tg.members[8] = 'restricted';
  // Миша и Глеб уже играли: без этого им можно только смотреть
  b.gs.handle({ action: 'saveTournament', tournament: { id: 'warmup', date: '2026-11-01', format: 'americano', players: ['tg5', 'tg6'], rounds: [] } }, BOSS);
  const as = (user, action, data) => post(b.gs, Object.assign({ action, initData: initData(user) }, data));
  return Object.assign(b, { as });
}

function tour4(id, ids) {
  return { id, date: '2026-12-08', format: 'americano', scoring: { type: 'total', target: 16 }, players: ids, rounds: [
    { matches: [{ court: 1, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: null, sb: null }], rest: [] },
    { matches: [{ court: 1, a: [ids[0], ids[2]], b: [ids[1], ids[3]], sa: null, sb: null }], rest: [] },
  ] };
}

test('участник чата: видит турниры без таблицы с данными, становится игроком, членство спрашивается один раз', () => {
  const { f, gs, as } = chatReady();
  const s = as(MISHA, 'state');
  assert.deepEqual(s.me, { id: '5', admin: false, owner: false, played: true });
  assert.equal(s.sheet, '', 'ссылку на таблицу с данными видит только организатор');
  assert.ok(s.players.find((p) => p.tg_id === '5' && p.name === 'Миша'));
  as(MISHA, 'state');
  assert.equal(f.tg.calls.filter((c) => c.method === 'getChatMember').length, 1, 'второй раз берём из кэша');
  assert.equal(f.tg.calls.filter((c) => c.method === 'getUpdates').length, 1, 'участник не ходит за голосами в Telegram, getUpdates был только при запуске');
  assert.match(as(STRANGER, 'state').error, /только участникам чата/);
  assert.match(as({ id: 8, first_name: 'Немой' }, 'state').error, /только участникам чата/, 'restricted без is_member вне чата');
  assert.match(as(MISHA, 'saveEvent', { event: {} }).error, /только организатор/);
  assert.match(as(MISHA, 'mergePlayer', { from: 'a', into: 'b' }).error, /только организатор/);
  assert.match(post(gs, { action: 'state', initData: initData(ADMIN), v: undefined }).error, /Страница устарела/);
});

test('турнир участника: менять могут автор, выданные права и организатор, остальные только смотрят', () => {
  const { as } = chatReady();
  const ids = as(MISHA, 'addPlayers', { names: ['А', 'Б', 'В', 'Г'] }).players.map((p) => p.id);
  const t = as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tm', ids), { owner: '777', editors: ['6', '6', '5'] }) }).tournament;
  assert.equal(t.owner, '5', 'автора ставит сервер, а не страница');
  assert.deepEqual(t.editors, ['6'], 'без повторов и без самого автора');
  const score = (who, sa) => as(who, 'setScore', { id: 'tm', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa, sb: 16 - sa });

  assert.ok(score(GLEB, 10).tournament, 'Глебу автор дал право');
  as(MISHA, 'saveTournament', { tournament: Object.assign({}, t, { editors: [] }) });
  assert.match(score(GLEB, 9).error, /только автор/, 'право забрали');
  const glebT = as(GLEB, 'getTournament', { id: 'tm' }).tournament;
  assert.equal(glebT.rounds[0].matches[0].sa, 10, 'смотреть можно');
  assert.match(as(GLEB, 'saveTournament', { tournament: glebT }).error, /только автор/);
  assert.match(as(GLEB, 'deleteTournament', { id: 'tm' }).error, /автор и организатор/);
  assert.match(as(GLEB, 'sendText', { text: 'x', tournamentId: 'tm' }).error, /только организатор/);
  assert.match(as(MISHA, 'sendText', { text: 'x', tournamentId: 'tm' }).error, /только организатор/, 'в чат пишет только организатор, даже автор турнира нет');

  const t2 = as(MISHA, 'getTournament', { id: 'tm' }).tournament;
  as(MISHA, 'saveTournament', { tournament: Object.assign(t2, { editors: ['6'] }) });
  const t3 = as(GLEB, 'getTournament', { id: 'tm' }).tournament;
  t3.editors = ['6', '9'];
  t3.date = '2026-12-09';
  const saved = as(GLEB, 'saveTournament', { tournament: t3 }).tournament;
  assert.equal(saved.date, '2026-12-09', 'дату правит и тот, кому дали право');
  assert.deepEqual(saved.editors, ['6'], 'а раздавать права может только автор');

  assert.ok(as(ADMIN, 'setScore', { id: 'tm', ri: 1, mi: 0, a: [ids[0], ids[2]], b: [ids[1], ids[3]], sa: 8, sb: 8 }).tournament, 'организатор может всё');
  assert.ok(as(MISHA, 'deleteTournament', { id: 'tm' }).ok);
});

test('время турнира: начало от страницы при создании, конец при завершении, правят автор и организатор', () => {
  const { as } = chatReady();
  const ids = as(MISHA, 'addPlayers', { names: ['А', 'Б', 'В', 'Г'] }).players.map((p) => p.id);
  const t = as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tt', ids), { started: '2026-12-16T12:00:00.000Z', ended: '2026-12-16T09:00:00.000Z', editors: ['6'] }) }).tournament;
  assert.equal(t.started, '2026-12-16T12:00:00.000Z');
  assert.equal(t.ended, '', 'конец со страницы не берём');
  const again = as(MISHA, 'saveTournament', { tournament: Object.assign({}, t, { started: '2026-12-01T00:00:00.000Z' }) }).tournament;
  assert.equal(again.started, '2026-12-16T12:00:00.000Z', 'начало меняет только setTimes');
  as(MISHA, 'setScore', { id: 'tt', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 9, sb: 7 });
  const fin = as(MISHA, 'finishTour', { id: 'tt', finished: true }).tournament;
  assert.ok(Date.parse(fin.ended) > 0, 'конец ставит завершение');
  assert.match(as(GLEB, 'setTimes', { id: 'tt', started: '2026-12-16T12:00:00Z', ended: '2026-12-16T13:35:00Z' }).error, /только автор и организатор/);
  assert.match(as(MISHA, 'setTimes', { id: 'tt', started: '2026-12-16T13:00:00Z', ended: '2026-12-16T12:00:00Z' }).error, /позже начала/);
  const set = as(MISHA, 'setTimes', { id: 'tt', started: '2026-12-16T12:00:00Z', ended: '2026-12-16T13:35:00Z' }).tournament;
  assert.equal(set.ended, '2026-12-16T13:35:00.000Z', 'у завершённого турнира время править можно');
  as(MISHA, 'finishTour', { id: 'tt', finished: false });
  assert.equal(as(MISHA, 'finishTour', { id: 'tt', finished: true }).tournament.ended, '2026-12-16T13:35:00.000Z', 'поправленный конец повторное завершение не затирает');
});

test('счёт по матчам: два корта одновременно не затирают друг друга, старая версия не пишется поверх', () => {
  const { as } = chatReady();
  const ids = as(ADMIN, 'addPlayers', { names: ['1', '2', '3', '4', '5', '6', '7', '8'] }).players.map((p) => p.id);
  const t = tour4('tc', ids);
  t.rounds[0].matches.push({ court: 2, a: [ids[4], ids[5]], b: [ids[6], ids[7]], sa: null, sb: null });
  const mine = as(ADMIN, 'saveTournament', { tournament: Object.assign(t, { editors: ['5'] }) }).tournament;
  const misha = as(MISHA, 'getTournament', { id: 'tc' }).tournament;
  as(ADMIN, 'setScore', { id: 'tc', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 10, sb: 6 });
  const after = as(MISHA, 'setScore', { id: 'tc', ri: 0, mi: 1, a: [ids[4], ids[5]], b: [ids[6], ids[7]], sa: 3, sb: 13 }).tournament;
  assert.deepEqual(after.rounds[0].matches.map((m) => [m.sa, m.sb]), [[10, 6], [3, 13]]);

  // страница со старым счётом сохраняет расписание: счёт берётся из таблицы
  misha.date = '2026-12-10';
  const kept = as(MISHA, 'saveTournament', { tournament: misha }).tournament;
  assert.deepEqual(kept.rounds[0].matches.map((m) => [m.sa, m.sb]), [[10, 6], [3, 13]]);
  // а у организатора версия уже устарела: вместо записи получает свежую
  const stale = as(ADMIN, 'saveTournament', { tournament: mine });
  assert.equal(stale.conflict, true);
  assert.equal(stale.tournament.date, '2026-12-10');
  // счёт в матч, которого после перемешивания нет, не пишется
  const shuffled = Object.assign({}, kept, { rounds: [{ matches: [{ court: 1, a: [ids[7], ids[0]], b: [ids[1], ids[2]], sa: null, sb: null }], rest: [] }] });
  const reset = as(ADMIN, 'saveTournament', { tournament: shuffled, reset: true }).tournament;
  assert.deepEqual(reset.rounds[0].matches.map((m) => [m.sa, m.sb]), [[null, null]]);
  assert.equal(as(MISHA, 'setScore', { id: 'tc', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 1, sb: 2 }).conflict, true);
  assert.equal(as(MISHA, 'setScore', { id: 'tc', ri: 0, mi: 0, a: [ids[7], ids[0]], b: [ids[1], ids[2]], sa: '120', sb: '' }).tournament.rounds[0].matches[0].sa, 99);
});

test('старые турниры без автора считаются турнирами организатора, текст в чат с кнопкой турнира', () => {
  const { f, gs, as } = chatReady();
  gs.handle({ action: 'saveTournament', tournament: { id: 'old', date: '2026-11-01', format: 'americano', players: [], rounds: [] } }, BOSS);
  const row = f.sheets.tournaments.data.find((r) => r[0] === 'old');
  const legacy = JSON.parse(row[3]);
  delete legacy.owner;
  delete legacy.rev;
  row[3] = JSON.stringify(legacy);
  assert.equal(as(MISHA, 'getTournament', { id: 'old' }).tournament.owner, '777');
  assert.match(as(MISHA, 'deleteTournament', { id: 'old' }).error, /автор и организатор/);
  as(ADMIN, 'sendText', { text: 'Итоги', tournamentId: 'old' });
  const msg = f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload;
  assert.equal(msg.chat_id, '-100');
  assert.equal(msg.reply_markup.inline_keyboard[0][0].url, 'https://t.me/test_padel_bot?startapp=old');
  assert.throws(() => gs.handle({ action: 'state' }), /только организатор/, 'без роли сервер ничего не делает');
});

test('уведомления автору: чужая правка раз в 30 минут, удаление всегда, свои правки молча', () => {
  const { f, as } = chatReady();
  const ids = as(ADMIN, 'addPlayers', { names: ['А', 'Б', 'В', 'Г'] }).players.map((p) => p.id);
  as(ADMIN, 'saveTournament', { tournament: Object.assign(tour4('tn', ids), { name: 'Кубок', editors: ['6'] }) });
  as(GLEB, 'state');
  const dm = () => f.tg.calls.filter((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === '777');
  const before = dm().length;
  as(ADMIN, 'setScore', { id: 'tn', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 9, sb: 7 });
  assert.equal(dm().length, before, 'свой счёт без уведомления');
  as(GLEB, 'setScore', { id: 'tn', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 10, sb: 6 });
  const msg = dm().pop().payload;
  assert.match(msg.text, /^«Кубок»: Глеб вносит счёт 10:6 \(матч 1, корт 1\)\. /);
  assert.equal(msg.reply_markup.inline_keyboard[0][0].url, 'https://t.me/test_padel_bot?startapp=tn');
  as(GLEB, 'setScore', { id: 'tn', ri: 1, mi: 0, a: [ids[0], ids[2]], b: [ids[1], ids[3]], sa: 8, sb: 8 });
  assert.equal(dm().length, before + 1, 'вторая правка за 30 минут молча');

  // турнир участника: организатор удаляет, автору приходит сообщение
  const mine = as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tm2', ids), { date: '2026-12-11' }) }).tournament;
  assert.equal(mine.owner, '5');
  as(ADMIN, 'deleteTournament', { id: 'tm2' });
  const toMisha = f.tg.calls.filter((c) => c.method === 'sendMessage' && String(c.payload.chat_id) === '5').pop().payload;
  assert.equal(toMisha.text, 'Удалили «Американо, 11.12». Кто: Костя Тест');
});

test('цвет карточки сохраняется в анонсе, setup дописывает новые колонки в заголовок', () => {
  const { f, gs } = adminReady();
  const { event } = asAdmin(gs, { action: 'saveEvent', event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'], color: '#11946A' } });
  assert.equal(event.color, '#11946A');
  f.sheets.events.data[0] = f.sheets.events.data[0].slice(0, 12);
  gs.setup();
  assert.equal(f.sheets.events.data[0][12], 'color');
  assert.equal(asAdmin(gs, { action: 'state' }).events[0].color, '#11946A', 'данные под заголовком на месте');
});

test('группа с темами: /here запоминает тему, опрос, карточки и итоги идут в неё, а не в General', () => {
  const { f, gs, push } = adminReady();
  push({ message: { text: '/here@salo_padel_bot', chat: { id: -300, type: 'supergroup', title: 'Asia life', is_forum: true }, from: ADMIN, message_thread_id: 42, is_topic_message: true } });
  gs.sync();
  assert.equal(f.props.CHAT_THREAD, '42');
  const reply = f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload;
  assert.deepEqual([reply.chat_id, reply.message_thread_id], ['-300', '42'], 'ответ на /here в той же теме');
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  H('publishPoll', { eventId: event.id });
  assert.equal(f.tg.calls.find((c) => c.method === 'sendPoll').payload.message_thread_id, '42');
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  H('sendCards', { eventId: event.id, images: [png, png], caption: 'x' });
  assert.equal(f.tg.calls.find((c) => c.method === 'sendMediaGroup').payload.message_thread_id, '42');
  H('saveTournament', { tournament: { id: 'tt', date: '2026-12-08', format: 'americano', players: [], rounds: [] } });
  H('sendText', { text: 'Итоги', tournamentId: 'tt' });
  assert.equal(f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload.message_thread_id, '42');
  // /here в General (без темы) возвращает всё в General
  push({ message: { text: '/here', chat: { id: -300, type: 'supergroup', title: 'Asia life', is_forum: true }, from: ADMIN } });
  gs.sync();
  assert.equal(f.props.CHAT_THREAD, '');
  assert.equal(f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload.message_thread_id, undefined);
  // если Telegram пришлёт для General тему номер 1, всё равно пишем в General без номера
  push({ message: { text: '/here@salo_padel_bot', chat: { id: -300, type: 'supergroup', title: 'Asia life', is_forum: true }, from: ADMIN, message_thread_id: 1, is_topic_message: true } });
  gs.sync();
  assert.equal(f.props.CHAT_THREAD, '');
});

test('карточки помнят нарисованный состав: страница по нему видит, что пора перерисовать', () => {
  const { gs } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const { event } = H('saveEvent', { event: { date: '2026-12-11', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  assert.equal(H('sendCards', { eventId: event.id, images: [png, png], caption: 'x', going: ['tg1', 'tg2'] }).event.cards_going, 'tg1,tg2');
  H('saveEvent', { event: Object.assign({}, event, { time: '10:00', cards_going: 'подмена' }) });
  assert.equal(H('state').events[0].cards_going, 'tg1,tg2', 'сохранение анонса со страницы не трогает, что нарисовано');
});

test('два чата: тестовый и основной, у анонса свой чат, «Падел» открывают участники любого', () => {
  const { f, gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  push({ message: { text: '/here@salo_padel_bot', chat: { id: -300, type: 'supergroup', title: 'Тест', is_forum: true }, from: ADMIN, message_thread_id: 42, is_topic_message: true } });
  gs.sync();
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  const { event: early } = H('saveEvent', { event: { date: '2026-12-04', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  H('publishPoll', { eventId: early.id });
  H('sendCards', { eventId: early.id, images: [png, png], caption: 'x', going: [] });
  assert.equal(H('state').events[0].chat, '-300', 'анонс запомнил, куда ушёл');

  // основной чат: последний /here делает его чатом по умолчанию, тестовый остаётся в списке
  push({ message: { text: '/here@salo_padel_bot', chat: { id: -500, type: 'supergroup', title: 'Падел' }, from: ADMIN } });
  gs.sync();
  const st = H('state');
  assert.deepEqual(st.chats.map((c) => [c.id, c.main]), [['-100', false], ['-300', false], ['-500', true]]);
  // карточки старого анонса правятся в тестовом чате, а не в новом основном
  H('sendCards', { eventId: early.id, images: [png, png], caption: 'x', edit: true, going: [] });
  assert.ok(f.tg.calls.filter((c) => c.method === 'editMessageMedia').every((c) => c.payload.chat_id === '-300'));

  // новый анонс: выбор «Куда отправлять»
  const { event: test } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'], chat: '-300' } });
  H('publishPoll', { eventId: test.id });
  const poll = f.tg.calls.filter((c) => c.method === 'sendPoll').pop().payload;
  assert.deepEqual([poll.chat_id, poll.message_thread_id], ['-300', '42'], 'в тестовый чат и его тему');
  H('saveEvent', { event: Object.assign({}, test, { chat: '-500' }) });
  assert.equal(H('state').events.find((e) => e.id === test.id).chat, '-300', 'после опроса чат не меняется');
  assert.throws(() => H('saveEvent', { event: { date: '2026-12-09', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'], chat: '-999' } }), /отвязан/, 'чат не из списка не примет');
  const { event: main } = H('saveEvent', { event: { date: '2026-12-11', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  H('publishPoll', { eventId: main.id });
  assert.equal(f.tg.calls.filter((c) => c.method === 'sendPoll').pop().payload.chat_id, '-500', 'без выбора в основной');

  // доступ: участник только основного чата и участник только тестового
  f.tg.members['-500:5'] = 'member';
  f.tg.members['-300:6'] = 'member';
  const as = (user, action) => post(gs, { action, initData: initData(user) });
  assert.ok(as({ id: 5, first_name: 'Миша' }, 'state').me);
  assert.ok(as({ id: 6, first_name: 'Глеб' }, 'state').me);
  assert.match(as({ id: 9, first_name: 'Чужой' }, 'state').error, /только участникам/);

  // отвязать основной: основным становится последний оставшийся
  const left = H('forgetChat', { id: '-500' }).chats;
  assert.deepEqual(left.map((c) => [c.id, c.main]), [['-100', false], ['-300', true]]);
  assert.equal(f.props.CHAT_THREAD, '42');
});

test('названия чатов: организатор зовёт чаты «Тестовый» и «Прод», /here название не стирает', () => {
  const { gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  push({ message: { text: '/here', chat: { id: -200, type: 'supergroup', title: 'Падел прод' }, from: ADMIN } });
  gs.sync();
  H('labelChat', { id: '-100', label: '  Тестовый ' });
  const r = H('labelChat', { id: '-200', label: 'Прод' });
  assert.deepEqual(r.chats.map((c) => [c.id, c.label, c.main]), [['-100', 'Тестовый', false], ['-200', 'Прод', true]]);
  push({ message: { text: '/here', chat: { id: -100, type: 'supergroup', title: 'Падел' }, from: ADMIN } });
  gs.sync();
  assert.equal(H('state').chats.find((c) => c.id === '-100').label, 'Тестовый', 'повторный /here делает чат основным, но название оставляет');
  assert.throws(() => H('labelChat', { id: '-999', label: 'x' }), /отвязан/);
});

test('карточки в выбранный чат: пока нет опроса и карточек, потом чат анонса не меняется', () => {
  const { f, gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  push({ message: { text: '/here', chat: { id: -200, type: 'supergroup', title: 'Прод' }, from: ADMIN } });
  gs.sync();
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const sent = H('sendCards', { eventId: event.id, images: [png, png], caption: 'x', to: '-100' }).event;
  assert.equal(sent.chat, '-100', 'выбрал тестовый, хотя основной уже прод');
  const again = H('sendCards', { eventId: event.id, images: [png, png], caption: 'x', to: '-200' }).event;
  assert.equal(again.chat, '-100', 'карточки уже в тестовом: туда же, а не в другой чат');
  const groups = f.tg.calls.filter((c) => c.method === 'sendMediaGroup').map((c) => c.payload.chat_id);
  assert.deepEqual(groups, ['-100', '-100']);
});

test('доступ по списку «Игроки»: ник вписан заранее или уже привязан, пускаем без чата и без сообщений', () => {
  const { f, gs, as } = chatReady();
  const ANYA = { id: 61, first_name: 'Аня', username: 'Anya_Padel' }, CHUZHOY = { id: 62, first_name: 'Чужой', username: 'stranger' };
  assert.match(as(ANYA, 'state').error, /только участникам чата/, 'пока ника нет в списке, не пускаем');
  const anya = asAdmin(gs, { action: 'addPlayer', name: 'Аня' }).player;
  asAdmin(gs, { action: 'savePlayer', player: { id: anya.id, username: '@anya_padel' } });
  const sentBefore = f.tg.calls.filter((c) => /^send/.test(c.method)).length;
  const s = as(ANYA, 'state');
  assert.equal(s.me.admin, false);
  assert.equal(s.players.find((p) => p.id === anya.id).tg_id, '61', 'вошла и привязалась к строке, которую вписал организатор');
  assert.equal(f.tg.calls.filter((c) => /^send/.test(c.method)).length, sentBefore, 'никаких сообщений ни ей, ни в чат');
  assert.match(as(CHUZHOY, 'state').error, /только участникам чата/, 'чужого ника в списке нет');
  assert.match(as(ANYA, 'sendText', { text: 'x', tournamentId: 'x' }).error, /только организатор/, 'смотреть можно, писать в чат нельзя');
});

test('20 человек открывают «Падел» разом: чтение без очереди, в очередь только запись, занято: busy', () => {
  const { f, gs } = adminReady();
  const as = (user, action, data) => post(gs, Object.assign({ action, initData: initData(user) }, data));
  const people = Array.from({ length: 20 }, (_, i) => ({ id: 100 + i, first_name: 'Игрок' + i }));
  people.forEach((u) => (f.tg.members['-100:' + u.id] = 'member'));

  // первый вход: новый человек встаёт в очередь один раз, чтобы записаться в «Игроки»
  f.lock.taken = 0;
  people.forEach((u) => assert.ok(as(u, 'state').me));
  assert.equal(f.lock.taken, 20, 'по одной записи на нового человека');

  // утром проверка у всех устарела, а очередь занята: знакомые всё равно входят, не вставая в неё
  Object.keys(f.cache).forEach((k) => delete f.cache[k]);
  f.lock.taken = 0;
  f.lock.busy = true;
  people.forEach((u) => assert.equal(as(u, 'state').players.filter((p) => /^Игрок/.test(p.name)).length, 20));
  assert.equal(as(people[0], 'getTournament', { id: 'нет' }).tournament, null, 'турнир раз в 20 секунд тоже без очереди');
  assert.equal(f.lock.taken, 0, 'чтение очередь не трогает');

  // запись при занятой очереди: busy, страница повторит; новенький тоже ждёт, но не теряется
  const novice = { id: 999, first_name: 'Новенький' };
  f.tg.members['-100:999'] = 'member';
  assert.equal(as(people[0], 'saveTournament', { tournament: { id: 'x' } }).busy, true);
  assert.equal(as(novice, 'state').busy, true);
  assert.equal(as(ADMIN, 'state').busy, true, 'организатор пишет свежие голоса, ему очередь нужна');
  f.lock.busy = false;
  assert.ok(as(novice, 'state').players.some((p) => p.tg_id === '999'), 'очередь освободилась, новенький записан');
});

test('кто ни разу не играл, только смотрит: ни турнира, ни счёта, ни игроков; после первой игры можно', () => {
  const { f, as } = chatReady();
  const NEW = { id: 7, first_name: 'Новичок' };
  f.tg.members[7] = 'member';
  const s = as(NEW, 'state');
  assert.equal(s.me.played, false, 'страница прячет кнопки создания и правки');
  assert.ok(s.players.some((p) => p.tg_id === '7'), 'в «Игроки» записан: его можно добавить в турнир');
  assert.ok(as(NEW, 'getTournament', { id: 'warmup' }).tournament, 'смотреть можно');
  const no = /после первой игры/;
  assert.match(as(NEW, 'addPlayers', { names: ['Х'] }).error, no);
  assert.match(as(NEW, 'saveTournament', { tournament: tour4('tx', ['tg7', 'a', 'b', 'c']) }).error, no);
  // даже если организатор по ошибке дал ему право вносить счёт
  const ids = as(ADMIN, 'addPlayers', { names: ['А', 'Б', 'В', 'Г'] }).players.map((p) => p.id);
  as(ADMIN, 'saveTournament', { tournament: Object.assign(tour4('te', ids), { editors: ['7'] }) });
  assert.match(as(NEW, 'setScore', { id: 'te', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 10, sb: 6 }).error, no);
  assert.match(as(NEW, 'deleteTournament', { id: 'te' }).error, no);
  assert.match(as(NEW, 'renameTour', { id: 'te', name: 'Мой' }).error, no);
  assert.equal(as(ADMIN, 'getTournament', { id: 'te' }).tournament.rounds[0].matches[0].sa, null, 'счёт не записан');
  // организатор добавил его в турнир: теперь он как все участники
  as(ADMIN, 'saveTournament', { tournament: tour4('tf', ['tg7', ids[0], ids[1], ids[2]]) });
  assert.equal(as(NEW, 'state').me.played, true);
  assert.equal(as(NEW, 'saveTournament', { tournament: tour4('ty', ['tg7', ids[0], ids[1], ids[2]]) }).tournament.owner, '7');
});

test('первый вход быстрее: фото нового человека сервер качает фоном в sync, а не пока человек ждёт', () => {
  const { f, gs, as } = chatReady();
  f.tg.photos[5] = [1, 2, 3, -1];
  const photoCalls = () => f.tg.calls.filter((c) => c.method === 'getUserProfilePhotos').length;
  const before = photoCalls();
  assert.equal(as(MISHA, 'state').players.find((p) => p.tg_id === '5').avatar, '', 'сразу без фото');
  assert.equal(photoCalls(), before, 'на входе в Telegram за фото не ходим');
  gs.sync();
  assert.equal(as(MISHA, 'state').players.find((p) => p.tg_id === '5').avatar, 'data:image/jpeg;base64,AQID/w==', 'через минуту фото есть');
  // в тихую минуту таблицу не открываем вовсе: это самая долгая часть запуска
  const open = f.globals.SpreadsheetApp.openById;
  let opens = 0;
  f.globals.SpreadsheetApp.openById = (id) => (opens++, open(id));
  gs.sync();
  assert.equal(opens, 0, 'новых без фото нет: лист игроков не читаем');
  f.globals.SpreadsheetApp.openById = open;
  delete f.cache.avscan; // прошло 6 часов
  gs.sync();
  assert.equal(photoCalls(), before + 1, 'у кого фото уже есть, второй раз не качаем');
});

test('анонс и турнир: состав «из анонса» привязан сразу, менять привязку может только организатор, правка турнира её не затирает', () => {
  const { f, gs, as } = chatReady();
  const ev = asAdmin(gs, { action: 'saveEvent', event: { date: '2026-12-08', time: '09:30', length: '2 часа', courts: 1, options: ['Иду', 'Не смогу'] } }).event;
  const t = as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tl', ['tg5', 'tg6', 'x1', 'x2']), { event: ev.id }) }).tournament;
  assert.equal(t.event, ev.id, 'создан с составом из анонса');
  assert.match(as(MISHA, 'linkTour', { id: 'tl', event: '' }).error, /организатор/);
  const again = as(MISHA, 'saveTournament', { tournament: Object.assign({}, t, { event: '' }) }).tournament;
  assert.equal(again.event, ev.id, 'страница со старым турниром привязку не сбрасывает');
  const calls = f.tg.calls.length;
  assert.equal(asAdmin(gs, { action: 'linkTour', id: 'tl', event: '' }).tournament.event, '');
  assert.equal(f.tg.calls.length, calls, 'автору турнира ничего не пишем');
  assert.equal(as(MISHA, 'getTournament', { id: 'tl' }).tournament.event, '', 'отвязка сохранилась');
  assert.throws(() => asAdmin(gs, { action: 'linkTour', id: 'tl', event: 'nope' }), /не найден/);
});

test('завершённый турнир: завершают автор и организатор, счёт и расписание закрыты, правило мест и счёт не подменить', () => {
  const { as } = chatReady();
  const ids = as(MISHA, 'addPlayers', { names: ['А', 'Б', 'В', 'Г'] }).players.map((p) => p.id);
  const t = as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tf', ids), { editors: ['6'], rankBy: 'wins' }) }).tournament;
  assert.equal(t.rankBy, 'wins');
  assert.equal(as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tx', ids), { rankBy: 'любое' }) }).tournament.rankBy, '', 'неизвестное правило не сохраняем');
  assert.equal(as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tl', ids), { rankBy: 'level' }) }).tournament.rankBy, 'level', 'по силе игры');

  // Глеб с правом вносить счёт не меняет ни правило мест, ни правила счёта
  const g = as(GLEB, 'getTournament', { id: 'tf' }).tournament;
  const byGleb = as(GLEB, 'saveTournament', { tournament: Object.assign(g, { rankBy: 'points', scoring: { type: 'total', target: 21 } }) }).tournament;
  assert.equal(byGleb.rankBy, 'wins');
  assert.equal(byGleb.scoring.target, 16);
  // автор до первого счёта счёт менять может, правило мест нет
  const byMisha = as(MISHA, 'saveTournament', { tournament: Object.assign(byGleb, { rankBy: 'points', scoring: { type: 'total', target: 14 } }) }).tournament;
  assert.equal(byMisha.rankBy, 'wins');
  assert.equal(byMisha.scoring.target, 14);
  as(GLEB, 'setScore', { id: 'tf', ri: 0, mi: 0, a: [ids[0], ids[1]], b: [ids[2], ids[3]], sa: 9, sb: 5 });
  const late = as(MISHA, 'saveTournament', { tournament: Object.assign(as(MISHA, 'getTournament', { id: 'tf' }).tournament, { scoring: { type: 'total', target: 16 } }) }).tournament;
  assert.equal(late.scoring.target, 14, 'после первого счёта правила счёта не меняются');

  assert.match(as(GLEB, 'finishTour', { id: 'tf', finished: true }).error, /автор и организатор/);
  const done = as(MISHA, 'finishTour', { id: 'tf', finished: true }).tournament;
  assert.equal(done.finished, true);
  assert.equal(done.rev, late.rev + 1, 'открытые страницы заберут турнир целиком');
  assert.match(as(GLEB, 'setScore', { id: 'tf', ri: 1, mi: 0, a: [ids[0], ids[2]], b: [ids[1], ids[3]], sa: 7, sb: 7 }).error, /завершён/);
  assert.match(as(MISHA, 'saveTournament', { tournament: done }).error, /завершён/);
  const back = as(ADMIN, 'finishTour', { id: 'tf', finished: false }).tournament;
  assert.equal(back.finished, false, 'организатор может вернуть чужой турнир');
  assert.ok(as(GLEB, 'setScore', { id: 'tf', ri: 1, mi: 0, a: [ids[0], ids[2]], b: [ids[1], ids[3]], sa: 7, sb: 7 }).tournament);
  assert.equal(as(MISHA, 'saveTournament', { tournament: Object.assign(back, { finished: true }) }).tournament.finished, false, 'завершить можно только кнопкой, не сохранением');
});

test('название турнира: меняют автор и организатор, и у завершённого; право на счёт и сохранение его не меняют', () => {
  const { f, as } = chatReady();
  const ids = as(MISHA, 'addPlayers', { names: ['А', 'Б', 'В', 'Г'] }).players.map((p) => p.id);
  const t = as(MISHA, 'saveTournament', { tournament: Object.assign(tour4('tn', ids), { editors: ['6'] }) }).tournament;
  assert.match(as(GLEB, 'renameTour', { id: 'tn', name: 'Глеб чемпион' }).error, /автор и организатор/, 'право на счёт не даёт переименовать');
  const byGleb = as(GLEB, 'saveTournament', { tournament: Object.assign(as(GLEB, 'getTournament', { id: 'tn' }).tournament, { name: 'Глеб чемпион' }) }).tournament;
  assert.equal(byGleb.name, '', 'и в обход кнопки, сохранением, тоже');

  const named = as(MISHA, 'renameTour', { id: 'tn', name: '  Кубок декабря  ' }).tournament;
  assert.equal(named.name, 'Кубок декабря');
  assert.equal(named.rev, byGleb.rev + 1, 'страница со старой версией получит свежую, а не вернёт прежнее название');
  assert.ok(as(MISHA, 'saveTournament', { tournament: t }).conflict, 'старая версия не пишется поверх');
  assert.equal(as(MISHA, 'renameTour', { id: 'tn', name: 'x'.repeat(80) }).tournament.name.length, 60);

  as(MISHA, 'finishTour', { id: 'tn', finished: true });
  const calls = f.tg.calls.length;
  const done = as(ADMIN, 'renameTour', { id: 'tn', name: 'Финал' }).tournament;
  assert.equal(done.name, 'Финал', 'организатор переименовывает чужой и завершённый турнир');
  assert.equal(done.finished, true, 'турнир остаётся завершённым');
  assert.match(JSON.stringify(f.tg.calls.slice(calls)), /меняет название, было/, 'автору приходит, что было');
  assert.equal(as(MISHA, 'renameTour', { id: 'tn', name: '' }).tournament.name, '', 'пустое: снова по формату и дате');
  assert.match(as(MISHA, 'renameTour', { id: 'nope', name: 'x' }).error, /не найден/);
});

test('удалить из чата: карточки и опрос отдельно, анонс и голоса в «Падел» остаются, только организатор', () => {
  const { f, gs, push, as } = chatReady();
  const H = (action, data) => asAdmin(gs, Object.assign({ action }, data));
  const ev = H('saveEvent', { event: { date: '2026-12-11', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } }).event;
  const poll = H('publishPoll', { eventId: ev.id }).event;
  push({ poll_answer: { poll_id: poll.poll_id, user: { id: 11, first_name: 'Anna' }, option_ids: [0] } });
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  const sent = H('sendCards', { eventId: ev.id, images: [png, png], caption: 'Пятница' }).event;
  const dels = () => f.tg.calls.filter((c) => c.method === 'deleteMessage').map((c) => [c.payload.chat_id, c.payload.message_id]);

  assert.match(as(MISHA, 'deleteFromChat', { eventId: ev.id, what: 'cards' }).error, /только организатор/);
  assert.deepEqual(dels(), [], 'участник ничего не удалил');

  const noCards = H('deleteFromChat', { eventId: ev.id, what: 'cards' }).event;
  assert.deepEqual(dels(), sent.card_msgs.map((id) => ['-100', Number(id)]), 'обе карточки альбома');
  assert.deepEqual([noCards.card_msgs, noCards.cards_going], [[], '']);
  assert.equal(String(noCards.poll_msg), String(poll.poll_msg), 'опрос не тронут');
  assert.throws(() => H('deleteFromChat', { eventId: ev.id, what: 'cards' }), /Карточек этого анонса в чате нет/);

  // старше 48 часов: Telegram не даёт, анонс остаётся как был
  f.tg.fail.deleteMessage = "Bad Request: message can't be deleted";
  assert.throws(() => H('deleteFromChat', { eventId: ev.id, what: 'poll' }), /48 часов.*руками/);
  assert.equal(H('state').events.find((e) => e.id === ev.id).poll_msg, String(poll.poll_msg));

  // уже удалили руками: Telegram его не находит, считаем удалённым
  f.tg.fail.deleteMessage = 'Bad Request: message to delete not found';
  const noPoll = H('deleteFromChat', { eventId: ev.id, what: 'poll' }).event;
  assert.deepEqual([noPoll.poll_id, noPoll.poll_msg], ['', '']);
  delete f.tg.fail.deleteMessage;

  const s = H('state');
  assert.ok(s.events.find((e) => e.id === ev.id), 'анонс в «Падел» остался');
  assert.deepEqual(C.going(s.votes, ev.id), ['tg11'], 'голоса остались');
  assert.ok(H('publishPoll', { eventId: ev.id }).event.poll_id, 'опрос можно опубликовать заново');
});

test('варианты «на карточку»: идёт выбравший любой отмеченный, галочки меняются и после голосов, тексты после публикации нет', () => {
  const { f, gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  // дата через 3 дня от сегодня: перерисовка карточек только у анонсов не старше вчера, фиксированная дата устаревает
  const soon = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
  const ev = H('saveEvent', { event: { date: soon, time: '09:30', length: '2 часа', courts: 2, options: ['2 часа', '1,5 часа', 'Не иду'], on_card: [1, 0, 1, 7] } }).event;
  assert.deepEqual(ev.on_card, [0, 1], 'без повторов и несуществующих номеров');
  assert.throws(() => H('saveEvent', { event: Object.assign({}, ev, { on_card: [] }) }), /хотя бы один вариант/);
  const pollId = H('publishPoll', { eventId: ev.id }).event.poll_id;
  const vote = (id, opt) => push({ poll_answer: { poll_id: pollId, user: { id, first_name: 'P' + id }, option_ids: opt } });
  vote(21, [1]);
  vote(22, [0]);
  vote(23, [2]);
  const s = H('state');
  assert.deepEqual(C.going(s.votes, ev.id), ['tg21', 'tg22'], 'выбравший второй отмеченный вариант тоже идёт');
  assert.deepEqual(s.votes.filter((v) => v.event_id === ev.id).map((v) => v.picked), ['[1]', '[0]', '[2]'], 'голос помнит выбранный вариант');
  const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');
  H('sendCards', { eventId: ev.id, images: [png, png], going: C.going(s.votes, ev.id) });

  // галочку с «1,5 часа» сняли после голосов: этот голос больше не идёт, переголосовывать не нужно
  f.props.REDRAW = '';
  const r = H('saveEvent', { event: Object.assign({}, ev, { on_card: [0], options: ['Другой текст', 'x'] }) });
  assert.deepEqual(C.going(r.votes, ev.id), ['tg22']);
  assert.equal(f.props.REDRAW, '1', 'карточки в чате перерисует GitHub, как после голоса');
  assert.deepEqual(r.event.options, ['2 часа', '1,5 часа', 'Не иду'], 'тексты вариантов после публикации не меняются');
  H('saveEvent', { event: Object.assign({}, ev, { on_card: [0, 1] }) });
  assert.deepEqual(C.going(H('state').votes, ev.id), ['tg21', 'tg22'], 'вернули галочку: место по первому голосу');
  f.props.REDRAW = '';
  H('saveEvent', { event: Object.assign({}, ev, { on_card: [0, 1], time: '10:00' }) });
  assert.equal(f.props.REDRAW, '', 'галочки не менялись: голоса не трогаем');

  // старый анонс, колонки on_card ещё нет: на карточку идёт первый вариант, как раньше
  const legacy = H('saveEvent', { event: { date: '2026-12-10', time: '09:30', length: '2 часа', courts: 2, options: ['Иду', 'Не смогу'] } }).event;
  assert.deepEqual(legacy.on_card, [0]);
  const sh = f.sheets.events, col = sh.data[0].indexOf('on_card');
  sh.data.find((row) => row[0] === legacy.id)[col] = '';
  const legacyPoll = H('publishPoll', { eventId: legacy.id }).event.poll_id;
  push({ poll_answer: { poll_id: legacyPoll, user: { id: 31, first_name: 'A' }, option_ids: [1] } });
  push({ poll_answer: { poll_id: legacyPoll, user: { id: 32, first_name: 'B' }, option_ids: [0] } });
  assert.deepEqual(C.going(H('state').votes, legacy.id), ['tg32']);
});

test('напоминание перед игрой: вручную в любой привязанный чат и известную тему, отметки как в Telegram, удаление из чата', () => {
  const { f, gs, push } = adminReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const say = (text, chat, thread, name) => push({ message: Object.assign({ text, chat: { id: chat, type: 'supergroup', title: 'Чат ' + chat }, from: ADMIN },
    thread ? { is_topic_message: true, message_thread_id: thread, reply_to_message: name ? { forum_topic_created: { name } } : { text: 'чужое' } } : {}) });
  const ev = H('saveEvent', { event: { date: '2026-12-09', time: '09:30', length: '2 часа', courts: 2, options: ['Иду', 'Не иду'] } }).event;
  const pollId = H('publishPoll', { eventId: ev.id }).event.poll_id;
  const vote = (user, opt) => push({ poll_answer: { poll_id: pollId, user, option_ids: opt } });
  vote({ id: 51, first_name: 'Анна', username: 'Anna_K' }, [0]);
  vote({ id: 52, first_name: 'Борис <b>' }, [0]);
  vote({ id: 53, first_name: 'Вера', username: 'vera' }, [1]);
  const { player } = H('addPlayer', { name: 'Миша' });
  H('vote', { eventId: ev.id, playerId: player.id, going: 1 });
  const going = C.going(H('state').votes, ev.id), text = 'Привет, ребят! Завтра играем в 9:30\nЕсли поменяли планы, <дайте знать>';
  const send = (to) => H('sendReminder', { eventId: ev.id, text, going, to }).event;
  const last = () => f.tg.calls.filter((c) => c.method === 'sendMessage').pop().payload;

  // без /remind можно в тему, где написали /here (у adminReady это General)
  send('-100|general');
  assert.equal(last().message_thread_id, undefined);
  assert.equal(last().text, 'Привет, ребят! Завтра играем в 9:30\nЕсли поменяли планы, &lt;дайте знать&gt;\n\n@anna_k, <a href="tg://user?id=52">Борис &lt;b&gt;</a>, Миша',
    'с ником @ник, без ника ссылка, без Telegram имя; Вера не идёт');
  assert.equal(last().parse_mode, 'HTML');
  assert.throws(() => send('-100|7'), /Этой темы нет в списке/, 'в неизвестную тему не шлём');

  say('/remind@test_padel_bot', -300, 7, 'Чужая');
  say('/remind@test_padel_bot', -100, 7, 'Напоминания');
  say('/remind@test_padel_bot', -100, 9);
  say('/here@test_padel_bot', -200, 4, 'Анонсы');
  gs.sync();
  assert.match(f.tg.calls.find((c) => c.method === 'sendMessage' && c.payload.chat_id === '-300').payload.text, /Сначала привяжи чат/);
  const chats = H('state').chats;
  assert.deepEqual(chats.map((c) => [c.id, c.remind, c.places]), [
    ['-100', '9', [{ id: 'general', name: 'General' }, { id: '7', name: 'Напоминания' }, { id: '9', name: 'тема 9' }]],
    ['-200', '', [{ id: '4', name: 'Анонсы' }]],
  ], 'темы из /here и /remind с названиями из Telegram, последняя /remind выбрана первой');
  assert.throws(() => send('-300|7'), /отвязан/, 'в непривязанный чат не шлём');

  send('-100|7');
  assert.equal(last().message_thread_id, '7');
  const sent = send('-200|4').remind_msgs;
  assert.deepEqual([last().chat_id, last().message_thread_id], ['-200', '4'], 'другой чат и его тема');
  assert.deepEqual(sent.map((r) => [r.chat, r.msg]), [['-100', sent[0].msg], ['-100', sent[1].msg], ['-200', sent[2].msg]]);
  assert.ok(sent.every((r) => Date.parse(r.at)), 'помним, когда отправили');
  H('saveEvent', { event: Object.assign({}, ev, { time: '10:00' }) });
  assert.equal(H('state').events[0].remind_msgs.length, 3, 'сохранение анонса отправленные не стирает');
  assert.throws(() => H('sendReminder', { eventId: ev.id, text, going: [], to: '-100|7' }), /никто не идёт/);
  assert.throws(() => gs.handle({ action: 'sendReminder', eventId: ev.id, text, going, to: '-100|7' }, { id: '51', admin: false }), /только организатор/);
  assert.throws(() => gs.handle({ action: 'deleteFromChat', eventId: ev.id, what: 'remind' }, { id: '51', admin: false }), /только организатор/);

  // свой текст и следом пересланные опрос и карточки, в ту же тему; удаляются вместе с напоминанием
  H('sendCards', { eventId: ev.id, images: ['data:image/png;base64,AA==', 'data:image/png;base64,AA=='], going });
  const withFwd = H('sendReminder', { eventId: ev.id, text: 'Свой текст', going, to: '-100|7', forward: ['poll', 'cards'] });
  const fwd = f.tg.calls.filter((c) => c.method === 'forwardMessages').pop().payload, evNow = withFwd.event;
  assert.equal(withFwd.warn, '');
  assert.match(last().text, /^Свой текст\n\n@anna_k/);
  assert.deepEqual([fwd.chat_id, fwd.message_thread_id, fwd.from_chat_id], ['-100', '7', '-100']);
  assert.deepEqual(fwd.message_ids, [Number(evNow.poll_msg)].concat(evNow.card_msgs.map(Number)), 'опрос раньше карточек, по возрастанию');
  assert.equal(evNow.remind_msgs.filter((r) => r.fwd).length, 3);
  f.tg.fail.forwardMessages = 'Bad Request: message to forward not found';
  const lost = H('sendReminder', { eventId: ev.id, text: 'Ещё', going, to: '-100|7', forward: ['poll'] });
  assert.match(lost.warn, /Текст ушёл, а переслать опрос и карточки не вышло/);
  assert.equal(lost.event.remind_msgs.length, 8, 'текст записан, пересланных нет');
  delete f.tg.fail.forwardMessages;

  const before = f.tg.calls.length, all = H('state').events[0].remind_msgs;
  assert.deepEqual(H('deleteFromChat', { eventId: ev.id, what: 'remind' }).event.remind_msgs, []);
  assert.deepEqual(f.tg.calls.slice(before).filter((c) => c.method === 'deleteMessage').map((c) => [c.payload.chat_id, c.payload.message_id]),
    all.map((r) => [r.chat, r.msg]), 'каждое из своего чата, пересланные тоже');
  assert.ok(H('state').events[0].poll_id, 'опрос и анонс на месте');
  assert.throws(() => H('deleteFromChat', { eventId: ev.id, what: 'remind' }), /Напоминаний этого анонса в чате нет/);

  say('/remind off', -100, 9);
  gs.sync();
  assert.deepEqual(H('state').chats[0].places.map((t) => t.id), ['general', '7'], '/remind off убирает тему из списка');
  assert.equal(H('state').chats[0].remind, '');
});

test('деньги: пишет только организатор, видят все, на корте одна запись на игру', () => {
  const { gs, as } = chatReady();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const { event } = H('saveEvent', { event: { date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } });
  const [seva, zoya] = H('addPlayers', { names: ['Сева', 'Зоя'] }).players;

  H('savePay', { pay: { kind: 'club', date: '2026-12-08', amount: 50000, note: 'депозит' } });
  let money = H('savePay', { pay: { kind: 'pay', player_id: seva.id, event_id: event.id, date: '2026-12-08', amount: 200 } }).money;
  money = H('savePay', { pay: { kind: 'pay', player_id: seva.id, event_id: event.id, date: '2026-12-08', amount: '300' } }).money;
  const court = money.filter((m) => m.event_id === event.id);
  assert.equal(court.length, 1, 'вторая галочка правит, а не добавляет');
  assert.equal(court[0].amount, '300');
  money = H('savePay', { pay: { kind: 'pay', player_id: zoya.id, date: '2026-12-08', amount: -500, note: 'вернул' } }).money;
  assert.deepEqual(money.map((m) => [m.kind, m.player_id, m.amount]), [['club', '', '50000'], ['pay', seva.id, '300'], ['pay', zoya.id, '-500']]);
  assert.throws(() => H('savePay', { pay: { kind: 'pay', player_id: seva.id, date: '2026-12-08', amount: 0 } }), /не ноль/);
  const ch = H('savePay', { pay: { kind: 'charge', player_id: zoya.id, event_id: event.id, date: '2026-12-29', amount: 725, note: 'Тренер' } }).money.pop();
  assert.deepEqual([ch.kind, ch.player_id, ch.amount, ch.event_id, ch.note], ['charge', zoya.id, '-725', '', 'Тренер'], 'списание всегда минус и без анонса');
  assert.throws(() => H('savePay', { pay: { kind: 'charge', date: '2026-12-29', amount: 725 } }), /Игрок не найден/);
  H('deletePay', { id: ch.id });
  assert.throws(() => H('savePay', { pay: { kind: 'pay', player_id: seva.id, date: '8 дек', amount: 10 } }), /дату/);
  assert.throws(() => H('savePay', { pay: { kind: 'pay', player_id: 'nobody', date: '2026-12-08', amount: 10 } }), /Игрок не найден/);
  assert.throws(() => H('savePay', { pay: { id: 'm-old', kind: 'pay', player_id: seva.id, date: '2026-12-08', amount: 10 } }), /не найдена/);

  // как считать игру: мусор отбрасывается, правка анонса деньги не стирает
  const ev = H('eventMoney', { id: event.id, money: { courts: 1, hours: 1.25, rate: '500', total: -1, own: { [seva.id]: 100, nobody: 5 }, add: [zoya.id, zoya.id, 'nobody'], drop: [] } }).event;
  assert.deepEqual(ev.money, { courts: 1, rate: 500, own: { [seva.id]: 100 }, add: [zoya.id] });
  H('saveEvent', { event: Object.assign({}, event, { courts: 3, money: {} }) });
  const st = H('state');
  assert.deepEqual(st.events.find((e) => e.id === event.id).money, ev.money, 'saveEvent со страницы деньги не трогает');
  assert.equal(st.money.length, 3);

  // участник видит, но ничего не пишет
  const mine = as(MISHA, 'state');
  assert.equal(mine.money.length, 3, 'кто сколько должен, видят все');
  assert.equal(mine.org, st.org);
  assert.match(as(MISHA, 'savePay', { pay: { kind: 'pay', player_id: 'tg5', date: '2026-12-08', amount: 5000 } }).error, /только организатор/);
  assert.match(as(MISHA, 'deletePay', { id: money[0].id }).error, /только организатор/);
  assert.match(as(MISHA, 'eventMoney', { id: event.id, money: { total: 0 } }).error, /только организатор/);
  assert.match(as(STRANGER, 'state').error, /.+/, 'чужой не видит ничего');

  // удаление записи, удаление и слияние игрока с деньгами
  assert.equal(H('deletePay', { id: money[2].id }).money.length, 2);
  assert.throws(() => H('deletePay', { id: money[2].id }), /не найдена/);
  assert.throws(() => H('deletePlayer', { id: seva.id }), /Деньгах/);
  const seva2 = H('addPlayers', { names: ['Сева Т'] }).players[0];
  H('mergePlayer', { from: seva.id, into: seva2.id });
  const after = H('state');
  assert.equal(after.money.find((m) => m.event_id === event.id).player_id, seva2.id, 'платёж ушёл к объединённому');
  assert.deepEqual(after.events.find((e) => e.id === event.id).money.own, { [seva2.id]: 100 }, 'своя цена тоже');
});

test('админы: назначает только организатор, админ может всё, кроме назначения; снять можно', () => {
  const { f, as } = chatReady();
  as(GLEB, 'state');
  assert.match(as(MISHA, 'savePlayer', { player: { id: 'tg6', name: 'Глеб' } }).error, /только организатор/);
  assert.deepEqual(as(ADMIN, 'setAdmin', { id: 'tg5', on: true }).admins, ['tg5']);
  assert.equal(f.props.ADMINS, '5');
  const s = as(MISHA, 'state');
  assert.equal(s.me.admin, true);
  assert.equal(s.me.owner, false);
  assert.deepEqual(s.admins, ['tg5']);
  assert.equal(as(MISHA, 'savePlayer', { player: { id: 'tg6', name: 'Глеб Б' } }).player.name, 'Глеб Б');
  assert.match(as(MISHA, 'setAdmin', { id: 'tg6', on: true }).error, /только организатор/);
  assert.deepEqual(as(GLEB, 'state').admins, [], 'не админ списка админов не видит');
  assert.deepEqual(as(ADMIN, 'setAdmin', { id: 'tg5', on: false }).admins, []);
  assert.equal(as(MISHA, 'state').me.admin, false);
  assert.match(as(MISHA, 'savePlayer', { player: { id: 'tg6', name: 'Глеб' } }).error, /только организатор/);
});

test('своё имя и фото: меняет сам, чужое имя занять нельзя, даже кто ещё не играл', () => {
  const { f, as } = chatReady();
  as(GLEB, 'state');
  assert.equal(as(MISHA, 'saveMe', { name: '  Миша   К ' }).player.name, 'Миша К');
  assert.match(as(MISHA, 'saveMe', { name: 'глеб' }).error, /уже занято/);
  assert.match(as(MISHA, 'saveMe', { name: ' ' }).error, /пустое/);
  as(MISHA, 'saveMe', { avatar: 'data:image/jpeg;base64,AAAA' });
  const me = as(MISHA, 'state').players.find((p) => p.tg_id === '5');
  assert.equal(me.avatar, 'data:image/jpeg;base64,AAAA');
  assert.equal(me.name, 'Миша К', 'фото имя не трогает');
  f.tg.members[10] = 'member';
  const NEW = { id: 10, first_name: 'Новичок' };
  as(NEW, 'state');
  assert.equal(as(NEW, 'saveMe', { name: 'Новичок Н' }).player.name, 'Новичок Н', 'ещё не играл, а имя менять можно');
  assert.match(as(NEW, 'saveTournament', { tournament: tour4('x', ['tg5', 'tg6', 'tg10', 'tg5']) }).error, /после первой/);
});
