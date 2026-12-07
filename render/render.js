// Карточки анонса догоняют голоса без телефона. Запускает GitHub Actions (.github/workflows/cards.yml) по просьбе Apps Script, когда пришёл новый голос.
// Спрашивает у Apps Script анонсы с карточками в чате, устаревшие рисует тем же docs/cards.js, что и страница,
// и отдаёт PNG обратно: сообщения правит Apps Script, токен бота есть только там. Проверки: test/render.test.js
'use strict';
const path = require('node:path');
const { execSync } = require('node:child_process');
const C = require('../docs/cards.js');

const ROOT = path.join(__dirname, '..');
const CANVAS = '@napi-rs/canvas@1.1.1';

// Устарели: состав по голосам не тот, что нарисован, и на этом составе правка ещё не падала (tried).
// Возвращает число анонсов, которые не получилось перерисовать
async function run(call, draw, log) {
  const { events, votes, players } = await call('cardsTodo');
  const byId = {};
  players.forEach((p) => (byId[p.id] = p));
  let done = 0, failed = 0;
  for (const ev of events) {
    const going = C.going(votes, ev.id), sig = going.join(',');
    if (sig === ev.cards_going || sig === ev.tried) continue;
    try {
      const images = await draw(Object.assign({}, ev, { players: going.map((id) => byId[id] || { name: '?' }) }));
      await call('cardsUpdate', { eventId: ev.id, images, going });
      done++;
      log('Перерисовал: ' + C.title(ev));
    } catch (err) {
      failed++;
      log('::error::' + C.title(ev) + ': ' + err.message);
    }
  }
  if (!done && !failed) log('Перерисовывать нечего');
  return failed;
}

// Отрисовка как на странице: cards.js написан для браузера, поэтому даём ему canvas и Path2D под теми же именами
function canvasDraw() {
  const { createCanvas, Path2D, GlobalFonts, loadImage } = require('@napi-rs/canvas');
  globalThis.document = { createElement: () => createCanvas(1080, 1080) };
  globalThis.Path2D = Path2D;
  // без Inter карточки вышли бы другим шрифтом: лучше не отправлять
  if (!GlobalFonts.registerFromPath(path.join(ROOT, 'docs/fonts/Inter.ttf'), 'Inter')) throw new Error('Шрифт Inter не загрузился');
  // битое фото не ломает карточку: будет буква, как на странице
  const img = (src) => (src ? loadImage(src).catch(() => null) : null);
  return async (e) => {
    const players = await Promise.all(e.players.map(async (p) => ({ name: p.name, img: await img(p.avatar) })));
    const ev = Object.assign({}, e, { players });
    return [C.drawMain(ev).toDataURL('image/png'), C.drawList(ev).toDataURL('image/png')];
  };
}

// Ошибку сервера превращаем в исключение: post отдаёт ответ Apps Script объектом
const caller = (post, key) => async (action, data) => {
  const out = await post(Object.assign({ key, action }, data));
  if (out.error) throw new Error(out.error);
  return out;
};

// Веб-приложение Apps Script отвечает редиректом на googleusercontent.com, fetch проходит его сам.
// Google иногда молчит минутами (без лимита fetch ждал 5 минут и падал): ждём минуту и пробуем ещё раз.
// Ответ сервера с ошибкой сюда не попадает, его не повторяем: caller превращает его в исключение позже
async function fetchJson(url, body, { timeout = 60000, tries = 2, pause = 5000, fetchFn = fetch, log = console.log } = {}) {
  for (let i = 1; ; i++) {
    try {
      const res = await fetchFn(url, { method: 'POST', body: JSON.stringify(body), signal: AbortSignal.timeout(timeout) });
      const text = await res.text();
      try {
        return JSON.parse(text);
      } catch (_) {
        throw new Error(`Apps Script ответил не JSON (${res.status}): ${text.slice(0, 200)}`);
      }
    } catch (err) {
      const why = err.name === 'TimeoutError' ? `Apps Script не ответил за ${timeout / 1000} с` : err.message;
      if (i >= tries) throw new Error(why);
      log(`${body.action}: ${why}, пробую ещё раз`);
      await new Promise((r) => setTimeout(r, pause));
    }
  }
}

if (require.main === module) {
  const { API_URL, RENDER_KEY } = process.env;
  if (!API_URL || !RENDER_KEY) {
    console.error('::error::Нет секретов API_URL или RENDER_KEY: Settings, Secrets and variables, Actions');
    process.exit(1);
  }
  // пакет с canvas ставим, только когда есть что рисовать: почти все запуски заканчиваются раньше
  let draw;
  const lazyDraw = (e) => {
    if (!draw) {
      execSync(`npm install --no-save --no-package-lock --ignore-scripts ${CANVAS}`, { cwd: ROOT, stdio: 'inherit' });
      draw = canvasDraw();
    }
    return draw(e);
  };
  run(caller((body) => fetchJson(API_URL, body), RENDER_KEY), lazyDraw, console.log)
    .then((failed) => process.exit(failed ? 1 : 0))
    .catch((err) => {
      console.error('::error::' + err.message);
      process.exit(1);
    });
}

module.exports = { run, canvasDraw, caller, fetchJson };
