// render/render.js вместе с Code.gs на подделках Google и Telegram: что считается устаревшим, правка тех же сообщений, ключ, ошибки
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Fakes = require('./fakes.js');
const C = require('../docs/cards.js');
const { run, caller, canvasDraw, fetchJson } = require('../render/render.js');

const SRC = fs.readFileSync(path.join(__dirname, '../apps_script/Code.gs'), 'utf8');
const ADMIN = { id: 777, first_name: 'Костя' };
const BOSS = { id: '777', admin: true };
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const png = 'data:image/png;base64,' + Buffer.from('png').toString('base64');

function ready() {
  const f = Fakes.create();
  const gs = Fakes.load(SRC, f.globals);
  f.props.BOT_TOKEN = '123:test';
  gs.setup();
  let uid = 1;
  const push = (u) => f.tg.updates.push(Object.assign({ update_id: 1000 + uid++ }, u));
  push({ message: { text: '/start', chat: { id: 777, type: 'private' }, from: ADMIN } });
  push({ message: { text: '/here', chat: { id: -100, type: 'supergroup', title: 'Падел' }, from: ADMIN } });
  gs.sync();
  const H = (action, data) => gs.handle(Object.assign({ action }, data), BOSS);
  const post = (body) => JSON.parse(gs.doPost({ postData: { contents: JSON.stringify(body) } }).text);

  // анонс с опросом; cards: карточки отправлены со страницы по голосам на этот момент
  function announce(date, cards) {
    const ev = H('saveEvent', { event: { date, time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Нет'] } }).event;
    const poll = H('publishPoll', { eventId: ev.id }).event.poll_id;
    const vote = (id, first_name, yes) => push({ poll_answer: { poll_id: poll, user: { id, first_name }, option_ids: yes ? [0] : [1] } });
    vote(51, 'Анна', true);
    vote(52, 'Борис', true);
    const going = C.going(H('state').votes, ev.id);
    if (cards) H('sendCards', { eventId: ev.id, images: [png, png], caption: 'Вторник, приходите', going });
    return { id: ev.id, vote };
  }

  const drawn = [], logs = [];
  const draw = async (e) => {
    drawn.push(e);
    return [png, png];
  };
  const robot = () => run(caller(post, f.props.RENDER_KEY), draw, (s) => logs.push(s));
  return { f, gs, H, post, announce, drawn, logs, robot };
}

test('Apps Script молчит или связь упала: ждём недолго и пробуем ещё раз, ответ с ошибкой не повторяем', async () => {
  const logs = [], opts = (fetchFn) => ({ timeout: 20, pause: 0, fetchFn, log: (m) => logs.push(m) });
  const ok = (body) => ({ status: 200, text: async () => JSON.stringify(body) });
  // первый раз сеть упала, второй ответ пришёл
  let calls = 0;
  assert.deepEqual(await fetchJson('u', { action: 'cardsTodo' }, opts(async () => (++calls === 1 ? Promise.reject(new TypeError('fetch failed')) : ok({ events: [] })))), { events: [] });
  assert.equal(calls, 2);
  assert.match(logs[0], /cardsTodo: fetch failed, пробую ещё раз/);
  // молчит дольше лимита оба раза: понятная ошибка, а не 5 минут ожидания
  const silent = (u, o) => new Promise((_, no) => o.signal.addEventListener('abort', () => no(o.signal.reason)));
  await assert.rejects(fetchJson('u', { action: 'cardsTodo' }, opts(silent)), /Apps Script не ответил за 0.02 с/);
  // сервер ответил ошибкой: это ответ, повторять нечего, caller превратит его в исключение
  calls = 0;
  assert.deepEqual(await fetchJson('u', { action: 'cardsUpdate' }, opts(async () => (++calls, ok({ error: 'Telegram: Bad Request' })))), { error: 'Telegram: Bad Request' });
  assert.equal(calls, 1);
});

test('ключ: setup создаёт один раз, без него и с чужим не пускает, действия робота и страницы не смешиваются', () => {
  const { f, gs, H, post } = ready();
  const key = f.props.RENDER_KEY;
  assert.ok(key.length > 8);
  gs.setup();
  assert.equal(f.props.RENDER_KEY, key, 'повторный setup ключ не меняет, иначе GitHub потеряет доступ');
  assert.match(post({ key: 'чужой', action: 'cardsTodo' }).error, /Неверный ключ/);
  assert.match(post({ key, action: 'state' }).error, /Неизвестное действие/, 'с ключом можно только перерисовку');
  assert.throws(() => H('cardsTodo', {}), /Неизвестное действие/, 'со страницы действий робота нет');
  f.props.RENDER_KEY = '';
  assert.match(post({ key: '', action: 'cardsTodo' }).error, /Неверный ключ/, 'пустое свойство не пускает пустой ключ');
});

test('новый голос после отправки: те же два сообщения перерисованы, нового сообщения в чат нет', async () => {
  const { f, H, announce, drawn, logs, robot } = ready();
  const ev = announce(day(2), true);
  const sent = H('state').events[0].card_msgs;
  assert.equal(await robot(), 0);
  assert.equal(drawn.length, 0, 'состав тот же, что нарисован');
  assert.deepEqual(logs, ['Перерисовывать нечего']);

  const before = f.tg.calls.length;
  ev.vote(53, 'Вера', true);
  ev.vote(51, 'Анна', false);
  assert.equal(await robot(), 0);
  assert.deepEqual(drawn[0].players.map((p) => p.name), ['Борис', 'Вера'], 'порядок записи как на странице, голос забран из Telegram сразу');
  const calls = f.tg.calls.slice(before);
  assert.deepEqual(calls.filter((c) => /^send/.test(c.method)), [], 'только правка, без sendMessage и sendMediaGroup');
  const edits = calls.filter((c) => c.method === 'editMessageMedia');
  assert.deepEqual(edits.map((c) => [c.payload.chat_id, c.payload.message_id]), sent.map((id) => ['-100', String(id)]));
  assert.equal(JSON.parse(edits[0].payload.media).caption, 'Вторник, приходите', 'подпись под карточками остаётся');
  assert.equal(H('state').events[0].cards_going, 'tg52,tg53');

  assert.equal(await robot(), 0);
  assert.equal(drawn.length, 1, 'после перерисовки снова нечего');
});

test('не трогаем: прошедшие анонсы, анонсы без карточек и в отвязанном чате; вчерашний ещё да', async () => {
  const { H, announce, drawn, robot } = ready();
  const old = announce(day(-3), true), noCards = announce(day(2), false), yesterday = announce(day(-1), true);
  [old, noCards, yesterday].forEach((e) => e.vote(60, 'Дина', true));
  await robot();
  assert.deepEqual(drawn.map((e) => e.id), [yesterday.id], 'вчера по UTC может быть сегодня в Таиланде');

  const unlinked = announce(day(2), true);
  unlinked.vote(61, 'Егор', true);
  H('forgetChat', { id: '-100' });
  await robot();
  assert.equal(drawn.length, 1);
});

test('сервер принимает только правку уже отправленных карточек и столько же картинок', async () => {
  const { f, post, announce } = ready();
  const call = caller(post, f.props.RENDER_KEY);
  const noCards = announce(day(2), false), withCards = announce(day(3), true);
  await assert.rejects(call('cardsUpdate', { eventId: noCards.id, images: [png, png], going: [] }), /не отправлялись/);
  await assert.rejects(call('cardsUpdate', { eventId: withCards.id, images: [png], going: [] }), /столько же/);
  assert.equal(f.tg.calls.filter((c) => c.method === 'sendMediaGroup').length, 1, 'новых альбомов нет');
});

test('ошибка Telegram: прогон падает один раз, тот же состав не повторяем, новый голос пробует снова', async () => {
  const { f, announce, drawn, logs, robot } = ready();
  const ev = announce(day(2), true);
  f.tg.fail.editMessageMedia = 'Bad Request: message to edit not found';
  ev.vote(53, 'Вера', true);
  assert.equal(await robot(), 1);
  assert.match(logs.pop(), /^::error::.*message to edit not found/);
  assert.equal(await robot(), 0, 'тот же состав 6 часов не трогаем, письмо об ошибке от GitHub приходит один раз');
  assert.equal(drawn.length, 1);

  delete f.tg.fail.editMessageMedia;
  ev.vote(54, 'Глеб', true);
  assert.equal(await robot(), 0);
  assert.equal(drawn.length, 2);
  assert.equal(f.tg.calls.filter((c) => c.method === 'editMessageMedia').length, 1 + 2, 'упавшая попытка встаёт на первой карточке, удачная правит обе');
});

test('GitHub запускается только по новому голосу в анонсе с карточками, без пустых запусков', async () => {
  const { f, gs, announce, robot } = ready();
  const withCards = announce(day(2), true), noCards = announce(day(3), false), old = announce(day(-3), true);
  withCards.vote(53, 'Вера', true);
  gs.sync();
  assert.equal(f.gh.calls.length, 0, 'без GITHUB_REPO и GITHUB_TOKEN молчим');

  f.props.GITHUB_REPO = 'me/padel-bot';
  f.props.GITHUB_TOKEN = 'github_pat_test';
  withCards.vote(54, 'Глеб', true);
  gs.sync();
  assert.equal(f.gh.calls.length, 1);
  const call = f.gh.calls[0];
  assert.equal(call.url, 'https://api.github.com/repos/me/padel-bot/actions/workflows/cards.yml/dispatches');
  assert.equal(call.headers.Authorization, 'Bearer github_pat_test');
  assert.deepEqual(call.payload, { ref: 'main' });

  gs.sync();
  noCards.vote(55, 'Дина', true);
  old.vote(55, 'Дина', true);
  gs.sync();
  assert.equal(f.gh.calls.length, 1, 'нет голоса, нет карточек в чате или анонс прошёл: не запускаем');

  withCards.vote(56, 'Егор', true);
  await robot();
  gs.sync();
  assert.equal(f.gh.calls.length, 1, 'голос уже забрал и нарисовал запуск GitHub: второй не нужен');
});

test('ручная правка состава в анонсе с карточками тоже их перерисовывает и главнее голоса в опросе', async () => {
  const { f, gs, H, announce, drawn, robot } = ready();
  Object.assign(f.props, { GITHUB_REPO: 'me/padel-bot', GITHUB_TOKEN: 'github_pat_test' });
  const ev = announce(day(2), true), old = announce(day(-3), true);
  gs.sync();
  H('vote', { eventId: ev.id, playerId: 'tg51', going: 0 });
  gs.sync();
  assert.equal(f.gh.calls.length, 1, 'ручная правка будит GitHub, как голос в опросе');
  await robot();
  assert.deepEqual(drawn.pop().players.map((p) => p.name), ['Борис'], 'Анна голосовала «иду», но убрана вручную');

  const { player } = H('addPlayer', { name: 'Миша' });
  H('vote', { eventId: ev.id, playerId: player.id, going: 1 });
  gs.sync();
  assert.equal(f.gh.calls.length, 2);
  await robot();
  assert.deepEqual(drawn.pop().players.map((p) => p.name), ['Борис', 'Миша'], 'добавленный вручную тоже на карточках');

  H('vote', { eventId: old.id, playerId: player.id, going: 1 });
  gs.sync();
  assert.equal(f.gh.calls.length, 2, 'прошедший анонс не перерисовываем');
});

test('GitHub не принял запуск: организатору одно сообщение за 6 часов, карточки не ломаются', () => {
  const { f, gs, announce } = ready();
  Object.assign(f.props, { GITHUB_REPO: 'me/padel-bot', GITHUB_TOKEN: 'old' });
  f.gh.code = 401;
  const ev = announce(day(2), true);
  const dms = () => f.tg.calls.filter((c) => c.method === 'sendMessage' && /GITHUB_TOKEN/.test(c.payload.text));
  ev.vote(53, 'Вера', true);
  gs.sync();
  ev.vote(54, 'Глеб', true);
  gs.sync();
  assert.equal(f.gh.calls.length, 2, 'каждый новый голос пробует снова');
  assert.equal(dms().length, 1);
  assert.equal(dms()[0].payload.chat_id, '777');
  assert.match(dms()[0].payload.text, /401/);
});

// В CI пакет ставит сам render.js. Локально: npm install --no-save @napi-rs/canvas@1.1.1, иначе проверка пропускается
let canvas = true;
try {
  require.resolve('@napi-rs/canvas');
} catch (_) {
  canvas = false;
}

test('настоящая отрисовка тем же cards.js: две PNG 1080x1080, битое фото не ломает карточку', { skip: !canvas && 'нет @napi-rs/canvas' }, async () => {
  const { createCanvas, loadImage } = require('@napi-rs/canvas');
  const c = createCanvas(40, 40), ctx = c.getContext('2d');
  ctx.fillStyle = '#e5484d';
  ctx.fillRect(0, 0, 40, 40);
  const players = [{ name: 'Анна', avatar: c.toDataURL('image/png') }, { name: 'Борис', avatar: 'data:image/jpeg;base64,AAAA' }, { name: 'Вера' }];
  const images = await canvasDraw()({ date: day(2), time: '09:30', length: '1,5 часа', courts: 2, players });
  assert.equal(images.length, 2);
  for (const url of images) {
    assert.match(url, /^data:image\/png;base64,/);
    assert.equal((await loadImage(url)).width, 1080);
  }
});
