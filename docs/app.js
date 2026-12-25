// Страница бота: игры с опросом и карточками, турниры, игроки.
// Данные хранит Apps Script в Google-таблице (apps_script/Code.gs). Без ?api= страница работает на тестовых данных из mock.js
(() => {
  'use strict';
  const E = window.Engine, C = window.Cards;
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const API = new URLSearchParams(location.search).get('api') || '';
  const S = {
    me: { id: '', admin: false }, players: [], events: [], votes: [], tournaments: [], money: null, org: '', chat: '', sheet: '', tab: 'me', view: null, draft: null, swap: null,
    chats: [], tv: {}, tri: {}, rt: { period: '', from: '', to: '', format: '', tour: '' }, st: { who: '', period: '', from: '', to: '', kind: 'tour', sub: 'partners', tour: '', format: '', score: '', open: '', all: {}, rmode: 'one', pmode: 'one', psort: { partners: { k: 'win', dir: -1 }, rivalsone: { k: 'win', dir: 1 }, boardtour: { k: 'rt', dir: -1 }, boardgame: { k: 'win', dir: -1 } } },
  };
  const $app = document.getElementById('app');

  /* ---------- связь с бэкендом ---------- */

  async function api(action, data) {
    if (!API) return window.MockApi(action, JSON.parse(JSON.stringify(data || {})));
    // v: сервер не пускает старые страницы, которые писали турнир целиком
    const body = JSON.stringify(Object.assign({ action, v: 4, initData: tg ? tg.initData : '' }, data));
    const read = ['state', 'getTournament'].includes(action), pause = (i) => new Promise((ok) => setTimeout(ok, 1000 * 2 ** i));
    // busy: сервер не дождался очереди на запись, ничего не записал. Повторяем через 1, 2 и 4 секунды
    for (let i = 0; ; i++) {
      let j = null;
      // 45 секунд: очередь на сервере не дольше 25. Дольше значит связь повисла, а кнопки не должны ждать вечно
      const ctl = new AbortController(), stop = setTimeout(() => ctl.abort(), 45000);
      try {
        j = await (await fetch(API, { method: 'POST', body, signal: ctl.signal })).json();
      } catch (e) {
        // нет сети или Google отдал страницу ошибки вместо ответа скрипта (Safari пишет «The string did not match the expected pattern»).
        // Чтение повторяем, запись нет: она могла пройти, второй раз ушло бы два сообщения в чат
        if (read && i < 2) { await pause(i); continue; }
        throw new Error(read ? 'Сервер Google не ответил' : 'Сервер Google не ответил. Проверь, сохранилось ли, прежде чем повторять');
      } finally {
        clearTimeout(stop);
      }
      if (j.busy && i < 3) { await pause(i); continue; }
      if (j.error) throw Object.assign(new Error(j.error), { server: true, busy: !!j.busy });
      return j;
    }
  }

  let toastTimer;
  function toast(msg, err) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.className = err ? 'err' : '';
    t.style.display = 'block';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (t.style.display = 'none'), err ? 6000 : 2500);
  }

  // Любое действие: кнопки гаснут, ошибка показывается снизу, а не теряется
  async function run(fn, ok) {
    const live = [...document.querySelectorAll('button:not(:disabled)')];
    live.forEach((b) => (b.disabled = true));
    try {
      // false: человек передумал в окне подтверждения, ничего не ушло
      if ((await fn()) !== false && ok) toast(ok);
    } catch (e) {
      toast(e.message || String(e), true);
    } finally {
      live.forEach((b) => (b.disabled = false));
      decorate();
    }
  }

  const ask = (msg) => new Promise((ok) => (tg && tg.isVersionAtLeast('6.2') ? tg.showConfirm(msg, ok) : ok(confirm(msg))));

  // Перед любой отправкой в чат: что уйдёт, куда и как это выглядит. pick: чат можно выбрать, иначе он уже задан.
  // places: свой список [значение, подпись] вместо чатов. Отвечает выбранным значением или null, если передумали
  const chatName = (c) => (c ? c.label || c.title : 'чат не привязан');
  // onOk(окно): прочитать из предпоказа то, что правили руками, до того как окно закроется
  function confirmSend({ what, preview, chat, pick, ok, why, places, onOk }) {
    return new Promise((resolve) => {
      const el = document.getElementById('sheet'), cur = String(chat || (S.chats.find((c) => c.main) || S.chats[0] || {}).id || '');
      const opts = places || (pick && S.chats.length > 1 ? S.chats.map((c) => [c.id, chatName(c) + (c.label ? ' (' + c.title + ')' : '')]) : null);
      const label = places ? (places.find(([v]) => v === cur) || places[0])[1] : chatName(byId(S.chats, cur));
      el.innerHTML = `<div class="panel" role="dialog" aria-label="Отправить в чат"><h3>Отправить в чат?</h3>
        <div class="hint">Что</div><div><b>${esc(what)}</b></div>
        <div class="hint" style="margin-top:10px">Куда</div>
        ${opts && opts.length > 1 ? `<select id="sheet-chat">${opts.map(([v, l]) => `<option value="${esc(v)}"${v === cur ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>`
          : `<div><b>${esc(label)}</b>${why ? `<span class="hint">. ${esc(why)}</span>` : ''}</div>`}
        <div class="hint" style="margin-top:10px">Как будет выглядеть</div><div class="pv">${preview}</div>
        <div class="btns"><button class="btn" id="sheet-ok">${esc(ok || 'Отправить')}</button><button class="btn ghost" id="sheet-no">Отмена</button></div></div>`;
      el.hidden = false;
      const done = (v) => { el.hidden = true; el.innerHTML = ''; resolve(v); };
      el.querySelector('#sheet-ok').onclick = () => {
        if (onOk) onOk(el);
        done((el.querySelector('#sheet-chat') || {}).value || cur);
      };
      el.querySelector('#sheet-no').onclick = () => done(null);
      el.onclick = (e) => { if (e.target === el) done(null); };
    });
  }
  const textPreview = (text) => `<pre class="pvtext">${esc(text)}</pre>`;

  // Пояснение по кнопке «i»: текст не висит на экране постоянно. Каждая строка отдельным абзацем,
  // «Термин: определение» показываем термином жирным и определением под ним. Текст без переносов делим по предложениям
  function infoHtml(text) {
    const lines = text.includes('\n') ? text.split('\n') : text.split(/\.\s+/);
    return lines.map((l) => l.trim().replace(/\.$/, '')).filter(Boolean).map((l) => {
      const m = l.match(/^([^:]{1,22}): (.+)$/);
      return m ? `<p><b>${esc(m[1])}</b>${esc(m[2][0].toUpperCase() + m[2].slice(1))}</p>` : `<p>${esc(l)}</p>`;
    }).join('');
  }
  function showInfo(text) {
    const el = document.getElementById('sheet');
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Пояснение">${typeof text === 'function' ? text() : `<div class="gloss">${infoHtml(text)}</div>`}<div class="btns"><button class="btn" id="sheet-ok">Понятно</button></div></div>`;
    el.hidden = false;
    const done = () => { el.hidden = true; el.innerHTML = ''; };
    el.querySelector('#sheet-ok').onclick = done;
    el.onclick = (e) => { if (e.target === el) done(); };
  }

  // Чья статистика: список с аватарками, системный выбор телефона картинки не показывает.
  // В бота заходят и те, кто с нами не играет: в списке только сыгравшие хотя бы раз, за всё время
  function openPeople() {
    const el = document.getElementById('sheet'), all = statAll(), mine = tgPlayer(S.me.id), who = S.st.who;
    const people = S.players.filter((p) => p.id === who || all.some((t) => t.places[p.id] != null)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Чья статистика"><h3>Чья статистика</h3>
      ${people.map((p) => `<button class="item whopick${p.id === who ? ' on' : ''}" data-act="stWhoPick" data-id="${esc(p.id)}">${avaHtml(p, 36)}<span class="grow">${esc(p.name)}${mine && p.id === mine.id ? ' <span class="hint">это я</span>' : ''}</span>${p.id === who ? '<span class="tick" aria-label="выбран">✓</span>' : ''}</button>`).join('')}
      <div class="btns"><button class="btn ghost" data-act="closePeople">Закрыть</button></div></div>`;
    el.hidden = false;
    el.onclick = (e) => { if (e.target === el) closePeople(); };
  }
  function closePeople() {
    const el = document.getElementById('sheet');
    el.hidden = true; el.innerHTML = ''; el.onclick = null;
  }

  /* ---------- справочники ---------- */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const player = (id) => S.players.find((p) => p.id === id);
  const name = (id) => (player(id) || { name: '?' }).name;
  // «Не играет» (галочка в «Игроках»): зашёл только посмотреть, в выбор участников не попадает
  const playing = (p) => !p.hidden;
  // «Не салокот»: не коллега и не чей-то +1. В рейтинге только с фильтром «Все игроки», остальное как у всех
  const salokot = (p) => !(p && p.guest);
  const byId = (list, id) => list.find((x) => String(x.id) === String(id));
  const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  // Даты в приложении короткие, как в гайде Сало: «1 дек», «Пн, 1 дек», время «09:30 – 11:00».
  // Подписи опросов и постов в Telegram остаются прежними (C.title)
  const MON = ['янв', 'фев', 'мар', 'апр', 'мая', 'июн', 'июл', 'авг', 'сен', 'окт', 'ноя', 'дек'];
  const WD = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const WD_IN = ['в воскресенье', 'в понедельник', 'во вторник', 'в среду', 'в четверг', 'в пятницу', 'в субботу'];
  const short = (iso) => { const d = C.parseDate(iso); return `${d.getDate()}.${d.getMonth() + 1}`; };
  const day = (iso) => { const [, m, d] = iso.split('-').map(Number); return d + ' ' + MON[m - 1]; };
  const dateLabel = (iso) => {
    const d = C.parseDate(iso), y = d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear();
    return `${WD[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}${y}`;
  };
  const evTitle = (e) => { const d = C.parseDate(e.date); return `${C.DAYS[d.getDay()]}, ${d.getDate()} ${MON[d.getMonth()]}, ${e.time.padStart(5, '0')} – ${C.endTime(e).padStart(5, '0')}`; };
  const hhmm = () => new Date().toTimeString().slice(0, 5);

  // Права: организатор всё, автор турнира свой турнир, кому автор дал право, вносит счёт и правит дату
  // Кто ещё ни разу не играл, только смотрит: сервер не даст ничего создать и поменять, кнопки тоже прячем.
  // played нет у старого сервера: тогда как раньше
  const mayWrite = () => S.me.admin || S.me.played !== false;
  const canManage = (t) => mayWrite() && (S.me.admin || t.owner === S.me.id);
  const canEdit = (t) => mayWrite() && (canManage(t) || (t.editors || []).includes(S.me.id));
  // почему нельзя: кнопка остаётся на виду и по нажатию объясняет, вместо молчащей серой
  const NEW_LATER = 'Создавать турниры и игры можно после первой игры с нами';
  const scoreWhy = (t) => (t.finished ? (canManage(t) ? 'Турнир завершён. Чтобы поменять счёт, нажми «Вернуть турнир» внизу' : 'Турнир завершён, счёт уже не меняется')
    : !mayWrite() ? 'Вносить счёт можно после первой игры с нами' : `У тебя нет прав менять счёт. Их даёт автор: ${userName(t.owner)}`);
  const tgPlayer = (tgId) => S.players.find((p) => p.tg_id === String(tgId));
  // каждый, кто открывал «Падел», записан игроком; не нашёлся только организатор, пока его не объединили с ручным игроком
  const userName = (tgId) => (tgPlayer(tgId) || { name: 'организатор' }).name;

  function avaHtml(p, size) {
    const s = `width:${size || 40}px;height:${size || 40}px`;
    if (p && p.avatar) return `<img class="ava" style="${s}" src="${esc(p.avatar)}">`;
    return `<div class="ava" style="${s};background:var(--hint2)">${esc(((p && p.name) || '?')[0].toUpperCase())}</div>`;
  }

  // Медаль как на доске Сало: металл по месту, лента одна на всех, по кругу дата и формат. Градиенты в index.html
  const METAL = { 1: ['#a97a06', '#6e4c00'], 2: ['#7d8792', '#3f4852'], 3: ['#8a4718', '#55270a'] };
  const MEDAL_FMT = { americano: 'AMERICANO', mexicano: 'MEXICANO', rotation: 'ROTATION', roundrobin: 'ROUND ROBIN', fixed: 'FIXED PAIRS', king: 'KING OF THE COURT' };
  const MON_EN = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const enDate = (iso) => `${iso.slice(8, 10)} ${MON_EN[Number(iso.slice(5, 7)) - 1]}`;
  const medalAria = (p, fmt, iso) => `${p}-е место, ${E.FORMATS[fmt].title.toLowerCase()}, ${day(iso)}`;
  const medalRing = (fmt, iso) => `${enDate(iso)} ${iso.slice(0, 4)} ★ ${MEDAL_FMT[fmt] || 'PADEL'} ★`;
  // Диск медали с доски: металл, текст по кругу, SALO. Центр 60,152, радиус 42
  function discSvg(p, ring) {
    const [o3, ink] = METAL[p], font = 'font-family="-apple-system, system-ui, sans-serif"';
    return `<circle cx="60" cy="152" r="42" fill="url(#mo${p})" stroke="${o3}" stroke-width="1.5"/><circle cx="60" cy="152" r="29.5" fill="url(#mi${p})" stroke="${o3}" stroke-width="1.2"/>
      <circle cx="60" cy="152" r="26.5" fill="none" stroke="#fff" stroke-opacity=".35" stroke-width=".8"/>
      <text font-size="8" font-weight="700" fill="${ink}" ${font}><textPath href="#mring" textLength="200" lengthAdjust="spacing">${esc(ring)}</textPath></text>
      <text x="60" y="158.8" text-anchor="middle" font-size="17" font-weight="800" letter-spacing="1.4" fill="#fff" fill-opacity=".55" ${font}>SALO</text>
      <text x="60" y="158" text-anchor="middle" font-size="17" font-weight="800" letter-spacing="1.4" fill="${ink}" ${font}>SALO</text>
      <ellipse cx="44" cy="134" rx="15" ry="7" fill="#fff" opacity=".45" transform="rotate(-35 44 134)"/><ellipse cx="40" cy="138" rx="5" ry="2.2" fill="#fff" opacity=".8" transform="rotate(-35 40 138)"/>
      <path class="gl" d="M74 128.5l1.1 4.4 4.4 1.1-4.4 1.1-1.1 4.4-1.1-4.4-4.4-1.1 4.4-1.1z" fill="#fff"/>`;
  }
  const medalBody = (p, ring) => `<use href="#mrib"/><rect x="46" y="104" width="28" height="10" rx="2.5" fill="url(#mo${p})" stroke="${METAL[p][0]}"/><rect x="55" y="113" width="10" height="5" rx="1.5" fill="${METAL[p][0]}"/>
      ${discSvg(p, ring)}<use href="#mpin" x="26"/><use href="#mpin" x="94"/>`;
  function medalSvg(p, fmt, iso) {
    return `<svg class="mbig" viewBox="0 0 120 198" role="img" aria-label="${esc(medalAria(p, fmt, iso))}">${medalBody(p, medalRing(fmt, iso))}</svg>`;
  }

  // Шапка вкладки: пробковая доска, на ней бумажка с названием и приколотая картинка
  const HEAD_BALL = `<svg viewBox="0 0 64 64" aria-hidden="true"><circle cx="32" cy="35" r="25" fill="#dbe84d" stroke="#a9b72a" stroke-width="1.5"/><path d="M13 19c10 7 10 25 0 32M51 19c-10 7-10 25 0 32" fill="none" stroke="#fff" stroke-width="3.2" stroke-linecap="round"/>
      <ellipse cx="22" cy="25" rx="7" ry="4" fill="#fff" opacity=".35" transform="rotate(-35 22 25)"/><use href="#mpin" x="32" y="-1"/></svg>`;
  const SVG_FONT = 'font-family="-apple-system, system-ui, sans-serif" font-weight="800" text-anchor="middle"';
  const HEAD_CASH = `<svg viewBox="0 0 96 60" aria-hidden="true"><rect x="2" y="8" width="92" height="48" rx="3" fill="#a5d395" stroke="#4f7f45" stroke-width="1.5"/><rect x="7" y="13" width="82" height="38" rx="2" fill="none" stroke="#5f9152" stroke-dasharray="2 2"/>
      <ellipse cx="48" cy="32" rx="13" ry="15" fill="#cfe9c3" stroke="#5f9152"/><text x="48" y="38.5" font-size="18" fill="#2f5e2a" ${SVG_FONT}>$</text>
      <text x="17" y="24" font-size="9" fill="#2f5e2a" ${SVG_FONT}>100</text><text x="79" y="48" font-size="9" fill="#2f5e2a" ${SVG_FONT}>100</text><use href="#mpin" x="48" y="1"/></svg>`;
  // листок календаря с датой ближайшей игры
  const headCal = (iso) => { const [, m, d] = iso.split('-').map(Number); return `<svg viewBox="0 0 64 70" aria-hidden="true"><rect x="6" y="10" width="52" height="56" rx="6" fill="#fff" stroke="#c9ccd2"/><path d="M6 16a6 6 0 0 1 6-6h40a6 6 0 0 1 6 6v9H6z" fill="#e0453a"/>
      <text x="32" y="22.5" font-size="10" letter-spacing="1" fill="#fff" ${SVG_FONT}>${(m === 5 ? 'май' : MON[m - 1]).toUpperCase()}</text><text x="32" y="56" font-size="26" fill="#0c131d" ${SVG_FONT}>${d}</text><use href="#mpin" x="32" y="0"/></svg>`; };
  const boardHead = (title, sub, art, svg) => `<div class="cork bhead"><div class="note"><span class="hpin"></span><h2>${esc(title)}</h2><div>${esc(sub)}</div></div><div class="art ${art}">${svg}</div></div>`;
  // та же медаль без ленты в строке таблицы
  const medalDisc = (p, ring, size, label) => `<svg class="mdisc" width="${size}" height="${size}" viewBox="17 109 86 86" role="img" aria-label="${esc(label || p + '-е место')}">${discSvg(p, ring)}</svg>`;
  // 4-е место и ниже: бумажный билетик
  function ticketSvg(p, fmt, iso) {
    const f = MEDAL_FMT[fmt] || 'PADEL', fit = f.length > 9 ? ' textLength="54" lengthAdjust="spacingAndGlyphs"' : '', font = 'font-family="-apple-system, system-ui, sans-serif"';
    return `<svg class="mtk" viewBox="0 0 72 100" role="img" aria-label="${esc(medalAria(p, fmt, iso))}">
      <path d="M8 14h56v34a5 5 0 0 0 0 10v38H8V58a5 5 0 0 0 0-10z" fill="#fbf5e6" stroke="#e3d6b8"/><line x1="13" y1="53" x2="59" y2="53" stroke="#c9b98f" stroke-width="1.2" stroke-dasharray="3 3"/>
      <text x="36" y="25.5" text-anchor="middle" font-size="7" font-weight="800" letter-spacing="1.5" fill="#9a8a62" ${font}>SALO</text>
      <text x="34" y="47" text-anchor="middle" font-size="22" font-weight="800" fill="#3d4a5c" ${font}>${p}<tspan font-size="10" dy="-9">TH</tspan></text>
      <text x="36" y="70" text-anchor="middle" font-size="9" font-weight="700" fill="#5b5136" ${font}>${enDate(iso)}</text>
      <text x="36" y="83" text-anchor="middle" font-size="7.5" font-weight="700" letter-spacing=".6" fill="#46648a"${fit} ${font}>${f}</text>
      <circle cx="36" cy="10" r="6" fill="#46648a"/><circle cx="36" cy="10" r="4.6" fill="#6f8db3"/><circle cx="34.4" cy="8.4" r="1.6" fill="#fff" opacity=".7"/></svg>`;
  }

  // Медаль надета на аватарку: ленты идут по ней сверху вниз, диск с доски висит внизу и заходит на аватарку
  // Авиаслав по рисунку Кости (символы avs-* в index.html). Лента выходит из-под головы широко, как с массивной шеи, медаль маленькая между грудными. Фигура полупрозрачная одним слоем, медаль и аватарка нет: на них фокус
  function figMedal(id, p, ring) {
    return `<span class="fig"><svg viewBox="0 0 900 1320" aria-hidden="true"><g opacity=".67"><use href="#avs-body"/><use href="#avs-rib"/><use href="#avs-head"/></g>
      <g transform="translate(450 735) scale(1.6) translate(-60 -152)"><rect x="46" y="104" width="28" height="10" rx="2.5" fill="url(#mo${p})" stroke="${METAL[p][0]}"/>${discSvg(p, ring || 'PADEL ★ SALO ★ PADEL ★')}</g></svg>${avaHtml(player(id), 26)}</span>`;
  }




  const imgCache = {};
  function loadImg(src) {
    if (!src) return Promise.resolve(null);
    if (!imgCache[src]) {
      imgCache[src] = new Promise((ok) => {
        const i = new Image();
        i.onload = () => ok(i);
        i.onerror = () => ok(null);
        i.src = src;
      });
    }
    return imgCache[src];
  }

  /* ---------- игры ---------- */

  const going = (ev) => C.going(S.votes, ev.id);

  function nextGameDate() {
    const last = S.events.map((e) => e.date).sort().pop();
    const d = C.parseDate(last && last >= todayIso() ? last : todayIso());
    do d.setDate(d.getDate() + 1); while (d.getDay() !== 2 && d.getDay() !== 5);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  // Анонсы организатора таблицей: день, время, сколько записано, опрос в чате или ещё нет. Нажатие открывает анонс
  function gamesView() {
    const list = S.events.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    return `<div class="card"><div class="row"><h3 class="grow">Анонсы</h3><button class="btn small" data-act="newGame">+ Анонс</button></div>
      ${list.length ? `<div class="st"><div class="tt aev"><span class="h l">День</span><span class="h l">Когда</span><span class="h">Записано</span><span class="h">Опрос</span><span class="h"></span>
        ${list.map((ev) => {
          const n = going(ev).length, [need] = C.capacity(ev), d = C.parseDate(ev.date);
          return `<button class="trow" data-act="openGame" data-id="${esc(ev.id)}"><span><b>${WD[d.getDay()]}, ${day(ev.date)}</b></span><span>${esc(C.title(ev).split(', ')[1] || ev.time)}</span><span class="r">${n}/${need}</span>
            <span class="r"><span class="pchip${ev.poll_id ? ' on' : ''}">${ev.poll_id ? 'в чате' : 'нет'}</span></span>${goCell}</button>`;
        }).join('')}</div></div>` : '<div class="hint">Анонсов пока нет</div>'}</div>`;
  }

  // Чаты таблицей: как зовут в Telegram, своё название для выбора, отвязать. Как привязать, в «i»
  function chatsHtml() {
    return `<div class="card"><div class="row"><h3 class="grow">Чаты</h3>${info('chats')}</div>
      ${S.chats.length ? `<div class="st"><div class="tt achats"><span class="h l">Чат</span><span class="h l">Название</span><span class="h"></span>
        ${S.chats.map((c) => `<div class="trow"><span class="tn"><b>${esc(c.title)}</b>${c.main || (c.places || []).length > 1 ? `<small>${[c.main ? 'основной' : '', (c.places || []).length > 1 ? 'темы: ' + esc(c.places.map((t) => t.name).join(', ')) : ''].filter(Boolean).join(', ')}</small>` : ''}</span>
          <span><input data-chat-label="${esc(c.id)}" value="${esc(c.label)}" placeholder="Тестовый, Прод"></span><span class="r"><button class="icon" data-act="forgetChat" data-id="${esc(c.id)}" aria-label="Отвязать ${esc(c.title)}">✕</button></span></div>`).join('')}</div></div>` : '<div class="hint">Чат не привязан</div>'}</div>`;
  }

  /* ---------- вкладка «Анонсы»: ближайшие игры для всех ---------- */

  // Голос каждого по последнему ответу в опросе: номера вариантов. Ручная запись в приложении вариантов не знает
  function pollPicks(ev) {
    const last = {};
    S.votes.filter((v) => v.event_id === ev.id).sort((a, b) => a.seq - b.seq).forEach((v) => (last[v.player_id] = v));
    const out = {};
    Object.entries(last).forEach(([p, v]) => { try { out[p] = v.picked ? JSON.parse(v.picked) : []; } catch (e) { out[p] = []; } });
    return out;
  }
  // Ссылка на опрос в супергруппе: t.me/c/<чат без -100>/<сообщение>. В обычной группе ссылок на сообщения нет
  const pollUrl = (ev) => (ev.poll_msg && /^-100\d+$/.test(String(ev.chat)) ? `https://t.me/c/${String(ev.chat).slice(4)}/${ev.poll_msg}` : '');
  // Места в анонсе как на карточке «Кто идёт»: аватарка записавшегося, свободное место пунктиром, запас отдельно
  const seats = (ids, need) => `<span class="rkg">${Array.from({ length: need }, (_, i) => (ids[i] ? avaHtml(player(ids[i]), 28) : '<span class="free"></span>')).join('')}</span>${ids.length > need ? `<span class="rkg">${ids.slice(need).map((id) => avaHtml(player(id), 28)).join('')}</span>` : ''}`;

  function annView() {
    const today = todayIso(), list = S.events.filter((e) => e.date >= today).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
    const next = list[0], dd = next ? Math.round((C.parseDate(next.date) - C.parseDate(today)) / 864e5) : 0;
    const when = !next ? '' : dd === 0 ? 'сегодня' : dd === 1 ? 'завтра' : dd < 7 ? WD_IN[C.parseDate(next.date).getDay()] : day(next.date);
    const head = boardHead('Анонсы', next ? `${cnt(list.length, 'игра', 'игры', 'игр')} впереди, ближайшая ${when}` : 'Ближайших игр пока нет', 'cal', headCal(next ? next.date : today));
    const me = tgPlayer(S.me.id), myId = me && me.id;
    // прошедшие: свёрнуты под актуальными, новые сверху; где был, шапка серая, как синяя у «Иду»
    const past = S.events.filter((e) => e.date < today).sort((a, b) => (a.date + a.time < b.date + b.time ? 1 : -1));
    const pastCard = (ev) => {
      const ids = going(ev), was = !!myId && ids.includes(myId), d = C.parseDate(ev.date), time = C.title(ev).split(', ')[1] || ev.time;
      const linked = S.tournaments.filter((t) => t.event === ev.id), ts = linked.length ? linked : S.tournaments.filter((t) => t.date === ev.date);
      const title = ts.map((t) => numbered(t, t.name || E.FORMATS[t.format].title)).join(', ');
      return `<div class="card ann past${was ? ' go' : ''}"><div class="ah"><div class="row"><div class="dt"><span>${WD[d.getDay()]}</span><b>${d.getDate()}</b></div>
        <div class="grow"><b>${esc(title || day(ev.date) + ', ' + time)}</b><div class="sub">${title ? esc(day(ev.date) + ', ' + time) + ', ' : esc(ev.length) + ', '}${cnt(ids.length, 'игрок', 'игрока', 'игроков')}</div></div>
        ${was ? '<span class="tag">Был</span>' : ''}</div>${ids.length ? `<div class="rks"><span class="rkg">${ids.map((id) => avaHtml(player(id), 28)).join('')}</span></div>` : ''}</div></div>`;
    };
    // shortcut: показываем 20 последних, если станет мало, добавить «Показать ещё»
    const pastHtml = past.length ? `<button class="card pasthd" data-act="annPast" aria-expanded="${!!S.annPast}"><span class="grow">Прошедшие</span><span class="hint">${past.length}</span>${openIc}</button>${S.annPast ? past.slice(0, 20).map(pastCard).join('') : ''}` : '';
    if (!list.length) return head + '<div class="card hint">Анонс появится здесь, когда организатор его опубликует</div>' + pastHtml;
    return head + list.map((ev) => {
      const ids = going(ev), n = ids.length, [need, hi] = C.capacity(ev), [flag] = C.status(n, need, hi), picks = pollPicks(ev), on = ev.on_card || [0];
      const mine = !!myId && ids.includes(myId), d = C.parseDate(ev.date), url = pollUrl(ev);
      const opts = (ev.options || []).map((text, i) => ({ i, text: text.replace(/^Иду[.,:]?\s*/i, '') || text, who: Object.keys(picks).filter((p) => picks[p].includes(i)), go: on.includes(i) }));
      const top = Math.max(1, ...opts.map((o) => o.who.length));
      const poll = opts.length && ev.poll_id ? `<div class="poll">${opts.map((o) => {
        const key = ev.id + '|' + o.i, open = S.annOpen === key, me1 = myId && o.who.includes(myId);
        return `<button class="opt${o.go ? '' : ' no'}${me1 ? ' me' : ''}${open ? ' on' : ''}" data-act="annOpt" data-id="${esc(key)}" aria-expanded="${open}"${o.who.length ? '' : ' disabled'}><span class="ot">${esc(o.text[0].toUpperCase() + o.text.slice(1))}</span><span class="bar"><i style="width:${Math.round((o.who.length / top) * 100)}%"></i></span><b>${o.who.length}</b>${o.who.length ? openIc : '<span></span>'}</button>
          ${open ? `<div class="whos">${o.who.map((p) => `<span class="chip">${avaHtml(player(p), 24)}${esc(name(p))}</span>`).join('')}</div>` : ''}`;
      }).join('')}</div>` : '';
      return `<div class="card ann${mine ? ' go' : ''}">
        <div class="ah"><div class="row"><div class="dt"><span>${WD[d.getDay()]}</span><b>${d.getDate()}</b></div>
          <div class="grow"><b>${esc(C.DAYS[d.getDay()])}, ${esc(C.title(ev).split(', ')[1] || ev.time)}</b><div class="sub">${esc(ev.length)}, ${esc(flag.toLowerCase())}</div></div>
          ${mine ? '<span class="tag">Иду</span>' : ''}</div>
          <div class="rks" role="img" aria-label="Записано ${n} из ${need}">${seats(ids, need)}</div></div>
        ${poll || url ? `<div class="ab">${poll}${url ? `<button class="btn ghost wide vote" data-act="openPoll" data-id="${esc(ev.id)}">Голосовать в чате</button>` : ''}</div>` : ''}</div>`;
    }).join('') + pastHtml;
  }

  // «Завтра играем в 9:30»: день словом относительно сегодня, дальше датой
  function remindText(ev) {
    const d = C.parseDate(ev.date), now = new Date(), days = Math.round((d - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5);
    const when = ['Сегодня', 'Завтра', 'Послезавтра'][days] || `${d.getDate()}.${d.getMonth() + 1}`;
    return `Привет, ребят! ${when} играем в ${ev.time.replace(/^0/, '')}\nЕсли вы поменяли планы, дайте знать, пожалуйста`;
  }

  function gameView(ev) {
    const ids = going(ev), [need, hi] = C.capacity(ev), n = ids.length;
    const others = S.players.filter((p) => playing(p) && !ids.includes(p.id));
    const onCard = ev.on_card || [0], locked = !!ev.poll_id, picks = onCard.length > 1 ? pickedOption(ev) : {}, sent = (ev.remind_msgs || []).filter((m) => !m.fwd);
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="games">‹ Анонсы</button><div class="grow"></div>
        <button class="btn danger" data-act="deleteGame">Удалить</button></div>
        <h2 style="margin-top:12px">${esc(evTitle(ev))}</h2>
        <div class="grid2">
          <div><label>Дата</label><input type="date" id="f-date" value="${esc(ev.date)}"></div>
          <div><label>Начало</label><input type="time" id="f-time" value="${esc(ev.time)}"></div>
          <div><label>Длительность</label><select id="f-length">${Object.keys(C.LENGTHS).map((l) => `<option${l === ev.length ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
          <div><label>Кортов</label><select id="f-courts">${[1, 2, 3].map((c) => `<option${c === ev.courts ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
        </div>
        <label class="row"><input type="checkbox" id="f-third"${ev.third ? ' checked' : ''}> <span>Есть опция взять ещё корт, если наберётся полная четвёрка</span></label>
        ${chatPickHtml(ev)}
        <label>Вопрос опроса</label><input id="f-question" data-auto="${esc(C.title(ev))}" value="${esc(ev.question || C.title(ev))}">
        <div class="row" style="margin-top:12px"><label class="grow" style="margin:0">Варианты ответа</label>${info('options')}</div>
        ${(ev.options || []).map((o, i) => `<div class="row opt"><input class="grow" data-opt value="${esc(o)}" aria-label="Вариант ${i + 1}"${locked ? ' readonly' : ''}>
          <label class="row oc"><input type="checkbox" data-oncard${onCard.includes(i) ? ' checked' : ''}><span>на карточку</span></label>
          ${locked ? '' : `<button class="btn danger" data-act="optDel" data-id="${i}" aria-label="Убрать вариант">✕</button>`}</div>`).join('')}
        ${locked ? '<div class="hint" style="margin-top:6px">Тексты уже в опросе и не меняются, галочки можно</div>' : '<div class="btns"><button class="btn ghost" data-act="optAdd">+ вариант</button></div>'}
        <div class="btns"><button class="btn ghost" data-act="saveGame">Сохранить</button>
          ${ev.poll_id ? '<span class="hint" style="align-self:center">Опрос опубликован</span>' : `<button class="btn" data-act="publishPoll"${S.chat ? '' : ' disabled'}>Опубликовать опрос</button>`}</div>
        ${ev.poll_msg ? '<div class="btns"><button class="btn danger" data-act="unpostPoll">Удалить опрос из чата</button></div>' : ''}
      </div>
      <div class="card"><div class="row"><h3 class="grow">Кто идёт: ${n}</h3>${ev.poll_id ? '<button class="btn ghost" data-act="refresh">Подтянуть из опроса</button>' : ''}</div>
        ${ids.map((id, i) => `<div class="item"><div class="num">${i + 1}</div>${avaHtml(player(id))}
          <div class="grow">${esc(name(id))}${picks[id] ? ` <span class="tag pick">${esc(picks[id])}</span>` : ''}${C.isRes(i, n, need, hi) && i < hi ? ' <span class="tag">запас</span>' : ''}</div>
          <button class="btn danger" data-act="unvote" data-id="${esc(id)}">✕</button></div>`).join('') || '<div class="hint">Пока никого. Голоса из опроса появятся здесь сами</div>'}
        <div class="row" style="margin-top:10px"><select id="f-add" class="grow"><option value="">Добавить вручную…</option>
          ${others.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
          <button class="btn ghost" data-act="vote">Добавить</button></div>
        <div class="btns"><button class="btn ghost" data-act="remind"${n && S.chat ? '' : ' disabled'}>Напомнить в чат</button>
          ${sent.length ? `<span class="hint" style="align-self:center">Отправлено ${esc(new Date(sent[sent.length - 1].at).toLocaleString('ru', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' }))}${sent.length > 1 ? ', всего ' + sent.length : ''}</span>` : ''}</div>
        ${sent.length ? `<div class="btns"><button class="btn danger" data-act="unpostRemind">Удалить ${sent.length > 1 ? 'напоминания' : 'напоминание'} из чата</button></div>` : ''}
      </div>
      ${linksHtml(ev)}
      <div class="card"><h3>Карточки</h3>
        <label>Цвет</label><div class="swatches">
          <button class="swatch auto${ev.color ? '' : ' on'}" data-act="pickColor" data-id="">Авто</button>
          ${C.PALETTE.map(([c, title]) => `<button class="swatch${ev.color === c ? ' on' : ''}" style="background:${c}" data-act="pickColor" data-id="${c}" aria-label="${title}" title="${title}"></button>`).join('')}</div>
        <div class="hint" style="margin-top:4px">${ev.color ? 'Цвет выбран вручную' : 'Авто: вторник фиолетовый или синий, пятница зелёная или рыжая, через неделю меняются'}. Сохраняется кнопкой «Сохранить» или при отправке</div>
        <div class="previews"><img id="pv1" alt=""><img id="pv2" alt=""></div>
        <label>Текст под карточками</label><textarea id="f-caption" data-auto="${esc(C.title(ev))}">${esc(ev.caption || ev.question || C.title(ev))}</textarea>
        <div class="btns"><button class="btn" data-act="sendCards"${S.chat ? '' : ' disabled'}>${ev.card_msgs && ev.card_msgs.length ? 'Отправить заново' : 'Отправить в чат'}</button>
          ${ev.card_msgs && ev.card_msgs.length ? '<button class="btn ghost" data-act="editCards">Обновить отправленные</button>' : ''}</div>
        ${ev.card_msgs && ev.card_msgs.length ? '<div class="btns"><button class="btn danger" data-act="unpostCards">Удалить анонс из чата</button></div>' : ''}
      </div>`;
  }

  // Куда отправлять анонс. После публикации опроса не меняется: опрос и карточки уже в том чате
  function chatPickHtml(ev) {
    if (!S.chats.length) return '';
    const cur = ev.chat || (S.chats.find((c) => c.main) || S.chats[0]).id, title = chatName(S.chats.find((c) => c.id === String(cur))) || 'отвязанный чат';
    if (ev.poll_id) return `<label>Куда отправлять</label><div class="hint">${esc(title)}: опрос уже там, чат не меняется</div>`;
    return `<label>Куда отправлять</label><select id="f-chat">${S.chats.map((c) => `<option value="${esc(c.id)}"${c.id === String(cur) ? ' selected' : ''}>${esc(chatName(c))}${c.main ? ', основной' : ''}</option>`).join('')}</select>`;
  }

  // Турниры и игры этого анонса: по их составу считаются часы. Ближайшие по дате к анонсу в списке выше
  function linksHtml(ev) {
    const mine = S.tournaments.filter((t) => t.event === ev.id), gap = (t) => Math.abs(Date.parse(t.date) - Date.parse(ev.date));
    const rest = S.tournaments.filter((t) => t.event !== ev.id).sort((a, b) => gap(a) - gap(b)).slice(0, 30);
    const other = (t) => (t.event && byId(S.events, t.event) ? `, сейчас у анонса ${day(byId(S.events, t.event).date)}` : '');
    return `<div class="card"><div class="row"><h3 class="grow">Турниры и игры</h3>${info('links')}</div>
      ${mine.map((t) => `<div class="item"><div class="grow">${esc(tourTitle(t))}<div class="hint">${isGame(t) ? 'Игра' : 'Турнир'}, ${cnt(t.players.length, 'игрок', 'игрока', 'игроков')}</div></div>
        <button class="btn danger" data-act="unlinkTour" data-id="${esc(t.id)}" aria-label="Отвязать">✕</button></div>`).join('') || '<div class="hint">Ничего не привязано: часы по этому анонсу никому не идут</div>'}
      ${rest.length ? `<div class="row" style="margin-top:10px"><select id="f-link" class="grow"><option value="">Привязать турнир или игру…</option>
        ${rest.map((t) => `<option value="${esc(t.id)}">${esc(tourTitle(t))}, ${isGame(t) ? 'игра' : 'турнир'}${esc(other(t))}</option>`).join('')}</select>
        <button class="btn ghost" data-act="linkTour">Привязать</button></div>` : ''}
    </div>`;
  }

  // Привязать или отвязать: на странице сразу, сервер пишет фоном
  function linkTo(id, event) {
    const t = byId(S.tournaments, id), was = t.event || '';
    t.event = event;
    render();
    api('linkTour', { id, event }).catch((e) => {
      t.event = was;
      render();
      toast('Не сохранилось. ' + (e.message || e), true);
    });
  }

  function readGame(ev) {
    const v = (id) => document.getElementById(id);
    return Object.assign({}, ev, {
      chat: v('f-chat') ? v('f-chat').value : ev.chat,
      date: v('f-date').value, time: v('f-time').value, length: v('f-length').value,
      courts: Number(v('f-courts').value), third: v('f-third').checked,
      question: v('f-question').value.trim(), caption: v('f-caption').value.trim(),
    }, readOptions(ev));
  }

  // Варианты и галочки «на карточку» по строкам. Пустые строки выкидываем, пока опрос не опубликован: номера галочек считаем после этого
  function readOptions(ev) {
    const list = [...document.querySelectorAll('.opt')].map((r) => [r.querySelector('[data-opt]').value.trim(), r.querySelector('[data-oncard]').checked]);
    if (!list.length) return {};
    const kept = ev.poll_id ? list : list.filter(([t]) => t);
    return { options: kept.map(([t]) => t), on_card: kept.map(([, on], i) => (on ? i : -1)).filter((i) => i >= 0) };
  }

  // Какие варианты с галочкой «на карточку» выбрал каждый в опросе, по последнему голосу.
  // Общие слова в начале отмеченных вариантов не повторяем: «Вторник 2 часа» и «Вторник 1,5 часа» дают «2 часа» и «1,5 часа»
  function pickedOption(ev) {
    const out = {}, on = ev.on_card || [0], words = (i) => ((ev.options || [])[i] || '').split(' ');
    let cut = 0;
    while (on.every((i) => words(i).length > cut + 1 && words(i)[cut] === words(on[0])[cut])) cut++;
    S.votes.filter((v) => v.event_id === ev.id && v.picked).sort((a, b) => a.seq - b.seq).forEach((v) => {
      out[v.player_id] = on.filter((k) => JSON.parse(v.picked).includes(k)).map((i) => words(i).slice(cut).join(' ')).join(', ');
    });
    return out;
  }

  // Шрифт Inter (850 КБ) нужен только карточкам анонсов: вход его не ждёт, организатору качаем фоном после данных
  let fontP = null;
  const loadFont = () => fontP || (fontP = C.fontReady('fonts/Inter.ttf').catch(() => toast('Шрифт не загрузился, карточки будут другим шрифтом', true)));

  async function cardImages(ev) {
    await loadFont();
    const players = await Promise.all(going(ev).map(async (id) => ({ name: name(id), img: await loadImg((player(id) || {}).avatar) })));
    const e = Object.assign({}, ev, { players });
    return [C.drawMain(e).toDataURL('image/png'), C.drawList(e).toDataURL('image/png')];
  }

  async function drawPreviews(ev) {
    const [a, b] = await cardImages(ev);
    const p1 = document.getElementById('pv1'), p2 = document.getElementById('pv2');
    if (p1 && S.view && S.view.id === ev.id) {
      p1.src = a;
      p2.src = b;
    }
  }

  // Варианты нового опроса: все «Иду» идут на карточку, «Не иду» нет
  const defaultOptions = () => ({ options: ['Иду. Американо', 'Иду. Мексиканка', 'Иду. Фиксированные пары', 'Иду. Просто играем', 'Не иду'], on_card: [0, 1, 2, 3] });

  // fresh: перед отправкой карточек сервер заодно отдаёт свежие голоса и голосующих этого анонса
  async function saveGame(ev, fresh) {
    const next = readGame(ev);
    if (!next.options.length) Object.assign(next, defaultOptions());
    const r = await api('saveEvent', { event: next, fresh });
    Object.assign(ev, r.event);
    // голоса приходят и когда поменяли галочки «на карточку»: сервер их пересчитал
    if (r.votes) S.votes = r.votes;
    if (fresh) {
      r.players.forEach((p) => (player(p.id) ? Object.assign(player(p.id), p) : S.players.push(p)));
    }
    return ev;
  }

  // Добавить или убрать вручную: в списке сразу, сервер пишет фоном (запрос идёт несколько секунд).
  // seq из часов больше любого серверного, поэтому новый голос встаёт в конец очереди, как и на сервере
  let pendingVotes = [];
  function voteNow(pid, on) {
    const ev = S.view.ev, v = { event_id: ev.id, seq: Date.now(), player_id: pid, going: on, source: 'manual', at: new Date().toISOString() };
    pendingVotes.push(v);
    S.votes = S.votes.concat(v);
    render();
    const settle = (next) => {
      pendingVotes = pendingVotes.filter((x) => x !== v);
      const was = going(ev).join();
      S.votes = next();
      if (S.view && S.view.type === 'game' && S.view.id === ev.id && going(ev).join() !== was) render();
    };
    api('vote', { eventId: ev.id, playerId: pid, going: on })
      .then((r) => settle(() => r.votes.concat(pendingVotes)))
      .catch((e) => {
        settle(() => S.votes.filter((x) => x !== v));
        toast(`${name(pid)}: не сохранилось. ${e.message || e}`, true);
      });
  }

  /* ---------- турниры ---------- */

  const cnt = (n, one, few, many) => `${n} ${E.plural(n, one, few, many)}`;

  const evMinutes = (ev) => Math.round(E.hoursIn(ev.length) * 60);

  function newDraft() {
    const ev = S.events.filter((e) => e.date >= todayIso()).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || S.events[0];
    return {
      name: '', format: pollWinner(pollVotes(ev)) || 'americano', courts: ev ? ev.courts : 2, scoring: { type: 'total', target: 16, deuce: 'golden' }, double: false, roundsPlanned: null,
      players: ev ? going(ev) : [], date: ev ? ev.date : todayIso(), fromEvent: ev ? ev.id : '', minutes: ev ? evMinutes(ev) : 90, editors: [],
    };
  }

  /* ---------- новая игра: без формата турнира, матчи по ходу ---------- */

  const isGame = E.isGame;
  const TOUR_FMTS = Object.keys(E.FORMATS).filter((k) => !isGame({ format: k }));
  const FMT_TONE = { americano: 'blue', mexicano: 'orange', rotation: 'green', roundrobin: 'pink', king: 'purple', fixed: 'red' };
  const SC_SHORT = { total: 'Очки на матч', first: 'Очки до', games: 'Геймы на матч', bestof: 'Сет до' };
  const SC_N = { total: 'Сколько очков в матче', first: 'До скольких очков', games: 'Сколько геймов в матче', bestof: 'До скольких геймов' };
  // Голоса за формат в опросе анонса: вариант «Иду. Мексиканка» узнаём по началу названия формата
  function pollVotes(ev) {
    const picks = ev ? pollPicks(ev) : {}, out = {};
    ((ev && ev.options) || []).forEach((text, i) => {
      const low = text.toLowerCase(), k = TOUR_FMTS.find((f) => low.includes(E.FORMATS[f].title.toLowerCase().slice(0, 6)));
      if (k) out[k] = (out[k] || 0) + Object.values(picks).filter((p) => p.includes(i)).length;
    });
    return out;
  }
  // Победитель опроса, при ничьей первый по алфавиту
  const pollWinner = (votes) => Object.keys(votes).filter((k) => votes[k] > 0).sort((a, b) => votes[b] - votes[a] || E.FORMATS[a].title.localeCompare(E.FORMATS[b].title, 'ru'))[0];

  function newGameDraft() {
    const d = newDraft();
    return { name: '', date: d.date, fromEvent: d.fromEvent, courts: 1, players: d.players, scoring: { type: 'bestof', target: 6, deuce: 'golden' }, mode: 'fixed', pairs: [], count: 0, seed: Math.floor(Math.random() * 1e9) };
  }

  // Матчи игры, которые создаются сразу. d.count не выбрано: постоянные пары на полный круг, меняющиеся на один-два круга отдыха.
  // Постоянные пары идут по очереди, как «+ Матч». Меняются: как в американо, напарники почти не повторяются, отдыхают по очереди
  function gamePlan(d) {
    if (d.mode === 'fixed') {
      if (d.pairs.length < 2) return null;
      const g = { format: 'game', mode: 'fixed', players: d.pairs.flat(), pairs: d.pairs, courts: d.courts, rounds: [] };
      const k = (p) => p.slice().sort().join('|'), need = d.pairs.length * (d.pairs.length - 1) / 2, met = new Set();
      let circle = 0;
      while ((!circle || g.rounds.length < (d.count || 0)) && g.rounds.length < 30) {
        E.nextRound(g);
        g.rounds[g.rounds.length - 1].matches.forEach((m) => met.add([k(m.a), k(m.b)].sort().join('>')));
        if (!circle && met.size >= need) circle = g.rounds.length;
      }
      return { rounds: g.rounds.slice(0, d.count || circle || g.rounds.length), circle };
    }
    const N = d.players.length;
    if (N < 4) return null;
    const { cycle } = E.restPlan(N, Math.min(d.courts, Math.floor(N / 4)), 1);
    const a = { format: 'americano', players: d.players.slice(), courts: d.courts, roundsPlanned: d.count || Math.min(20, cycle * Math.ceil(4 / cycle)), scoring: d.scoring, rounds: [] };
    return { rounds: E.generate(a, d.seed).rounds, circle: 0 };
  }

  function gamePreviewHtml(d) {
    const plan = gamePlan(d);
    if (!plan) return '';
    const fixed = d.mode === 'fixed', rounds = plan.rounds, n = rounds.length, M = rounds[0].matches.length;
    const side = (p) => `<span class="pp"><span class="two">${p.map((id) => avaHtml(player(id), 22)).join('')}</span><span>${esc(p.map(name).join(' и '))}</span></span>`;
    const restOf = (r) => (fixed ? d.pairs.filter((p) => p.every((id) => r.rest.includes(id))) : r.rest.map((id) => [id])).map(side).join('');
    const rests = rounds.some((r) => r.rest.length);
    const about = fixed ? (plan.circle ? `Полный круг, каждая пара с каждой: ${cnt(plan.circle, 'матч', 'матча', 'матчей')}${M > 1 ? `, на ${M} кортах сразу` : ''}. ` : '')
      : 'Напарники меняются, как в американо: повторов как можно меньше, отдыхают по очереди. ';
    return `<label>Сколько матчей создать сразу</label><select id="g-count">${Array.from({ length: Math.max(20, n) }, (_, i) => i + 1).map((i) => `<option${i === n ? ' selected' : ''}>${i}</option>`).join('')}</select>
      <div class="hint" style="margin-top:6px">${about}Потом можно добавить «+ Матч» и поменять состав любого матча</div>
      <div class="row" style="margin-top:14px"><label class="grow" style="margin:0">Так пойдут матчи</label>${fixed ? '' : '<button class="btn ghost small" data-act="gReseed">Перемешать</button>'}</div>
      <div class="plan${rests ? '' : ' norest'}"><span class="h">№</span><span class="h">Кто с кем</span>${rests ? '<span class="h">Отдыхают</span>' : ''}
        ${rounds.map((r, i) => `<span class="c n">${i + 1}</span><div class="c">${r.matches.map((m) => `<div class="ct">${side(m.a)}<span class="vs">против</span>${side(m.b)}</div>`).join('')}</div>${rests ? `<div class="c">${restOf(r)}</div>` : ''}`).join('')}</div>`;
  }

  function newGameView() {
    const d = S.gdraft, inPairs = d.pairs.flat(), single = d.players.filter((x) => !inPairs.includes(x)), others = S.players.filter((p) => playing(p) && !d.players.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const evs = S.events.slice().sort((a, b) => (a.date < b.date ? 1 : -1)).slice(0, 10);
    const ok = d.mode === 'fixed' ? d.pairs.length >= 2 : d.players.length >= 4;
    const chip = (id, act, sel) => `<button class="chip${sel ? ' sel' : ''}" data-act="${act}" data-id="${esc(id)}"${act === 'gOff' ? ` aria-label="Убрать ${esc(name(id))}"` : ''}>${avaHtml(player(id), 26)}${esc(name(id))}${act === 'gOff' ? '<span class="x" aria-hidden="true">✕</span>' : ''}</button>`;
    return `<div class="card"><button class="btn ghost" data-act="tab" data-id="tours">‹ Игры</button>
        <h2 style="margin-top:10px">Новая игра</h2><div class="hint">Без формата турнира: просто играем, матчи добавляются по ходу</div>
        <label>Название, если хочется</label><input id="g-name" value="${esc(d.name)}" placeholder="Например, Утро вторника">
        <div class="grid2"><div><label>Дата</label><input type="date" id="g-date" value="${esc(d.date)}"></div>
          <div><label>Кортов</label><select id="g-courts">${[1, 2, 3, 4].map((n) => `<option${d.courts === n ? ' selected' : ''}>${n}</option>`).join('')}</select></div></div>
        ${evs.length ? `<label>Кто играет: из анонса</label><select id="g-event"><option value="">Выбрать анонс…</option>${evs.map((e) => `<option value="${esc(e.id)}"${e.id === d.fromEvent ? ' selected' : ''}>${esc(evTitle(e))}</option>`).join('')}</select>` : '<label>Кто играет</label>'}
        <div class="chips" style="margin-top:8px">${d.players.map((id) => chip(id, 'gOff', false)).join('') || '<span class="hint">Пока никого</span>'}</div>
        ${others.length ? `<select id="g-add" style="margin-top:8px"><option value="">Добавить игрока…</option>${others.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>` : ''}
        <label>Счёт</label><div class="grid2" style="grid-template-columns:minmax(0,1fr) 90px"><select id="g-stype">${Object.entries(E.SCORING).map(([k, x]) => `<option value="${k}"${k === d.scoring.type ? ' selected' : ''}>${x.title}</option>`).join('')}</select>
          <input type="number" id="g-target" inputmode="numeric" min="1" max="99" value="${d.scoring.target}" aria-label="N"></div>
        ${E.SCORING[d.scoring.type].unit === 'games' ? `<label>При 40:40</label><select id="g-deuce">${Object.entries(E.DEUCE).map(([k, x]) => `<option value="${k}"${k === d.scoring.deuce ? ' selected' : ''}>${x.title}</option>`).join('')}</select>` : ''}
        <div class="hint" style="margin-top:6px">Сейчас: ${esc(E.SCORING[d.scoring.type].text(d.scoring.target))}</div>
        <label>Пары</label>
        <div class="seg"><button class="${d.mode === 'fixed' ? 'on' : ''}" data-act="gMode" data-id="fixed">Постоянные</button><button class="${d.mode === 'free' ? 'on' : ''}" data-act="gMode" data-id="free">Меняются</button></div>
        ${d.mode === 'fixed' ? `<div class="hint" style="margin:10px 0 8px">Нажми двоих, они станут парой. Порядок пар это порядок игры: 1 против 2, потом заходит отдыхавшая</div>
          <div class="pairs">${d.pairs.map((p, i) => `<div class="pair"><b>${i + 1}</b><span class="grow row" style="gap:6px;flex-wrap:wrap">${avaHtml(player(p[0]), 26)}${esc(name(p[0]))} и ${avaHtml(player(p[1]), 26)}${esc(name(p[1]))}</span>
            ${i ? `<button class="btn ghost small" data-act="gUp" data-id="${i}" aria-label="Выше">↑</button>` : ''}<button class="btn ghost small" data-act="gUnpair" data-id="${i}" aria-label="Разбить пару">✕</button></div>`).join('')}</div>
          ${single.length ? `<div class="chips" style="margin-top:8px">${single.map((id) => chip(id, 'gPick', S.gpick === id)).join('')}</div>` : ''}
          ${single.length && d.pairs.length ? `<div class="hint" style="color:var(--warn);margin-top:6px">Без пары в игру не попадут: ${esc(single.map(name).join(', '))}. Составь им пару или убери</div>` : ''}
          ${gamePreviewHtml(d)}`
        : `<div class="hint" style="margin-top:10px">Новый матч по «+ Матч» повторяет прошлый, состав любого матча меняется кнопкой «Состав»</div>${gamePreviewHtml(d)}`}
        <div class="btns"><button class="btn wide" data-act="createGame"${ok ? '' : ' disabled'}>Начать игру</button></div></div>`;
  }

  // «Первое место по очкам / по выигранным матчам». Сет у нас это матч, поэтому при «сет до N» вторая строка «по выигранным сетам»
  const rankKeys = (t) => (E.LEVEL_FORMATS[t.format] ? ['level', 'points', 'wins'] : ['points', 'wins']);
  const rankOptions = (t) => rankKeys(t).map((k) => {
    const x = E.rankText(Object.assign({}, t, { rankBy: k }));
    return `<option value="${k}"${k === E.rankOf(t) ? ' selected' : ''}>${x[0].toUpperCase() + x.slice(1)}</option>`;
  }).join('');

  // Номера кортов, которые забронировали: «3, 4» значит корт 1 турнира это корт 3 клуба
  const nosOf = (x) => (String(x).match(/\d+/g) || []).map(Number).filter((n) => n > 0 && n < 100).slice(0, 8);

  // Рейтинг для пар: как во вкладке «Рейтинг». Новичка движок считает средним, здесь так же, со знаком ≈
  function pairLevels() {
    const R = ratingAll().R, xs = Object.values(R), avg = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
    return (id) => ({ v: E.levelOf(id in R ? R[id] : avg), guess: !(id in R) });
  }
  // Сильный со слабым: соседние в списке и есть пары, 1 и N, 2 и N−1
  function pairByRating(ids) {
    const lv = pairLevels(), s = ids.slice().sort((a, b) => lv(b).v - lv(a).v), out = [];
    while (s.length > 1) out.push(s.shift(), s.pop());
    return out.concat(s);
  }
  function pairsHtml(t) {
    const lv = pairLevels(), avg = (team) => team.reduce((x, id) => x + lv(id).v, 0) / team.length, avgs = t.teams.map(avg);
    const lo = Math.min(...avgs), hi = Math.max(...avgs);
    return `<div class="card pairs"><div class="row"><h3 class="grow">Пары</h3>${info('pairs')}</div>
      ${t.teams.map((team, i) => `<div class="item"><div class="num">${i + 1}</div><div class="row wrap grow">${team.map((id) => `<button class="pick${S.swap === id ? ' sel' : ''}" data-act="swapPick" data-id="${esc(id)}" aria-pressed="${S.swap === id}">${avaHtml(player(id), 24)}<span><b>${esc(name(id))}</b> <span class="hint">${lv(id).guess ? '≈' : ''}${n2(lv(id).v)}</span></span></button>`).join('')}</div><b class="pavg">${n2(avgs[i])}</b></div>`).join('')}
      ${avgs.length > 1 ? `<div class="spread">Разброс ${n2(hi - lo)}: пары от ${n2(lo)} до ${n2(hi)}</div>` : ''}</div>`;
  }

  function draftTour(d) {
    // состав сменился: пары заново по рейтингу. Ручные перестановки живут, пока состав тот же
    const sig = d.players.slice().sort().join();
    if (E.FORMATS[d.format].pairs && d.pairSig !== sig) { d.players = pairByRating(d.players); d.pairSig = sig; }
    const t = { name: (d.name || '').trim(), format: d.format, courts: d.courts, courtNos: (d.courtNos || []).slice(0, d.courts), players: d.players.slice(), rounds: [], scoring: d.scoring, double: d.double, date: d.date, event: d.fromEvent || '', editors: (d.editors || []).slice(), rankBy: (d.rankBy === 'level' && !E.LEVEL_FORMATS[d.format] ? '' : d.rankBy) || (E.LEVEL_FORMATS[d.format] ? 'level' : '') };
    if (E.FORMATS[d.format].pairs) t.teams = E.makeTeams(d.players);
    if (d.format === 'americano' || d.format === 'rotation') t.roundsPlanned = d.roundsPlanned || E.defaultRounds(t.players.length, E.courtsUsed(t));
    // ротация: рейтинг на момент создания, чтобы расписание не менялось от следующих турниров
    if (d.format === 'rotation') {
      const lv = pairLevels();
      t.seeds = Object.fromEntries(t.players.map((id) => [id, r2(lv(id).v)]));
      t.tolerance = d.tolerance != null ? d.tolerance : E.ROTATION.tolerance;
    }
    if (d.format === 'fixed') t.roundsPlanned = d.roundsPlanned || 10;
    return t;
  }

  // Как пройдёт турнир, до составления расписания: кто сколько сыграет и отдохнёт, когда можно честно закончить
  function planHtml(t) {
    const f = E.FORMATS[t.format], N = t.players.length;
    if (N < 4) return '<div class="hint">Нужно хотя бы 4 игрока</div>';
    const C = E.courtsUsed(t), lines = [];
    let warn = '';
    if (!f.pairs) {
      const p = E.restPlan(N, C, t.roundsPlanned || 1);
      lines.push(p.k ? `На ${cnt(C, 'корте', 'кортах', 'кортах')} ${4 * C} мест, а игроков ${N}: каждый матч ${p.k === 1 ? 'отдыхает 1' : 'отдыхают ' + p.k}. Отдыхают по очереди` : `Игроков ровно на ${cnt(C, 'корт', 'корта', 'кортов')}: играют все, без отдыха`);
      if (t.format === 'americano' || t.format === 'rotation') {
        const R = t.roundsPlanned, most = R - p.low;
        if (p.fair) lines.push(`<b>${cnt(R, 'матч', 'матча', 'матчей')}: каждый сыграет ${cnt(most, 'раз', 'раза', 'раз')}${p.low ? ' и отдохнёт ' + cnt(p.low, 'раз', 'раза', 'раз') : ''}</b>`);
        else {
          const lo = Math.floor(R / p.cycle) * p.cycle, hi = lo + p.cycle;
          warn = `${cnt(R, 'матч', 'матча', 'матчей')}: поровну не выйдет. ${cnt(N - p.extra, 'игрок сыграет', 'игрока сыграют', 'игроков сыграют')} ${cnt(most, 'раз', 'раза', 'раз')}, а ${cnt(p.extra, 'игрок', 'игрока', 'игроков')} на раз меньше, места тогда по ${E.rankOf(t) === 'wins' ? 'доле побед' : 'среднему за матч'}. Поровну выходит при ${lo ? lo + ' или ' : ''}${hi} матчах
            <div class="btns">${[lo, hi].filter(Boolean).map((n) => `<button class="btn ghost small" data-act="setRounds" data-id="${n}">Сделать ${n}</button>`).join('')}</div>`;
        }
        const stops = [];
        for (let r = p.cycle; r <= R; r += p.cycle) stops.push(r);
        if (p.k && stops.length) lines.push(`Честно закончить можно после матчей: ${stops.join(', ')}. Если время кончится раньше, остановитесь на ближайшем из них`);
        if (most > N - 1) lines.push(`Разных напарников у каждого ${N - 1}, а игр до ${most}: часть напарников повторится, это неизбежно`);
        const L = t.format === 'americano' ? E.whist(N, C).length : 0;
        if (t.format === 'rotation') {
          const rounds = rotationPreview(t), lv = (id) => t.seeds[id], low = t.players.slice().sort((x, y) => lv(x) - lv(y))[0], mates = {};
          rounds.forEach((r) => r.matches.forEach((m) => [m.a, m.b].forEach((x) => x.includes(low) && x.forEach((id) => id !== low && (mates[id] = (mates[id] || 0) + 1)))));
          const pr = (x) => `${x.map((id) => esc(name(id))).join(' + ')} <span class="hint">${n2((lv(x[0]) + lv(x[1])) / 2)}</span>`;
          const sc = (x) => String(r2(x)).replace('.', ',');
          lines.push(`<b>Допуск ${sc(t.tolerance)}: самый неровный корт около ${sc(8 + 5 * t.tolerance)}:${sc(8 - 5 * t.tolerance)}</b>`);
          lines.push(`<b>${esc(name(low))}</b>, слабее всех по рейтингу, сыграет с: ${Object.entries(mates).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${esc(name(id))} ${n}`).join(', ')}`);
          lines.push('<b>Первый матч, у пары её средний рейтинг:</b>');
          rounds[0].matches.forEach((m) => lines.push(`Корт ${m.court}: ${pr(m.a)} против ${pr(m.b)}`));
          lines.push('Дальше пары меняются: корт не неровнее допуска, а в его пределах приложение берёт тех, с кем ещё не играли. Всё расписание и «Кто с кем» видно сразу после создания');
        }
        if (L) lines.push(R === L ? '<b>С каждым в паре ровно 1 раз и против каждого ровно 2 раза</b>'
          : `С каждым в паре ровно 1 раз и против каждого ровно 2 раза выходит при ${L} матчах <div class="btns"><button class="btn ghost small" data-act="setRounds" data-id="${L}">Сделать ${L}</button></div>`);
      } else if (p.k) lines.push(`Матчи составляются по одному после счёта. Поровну все сыграют после каждых ${cnt(p.cycle, 'матча', 'матчей', 'матчей')}`);
    } else {
      const P = t.teams.length;
      const pair = (i) => esc(t.teams[i].map(name).join(' + '));
      if (t.format === 'fixed') {
        const { M, k, cycle } = E.fixedPlan(P, t.courts), R = t.roundsPlanned;
        lines.push(`<b>${cnt(R, 'матч', 'матча', 'матчей')}${k ? '' : ', соперники не меняются'}. Первый матч:</b>`);
        for (let i = 0; i < 2 * M; i += 2) lines.push(`Корт ${i / 2 + 1}: ${pair(i)} против ${pair(i + 1)}`);
        if (k) {
          lines.push(`Ждут: ${Array.from({ length: k }, (_, j) => pair(P - 1 - j)).join(', ')}`);
          const stops = [];
          for (let r = cycle; r <= R; r += cycle) stops.push(r);
          lines.push(`На кортах помещается ${cnt(2 * M, 'пара', 'пары', 'пар')}, поэтому в каждом матче ${k === 1 ? 'отдыхает 1 пара' : 'отдыхают ' + cnt(k, 'пара', 'пары', 'пар')}, по очереди с конца списка, соперники от этого меняются. Поровну все сыграют после матчей: ${stops.join(', ') || cycle}`);
          if (R % cycle) warn = `${cnt(R, 'матч', 'матча', 'матчей')}: поровну не выйдет, кто-то отдохнёт на раз больше. Поровну выходит при числе матчей, кратном ${cycle}`;
        }
        lines.push('Кто с кем и на каком корте: нажми на двух игроков в блоке «Пары». Уже по ходу игры любых двоих можно поменять прямо в матче');
      } else if (t.format === 'roundrobin') {
        const games = (P * (P - 1)) / 2 * (t.double ? 2 : 1);
        lines.push(`${cnt(P, 'пара', 'пары', 'пар')}, каждая сыграет ${cnt((P - 1) * (t.double ? 2 : 1), 'матч', 'матча', 'матчей')}. Всего в расписании около ${cnt(Math.ceil(games / Math.max(1, C)), 'матч', 'матча', 'матчей')}`);
        if (P > 2 * C) lines.push(`На кортах помещается ${cnt(2 * C, 'пара', 'пары', 'пар')}, поэтому в каждом матче кто-то из пар отдыхает`);
      } else lines.push(`${cnt(P, 'пара', 'пары', 'пар')} на ${cnt(C, 'корт', 'корта', 'кортов')}. Матчи составляются по одному после счёта${P > 2 * C ? ', лишние пары ждут в очереди' : ''}`);
      if (N % 2) lines.push('Нечётное число игроков: последние трое играют тройкой, в матч выходят двое, кто играл меньше');
    }
    if (C < t.courts) lines.push(`Игроков хватает только на ${cnt(C, 'корт', 'корта', 'кортов')}`);
    return (warn ? `<div class="note warn">${warn}</div>` : '') + lines.map((l) => `<div class="plan-line">${l}</div>`).join('');
  }

  // Расписание ротации для плана в форме, то же, что составит «Составить расписание» (сид 1). На 12 игроках перебор долгий, поэтому память
  let rotMemo = { k: null, v: null };
  function rotationPreview(t) {
    const k = JSON.stringify([t.players, t.seeds, t.tolerance, t.roundsPlanned, t.courts]);
    if (rotMemo.k !== k) rotMemo = { k, v: E.generate(Object.assign({}, t, { rounds: [] }), 1).rounds };
    return rotMemo.v;
  }

  const rulesBody = (current) => Object.entries(E.FORMATS).filter(([k]) => k === current || !isGame({ format: k })).map(([k, x]) => `<p${k === current ? ' class="cur"' : ''}><b>${x.title}.</b> ${esc(x.rules)}</p>`).join('');

  // Режимы счёта и правила гейма по FIP: чтобы никто не путал «до 16» и «16 на матч» и знал, что делать при 40:40
  const scoringBody = (sc) => `${Object.entries(E.SCORING).map(([k, x]) => `<p${k === sc.type ? ' class="cur"' : ''}><b>${x.title}.</b> ${esc(x.rules)}</p>`).join('')}
    <h3 style="margin-top:12px">Гейм, сет и тай-брейк по правилам FIP</h3>
    ${E.GAME_RULES.map(([title, text]) => `<p${E.SCORING[sc.type].unit === 'games' && E.DEUCE[sc.deuce || 'golden'].title === title ? ' class="cur"' : ''}><b>${title}.</b> ${esc(text)}</p>`).join('')}`;

  const courtList = (d) => ((d.courtNos || []).length ? d.courtNos.slice(0, d.courts) : Array.from({ length: d.courts }, (_, i) => i + 1));
  const PEN = '<svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true"><path d="M13.5 3.5l3 3L7 16H4v-3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>';
  const dateChip = (iso) => { const dd = C.parseDate(iso); return `${WD[dd.getDay()].toLowerCase()}, ${dd.getDate()} ${C.MONTHS[dd.getMonth()]}`; };
  const evShort = (ev) => `${WD[C.parseDate(ev.date).getDay()].toLowerCase()}, ${day(ev.date)}`;
  const stepper = (act, val, step, less, more) => `<button class="dv dst" data-act="${act}" data-id="-${step}" aria-label="${less}">−</button><span class="dv sq dwide">${val}</span><button class="dv dst" data-act="${act}" data-id="${step}" aria-label="${more}">+</button>`;
  const meP = () => tgPlayer(S.me.id) || { name: 'Ты' };

  // Кто играет: кружки как в анонсе. «Изменить»: анонс, крестики у людей, плюс в свободном месте
  function draftWho(d) {
    const ev = byId(S.events, d.fromEvent), places = 4 * d.courts, N = d.players.length;
    const slots = d.players.map((id) => (d.edit
      ? `<button class="dp" data-act="dOff" data-id="${esc(id)}" aria-label="Убрать ${esc(name(id))}">${avaHtml(player(id), 52)}<span class="nm">${esc(name(id))}</span><span class="dx" aria-hidden="true">✕</span></button>`
      : `<span class="dp">${avaHtml(player(id), 52)}<span class="nm">${esc(name(id))}</span></span>`));
    for (let k = N; k < Math.max(places, N + (d.edit ? 1 : 0)); k++) slots.push(d.edit ? '<button class="dp add" data-act="dPick" aria-label="Добавить игрока"><span class="dslot">+</span><span class="nm">добавить</span></button>' : '<span class="dp free"><span class="dslot"></span><span class="nm">свободно</span></span>');
    const now = C.parseDate(todayIso()), far = (e) => Math.abs(C.parseDate(e.date) - now);
    const evs = S.events.slice().sort((a, b) => far(a) - far(b)).slice(0, 4).sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1));
    const others = S.players.filter((p) => playing(p) && !d.players.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    return `<div class="card"><div class="row dwh"><div class="grow"><h3>Кто играет: ${N} из ${places}</h3><div class="hint">${ev ? 'Из анонса ' + esc(evShort(ev)) : 'Состав вручную'}</div></div>
        <button class="dv${d.edit ? ' sq' : ''}" data-act="dEdit">${d.edit ? 'Готово' : 'Изменить'}</button></div>
      ${d.edit && evs.length ? `<div class="dtags">${evs.map((e) => `<button class="dv${e.id === d.fromEvent ? ' sq' : ''}" data-act="dEvent" data-id="${esc(e.id)}" aria-pressed="${e.id === d.fromEvent}">${esc(evShort(e))}</button>`).join('')}</div>` : ''}
      <div class="dgrid">${slots.join('')}</div>
      ${d.edit && d.picking ? `<div class="dpick"><div class="hint">Кого добавить</div><div class="dgrid">${others.map((p) => `<button class="dp" data-act="dAdd" data-id="${esc(p.id)}">${avaHtml(p, 44)}<span class="nm">${esc(p.name)}</span></button>`).join('') || '<span class="hint">Все уже в составе</span>'}</div></div>` : ''}</div>`;
  }

  function draftRules(d, t) {
    const eds = d.editors || [], sc = d.scoring, rank = E.rankText(t);
    const row = (act, id, k, v) => `<button class="drow" data-act="${act}"${id ? ` data-id="${id}"` : ''}><span class="grow dk">${k}</span>${v}</button>`;
    return `<div class="card"><div class="row"><h3 class="grow">Правила</h3>${info('dscore')}</div>
      <label class="drow ddate"><span class="grow dk">Дата</span><span class="dv t-red">${dateChip(d.date)}</span><input type="date" id="d-date" value="${esc(d.date)}" aria-label="Дата"></label>
      ${row('dSheet', 'courts', 'Корты', courtList(d).map((n) => `<span class="dv sq">${n}</span>`).join(''))}
      ${row('dSheet', 'score', 'Счёт', `<span class="dv t-green">${SC_SHORT[sc.type] || E.SCORING[sc.type].title}</span><span class="dv sq">${sc.target}</span>`)}
      ${row('dRank', '', 'Места', `<span class="dv t-purple">${esc(rank)}</span>`)}
      ${d.format === 'rotation' ? row('dTol', '', 'Допуск', `<span class="dv">${String(t.tolerance).replace('.', ',')}</span>`) : ''}
      ${d.format === 'roundrobin' ? row('dDouble', '', 'Круг', `<span class="dv">${d.double ? 'двойной' : 'один'}</span>`) : ''}
      ${row('dSheet', 'rights', 'Счёт вносят', `<span class="dv dws"><span class="dstack">${[meP()].concat(eds.map(tgPlayer).filter(Boolean)).slice(0, 4).map((p) => avaHtml(p, 24)).join('')}</span>${eds.length ? 'ты и ещё ' + eds.length : 'только ты'}</span>`)}</div>`;
  }

  // Как пройдёт: время и матчи кнопками, три плитки, предупреждение и готовые варианты. Подробности в «i»
  function draftPlan(d, t) {
    const f = E.FORMATS[d.format], N = t.players.length, C2 = E.courtsUsed(t), pace = E.paceOf(S.tournaments), sec = E.matchSec(d.scoring, pace.k);
    const fixedR = d.format === 'americano' || d.format === 'rotation' || d.format === 'fixed', fit = E.roundsIn(d.minutes, d.scoring, pace.k);
    let R = fixedR ? t.roundsPlanned : fit, warn = '';
    if (d.format === 'roundrobin' && N >= 4) R = Math.ceil(((t.teams.length * (t.teams.length - 1)) / 2) * (d.double ? 2 : 1) / Math.max(1, C2));
    const tiles = [], offers = [], approx = f.dynamic ? '≈' : '';
    if (N < 4) warn = 'Нужно хотя бы 4 игрока';
    else if (!f.pairs && R) {
      const p = E.restPlan(N, C2, R), most = R - p.low;
      tiles.push([approx + (p.extra ? `${most - 1}–${most}` : most), 'игр у каждого'], [approx + (p.extra ? `${p.low}–${p.low + 1}` : p.low), 'отдыхов']);
      if (fixedR && p.extra) {
        warn = `Поровну не выйдет: ${cnt(p.extra, 'игрок сыграет', 'игрока сыграют', 'игроков сыграют')} на раз меньше`;
        const lo = Math.floor(R / p.cycle) * p.cycle;
        [lo, lo + p.cycle].filter(Boolean).forEach((n) => offers.push([n, `Сделать ${n}`]));
      }
      const fair = fixedR ? Math.floor(fit / p.cycle) * p.cycle : 0;
      if (fair && fair !== R && !offers.some(([n]) => n === fair)) offers.push([fair, `${cnt(fair, 'матч', 'матча', 'матчей')}: ${p.cycle > 1 ? 'поровну и ' : ''}влезет в ${hm(d.minutes)}`]);
      const L = d.format === 'americano' ? E.whist(N, C2).length : 0;
      if (L && L !== R && !offers.some(([n]) => n === L)) offers.push([L, `${L}: с каждым в паре по разу`]);
    } else if (f.pairs) tiles.push([t.teams.length, 'пар']);
    const took = Math.round((R * sec) / 60);
    tiles.push([R ? '≈' + (took >= 60 ? `${Math.floor(took / 60)}:${String(took % 60).padStart(2, '0')}` : took + '\u00a0мин') : '—', 'займёт']);
    if (!warn && N >= 4 && C2 < d.courts) warn = `Игроков хватает на ${cnt(C2, 'корт', 'корта', 'кортов')}`;
    return `<div class="card"><div class="row"><h3 class="grow">Как пройдёт</h3>${info('dplan')}</div>
      <div class="drow"><span class="grow dk">Время</span>${stepper('minStep', hm(d.minutes), 15, 'На 15 минут меньше', 'На 15 минут больше')}</div>
      <div class="drow"><span class="grow dk">Матчей</span>${fixedR ? stepper('dRounds', R, 1, 'Меньше матчей', 'Больше матчей') : `<span class="dv sq dwide">${R ? approx + R : '—'}</span>`}</div>
      ${N >= 4 ? `<div class="dstats">${tiles.map(([v, k]) => `<span><b>${v}</b><span class="hint">${k}</span></span>`).join('')}</div>` : ''}
      ${warn ? `<div class="dwarn">${warn}</div>` : ''}
      ${offers.length ? `<div class="dtags">${offers.map(([n, l]) => `<button class="dv" data-act="setRounds" data-id="${n}">${l}</button>`).join('')}</div>` : ''}
      <div class="btns"><button class="btn wide" data-act="createTour"${N >= 4 ? '' : ' disabled'}>Составить расписание</button></div></div>`;
  }

  function newTourView() {
    const d = S.draft, f = E.FORMATS[d.format], t = draftTour(d), votes = pollVotes(byId(S.events, d.fromEvent));
    const no = S.tournaments.filter((x) => x.format === d.format && x.date <= d.date).length + 1;
    return `<div class="card"><button class="btn ghost" data-act="tab" data-id="tours">‹ Игры</button>
        <div class="hint" style="margin-top:14px">Новый турнир</div>
        <label class="dname"><input id="d-name" value="${esc(d.name)}" placeholder="${esc(E.roman(no) + ' ' + f.title)}" aria-label="Название турнира">${PEN}</label></div>
      ${draftWho(d)}
      <button class="card dfmt" data-act="dSheet" data-id="format"><span class="row"><b class="grow dh">Формат</b><span class="dv t-${FMT_TONE[d.format]}">${f.title}</span>${goIc}</span>
        ${votes[d.format] ? `<span class="hint">${!d.fmtManual && pollWinner(votes) === d.format ? 'победил в опросе, ' : 'в опросе '}${cnt(votes[d.format], 'голос', 'голоса', 'голосов')}</span>` : ''}</button>
      ${draftRules(d, t)}
      ${f.pairs && t.players.length >= 4 ? pairsHtml(t) : ''}
      ${draftPlan(d, t)}`;
  }

  // Шторки формы: формат, счёт, корты, кто вносит счёт. После нажатия внутри перерисовываются
  function draftSheet(k) {
    const d = S.draft, done = '<div class="btns"><button class="btn wide" data-act="dClose">Готово</button></div>';
    if (k === 'format') {
      const votes = pollVotes(byId(S.events, d.fromEvent));
      return `<div class="row dsh"><h3 class="grow">Формат</h3>${info('dformats')}</div>${TOUR_FMTS.map((x) => `<button class="drow" data-act="dFormat" data-id="${x}" aria-pressed="${x === d.format}"><span class="grow"><span class="dv t-${FMT_TONE[x]}">${E.FORMATS[x].title}</span></span>${votes[x] ? `<span class="hint">${cnt(votes[x], 'голос', 'голоса', 'голосов')}</span>` : ''}<span class="dck">${x === d.format ? '✓' : ''}</span></button>`).join('')}`;
    }
    if (k === 'score') {
      const sc = d.scoring, games = E.SCORING[sc.type].unit === 'games';
      return `<div class="row dsh"><h3 class="grow">Счёт матча</h3>${info('dscore')}</div>
        <div class="dtags">${Object.keys(E.SCORING).map((x) => `<button class="dv t-green${x === sc.type ? ' on' : ''}" data-act="dScore" data-id="${x}" aria-pressed="${x === sc.type}">${SC_SHORT[x] || E.SCORING[x].title}</button>`).join('')}</div>
        <div class="drow"><span class="grow dk">${SC_N[sc.type] || 'N'}</span>${stepper('dN', sc.target, 1, 'Меньше', 'Больше')}</div>
        ${games ? `<div class="dk" style="margin-top:8px">При 40:40</div><div class="dtags">${Object.entries(E.DEUCE).map(([x, v]) => `<button class="dv t-green${x === (sc.deuce || 'golden') ? ' on' : ''}" data-act="dDeuce" data-id="${x}" aria-pressed="${x === (sc.deuce || 'golden')}">${v.title}</button>`).join('')}</div>` : ''}${done}`;
    }
    if (k === 'courts') {
      const on = courtList(d);
      return `<div class="row dsh"><h3 class="grow">Номера кортов</h3></div><div class="dcourts">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button class="dv${on.includes(n) ? ' sq' : ''}" data-act="dCourt" data-id="${n}" aria-pressed="${on.includes(n)}">${n}</button>`).join('')}</div>${done}`;
    }
    const eds = d.editors || [], me = String(S.me.id), cands = d.players.map(player).filter((p) => p && p.tg_id && String(p.tg_id) !== me);
    return `<div class="row dsh"><h3 class="grow">Кто вносит счёт</h3></div>
      <div class="drow">${avaHtml(meP(), 32)}<span class="grow">${esc(meP().name)}</span><span class="hint">автор</span></div>
      ${cands.map((p) => `<button class="drow" role="switch" aria-checked="${eds.includes(String(p.tg_id))}" data-act="dEditor" data-id="${esc(p.tg_id)}">${avaHtml(p, 32)}<span class="grow">${esc(p.name)}</span><span class="dsw${eds.includes(String(p.tg_id)) ? ' on' : ''}"></span></button>`).join('') || '<div class="hint" style="margin-top:8px">В составе нет никого с Telegram</div>'}${done}`;
  }
  function dSheetOpen(k) {
    mSheet(k.startsWith('t:') ? tourSheet(k.slice(2)) : draftSheet(k));
    document.getElementById('sheet').dataset.d = k;
  }
  function dRedraw() {
    render();
    const el = document.getElementById('sheet');
    if (!el.hidden && el.dataset.d) dSheetOpen(el.dataset.d);
  }

  function readDraft() {
    const d = S.draft, v = (id) => document.getElementById(id);
    if (v('d-name')) d.name = v('d-name').value;
    if (v('d-date') && v('d-date').value) d.date = v('d-date').value;
    return d;
  }

  const tourTitle = (t) => t.name || `${E.FORMATS[t.format].title}, ${day(t.date)}`;
  const tourTitleTg = (t) => t.name || `${E.FORMATS[t.format].title}, ${short(t.date)}`;

  const sheetBtn = () => (S.sheet ? '<button class="btn ghost" data-act="openSheet">Таблица с данными ↗</button>' : '');

  // Новые сверху: по дате турнира, в один день по времени создания
  // Какой по счёту турнир своего формата: «V Американо» = пятый американо. Игры не нумеруем.
  // По дате, в один день по id: в начале id время создания. Показываем только в списке турниров и в статистике
  function tourNo(id) {
    const t = byId(S.tournaments, id);
    if (!t || isGame(t)) return 0;
    return S.tournaments.filter((x) => x.format === t.format && (x.date < t.date || (x.date === t.date && x.id <= t.id))).length;
  }
  const numbered = (t, title) => (tourNo(t.id) ? E.roman(tourNo(t.id)) + ' ' + title : title);
  const sortTours = (list) => list.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id > a.id ? 1 : -1));
  const progress = (t) => `сыграно матчей: ${t.rounds.filter(E.roundDone).length} из ${t.rounds.length}`;

  // Первые три места в одну линию, слева первое. Пара стоит вдвоём, медаль у каждого
  function podLine(t) {
    const table = E.standings(t), place = placesOf(table), pairs = !!E.FORMATS[t.format].teamTable;
    const top = table.filter((x) => place[x.id] <= 3).slice(0, 4);
    return `<div class="podl${pairs ? ' duos' : ''}">${top.map((x) => { const ids = pairs ? t.teams[x.id] : [x.id]; return `<div class="pp"><span class="figs">${ids.map((id) => figMedal(id, place[x.id], medalRing(t.format, t.date))).join('')}</span><b>${esc(ids.map(name).join(' и '))}</b></div>`; }).join('')}</div>`;
  }
  // Идёт сейчас: не завершён, сегодня или уже начат и не закончен
  const isLive = (t) => !t.finished && !isGame(t) && (t.date === todayIso() || (t.started && !t.ended));
  // Матч, который сейчас на кортах: первый без счёта, если все со счётом, последний
  const curRound = (t) => { const i = t.rounds.findIndex((r) => !E.roundDone(r)); return i < 0 ? t.rounds.length - 1 : i; };

  function toursView() {
    const kind = S.toursKind || 'tour', all = sortTours(S.tournaments), mine = (k) => all.filter((t) => isGame(t) === (k === 'game')), live = kind === 'tour' ? mine('tour').filter(isLive) : [], list = mine(kind).filter((t) => !live.includes(t));
    const nt = mine('tour').length, ng = mine('game').length, last = all.map((t) => t.date).filter((d) => d <= todayIso()).sort().pop();
    return `${boardHead('Игры', `${cnt(nt, 'турнир', 'турнира', 'турниров')}${ng ? ' и ' + cnt(ng, 'игра', 'игры', 'игр') : ''}${last ? ', последний раз ' + day(last).replace(' ', '\u00a0') : ''}`, 'ball', HEAD_BALL)}
      <div class="card"><div class="row"><div class="seg big grow" style="margin:0">${[['tour', 'Турниры'], ['game', 'Игры']].map(([k, t]) => `<button class="${kind === k ? 'on' : ''}" data-act="toursKind" data-id="${k}">${t}</button>`).join('')}</div>
          ${info(kind === 'game' ? 'Игра: просто играем, без формата турнира. Пары постоянные или меняются, порядок задаёшь сам, матчи добавляются по ходу. Не идёт ни в рейтинг, ни в медали, ни в статистику' : 'Турнир: американо, мексиканка, ротация по рейтингу, круговой парами, фиксированные пары, король корта. Расписание составляется само, в таблице места')}</div>
        <div class="btns">${mayWrite() ? (kind === 'game' ? '<button class="btn" data-act="newPlay">+ Игра</button>' : '<button class="btn" data-act="newTour">+ Турнир</button>')
          : `<button class="btn" data-act="deny" data-id="${NEW_LATER}" aria-disabled="true">${kind === 'game' ? '+ Игра' : '+ Турнир'}</button>`}</div></div>
      ${live.map((t) => `<div class="card live tap" data-act="openTour" data-id="${esc(t.id)}"><span class="dot"></span><div class="grow"><b>${esc(E.FORMATS[t.format].title)} идёт</b><div class="hint">Матч ${curRound(t) + 1} из ${t.rounds.length}</div></div><span class="pill">Корты</span></div>`).join('')}
      ${kind === 'tour' ? (list.length ? list.map((t) => `<div class="card tcard tap" data-act="openTour" data-id="${esc(t.id)}"><div class="row"><b class="tn">${esc(numbered(t, t.name || E.FORMATS[t.format].title))}</b><span class="hint grow">${esc(dateLabel(t.date))}</span>${goIc}</div>
          ${(t.finished || t.date < todayIso()) && t.rounds.some(scored) ? podLine(t) : `<div class="hint">${esc(progress(t))}${canEdit(t) ? '' : ', только смотреть'}</div>`}</div>`).join('') : '<div class="card hint">Турниров пока нет</div>')
      : `<div class="card">${list.length ? list.map((t) => `<div class="item tap" data-act="openTour" data-id="${esc(t.id)}"><div class="grow"><div class="ttl">${esc(numbered(t, tourTitle(t)))}</div>
          <div class="hint">${esc(dateLabel(t.date))}. ${esc(E.rulesText(t))}</div>
          <div class="hint">${cnt(t.players.length, 'игрок', 'игрока', 'игроков')}, ${isGame(t) ? 'матчей: ' + t.rounds.length : progress(t)}. Автор: ${esc(userName(t.owner))}${canEdit(t) ? '' : ', только смотреть'}</div></div>
          ${goIc}</div>`).join('') : '<div class="hint">Игр пока нет</div>'}</div>`}`;
  }

  const pct = (x) => Math.round(x * 100) + '%';
  const hrs = (x) => String(Math.round(x * 10) / 10).replace('.', ',');
  const hm = (m) => ((m >= 60 ? Math.floor(m / 60) + '\u00a0ч' : '') + (m % 60 ? ' ' + (m % 60) + '\u00a0мин' : '')).trim();
  // Часы: длительность анонса получает каждый, кто сыграл в привязанном к нему турнире или игре. Анонс один раз, сколько бы игр к нему ни было
  function hoursOf(who, items) {
    const evs = new Set(items.filter((x) => x.places[who] != null).map((x) => (byId(S.tournaments, x.id) || {}).event).filter(Boolean));
    return S.events.filter((e) => evs.has(e.id)).reduce((s, e) => s + (C.LENGTHS[e.length] || 0) / 60, 0);
  }

  /* ---------- статистика ---------- */

  // Всё за выбранный период. Турниры и игры («+ Игра») раздельно; очки, геймы и сеты не складываем.
  // Расчёт в engine.js (statTour, highlights), здесь фильтры и вёрстка. Пояснения спрятаны в кнопки «i»
  // Период статистики: месяц (по умолчанию текущий, стрелки листают), всё время или свои даты
  const PERIODS = [['all', 'За всё время', 'За всё время', ''], ['custom', 'Свои даты…', '', 'столько же дней до этого']];
  const curMonth = () => 'm:' + todayIso().slice(0, 7);
  const monthShift = (k, n) => 'm:' + shift(k.slice(2) + '-01', 0, n).slice(0, 7);
  // Как считали счёт: все очки, все геймы или точный режим с N, например «Сет до 2 геймов»
  const scoreLabel = (k) => {
    if (!k) return 'Любой счёт';
    const [p, a, b] = k.split(':');
    if (p === 'u') return a === 'points' ? 'Все очки' : 'Все геймы';
    const x = E.SCORING[a] ? E.SCORING[a].text(Number(b)) : '';
    return x ? x[0].toUpperCase() + x.slice(1) : 'Любой счёт';
  };
  // Что считаем, WR (win rate). Очки и геймы: доля выигранных из всех сыгранных. Сеты и матчи: доля побед, ничья за половину.
  // Матч это одна встреча двух пар: в игре сетами матч это сет, в американо 16 очков. Ключ rounds в коде остался от старого названия
  const UNITS = { points: { name: 'Очки', head: 'очки' }, games: { name: 'Геймы', head: 'геймы' }, sets: { name: 'Сеты', head: 'сеты' }, rounds: { name: 'Матчи', head: 'матчи' } };
  // заголовок столбца процентов в две строки: «WR» над словом, так столбец не шире чисел
  const wrHead = (k) => `<span class="wr">WR<br>${UNITS[k].head}</span>`;
  const isShare = (k) => k === 'games' || k === 'points';
  const inUnit = (m, k) => (isShare(k) ? m.t.unit === k : k === 'sets' ? m.t.scoring === 'bestof' : true);
  function unitOf(ms, k) {
    const use = ms.filter((m) => inUnit(m, k)), f = use.reduce((a, m) => a + m.f, 0), g = use.reduce((a, m) => a + m.g, 0);
    const w = use.filter((m) => m.f > m.g).length, d = use.filter((m) => m.f === m.g).length;
    return { n: use.length, f, g, w, d, l: use.length - w - d, rate: isShare(k) ? (f + g ? f / (f + g) : 0) : E.rateOf(use) };
  }
  // какие есть: матчи отдельно, только если не все матчи это сеты, иначе это одно и то же
  const unitsOf = (ms) => ['points', 'games', 'sets', 'rounds'].filter((k) => (k === 'rounds' ? ms.some((m) => m.t.scoring !== 'bestof') : ms.some((m) => inUnit(m, k))));
  // главный столбец WR: матчи, а если все матчи сеты, то сеты
  const winUnit = (ms) => (ms.some((m) => m.t.scoring !== 'bestof') ? 'rounds' : 'sets');

  // Словарь для окон «i». Каждая строка отдельным абзацем, «Термин: определение»
  const GLOSS = [
    'Очко: один розыгрыш мяча, от подачи до ошибки. В американо матч идёт ровно 16 очков или до 16 очков',
    'Гейм: кто первым выиграл 4 очка: 15, 30, 40, гейм. При 40:40 играют по правилу, о котором договорились: золотой мяч, Star Point или больше-меньше',
    'Сет: кто первым выиграл 6 геймов с перевесом в 2',
    'Матч: одна встреча двух пар на корте. В американо это 16 очков, в игре сетами один сет. В турнире на нескольких кортах матчи с одним номером идут одновременно',
    'В-Н-П: победы, ничьи и поражения в матчах',
    'WR: win rate, доля выигранного в процентах',
    'WR матчи: доля выигранных матчей, ничья за половину. WR сеты так же по сетам',
    'WR очки, WR геймы: доля выигранных очков или геймов из всех сыгранных. Матч 10:6 это 10 из 16 очков',
  ];
  const SORT = 'Сортировка: нажми на заголовок столбца, ещё раз, чтобы перевернуть';
  const ROLES = [
    ['Открыть «Падел»', 1, 1, 1, 1],
    ['Смотреть анонсы, рейтинг, игры, деньги', 0, 1, 1, 1],
    ['Голосовать в опросе в чате', 0, 1, 1, 1],
    ['Менять своё имя и фото', 0, 1, 1, 1],
    ['Создавать турниры и игры', 0, 0, 1, 1],
    ['Вносить счёт', 0, 0, 'свои', 'все'],
    ['Править и удалять турниры', 0, 0, 'свои', 'все'],
    ['«Управление»: анонсы, деньги, игроки, чаты', 0, 0, 0, 1],
    ['Отправлять в чат карточки и итоги', 0, 0, 0, 1],
  ];
  const rolesHtml = () => `<h3>Кто что видит</h3><table class="roles"><thead><tr><th></th><th>Вне чата</th><th>В чате, не играл</th><th>Играл</th><th>Админ</th></tr></thead>
    <tbody>${ROLES.map(([what, ...v]) => `<tr><td>${esc(what)}</td>${v.map((x) => (x === 1 ? '<td class="y">✓</td>' : x ? `<td class="w">${x}</td>` : '<td class="n">—</td>')).join('')}</tr>`).join('')}</tbody></table>
    <div class="gloss"><p><b>Вне чата</b>Видит «Нет доступа». Без чата пускаем тех, кого вписали в «Игроки» с @ником</p>
    <p><b>Гость без Telegram</b>Вписан по имени: «Падел» не открывает, но есть в анонсах, турнирах и статистике</p>
    <p><b>Играл</b>Был в составе хотя бы одного турнира или игры. До этого только смотрит</p>
    <p><b>Свои турниры</b>Где он автор или где автор дал право вносить счёт</p>
    <p><b>Назначать админов</b>Может только организатор</p>
    <p><b>Не салокот</b>Не коллега и не чей-то +1, галочка в «Игроках». Права как у всех, в «Рейтинге» виден только с фильтром «Все игроки»</p>
    <p><b>Вышел из чата</b>Кто хоть раз открывал «Падел», остаётся в «Игроках» и доступ не теряет</p></div>`;
  const INFO = {
    tourrules: () => {
      const t = S.view && S.view.t;
      if (!t) return '';
      const f = E.FORMATS[t.format], edit = canEdit(t) && !t.finished;
      return `<h3>Правила</h3><div class="gloss"><p>${esc(f.about[0].toUpperCase() + f.about.slice(1))}. ${edit ? 'Поменять игроков в матче, например, кто играет, а кто ждёт: нажми на двух в этом матче' : 'Счёт вносят автор и те, кому он дал право, здесь он обновляется сам'}</p>
        ${isGame(t) ? '' : `<h3 style="margin-top:12px">Чем отличаются форматы</h3>${rulesBody(t.format)}`}<h3 style="margin-top:12px">Как считается счёт</h3>${scoringBody(t.scoring)}</div>`;
    },
    dformats: () => `<h3>Чем отличаются форматы</h3><div class="gloss">${rulesBody(S.draft ? S.draft.format : '')}</div>`,
    dscore: () => `<h3>Счёт и места</h3><div class="gloss">${scoringBody(S.draft ? S.draft.scoring : { type: 'total' })}</div>`,
    dplan: () => {
      const t = draftTour(S.draft), pace = E.paceOf(S.tournaments);
      return `<h3>Как пройдёт</h3><div class="gloss"><p>Матч около ${Math.round(E.matchSec(S.draft.scoring, pace.k) / 60)} мин${pace.n ? `: темп из ${cnt(pace.n, 'вашего турнира', 'ваших турниров', 'ваших турниров')} с записанным временем` : ''}</p>${planHtml(t).replace(/<div class="btns">[\s\S]*?<\/div>/g, '')}</div>`;
    },
    roles: rolesHtml,
    medals: ['Медаль за 1, 2 и 3 место в турнире, билетик за остальные места', 'По кругу медали дата и формат турнира', 'Стрелками листаешь турниры по порядку, новый падает на доску'].join('\n'),
    rtable: ['Рейтинг: уровень игры по всем турнирам, шкала как в Playtomic. Игры не считаются', 'Сейчас: рейтинг на конец периода. Изм.: на сколько он сдвинулся от первого рейтинга в периоде. У новичка первый рейтинг тот, что получился после его первого турнира', '#: место на конец периода. «По турнирам»: под местом стрелка, на сколько мест сдвинул этот турнир. За период стрелок нет: у кого не было первого турнира периода, сдвиг не с чем сравнить', 'Т: сколько турниров сыграно в периоде. Кто не играл, бледный внизу: его рейтинг не менялся', 'Каждый сыгранный турнир, кроме первого, добавляет к рейтингу 0,01: так он растёт вместе с группой. Подробно в «Я», в расчёте рейтинга', 'WR матчи: доля выигранных матчей, ничья за половину. WR очки: доля набранных очков от всех разыгранных', 'По турнирам: то же за один турнир, стрелка и Изм. показывают, что он изменил', 'Нажми на заголовок столбца, чтобы отсортировать, на игрока, чтобы открыть его статистику', 'Салокоты: коллеги и их +1. Кого позвали со стороны, видно, если выбрать «Все игроки». Его матчи считаются в рейтинге остальных при любом фильтре'].join('\n'),
    rplaces: 'Какое место каждый занял в каждом турнире периода: 1-3 медалью, дальше номером. Пусто: не играл. Нажми на дату, чтобы открыть турнир',
    admins: 'Админ может всё, что организатор: анонсы, деньги, игроки, чаты, правка любых турниров. Не может только назначать админов и писать команды боту в чате. Назначает организатор, из тех, у кого в таблице есть Telegram',
    chats: ['Чтобы привязать чат или тему, добавь туда бота админом и напиши /here@salo_padel_bot: этот чат станет основным', 'Новый анонс по умолчанию идёт в основной чат', 'Название видно только тебе: им подписан выбор, куда отправлять', 'Напоминание перед игрой отправляется кнопкой «Напомнить в чат» в анонсе, в любой из этих чатов и тем. Чтобы добавить тему, напиши в ней /remind@salo_padel_bot'].join('\n'),
    wins: 'Только турниры. Нажми на плитку: когда это было и с кем',
    pairs: ['Пары собраны по рейтингу: сильнейший со слабейшим, второй с предпоследним и так далее. Рейтинг как во вкладке «Рейтинг»', 'Нажми на двух игроков, чтобы поменять их местами. Справа средний рейтинг пары, внизу разница между самой сильной и самой слабой парой', 'У новичка рейтинга ещё нет: считаем его средним по группе, рядом знак ≈. Если состав поменять, пары соберутся по рейтингу заново'],
    rating: rateInfo,
    players: ['Голосующие в опросе и открывшие «Падел» появляются сами, с именем из Telegram. Фото из Telegram подтягивается само в течение минуты',
      'Имя можно поменять, оно пойдёт в карточки',
      'Нажми на аватарку, чтобы поставить фото с телефона. «Фото из TG» заново берёт фото из Telegram',
      '«в боте»: человек хоть раз открывал «Падел». Голос в опросе не считается. Кто заходил до появления отметки, получит её при следующем входе',
      '@ник игроку без Telegram: когда человек проголосует или откроет «Падел», бот запишет его в этого игрока, а не создаст нового',
      '«не играет»: человек смотрит бота, но в выборе участников турниров и игр его нет',
      '«не салокот»: не коллега и не чей-то +1, например, позвали один раз. Играет и считается как все, но в «Рейтинге» его видно, только если выбрать «Все игроки»',
      '«Объединить»: один человек записан дважды. Голоса и Telegram перейдут к выбранному'].join('\n'),
    options: ['На карточку: выбравшие этот вариант идут на карточку и в «Кто идёт»', 'Можно отметить несколько, например «2 часа» и «1,5 часа». Тогда в «Кто идёт» у каждого видно, что он выбрал', 'В опросе можно выбрать несколько вариантов. Игрок идёт на карточку, если среди них есть вариант с галочкой', 'После публикации опроса тексты вариантов не меняются: Telegram их не правит. Галочки можно менять всегда, голоса пересчитаются после «Сохранить»', 'Сменить ответ в Telegram можно только отменой голоса и новым голосом. Если новый голос пришёл в течение 5 минут после отмены, место в очереди сохраняется'].join('\n'),
    links: ['Часы игры считаются по анонсу: его длительность получает каждый, кто сыграл в привязанном турнире или игре', 'Турнир или игра, созданные с составом «из анонса», привязываются сами', 'Анонс без привязки часов не даёт, даже если опрос был'].join('\n'),
    partners: ['Напарники по одному: проценты по матчам, сыгранным в паре с этим человеком', 'Нажми на человека, откроется его статистика', SORT, ...GLOSS.slice(5)].join('\n'),
    partnersduo: ['Пара на пару: с кем ты был в паре и против какой пары. Проценты по матчам этой встречи, сверху самые удачные', 'Те же встречи, что в «Соперники», «Пара на пару», только крупно напарник', SORT, ...GLOSS.slice(5)].join('\n'),
    rivalspair: ['Пары соперников: оба человека вместе. Проценты по матчам против этой пары', SORT, ...GLOSS.slice(5)].join('\n'),
    rivalsduo: ['Пара на пару: с кем ты был в паре и против какой пары. Проценты по матчам этой встречи', SORT, ...GLOSS.slice(5)].join('\n'),
    rivalsone: ['Соперники по одному: проценты по матчам против этого человека, сколько ты у него выиграл', 'Нажми на человека, откроется его статистика', SORT, ...GLOSS.slice(5)].join('\n'),
    mClub: ['Пока депозит в клубе есть, корт стоит вдвое дешевле: 600 бат в час вместо 1 200', 'Каждая игра списывает с депозита стоимость кортов целиком, а доли игроков считаются в «Кто кому должен»', 'Игры считаются с даты первого пополнения', '«Списать»: деньги с депозита не на анонс, например сыграл сам без ребят. Видно в «Играх» и в истории депозита, на долги не влияет'].join('\n'),
    mPeople: ['Баланс: всё, что человек отдал, минус его доли за сыгранные игры и списания мимо депозита, например за тренера', 'Долг: столько нужно отдать', 'На балансе: деньги отданы заранее, следующие игры спишутся из них', 'Неважно, как отдали: заранее на карту, частями или на корте'].join('\n'),
    mGames: ['Каждый анонс с даты депозита в клубе и до сегодня, плюс списания с депозита без анонса', 'Стоимость: корты × часы × цена корта в час', 'Доля: стоимость поровну на всех, кто сыграл, с округлением вверх до бата'].join('\n'),
    mGame: ['Кто сыграл: все из турниров и игр этого анонса, а не из опроса. Кто записался и не пришёл, не платит', 'Галочка «Отдали на корте»: человек отдал свою долю, она сразу уходит в его баланс', 'Нажми на человека: своя цена (например, только час из полутора), другая сумма на корте или убрать из игры', 'Доля организатора идёт из депозита в клубе'].join('\n'),
  };
  // k: ключ INFO или сам текст пояснения
  const info = (k) => `<button class="i" data-act="info" data-id="${esc(k)}" aria-label="Пояснение">i</button>`;

  /* ---------- деньги ---------- */

  // Депозит организатора в клубе, кто кому должен и игры. Считает E.ledger, здесь вёрстка и правка.
  // Видят все, менять может только организатор: остальных не пустит сервер (savePay, deletePay, eventMoney)
  const baht = (x) => Math.round(Number(x)).toLocaleString('ru-RU');
  const ledgerNow = () => E.ledger({ events: S.events, tournaments: S.tournaments, money: moneyAll(), org: S.org, today: todayIso() });
  const mGameOf = (L, id) => L.games.find((g) => g.ev.id === id);
  // list: S.money, чтобы смотреть только то, что уже на сервере (внутри очереди)
  const courtPay = (evId, p, list) => (list || moneyAll()).find((m) => m.kind === 'pay' && m.event_id === evId && m.player_id === p);
  const hrsTxt = (h) => String(h).replace('.', ',') + ' ' + (h % 1 ? 'часа' : E.plural(h, 'час', 'часа', 'часов'));
  const gameLine = (g) => `${cnt(g.courts, 'корт', 'корта', 'кортов')}, ${hrsTxt(g.hours)}, ${cnt(g.players.length, 'игрок', 'игрока', 'игроков')}`;
  const balWord = (b) => (b < 0 ? `<span class="mminus">долг ${baht(-b)}</span>` : b > 0 ? `<span class="mplus">на балансе ${baht(b)}</span>` : 'в расчёте');
  const balBig = (b) => `<div class="mbig${b < 0 ? ' mminus' : b > 0 ? ' mplus' : ''}">${baht(Math.abs(b))} бат</div>`;
  const balHint = (b) => (b < 0 ? 'Долг' : b > 0 ? 'На балансе' : 'В расчёте');
  // целое число бат: пусто null, не число false
  const numIn = (id) => {
    const s = String((document.getElementById(id) || {}).value || '').replace(/\s/g, '');
    if (!s) return null;
    const n = Number(s.replace(',', '.'));
    return Number.isInteger(n) && n >= 0 ? n : false;
  };
  const inVal = (id) => String((document.getElementById(id) || {}).value || '').trim();

  function moneyHistory(L, id) { return moneyRows(histRows(L, id)); }
  function histRows(L, id) {
    const rows = [];
    L.games.forEach((g) => g.shares[id] != null && rows.push({ date: g.ev.date, k: 0, text: 'Игра', sub: `${dateLabel(g.ev.date)}. ${gameLine(g)}${g.own[id] != null ? ', своя цена' : ''}`, amount: -g.shares[id] }));
    moneyAll().filter((m) => (m.kind === 'pay' || m.kind === 'charge') && m.player_id === id).forEach((m) => {
      const a = Number(m.amount);
      rows.push({ date: m.date, k: 1, text: m.kind === 'charge' ? 'Списание' : m.event_id ? 'Оплата на корте' : a < 0 ? 'Возврат' : 'Пополнение', sub: dateLabel(m.date) + (m.note ? ', ' + m.note : ''), amount: a, del: m.tmp ? '' : m.id, wait: m.tmp ? m.id : '' });
    });
    rows.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.k - a.k));
    return rows;
  }
  const moneyRows = (rows) => (rows.length ? `<div class="mhist">${rows.map((r) => `<div class="item"><div class="grow"><div>${esc(r.text)}</div><div class="hint">${esc(r.sub)}${r.wait ? `<span data-wait="${esc(r.wait)}">, сохраняется</span>` : ''}</div></div>
    <span class="mamt${r.amount > 0 ? ' mplus' : ''}">${r.amount > 0 ? '+' : '−'}${baht(Math.abs(r.amount))}</span>${S.me.admin && r.del ? `<button class="icon mdel" data-act="mPayDel" data-id="${esc(r.del)}" aria-label="Удалить запись">✕</button>` : ''}</div>`).join('')}</div>` : '<div class="hint">Пока ничего</div>');

  // Свой баланс сверху у каждого, кто уже играл или платил
  function moneyMe(L) {
    const me = tgPlayer(S.me.id);
    if (!me || me.id === S.org || !(me.id in L.bal)) return '';
    const b = L.bal[me.id];
    return `<div class="card"><div class="row">${avaHtml(me, 48)}<div class="grow"><div class="ttl">${esc(me.name)}</div><div class="hint">${balHint(b)}</div></div>${balBig(b)}</div>
      ${b < 0 ? `<div class="hint" style="margin-top:8px">Отдай на корте или переводом${S.org ? ', ' + esc(name(S.org)) + ' отметит' : ''}. Можно сразу больше: остаток спишется в следующих играх</div>` : ''}
      <h3 style="margin-top:16px">История</h3>${mHistTable(histRows(L, me.id))}</div>`;
  }

  const mHistTable = (rows) => (rows.length ? `<div class="st"><div class="tt mhist2"><span class="h l">Дата</span><span class="h l">Что</span><span class="h">Сумма</span>
    ${rows.map((r) => `<div class="trow"><span>${day(r.date)}</span><span class="tn"><b>${esc(r.text)}</b>${r.wait ? `<small data-wait="${esc(r.wait)}">сохраняется</small>` : ''}</span><span class="r ${r.amount > 0 ? 'mplus' : ''}">${r.amount > 0 ? '+' : '−'}${baht(Math.abs(r.amount))}</span></div>`).join('')}</div></div>` : '<div class="hint">Пока ничего</div>');

  // Золотой пончик: до 30 укусов, примерно укус за турнир. Кусают по спирали: с края по кругу и с каждым укусом чуть ближе к дырке.
  // Место и размер чуть разные, край укуса зубчатый. Сколько укусов показать, решает съеденная площадь: она равна потраченной доле денег
  const TEETH = 10, BITE_DEPTH = 0.22;
  const BITES = (() => {
    const rand = E.rng(29);
    let g = -60;
    return Array.from({ length: 30 }, (_, i) => {
      const d = 80 - (i * 38) / 29 + (rand() - 0.5) * 6, a = (g * Math.PI) / 180;
      // 26,7°, а не 30: следующий круг попадает между укусами прошлого, иначе остаются крошки
      g += 26.7 + (rand() - 0.5) * 16;
      return [80 + d * Math.cos(a), 80 + d * Math.sin(a), 18 + rand() * 7, rand() * Math.PI].map((v) => Math.round(v * 100) / 100);
    });
  })();
  // зубцы: вершины поочерёдно на радиусе укуса и на 22% ближе к центру
  const biteIn = ([bx, by, r, rot], x, y) => {
    const t = ((Math.atan2(y - by, x - bx) - rot) * TEETH) / Math.PI / 2, f = Math.abs((t - Math.floor(t)) * 2 - 1);
    return (x - bx) ** 2 + (y - by) ** 2 <= (r * (1 - BITE_DEPTH * (1 - f))) ** 2;
  };
  const bitePath = ([bx, by, r, rot], grow) => Array.from({ length: 2 * TEETH }, (_, j) => {
    const a = rot + (j * Math.PI) / TEETH, d = (r + grow) * (j % 2 ? 1 - BITE_DEPTH : 1);
    return `${j ? 'L' : 'M'}${(bx + d * Math.cos(a)).toFixed(1)} ${(by + d * Math.sin(a)).toFixed(1)}`;
  }).join('') + 'Z';
  const BITE_AREA = (() => {
    const pts = [];
    for (let x = 11; x < 150; x += 2) for (let y = 11; y < 150; y += 2) { const d = (x - 80) ** 2 + (y - 80) ** 2; if (d >= 576 && d <= 4900) pts.push([x, y]); }
    let left = pts;
    return BITES.map((b) => { left = left.filter(([x, y]) => !biteIn(b, x, y)); return 1 - left.length / pts.length; });
  })();
  function donutSvg(share) {
    const eat = 1 - share, near = BITE_AREA.reduce((b, v, i) => (Math.abs(v - eat) < Math.abs(BITE_AREA[b] - eat) ? i : b), 0) + 1;
    const k = share <= 0 ? 30 : share >= 1 ? 0 : Math.max(1, Math.min(29, eat < BITE_AREA[0] / 2 ? 1 : near)), bs = BITES.slice(0, k);
    const ring = 'M10 80a70 70 0 1 0 140 0a70 70 0 1 0-140 0ZM56 80a24 24 0 1 0 48 0a24 24 0 1 0-48 0Z';
    const label = `Депозит как пончик: съедено ${k} ${E.plural(k, 'укус', 'укуса', 'укусов')} из 30`;
    const grad = '<radialGradient id="dn-g" cx="42%" cy="36%" r="70%"><stop offset="0" stop-color="#fde79c"/><stop offset=".5" stop-color="#f2c04a"/><stop offset="1" stop-color="#c88a1b"/></radialGradient>';
    const ghost = `<path d="${ring}" fill="url(#dn-g)" fill-rule="evenodd" opacity=".16"/>`;
    if (k >= 30) return `<svg class="donut" viewBox="0 0 160 160" role="img" aria-label="${label}"><defs>${grad}</defs>${ghost}<g fill="#e2b245">${[[52, 96, 3], [70, 104, 2], [96, 92, 2.5], [110, 104, 2], [84, 110, 3]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}"/>`).join('')}</g></svg>`;
    return `<svg class="donut" viewBox="0 0 160 160" role="img" aria-label="${label}"><defs>
      ${grad}
      <mask id="dn-m"><rect width="160" height="160" fill="#fff"/>${bs.map((b) => `<path d="${bitePath(b, 0)}"/>`).join('')}</mask>
      <clipPath id="dn-c"><path d="${ring}" clip-rule="evenodd"/></clipPath><path id="dn-t" d="M33 80a47 47 0 1 1 94 0a47 47 0 1 1-94 0"/></defs>
      ${ghost}<g mask="url(#dn-m)"><path d="${ring}" fill="url(#dn-g)" fill-rule="evenodd" stroke="#b07a17" stroke-width="1.5"/>
        <path d="M27 62A58 58 0 0 1 58 27" fill="none" stroke="#fff" stroke-width="6" stroke-linecap="round" opacity=".35"/>
        <text font-size="10.5" font-weight="800" fill="#a46c12" opacity=".75"><textPath href="#dn-t" textLength="292" lengthAdjust="spacing">${'SALO ★ '.repeat(6)}</textPath></text>
        <g clip-path="url(#dn-c)" fill="none" stroke="#ecd7a4" stroke-width="2.6" stroke-linejoin="round">${bs.map((b) => `<path d="${bitePath(b, 1.7)}"/>`).join('')}</g></g></svg>`;
  }


  function moneyView() {
    if (!S.money) return boardHead('Деньги', 'Касса клуба и кто кому должен', 'cash', HEAD_CASH) + '<div class="card hint">Деньги появятся, когда организатор обновит сервер</div>';
    const L = ledgerNow(), admin = S.me.admin;
    const people = Object.keys(L.bal).map((id) => player(id) || { id, name: '?' });
    const key = (b) => (b < 0 ? b : b > 0 ? 1e9 - b : 2e9);
    people.sort((a, b) => key(L.bal[a.id]) - key(L.bal[b.id]) || a.name.localeCompare(b.name, 'ru'));
    const owed = people.reduce((s, p) => s + Math.max(0, -L.bal[p.id]), 0), held = people.reduce((s, p) => s + Math.max(0, L.bal[p.id]), 0);
    const btns = L.clubIn ? '<button class="btn ghost" data-act="mClub">История</button>' : '';
    const paid = L.games.filter((g) => g.players.length), left = paid.length && L.clubLeft > 0 ? Math.floor(L.clubLeft / (paid.reduce((x, g) => x + g.cost, 0) / paid.length)) : 0;
    let h = boardHead('Деньги', L.clubIn ? `В пончике ${baht(L.clubLeft)} из ${baht(L.clubIn)} бат${owed ? ', долгов ' + baht(owed) : ', долгов нет'}` : 'Касса клуба и кто кому должен', 'cash', HEAD_CASH) + moneyFailHtml() + (admin ? '' : moneyMe(L));
    h += `<div class="card"><div class="row mhead"><h3 class="grow">Депозит в клубе</h3>${info('mClub')}</div>
      ${L.clubIn ? `<div class="mbig${L.clubLeft < 0 ? ' mminus' : ''}">${baht(L.clubLeft)} бат</div><div class="hint">осталось из ${baht(L.clubIn)}${left ? `, хватит примерно на ${left} ${E.plural(left, 'игру', 'игры', 'игр')}` : ''}</div>
        ${donutSvg(L.clubLeft / L.clubIn)}`
        : `<div class="hint">${admin ? 'Внеси депозит в «Управлении»: игры начнут считаться с его даты' : 'Пока не внесён'}</div>`}
      ${btns ? `<div class="btns">${btns}</div>` : ''}</div>`;
    h += `<div class="card"><div class="row mhead"><h3 class="grow">Кто кому должен</h3>${info('mPeople')}</div>
      <div class="mtiles"><div class="mtile"><span>Долги</span><b>${baht(owed)}</b></div><div class="mtile"><span>На балансах</span><b>${baht(held)}</b></div></div>
      ${people.length ? `<div class="st"><div class="tt mppl"><span class="h l">Игрок</span><span class="h">Долг</span><span class="h">На балансе</span><span class="h"></span>
        ${people.map((p) => { const b = L.bal[p.id]; return `<button class="trow" data-act="mPerson" data-id="${esc(p.id)}"><span class="tn row" style="gap:8px">${avaHtml(p, 28)}<b>${esc(p.name)}</b></span><span class="r ${b < 0 ? 'mminus' : 'zero'}">${b < 0 ? baht(-b) : 0}</span><span class="r ${b > 0 ? 'mplus' : 'zero'}">${b > 0 ? baht(b) : 0}</span>${goCell}</button>`; }).join('')}</div></div>` : '<div class="hint">Пока никто не играл и не платил</div>'}
</div>`;
    // анонсы и списания без анонса вместе, новые сверху
    const rows = L.games.map((g) => ({ at: g.ev.date + ' ' + g.ev.time, html: `<button class="trow" data-act="mGame" data-id="${esc(g.ev.id)}"><span><b>${day(g.ev.date)}</b></span><span class="r">${g.courts}</span><span class="r">${String(g.hours).replace('.', ',')}</span>
        <span class="r">${g.players.length || '—'}</span><span class="r"><b>${g.players.length ? baht(g.cost) : ''}</b></span><span class="r">${g.players.length ? baht(g.each) : ''}${chev('M3.5 1.5 7 5l-3.5 3.5', 1)}</span></button>` }))
      .concat(L.spends.map((m) => ({ at: m.date, html: `<div class="trow"><span><b>${day(m.date)}</b></span><span class="tn" style="grid-column:span 3"><small>${esc(m.note || 'Без анонса')}${m.tmp ? ', сохраняется' : ''}</small></span><span class="r"><b>${baht(-m.amount)}</b></span><span class="r hint">депозит</span></div>` })))
      .sort((a, b) => (a.at < b.at ? 1 : -1));
    if (rows.length) h += `<div class="card"><div class="row mhead"><h3 class="grow">Игры</h3>${info('mGames')}</div>
      <div class="st"><div class="tt mgames"><span class="h l">Дата</span><span class="h">Корты</span><span class="h">Часы</span><span class="h">Игроки</span><span class="h">Всего</span><span class="h"><span class="wr">С<br>каждого</span></span>${rows.map((r) => r.html).join('')}</div></div></div>`;
    return h;
  }

  function moneyCostForm(g) {
    const opt = (list, cur) => list.map((x) => `<option value="${x}"${x === cur ? ' selected' : ''}>${String(x).replace('.', ',')}</option>`).join('');
    return `<div class="grid2"><div><label>Кортов</label><select id="mc-courts">${opt([1, 2, 3, 4, 5, 6], g.courts)}</select></div>
      <div><label>Часов</label><select id="mc-hours">${opt([1, 1.5, 2, 2.5, 3].concat([1, 1.5, 2, 2.5, 3].includes(g.hours) ? [] : [g.hours]), g.hours)}</select></div></div>
      <label>Корт в час, бат. Без депозита ${baht(E.MONEY.full)}</label><input id="mc-rate" inputmode="numeric" value="${g.rate}">
      <label>Своя сумма за игру, бат. Если счёт из клуба другой</label><input id="mc-total" inputmode="numeric" placeholder="по расчёту" value="${g.total ? g.cost : ''}">
      <div class="btns"><button class="btn" data-act="mCostSave">Сохранить</button><button class="btn ghost" data-act="mCostCancel">Отмена</button></div>`;
  }

  function moneyPartRow(L, g, p) {
    const pay = courtPay(g.ev.id, p), org = p === S.org, admin = S.me.admin;
    const sub = org ? 'из депозита в клубе' : (g.own[p] != null ? 'своя цена, ' : '') + (pay ? `на корте ${baht(pay.amount)}, ` : '') + balWord(L.bal[p] || 0);
    const right = org ? '' : admin ? `<input type="checkbox" data-cash="${esc(p)}"${pay ? ' checked' : ''} aria-label="${esc(name(p))}: отдали на корте">` : pay ? '<span class="mplus">✓</span>' : '';
    return `<div class="item"><div class="row grow tap" data-act="${admin ? 'mPart' : 'mPerson'}" data-id="${esc(p)}">${avaHtml(player(p), 36)}<div class="grow"><div class="mnm">${esc(name(p))}</div><div class="hint">${sub}</div></div><span class="mamt">${baht(g.shares[p])}</span></div><div class="mpaid">${right}</div></div>`;
  }

  // Игра в деньгах: стоимость, кто сыграл, галочки «отдали на корте». Анонс без привязанной игры: людей добавляют руками
  function moneyGameView(id) {
    const L = ledgerNow(), g = mGameOf(L, id), admin = S.me.admin, back = '<button class="btn ghost" data-act="tab" data-id="money">‹ Деньги</button>';
    if (!g) return `<div class="card">${back}<div class="hint" style="margin-top:12px">Эта игра в деньгах не считается</div></div>`;
    const ev = g.ev, going = C.going(S.votes, ev.id), out = going.filter((p) => !g.players.includes(p)), ownN = g.players.filter((p) => g.own[p] != null).length;
    const tours = S.tournaments.filter((t) => t.event === ev.id).map((t) => numbered(t, tourTitle(t)));
    let h = moneyFailHtml() + `<div class="card">${back}<h2 style="margin:12px 0 4px">${esc(dateLabel(ev.date))}, ${esc(ev.time)}</h2>
      <div class="hint">${tours.length ? esc(tours.join(', ')) + '. ' : ''}Записались ${going.length}, сыграли ${g.players.length}</div></div>`;
    h += `<div class="card"><div class="row mhead"><h3 class="grow">Стоимость</h3>${admin && !S.view.edit ? '<button class="icon" data-act="mCostEdit" aria-label="Изменить стоимость">✎</button>' : ''}</div>
      ${S.view.edit ? moneyCostForm(g) : `<div class="mbig">${baht(g.cost)} бат</div><div class="hint">${!g.players.length ? 'Пока никто не отмечен' : g.total ? 'Своя сумма вместо расчёта' : `${cnt(g.courts, 'корт', 'корта', 'кортов')} × ${hrsTxt(g.hours)} × ${baht(g.rate)} бат за корт в час${g.rate < E.MONEY.full ? '. Без депозита было бы ' + baht(g.full) : ''}`}</div>`}</div>`;
    h += `<div class="card"><div class="row mhead"><h3 class="grow">Кто сыграл</h3>${info('mGame')}</div>
      <div class="hint">${g.players.length ? `${baht(g.cost)} бат на ${cnt(g.players.length, 'человека', 'человек', 'человек')}${ownN ? `: у ${ownN} своя цена, остальные` : ':'} по ${baht(g.each)}` : 'Привяжи к анонсу игру или турнир или добавь людей сам'}</div>
      ${admin && g.players.length ? '<div class="mcols">Отдали на корте</div>' : ''}
      ${g.players.map((p) => moneyPartRow(L, g, p)).join('')}
      ${out.length ? `<div class="hint" style="margin-top:12px">Записались, но не сыграли. Не платят</div>${out.map((p) => `<div class="item">${avaHtml(player(p), 36)}<div class="grow">${esc(name(p))}</div>${admin ? `<button class="btn ghost small" data-act="mAddPlayed" data-id="${esc(p)}">В игру</button>` : ''}</div>`).join('')}` : ''}
      ${admin ? `<div class="btns">${!g.players.length && out.length ? '<button class="btn" data-act="mTakeGoing">Все записавшиеся сыграли</button>' : ''}<button class="btn ghost" data-act="mAddPart">+ Игрок</button></div>` : ''}</div>`;
    return h;
  }

  // Окна снизу. reopen: какое окно открыть заново после удаления записи
  let mReopen = null;
  function mSheet(html, reopen) {
    const el = document.getElementById('sheet');
    el.innerHTML = `<div class="panel" role="dialog">${html}</div>`;
    el.hidden = false;
    el.onclick = (e) => { if (e.target === el) mClose(); };
    mReopen = reopen || null;
  }
  function mClose() {
    const el = document.getElementById('sheet');
    el.hidden = true; el.innerHTML = ''; el.onclick = null; mReopen = null;
  }

  const moneyPayForm = (fixed, L) => `${fixed ? '' : `<label>Кто</label><select id="mp-who">${S.players.filter((p) => p.id !== S.org && (playing(p) || p.id in L.bal)).sort((a, b) => a.name.localeCompare(b.name, 'ru')).map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>`}
    <label>Что</label><select id="mp-kind"><option value="in">Отдали деньги</option><option value="out">Возврат денег</option><option value="charge">Списать с баланса</option></select>
    <div class="grid2"><div><label>Сколько, бат</label><input id="mp-amount" inputmode="numeric" placeholder="5000"></div><div><label>Когда</label><input id="mp-date" type="date" value="${todayIso()}"></div></div>
    <label>Комментарий</label><input id="mp-note" placeholder="например, перевод на карту">
    <div class="btns"><button class="btn" data-act="mPaySave" data-id="${esc(fixed || '')}">Сохранить</button><button class="btn ghost" data-act="mClose">Отмена</button></div>`;

  function mPersonSheet(id) {
    const L = ledgerNow(), b = L.bal[id] || 0;
    if (id === S.org) return mSheet(`<div class="row">${avaHtml(player(id), 48)}<div class="grow"><div class="ttl">${esc(name(id))}</div><div class="hint">Доля в играх идёт из депозита в клубе</div></div></div><div class="btns"><button class="btn ghost" data-act="mClose">Закрыть</button></div>`);
    mSheet(`<div class="row">${avaHtml(player(id), 48)}<div class="grow"><div class="ttl">${esc(name(id))}</div><div class="hint">${balHint(b)}</div></div>${balBig(b)}</div>
      <h3 style="margin-top:16px">История</h3>${moneyHistory(L, id)}
      ${S.me.admin ? `<h3 style="margin-top:16px">Внести деньги</h3>${moneyPayForm(id, L)}` : '<div class="btns"><button class="btn ghost" data-act="mClose">Закрыть</button></div>'}`, () => mPersonSheet(id));
  }

  function mPartSheet(id) {
    const L = ledgerNow(), g = mGameOf(L, S.view.id);
    if (!g) return;
    if (id === S.org) return mPersonSheet(id);
    const pay = courtPay(g.ev.id, id);
    mSheet(`<div class="row">${avaHtml(player(id), 48)}<div class="grow"><div class="ttl">${esc(name(id))}</div><div class="hint">Игра ${esc(dateLabel(g.ev.date))}. ${balWord(L.bal[id] || 0)}</div></div></div>
      <label>Доля в этой игре, бат. Пусто: как у всех</label><input id="mx-own" inputmode="numeric" placeholder="как у всех" value="${g.own[id] != null ? g.own[id] : ''}">
      <div class="hint">Остальные поделят оставшееся поровну</div>
      <label>Отдали на корте, бат. Пусто: не отдавали</label><input id="mx-cash" inputmode="numeric" placeholder="не отдавали" value="${pay ? esc(pay.amount) : ''}">
      <div class="hint">Отдали больше доли: остаток ляжет на баланс</div>
      <div class="btns"><button class="btn" data-act="mPartSave" data-id="${esc(id)}">Сохранить</button><button class="btn ghost" data-act="mPerson" data-id="${esc(id)}">Вся история</button></div>
      <div class="btns"><button class="btn danger" data-act="mPartDrop" data-id="${esc(id)}">Убрать из игры</button></div>`);
  }

  // add: пополнить, spend: списать без анонса, иначе только история
  function mClubSheet(mode) {
    const L = ledgerNow(), add = mode === 'add' || mode === 'spend';
    const rows = moneyAll().filter((m) => m.kind === 'club').map((m) => ({ date: m.date, text: m.note || 'Пополнение', sub: dateLabel(m.date), amount: Number(m.amount), del: m.tmp ? '' : m.id, wait: m.tmp ? m.id : '' }))
      .concat(L.games.filter((g) => g.cost).map((g) => ({ date: g.ev.date, text: 'Игра', sub: `${dateLabel(g.ev.date)}. ${gameLine(g)}`, amount: -g.cost })))
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.amount - b.amount));
    mSheet(`<h3>Депозит в клубе: ${baht(L.clubLeft)} бат</h3>
      ${mode === 'spend' ? `<label>Сколько списано, бат</label><input id="mk-amount" inputmode="numeric" placeholder="150">
        <label>Когда</label><input id="mk-date" type="date" value="${todayIso()}">
        <label>За что</label><input id="mk-note" value="Играл сам, без анонса">
        <div class="btns"><button class="btn" data-act="mClubSave" data-id="spend">Списать</button><button class="btn ghost" data-act="mClose">Отмена</button></div>` : ''}
      ${mode === 'add' ? `<label>Сколько внесено в клуб, бат</label><input id="mk-amount" inputmode="numeric" placeholder="50000">
        <label>Когда</label><input id="mk-date" type="date" value="${todayIso()}">
        <div class="btns"><button class="btn" data-act="mClubSave">Пополнить</button><button class="btn ghost" data-act="mClose">Отмена</button></div>` : ''}
      ${add && rows.length ? '<h3 style="margin-top:16px">История</h3>' : ''}
      ${rows.length ? moneyRows(rows) : ''}
      ${add ? '' : '<div class="btns"><button class="btn ghost" data-act="mClose">Закрыть</button></div>'}`, () => mClubSheet(mode));
  }

  function mAddSheet() {
    const L = ledgerNow(), g = mGameOf(L, S.view.id);
    if (!g) return;
    const rest = S.players.filter((p) => playing(p) && !g.players.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    mSheet(`<h3>Кто ещё сыграл</h3><div class="chips">${rest.map((p) => `<button class="chip" data-act="mAddPlayed" data-id="${esc(p.id)}">${avaHtml(p, 32)}${esc(p.name)}</button>`).join('') || '<span class="hint">Все уже в игре</span>'}</div>
      <div class="hint" style="margin-top:12px">Нового человека добавь во вкладке «Игроки»</div>
      <div class="btns"><button class="btn ghost" data-act="mClose">Готово</button></div>`);
  }

  // Списание с балансов мимо депозита (тренер): одна сумма с каждого отмеченного
  function mChargeSheet() {
    const L = ledgerNow(), ps = S.players.filter((p) => p.id !== S.org && (playing(p) || p.id in L.bal)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    mSheet(`<h3>Списать с балансов</h3><div class="hint">Мимо депозита в клубе, например за тренера. У каждого отмеченного баланс уменьшится на эту сумму</div>
      <label>С кого</label><div class="chips">${ps.map((p) => `<button class="chip" data-act="mChargePick" data-id="${esc(p.id)}" aria-pressed="false">${avaHtml(p, 32)}${esc(p.name)}</button>`).join('')}</div>
      <div class="grid2"><div><label>С каждого, бат</label><input id="mch-amount" inputmode="numeric" placeholder="725"></div><div><label>Когда</label><input id="mch-date" type="date" value="${todayIso()}"></div></div>
      <label>За что</label><input id="mch-note" value="Тренер">
      <div class="btns"><button class="btn" data-act="mChargeSave">Списать</button><button class="btn ghost" data-act="mClose">Отмена</button></div>`);
  }

  // Как считать игру: на странице сразу, на сервер очередью. Ответ сервера кладём, только когда за этой игрой больше ничего не ждёт
  const evWait = {};
  function mSaveEvMoney(id, m, what) {
    const put = (ev) => (S.events = S.events.map((e) => (e.id === id ? ev : e)));
    put(Object.assign({}, byId(S.events, id), { money: m }));
    evWait[id] = (evWait[id] || 0) + 1;
    moneyLater(what, async () => {
      const { event } = await api('eventMoney', { id, money: m });
      if (evWait[id] === 1) put(event);
    }, { done: () => evWait[id]-- });
  }
  // Отметить, что сыграл или не сыграл: убранного из турнира кладём в drop, добавленного не из турнира в add
  function mSetPlayed(g, ids, on, what) {
    const m = Object.assign({}, g.ev.money);
    let add = (m.add || []).filter((p) => !ids.includes(p)), drop = (m.drop || []).filter((p) => !ids.includes(p));
    ids.forEach((id) => {
      const linked = S.tournaments.some((t) => t.event === g.ev.id && (t.players || []).includes(id));
      if (on && !linked) add = add.concat(id);
      if (!on && linked) drop = drop.concat(id);
    });
    m.add = add;
    m.drop = drop;
    if (!on && m.own) {
      m.own = Object.assign({}, m.own);
      ids.forEach((id) => delete m.own[id]);
    }
    mSaveEvMoney(g.ev.id, m, what);
  }

  // Записи денег уходят на сервер в фоне, строго друг за другом: окно закрывается сразу, следующее можно вносить, не дожидаясь Google.
  // Пока запись в пути, она уже в балансах и в истории с пометкой «сохраняется», а Telegram переспросит перед закрытием.
  // add: запись, которую показать сразу; hide: id записи или cashKey, которые скрыть сразу. Не сохранилось: карточка во вкладке, а не только всплывашка
  let moneyQueue = Promise.resolve(), moneyBusy = 0, moneySeq = 0;
  const moneyLocal = [], moneyHide = [], moneyFailed = [];
  const cashKey = (ev, p) => 'cash:' + ev + '|' + p;
  // скрытие действует на записи, внесённые раньше него: «снял галочку» прячет и ещё не дошедшее «поставил»
  const hidden = (m) => moneyHide.some((h) => (m.seq || 0) < h.seq && (h.key === m.id || (m.event_id && h.key === cashKey(m.event_id, m.player_id))));
  const moneyAll = () => (S.money || []).concat(moneyLocal).filter((m) => !hidden(m));
  function moneyLater(what, job, o) {
    const { add, hide, done } = o || {}, seq = ++moneySeq;
    const rec = add && Object.assign({ id: 'tmp' + seq, seq, tmp: true, event_id: '', note: '' }, add), h = hide && { key: hide, seq };
    if (rec) moneyLocal.push(rec);
    if (h) moneyHide.push(h);
    if (moneyBusy++ === 0) guardClose(true);
    moneyQueue = moneyQueue.then(job).catch(async (e) => {
      moneyFailed.push({ what, why: e.message || String(e) });
      toast('Не сохранилось: ' + what, true);
      // ответ мог потеряться, а запись пройти: берём с сервера как есть
      try { const st = await api('state'); S.money = st.money; S.events = st.events; } catch (_) { /* карточка уже просит проверить */ }
    }).finally(() => {
      if (rec) moneyLocal.splice(moneyLocal.indexOf(rec), 1);
      if (h) moneyHide.splice(moneyHide.indexOf(h), 1);
      if (done) done();
      if (rec) document.querySelectorAll(`[data-wait="${rec.id}"]`).forEach((el) => el.remove());
      if (--moneyBusy) return;
      if (!timers.size && !sending.size) guardClose(false);
      // перерисовка, только когда всё ушло: не мигают ещё не отправленные галочки и не стирается поле, в котором пишут
      const a = document.activeElement, typing = a && $app.contains(a) && /INPUT|SELECT|TEXTAREA/.test(a.tagName) && a.type !== 'checkbox';
      if (!typing && ((S.tab === 'money' && !S.view) || (S.view && S.view.type === 'mgame'))) render();
    });
  }
  const moneyFailHtml = () => (moneyFailed.length ? `<div class="card"><h3 class="mminus">Не сохранилось</h3>${moneyFailed.map((f) => `<div class="hint">${esc(f.what)}. ${esc(f.why)}</div>`).join('')}
    <div class="hint" style="margin-top:8px">Проверь историю: если записи нет, внеси заново</div><div class="btns"><button class="btn ghost" data-act="mFailOk">Понятно</button></div></div>` : '');

  // Галочка «отдали на корте»: сервер приводят к последней галочке, поэтому быстрое «поставил, снял» тоже сходится
  function mCash(el) {
    const g = mGameOf(ledgerNow(), S.view.id), id = el.dataset.cash, on = el.checked;
    if (!g) return;
    const what = `${name(id)}, на корте ${baht(g.shares[id])}`, job = async () => {
      const pay = courtPay(g.ev.id, id, S.money || []);
      if (on && !pay) S.money = (await api('savePay', { pay: { kind: 'pay', player_id: id, event_id: g.ev.id, date: g.ev.date, amount: g.shares[id] } })).money;
      if (!on && pay) S.money = (await api('deletePay', { id: pay.id })).money;
    };
    moneyLater(on ? what : what + ', снять', job, on ? { add: { kind: 'pay', player_id: id, event_id: g.ev.id, date: g.ev.date, amount: String(g.shares[id]) } } : { hide: cashKey(g.ev.id, id) });
  }

  const MONTH = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
  const RES = { w: 'В', l: 'П', d: 'Н' };
  const res = (f, g) => (f > g ? 'w' : f < g ? 'l' : 'd');
  const shift = (iso, days, months) => { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + days); d.setUTCMonth(d.getUTCMonth() + months); return d.toISOString().slice(0, 10); };
  const caret = '<svg class="caret" viewBox="0 0 10 10" aria-hidden="true"><path d="M1.5 3.5 5 7l3.5-3.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  // нажимаемое: вправо откроется другой экран, вниз раскроется здесь же; голубой кружок с синей стрелкой
  const chev = (d, sm) => `<span class="ic${sm ? ' sm' : ''}" aria-hidden="true"><svg viewBox="0 0 10 10"><path d="${d}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
  const goIc = chev('M3.5 1.5 7 5l-3.5 3.5'), openIc = chev('M1.5 3.5 5 7l3.5-3.5');
  // то же в строке таблицы: последним столбцом, кружок поменьше
  const goCell = `<span class="go">${chev('M3.5 1.5 7 5l-3.5 3.5', 1)}</span>`, openCell = `<span class="go">${chev('M1.5 3.5 5 7l3.5-3.5', 1)}</span>`;
  const kindName = (t) => (t.kind === 'game' ? 'Игра' : numbered(t, E.FORMATS[t.format].title));
  const scoreText = (t) => E.SCORING[t.scoring].text(t.target);
  const W = { match: ['матч', 'матча', 'матчей'] };
  const wdl3 = (x) => `${x.w}-${x.d}-${x.l}`;

  // Месяц «m:2026-12» и квартал «q:2026-4»: точные границы, сравнение с прошлым месяцем или кварталом
  const QN = ['I', 'II', 'III', 'IV'], MONTH_IN = ['январе', 'феврале', 'марте', 'апреле', 'мае', 'июне', 'июле', 'августе', 'сентябре', 'октябре', 'ноябре', 'декабре'];
  function periodOf(k) {
    const [p, ym] = k.split(':'), [y, n] = ym.split('-').map(Number), q = p === 'q', len = q ? 3 : 1;
    const from = `${y}-${String(q ? 3 * n - 2 : n).padStart(2, '0')}-01`, pf = shift(from, 0, -len), pm = Number(pf.slice(5, 7));
    const year = y === Number(todayIso().slice(0, 4)) ? '' : ' ' + y, nm = q ? QN[n - 1] + ' квартал' : MONTH[n - 1];
    return { range: [from, shift(shift(from, 0, len), -1, 0)], prev: [pf, shift(from, -1, 0)], title: nm[0].toUpperCase() + nm.slice(1) + year,
      label: 'За ' + nm + year, prevText: q ? `в ${QN[(pm + 2) / 3 - 1]} квартале` : `в ${MONTH_IN[pm - 1]}` };
  }
  const periodLabel = (k) => (k.includes(':') ? periodOf(k).label : PERIODS.find(([x]) => x === k)[2]);
  const periodPrev = (k) => (k.includes(':') ? periodOf(k).prevText : PERIODS.find(([x]) => x === k)[3]);
  // Месяцы с играми и текущий, от свежих к старым
  function periodGroups(all) {
    const ms = [...new Set(all.map((t) => 'm:' + t.date.slice(0, 7)).concat(curMonth(), S.st.period.startsWith('m:') ? S.st.period : []))].sort().reverse();
    return `<optgroup label="По месяцам">${ms.map((k) => `<option value="${k}"${S.st.period === k ? ' selected' : ''}>${esc(periodOf(k).title)}</option>`).join('')}</optgroup>`;
  }

  function stRange() {
    const st = S.st;
    if (st.period.includes(':')) return periodOf(st.period).range;
    if (st.period === 'all') return ['', ''];
    if (st.period === 'custom') return [st.from, st.to];
    return periodOf(curMonth()).range;
  }
  const inRange = (iso, [from, to]) => (!from || iso >= from) && (!to || iso <= to);
  const scoreOk = (t) => {
    const [p, a, b] = (S.st.score || '').split(':');
    return p === 'u' ? t.unit === a : p === 'x' ? t.scoring === a && String(t.target) === b : true;
  };
  // фильтры шапки, кроме периода: «Турниры / Игры», формат (у турниров), как считали счёт. По ним и «Лучшие моменты»
  const inFilters = (t) => t.kind === S.st.kind && (S.st.kind === 'game' || !S.st.format || t.format === S.st.format) && scoreOk(t);
  const inSection = (t) => inFilters(t) && inRange(t.date, stRange()) && (!S.st.tour || t.id === S.st.tour);

  const stPl = (id, who) => `<span class="pl${id === who ? ' me' : ''}">${avaHtml(player(id), 22)}<span>${esc(name(id))}</span></span>`;
  // своя пара: сначала сам игрок, потом напарник
  const stTeam = (ids, who, right) => `<span class="team${right ? ' r' : ''}">${ids.slice().sort((x, y) => (y === who) - (x === who)).map((id) => stPl(id, who)).join('')}</span>`;

  // Профиль доской: на бумажке ник и часы, карандаш правит своё имя и фото; полароид с аватаркой выбирает, чью статистику смотреть
  function stPerson(who, all) {
    const p = player(who) || { name: '?' }, mine = tgPlayer(S.me.id), own = mine && who === mine.id, hours = Math.round(hoursOf(who, all.filter((t) => t.places[who] != null)) * 10) / 10;
    // длинное «Имя Фамилия» в две строки, фото чуть меньше: иначе полароид шире доски
    const sp = p.name.indexOf(' '), nm = p.name.length > 8 && sp > 0 ? [p.name.slice(0, sp), p.name.slice(sp + 1)] : [p.name];
    return `<div class="cork bhead prof"><div class="note"><span class="hpin"></span><h2>Профиль</h2>${own ? '<button class="pen" data-act="profEdit" aria-label="Изменить имя и фото">✎</button>' : ''}
        <div>${p.username ? '@' + esc(p.username) : 'без ника в Telegram'}</div><div>${hours ? hrsTxt(hours) + ' на корте' : 'на корте ещё не был'}</div></div>
      <button class="art polar" data-act="stPeople" aria-label="Чья статистика: ${esc(p.name)}"><span class="hpin"></span>${avaHtml(p, nm.length > 1 ? 54 : 60)}<span class="pn"><span>${nm.map(esc).join('<br>')}</span>${caret}</span></button></div>
      ${mine && !own && all.some((t) => t.places[mine.id] != null) ? '<button class="link" data-act="stHome">Вернуться к себе</button>' : ''}`;
  }

  // Профиль: своё фото и имя. Чужие меняет админ во вкладке «Управление»
  function meSheet() {
    const me = tgPlayer(S.me.id), el = document.getElementById('sheet');
    if (!me) return;
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Профиль"><div class="row"><h3 class="grow">Профиль</h3><button class="icon" data-act="scoreClose" aria-label="Закрыть">✕</button></div>
      <div class="pedit"><label class="pava" aria-label="Сменить фото">${avaHtml(me, 88)}<input type="file" accept="image/*" data-myphoto="1" hidden><span class="link">Сменить фото</span></label>
        <label for="me-name">Имя в турнирах</label><input id="me-name" value="${esc(me.name)}" maxlength="30" autocomplete="off">
        <div class="hint">Так тебя видят в таблицах, анонсах и карточках. Если имя совпадёт с чужим, приложение попросит другое</div>
        <div class="btns"><button class="btn" data-act="profSave">Сохранить</button><button class="btn ghost" data-act="scoreClose">Отмена</button></div></div></div>`;
    el.hidden = false;
    el.onclick = (e) => { if (e.target === el) ACTIONS.scoreClose(); };
  }

  const stPerLabel = () => { const st = S.st; return st.period === 'custom' ? `С ${st.from ? day(st.from) : '…'} по ${day(st.to || todayIso())}` : st.period.startsWith('m:') ? periodOf(st.period).title : periodLabel(st.period); };
  const lc = (x) => x.charAt(0).toLowerCase() + x.slice(1);
  // Сводка фильтров под заголовком «С кем и против кого» и сколько из них не по умолчанию: число на кнопке
  function stSummary(all) {
    const st = S.st, tc = st.tour && all.find((t) => t.id === st.tour), fmt = st.kind === 'tour' && st.format;
    const per = tc ? `${st.kind === 'game' ? 'игра' : 'турнир'} ${day(tc.date)}` : lc(stPerLabel());
    const text = [st.kind === 'game' ? 'Игры' : 'Турниры', per, fmt ? lc(E.FORMATS[fmt].title) : '', st.score ? lc(scoreLabel(st.score)) : ''].filter(Boolean).join(', ');
    return { text, n: (st.kind !== 'tour') + !!(tc || st.period !== curMonth()) + !!fmt + !!st.score };
  }
  // Фильтры в шторке снизу. Шторка вне render(), поэтому render() перерисовывает её, пока открыта
  function stFilterSheet() {
    const el = document.getElementById('sheet');
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Фильтры"><h3>Фильтры</h3><div class="st">${stHead(S.st.who, statAll())}</div><div class="btns"><button class="btn" data-act="stFiltersClose">Готово</button></div></div>`;
    el.hidden = false;
    el.onclick = (e) => { if (e.target === el) ACTIONS.stFiltersClose(); };
  }
  const FUNNEL = '<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';

  function stHead(who, all) {
    const st = S.st, r = stRange(), today = todayIso(), month = st.period.startsWith('m:');
    const label = stPerLabel();
    // счёт только тот, что есть за период: фильтр подстраивается под сыгранное
    const fmts = [...new Set(all.filter((t) => t.kind === 'tour').map((t) => t.format))];
    const base = all.filter((t) => t.kind === st.kind && inRange(t.date, r) && (st.kind === 'game' || !st.format || t.format === st.format));
    const exact = [...new Set(base.map((t) => 'x:' + t.scoring + ':' + t.target))].sort();
    const opt = (k) => `<option value="${k}"${st.score === k ? ' selected' : ''}>${esc(scoreLabel(k))}</option>`;
    const group = (unit, title) => {
      const xs = exact.filter((k) => E.SCORING[k.split(':')[1]].unit === unit);
      return xs.length ? `<optgroup label="${title}">${opt('u:' + unit)}${xs.map(opt).join('')}</optgroup>` : '';
    };
    const tours = all.filter((t) => t.kind === st.kind && t.places[who] != null), ti = tours.findIndex((t) => t.id === st.tour), tc = tours[ti];
    const tn = (t) => `${day(t.date)}, ${t.name || (t.kind === 'game' ? 'игра' : E.FORMATS[t.format].title.toLowerCase())}`;
    const next = tc ? ti < tours.length - 1 : month && monthShift(st.period, 1) <= curMonth(), arrs = tc || month, act = tc ? 'stTour' : 'stMonth', what = tc ? (st.kind === 'game' ? 'Игра' : 'Турнир') : 'Месяц';
    const sel = (k) => (!tc && st.period === k ? ' selected' : '');
    return `<div class="filters"><div class="per">${arrs ? `<button class="arr" data-act="${act}" data-id="-1" aria-label="${what} раньше"${tc && ti === 0 ? ' disabled' : ''}>‹</button>` : ''}<label class="dd${tc || st.period !== curMonth() ? ' on' : ''}">${tc ? esc(tn(tc)) : label} ${caret}<select id="st-period" aria-label="Период или ${st.kind === 'game' ? 'игра' : 'турнир'}">${periodGroups(all).replace(/ selected/g, tc ? '' : ' selected')}${PERIODS.map(([k, t]) => `<option value="${k}"${sel(k)}>${t}</option>`).join('')}
        ${tours.length ? `<optgroup label="${st.kind === 'game' ? 'Одна игра' : 'Один турнир'}">${tours.slice().reverse().map((t) => `<option value="t:${esc(t.id)}"${t === tc ? ' selected' : ''}>${esc(tn(t))}</option>`).join('')}</optgroup>` : ''}</select></label>${arrs ? `<button class="arr" data-act="${act}" data-id="1" aria-label="${what} позже"${next ? '' : ' disabled'}>›</button>` : ''}</div>
        ${st.kind === 'tour' ? `<label class="dd${st.format ? ' on' : ''}">${st.format ? E.FORMATS[st.format].title : 'Все форматы'} ${caret}<select id="st-format" aria-label="Формат"><option value="">Все форматы</option>${fmts.map((f) => `<option value="${f}"${st.format === f ? ' selected' : ''}>${E.FORMATS[f].title}</option>`).join('')}</select></label>` : ''}
        <label class="dd${st.score ? ' on' : ''}">${esc(scoreLabel(st.score))} ${caret}<select id="st-score" aria-label="Как считали счёт">${opt('')}${group('points', 'Очки')}${group('games', 'Геймы')}</select></label></div>
      ${st.period === 'custom' ? `<div class="grid2"><div><label for="st-from">С</label><input type="date" id="st-from" value="${esc(st.from)}"></div><div><label for="st-to">По</label><input type="date" id="st-to" value="${esc(st.to)}"></div></div>` : ''}`;
  }

  // Турнир закончен или прошёл: только тогда медаль на доске
  const over = (t) => { const x = byId(S.tournaments, t.id); return !!x && (x.finished || x.date < todayIso()); };
  // Пробковая доска: медали за 1-3 места, билетики за остальные. Стрелками по одному турниру, новый падает сверху
  const JIT = [-3, 2, -1.5, 3, -2.5, 1.5, 2.5, -2], TICK = { 1: 'var(--gold)', 2: 'var(--silver)', 3: 'var(--bronze)' };
  const SPARKS = [[6, 58, 16, 0], [88, 52, 22, -.7], [16, 92, 12, -1.4], [90, 90, 14, -.4], [26, 40, 10, -1.9], [74, 36, 12, -1.1]];
  const flyFrom = (fly, from) => {
    const a = from.querySelector('svg').getBoundingClientRect(), b = fly.querySelector('svg').getBoundingClientRect();
    return `translate(${a.left + a.width / 2 - b.left - b.width / 2}px, ${a.top + a.height / 2 - b.top - b.height / 2}px) scale(${a.width / b.width}) rotate(${from.style.getPropertyValue('--r')})`;
  };
  function medalShow(v) {
    const [id, ps] = v.split('|'), p = Number(ps), t = byId(S.tournaments, id), from = [...document.querySelectorAll('.cork .it')].find((x) => x.dataset.id === v);
    if (!t || document.querySelector('.mshow')) return;
    const [yy, mm, dd] = t.date.split('-').map(Number), still = matchMedia('(prefers-reduced-motion: reduce)').matches, el = document.createElement('div');
    const art = p <= 3 ? `<svg viewBox="0 0 120 198" aria-hidden="true"><linearGradient id="shg"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="#fff" stop-opacity=".9"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient><clipPath id="msh"><circle cx="60" cy="152" r="42"/></clipPath>${medalBody(p, medalRing(t.format, t.date))}<g clip-path="url(#msh)"><rect class="shn" x="0" y="96" width="26" height="120" fill="url(#shg)"/></g></svg>` : ticketSvg(p, t.format, t.date);
    el.className = 'mshow p' + Math.min(p, 4);
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', medalAria(p, t.format, t.date));
    el.innerHTML = `<button class="mshut" data-act="medalHide" aria-label="Закрыть"></button>
      <div class="mstage"><span class="rays"></span><span class="mglow"></span><div class="mfly"><div class="msway">${art}</div></div>
        ${SPARKS.map(([x, y, s, d]) => `<svg class="spk" viewBox="0 0 24 24" style="left:${x}%;top:${y}%;width:${s}px;animation-delay:${d}s" aria-hidden="true"><path d="M12 0l2.6 9.4L24 12l-9.4 2.6L12 24l-2.6-9.4L0 12l9.4-2.6z" fill="#fff"/></svg>`).join('')}</div>
      <div class="mcap"><b>${esc(numbered(t, t.name || E.FORMATS[t.format].title))}</b><span class="mtags"><span class="mtag pl">${p}-е место</span>${t.name ? `<span class="mtag">${esc(E.FORMATS[t.format].title)}</span>` : ''}<span class="mtag">${dd} ${C.MONTHS[mm - 1]} ${yy}</span></span></div>`;
    document.body.appendChild(el);
    el._from = from;
    if (from && !still) {
      el.querySelector('.mfly').animate([{ transform: flyFrom(el.querySelector('.mfly'), from) }, { transform: 'none' }], { duration: 750, easing: 'cubic-bezier(.2, 1.2, .35, 1)' });
      from.style.visibility = 'hidden';
    }
    if (tg && tg.HapticFeedback) tg.HapticFeedback.notificationOccurred('success');
    el.querySelector('.mshut').focus();
  }
  function medalHide() {
    const el = document.querySelector('.mshow:not(.out)');
    if (!el) return;
    const fly = el.querySelector('.mfly'), from = el._from && el._from.isConnected ? el._from : null, done = () => { el.remove(); if (el._from) el._from.style.visibility = ''; };
    el.classList.add('out');
    fly.getAnimations().forEach((a) => a.cancel());
    if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) return el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'forwards' }).finished.then(done);
    fly.animate([{ transform: 'none' }, { transform: flyFrom(fly, from) }], { duration: 420, easing: 'cubic-bezier(.5, 0, .75, .2)', fill: 'forwards' }).finished.then(done);
  }
  function stMedals(who, all) {
    const mine = all.filter((t) => t.kind === 'tour' && t.places[who] != null && over(t));
    if (!mine.length) return '';
    const month = curMonth().slice(2), inM = mine.filter((t) => t.date.slice(0, 7) === month), both = inM.length && inM.length < mine.length;
    const scope = both ? S.st.bscope || 'month' : inM.length ? 'month' : 'all', items = scope === 'month' ? inM : mine, n = items.length;
    // медали не мельчают: больше рядов, а в ряду наслаиваются, новая сверху
    const upto = S.st.bupto == null || S.st.bupto >= n ? n - 1 : S.st.bupto, rows = n <= 3 ? 1 : n <= 12 ? 2 : 3, cols = Math.ceil(n / rows), anim = S.bAnim;
    S.bAnim = false;
    const its = items.slice(0, upto + 1).map((t, k) => {
      const p = t.places[who], f = cols > 1 ? (k % cols) / (cols - 1) : 0, top = Math.floor(k / cols) * 176 + 16 + (p > 3 ? 14 : 0);
      return `<button class="it${p > 3 ? ' tk' : ''}${anim && k === upto ? ' drop' : ''}" data-act="medalShow" data-id="${esc(t.id + '|' + p)}" aria-label="${esc(medalAria(p, t.format, t.date))}" style="left:min(${(k % cols) * 104}px, calc((100% - 96px) * ${f.toFixed(3)}));top:${top}px;--r:${JIT[k % JIT.length]}deg;z-index:${k + 1}">${p <= 3 ? medalSvg(p, t.format, t.date) : ticketSvg(p, t.format, t.date)}</button>`;
    }).join('');
    const cur = items[upto], seg = both ? `<div class="seg small">${[['month', MONTH[Number(month.slice(5)) - 1]], ['all', 'Всё время']].map(([k, l]) => `<button class="${scope === k ? 'on' : ''}" data-act="bScope" data-id="${k}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div>` : '';
    return `<div class="card"><div class="row"><h3 class="grow">Медали</h3>${seg}${info('medals')}</div>
      <div class="cork" style="height:${rows * 176 + 44}px">${its}</div>
      <div class="rnav bnav"><button class="arr" data-act="bStep" data-id="-1" aria-label="Раньше"${upto > 0 ? '' : ' disabled'}>‹</button>
        <span class="grow"><b>${day(cur.date)}, ${esc(E.FORMATS[cur.format].title.toLowerCase())}, ${cur.places[who]}-е</b>
          <span class="ticks">${items.map((t, k) => `<button class="tick${k === upto ? ' on' : ''}" data-act="bTo" data-id="${k}" aria-label="${esc(medalAria(t.places[who], t.format, t.date))}"><i style="background:${k <= upto ? TICK[t.places[who]] || '#e8dcc0' : 'transparent'}"></i></button>`).join('')}</span></span>
        <button class="arr" data-act="bStep" data-id="1" aria-label="Позже"${upto < n - 1 ? '' : ' disabled'}>›</button></div></div>`;
  }

  // Сыгранные турниры: место медалью или «4/8», на сколько сыграл и как сдвинулся рейтинг. Нажатие раскрывает матчи
  // Лучшие моменты за всё время, только турниры: маленькие плитки, по нажатию подробности под ними
  function stWins(who, list) {
    const r = ['', ''];
    const h = E.highlights(list, who, { from: '', to: '', prev: null, months: true }), out = [];
    const both = h.big.points && h.big.games;
    [['points', 'по очкам', ' в очках'], ['games', 'по геймам', ' в геймах']].forEach(([unit, word, tail]) => {
      const m = h.big[unit];
      if (!m) return;
      const mates = m.mine.filter((x) => x !== who);
      out.push({ k: 'Крупнейшая победа' + (both ? tail : ''), b: `${m.f}:${m.g}`, u: word, c: m.t.kind, s: `${kindName(m.t)}, ${day(m.t.date)}${mates.length ? ', в паре: ' + mates.map(name).join(', ') : ''}` });
    });
    if (h.streak) out.push({ k: 'Серия побед', b: h.streak.best, u: E.plural(h.streak.best, 'матч подряд', 'матча подряд', 'матчей подряд'), s: h.streak.now >= 2 ? `Сейчас ${h.streak.now} подряд` : 'Лучшая за всё время' });
    if (h.dry) out.push({ k: 'Сухие победы', b: h.dry.n, u: E.plural(h.dry.n, 'раз', 'раза', 'раз'), s: `Последняя ${h.dry.last.f}:0, ${kindName(h.dry.last.t)}, ${day(h.dry.last.t.date)}` });
    if (h.top) out.push({ c: 'tour', k: h.top.places[who] === 1 ? 'Победа в турнире' : 'Лучший турнир', b: `${h.top.places[who]} место из ${h.top.n}`, s: `${kindName(h.top)}, ${day(h.top.date)}` });
    {
      const rt = rateTops(who, r), lbl = 'за всё время';
      if (rt.grow) out.push({ c: 'tour', k: 'Рост рейтинга', b: `${rt.grow.pl} место`, s: `${sgn(rt.grow.d)}${lbl ? ' ' + lbl : ''}: с ${n2(rt.grow.from)} до ${n2(rt.grow.to)}` });
      if (rt.even) out.push({ c: 'tour', k: 'Ровная игра', b: `${rt.even.pl} место`, s: `все турниры сыграны на уровне от ${n2(rt.even.lo)} до ${n2(rt.even.hi)}` });
    }
    if (h.grow) out.push({ k: 'Доля побед растёт', b: pct(h.grow.now), s: `${periodPrev(S.st.period)}: ${pct(h.grow.before)}` });
    if (h.month) out.push({ k: 'Лучший месяц', b: MONTH[h.month.month], s: `${pct(h.month.rate)} побед, ${cnt(h.month.played, ...W.match)}` });
    if (h.leader) out.push({ c: h.leader.m.t.kind, k: 'Победа над лидером', b: name(h.leader.id), s: `выигрывает ${pct(h.leader.rate)} матчей, а тут ${h.leader.m.f}:${h.leader.m.g}` });
    if (!out.length) return '';
    const o = out[S.st.wopen], cap = (x) => x[0].toUpperCase() + x.slice(1);
    return `<div class="card"><div class="row"><h3 class="grow">Лучшие моменты</h3>${info('wins')}</div><div class="wins">${out.map((x, i) => `<button class="win${S.st.wopen === i ? ' on' : ''}" data-act="winOpen" data-id="${i}" aria-expanded="${S.st.wopen === i}"><span class="k">${esc(x.k)}</span><b>${esc(x.b)}</b></button>`).join('')}</div>
      ${o ? `<div class="wdet"><b>${esc(o.k)}: ${esc(o.b)}${o.u ? ' ' + esc(o.u) : ''}</b>. ${esc(cap(o.s))}</div>` : ''}</div>`;
  }

  // Сортировка таблицы по заголовку: первое нажатие по убыванию, второе переворачивает
  function sortHead(scope, k, title, cur) {
    const on = cur.k === k;
    return `<button class="h${on ? ' on' : ''}" data-act="stSort" data-id="${scope}|${k}">${title}${on ? `<i class="ar ${cur.dir < 0 ? 'dn' : 'up'}"></i>` : ''}</button>`;
  }
  function sortRows(rows, cur) {
    const val = (x) => (cur.k === 'name' ? 0 : x[cur.k] == null ? -1 : x[cur.k]);
    return rows.slice().sort((x, y) => x.few - y.few || cur.dir * (val(x) - val(y)) || y.n - x.n);
  }

  // Напарники или соперники таблицей: В-Н-П и проценты по каждой сущности столбцами, сортировка по заголовку.
  // Соперники трёх видов: по одному, пары соперников (оба вместе) и пара на пару (мой напарник и их пара).
  // Напарники двух: по одному и пара на пару. «Пары» у напарника нет: напарник всегда один
  const RMODES = [['one', 'По одному'], ['pair', 'Пары'], ['duo', 'Пара на пару']], PMODES = [['one', 'По одному'], ['duo', 'Пара на пару']];
  function stPeople(who, ms, rivals) {
    const mode = rivals ? S.st.rmode : S.st.pmode, them = (m) => m.them.slice().sort(), mate = (m) => m.mine.filter((id) => id !== who);
    // группы: ключ и матчи; у «по одному» каждый человек своя группа, у пар вся пара одна группа
    const by = {}, put = (k, m) => (by[k] = (by[k] || []).concat(m));
    ms.forEach((m) => {
      if (!rivals && mode === 'one') mate(m).forEach((id) => put(id, m));
      else if (!rivals) { if (mate(m).length) put(mate(m).join('|') + '>' + them(m).join('|'), m); }
      else if (mode === 'one') m.them.forEach((id) => put(id, m));
      else if (mode === 'pair') put(them(m).join('|'), m);
      else put(mate(m).join('|') + '>' + them(m).join('|'), m);
    });
    const keys = Object.keys(by), scope = rivals ? 'rivals' + mode : mode === 'one' ? 'partners' : 'partners' + mode;
    const seg = `<div class="seg small">${(rivals ? RMODES : PMODES).map(([k, t]) => `<button class="${mode === k ? 'on' : ''}" data-act="${rivals ? 'stRmode' : 'stPmode'}" data-id="${k}">${t}</button>`).join('')}</div>`;
    if (!keys.length) return seg + '<div class="hint">С такими фильтрами никого. Выбери период подлиннее или другой счёт</div>';
    const win = winUnit(ms), cur = S.st.psort[scope] || (S.st.psort[scope] = { k: 'win', dir: rivals ? 1 : -1 });
    let shares = unitsOf(ms).filter(isShare);
    const rows = sortRows(keys.map((key) => {
      const l = by[key], x = unitOf(l, 'rounds'), row = { key, n: l.length, few: l.length < E.MIN_MATCHES, wdl: wdl3(x), win: unitOf(l, win).rate };
      shares.forEach((k) => { const u = unitOf(l, k); row[k] = u.n ? u.rate : null; });
      return row;
    }), cur);
    const avas = (ids) => ids.map((id) => avaHtml(player(id), 22)).join('');
    const many = `<div class="hint" style="margin-top:8px">${rivals ? (mode === 'one' ? 'Разных соперников' : mode === 'pair' ? 'Разных пар' : 'Разных встреч') : mode === 'one' ? 'Разных напарников' : 'Разных встреч'}: <b style="color:var(--text)">${keys.length}</b></div>`;
    const nameCell = (key) => {
      if (mode === 'one') return `<span class="tn row" style="gap:6px">${avaHtml(player(key), 24)}<b>${esc(name(key))}</b></span>`;
      const [mine, their] = mode === 'pair' ? [[], key.split('|')] : key.split('>').map((x) => x.split('|').filter(Boolean));
      return `<span class="tn">${miniCourt([who].concat(mine), their)}</span>`;
    };
    const head = mode !== 'one' ? 'Кто с кем' : rivals ? 'Соперник' : 'Напарник';
    const shown = S.st.all[scope + S.st.kind] ? rows : rows.slice(0, 8);
    shares = shares.filter((k) => shown.some((x) => x[k] != null));
    return `${seg}${many}<div class="tt people${mode === 'one' ? '' : ' duo'}" style="grid-template-columns:minmax(56px,1fr) auto auto${' auto'.repeat(shares.length + (mode === 'one'))}"><span class="h l">${head}</span>${sortHead(scope, 'n', 'В-Н-П', cur)}${sortHead(scope, 'win', wrHead(win), cur)}${shares.map((k) => sortHead(scope, k, wrHead(k), cur)).join('')}${mode === 'one' ? '<span class="h"></span>' : ''}
      ${shown.map((x) => `<${mode === 'one' ? `button class="trow${x.few ? ' few' : ''}" data-act="stWho" data-id="${esc(x.key)}"` : `div class="trow${x.few ? ' few' : ''}"`}>${nameCell(x.key)}
        <span class="r">${x.wdl}</span><span class="r pc">${pct(x.win)}</span>${shares.map((k) => `<span class="r">${x[k] == null ? '' : pct(x[k])}</span>`).join('')}${mode === 'one' ? goCell : ''}</${mode === 'one' ? 'button' : 'div'}>`).join('')}</div>
      ${rows.length > 8 ? `<button class="link" data-act="stAll" data-id="${scope + S.st.kind}">${S.st.all[scope + S.st.kind] ? 'Свернуть' : `Все ${rows.length}`}</button>` : ''}`;
  }

  /* ---------- рейтинг: сила игры по всем турнирам ---------- */

  const RCOL = ['#4a9df8', '#fa8c4a', '#3fc9a8', '#b896ff'];
  const r2 = (x) => Math.round(x * 100) / 100;
  const n2 = (x) => r2(x).toFixed(2).replace('.', ',');
  const sgn = (x, d = 2) => { const f = 10 ** d, v = Math.round(x * f) / f; return (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d).replace('.', ','); };
  const toneCls = (x) => (r2(x) > 0 ? 'up' : r2(x) < 0 ? 'dn' : '');
  // В рейтинге турниры (личные и постоянными парами), завершённые или прошедшие: идущий турнир рейтинг не двигает. Игры нет
  const rateKey = (t) => t.date + '|' + (t.started || '') + '|' + t.id;
  const rateSrc = () => S.tournaments.filter((t) => E.RATED[t.format] && !isGame(t) && (t.finished || t.date < todayIso())).sort((a, b) => (rateKey(a) < rateKey(b) ? -1 : 1));
  let rMemo = { sig: null, v: null };
  function ratingAll() {
    const src = rateSrc(), sig = src.map((t) => t.id + ':' + (t.rev || 0) + ':' + (t.finished ? 1 : 0)).join(',') + todayIso();
    if (rMemo.sig !== sig) rMemo = { sig, v: E.rating(src.map(E.statTour).filter(Boolean)) };
    return rMemo.v;
  }
  // Шаг турнира t: из общего расчёта, а у идущего как если бы его закончили сейчас
  function tourStep(t) {
    if (!E.RATED[t.format] || isGame(t)) return null;
    const own = ratingAll().steps.find((x) => x.id === t.id);
    if (own) return { step: own, rated: true };
    const st = E.statTour(t);
    if (!st) return null;
    const before = rateSrc().filter((x) => x.id !== t.id && rateKey(x) < rateKey(t)).map(E.statTour).filter(Boolean);
    return { step: E.rating(before.concat(st)).steps.find((x) => x.id === t.id), rated: false };
  }
  // Рост рейтинга за период и ровная игра (меньше всех разница между лучшим и худшим турниром, от 4 турниров).
  // Место человека, только если он в тройке лучших: падений и последних мест не показываем
  function rateTops(who, range) {
    const by = {};
    ratingAll().steps.filter((x) => inRange(x.date, range)).forEach((x) => Object.entries(x.rows).forEach(([p, q]) => (by[p] = by[p] || []).push(q)));
    // v: чем больше, тем лучше; при равенстве место общее
    const top = (xs, min) => { const me = xs.find((x) => x.p === who), pl = me && 1 + xs.filter((x) => x.v > me.v).length; return xs.length >= min && pl <= 3 ? Object.assign(me, { pl }) : null; };
    const grow = Object.entries(by).map(([p, qs]) => {
      const from = r2(E.levelOf(qs[0].isNew ? qs[0].after : qs[0].before)), to = r2(E.levelOf(qs[qs.length - 1].after));
      return { p, from, to, d: r2(to - from), v: r2(to - from) };
    }).filter((x) => x.d > 0);
    const even = Object.entries(by).filter(([, qs]) => qs.length >= 4).map(([p, qs]) => { const on = qs.map((q) => r2(E.levelOf(q.res))); const lo = Math.min(...on), hi = Math.max(...on); return { p, lo, hi, v: -r2(hi - lo) }; });
    return { grow: top(grow, 1), even: top(even, 4) };
  }

  // Числа расчёта турнира для человека. Части шага 1 округлены так, чтобы сумма на экране сходилась. Их же берёт «i» рейтинга
  function rateNums(step, p) {
    const q = step.rows[p], K = E.RATING, vo = r2(q.vo), vp = r2(q.vp), wp = r2(vp * K.win), vk = r2((1 - K.w) * vo + K.w * wp);
    const t = r2(E.levelOf(q.res)), b = r2(E.levelOf(q.before)), a = r2(E.levelOf(q.after));
    return { q, vo, vp, wp, vk, lv: r2(K.scale * vk), t, b, a, d: r2(a - b), gr: q.grow ? K.grow : 0, fl: r2(E.levelOf(step.field)), sh: Math.round(q.share * 100), first: Object.values(step.rows).every((y) => y.isNew) };
  }

  // Расчёт турнира для человека: на сколько сыгран турнир, как сдвинулся рейтинг и вклад каждого матча.
  // В матчах вклад считается из показанных чисел
  function rateExplain(step, p) {
    const x = rateNums(step, p), { q, vo, wp, vk, lv, t, b, a, fl, d, first } = x, K = E.RATING, tour = byId(S.tournaments, step.id);
    const k = (v) => String(r2(v)).replace('.', ','), par = (v) => (r2(v) < 0 ? sgn(v) : n2(v));
    const line = (v, text, cls, total) => `<div class="fl${total ? ' tot' : ''}"><b class="${cls || ''}">${v}</b><span>${text}</span></div>`;
    const s1 = [
      line(sgn(vo), 'очки за матч<small>из таблицы по матчам ниже</small>', toneCls(vo)),
      line(sgn(wp), `победы в очках<small>${sgn(x.vp)} за матч × ${k(K.win)}</small>`, toneCls(wp)),
      line(sgn(vk), `результат в очках<small>${k(1 - K.w)} × ${par(vo)} + ${k(K.w)} × ${par(wp)}</small>`, toneCls(vk), true),
      line(sgn(lv), `результат в уровнях<small>${par(vk)} × ${k(K.scale)}</small>`, toneCls(lv)),
      line(n2(fl), `средний на турнире<small>${first ? 'первый турнир, шкала начинается с ' + n2(K.base) : 'средний рейтинг пришедших'}</small>`),
      ...(q.pair ? (() => {
        const pl = r2(E.levelOf(q.pair.res)), pb = r2(E.levelOf(q.pair.before)), pd = r2(pl - pb);
        return [line((r2(r2(fl) + lv) === pl ? '= ' : '≈ ') + n2(pl), `пара сыграла на<small>${n2(fl)} ${lv < 0 ? '−' : '+'} ${n2(Math.abs(lv))}</small>`, '', true),
          line(n2(pb), `средний рейтинг пары<small>${q.pair.team.map((y) => esc(name(y)) + ' ' + n2(E.levelOf(step.rows[y].before))).join(', ')}</small>`),
          line(sgn(pd), `пара сыграла ${pd >= 0 ? 'выше' : 'ниже'} своего рейтинга<small>${n2(pl)} − ${n2(pb)}</small>`, toneCls(pd)),
          line((r2(b + pd) === t ? '= ' : '≈ ') + n2(t), `турнир сыгран на<small>${n2(b)} ${pd < 0 ? '−' : '+'} ${n2(Math.abs(pd))}: в паре силу не разделить, всем в паре поровну</small>`, '', true)];
      })() : [line((r2(r2(fl) + lv) === r2(t) ? '= ' : '≈ ') + n2(t), `турнир сыгран на<small>${n2(fl)} ${lv < 0 ? '−' : '+'} ${n2(Math.abs(lv))}</small>`, '', true)]),
    ];
    const s2 = q.isNew ? [line('= ' + n2(a), 'первый турнир: рейтинг сразу равен ему', '', true)] : (() => {
      const diff = r2(r2(t) - r2(b));
      return [line(sgn(diff), `${n2(t)} − ${n2(b)}: ${diff >= 0 ? 'выше' : 'ниже'} рейтинга`, toneCls(diff)),
        line('× ' + x.sh + '%', `вес: ${q.n} / (${q.n} + ${q.exp} прошлых ${E.plural(q.exp, 'матч', 'матча', 'матчей')})`),
        line('+ ' + n2(x.gr), 'рост за сыгранный турнир'),
        line((r2(r2(diff * q.share) + x.gr) === d ? '= ' : '≈ ') + sgn(d), `рейтинг ${n2(b)} → ${n2(a)}`, toneCls(d), true)];
    })();
    // матчи: итог матча − сила напарника + сила соперников = вклад, среднее вкладов = очки или победы в шаге 1.
    // Сила из этого турнира: очки за матч сверх среднего или победы за матч (+1 победа, 0 ничья, −1 поражение)
    const win = S.mt === 'win', vs = win ? step.s.vp : step.s.vo, dg = win ? 2 : 1, rd = (x) => Math.round(x * 10 ** dg) / 10 ** dg;
    const num = (x) => sgn(x, dg), at = (x) => (x == null ? 0 : rd(vs[x] || 0)), list = E.ratingMatches(step, p);
    let sum = 0, exact = 0;
    const ms = list.map((m) => {
      const res = win ? Math.sign(m.f - m.g) : rd(m.got), mt = at(m.mate), op = rd(at(m.them[0]) + at(m.them[1])), c = rd(res - mt + op);
      sum += c;
      exact += (win ? res : m.got) - (vs[m.mate] || 0) + (vs[m.them[0]] || 0) + (vs[m.them[1]] || 0);
      return `<span class="nm"><span>${esc(m.mate == null ? '' : name(m.mate))}</span><small>${m.them.map((x) => esc(name(x))).join(', ')}</small></span><span class="sc ${m.f > m.g ? 'up' : m.f < m.g ? 'dn' : ''}">${m.f}:${m.g}</span><span>${win ? sgn(res, 0) : num(res).replace(/,0$/, '')}</span><span>${num(-mt)}</span><span>${num(op)}</span><b class="${toneCls(c)}">${num(c)}</b>`;
    });
    const odd = list.some((m) => m.f + m.g !== 16), same = Math.abs(sum - exact) < 0.6 / 10 ** dg;
    return `<div class="fx"><div class="fh"><b>${esc(name(p))}, ${tour ? day(tour.date) : ''}</b><span>${q.isNew ? 'первый турнир, ' + n2(a) : `${n2(b)} → ${n2(a)}, <b class="${toneCls(d)}">${sgn(d)}</b>`}</span></div>
      <div class="fs">1. На сколько сыгран турнир</div>${s1.join('')}
      <div class="fs">2. Как сдвинулся рейтинг</div>${s2.join('')}
      <div class="fs">По матчам</div>
      <div class="seg">${[['pts', 'Очки'], ['win', 'Победы']].map(([k, tt]) => `<button class="${(win ? 'win' : 'pts') === k ? 'on' : ''}" data-act="mTab" data-id="${k}">${tt}</button>`).join('')}</div>
      <div class="hint">${win ? 'Вклад = итог + напарник + соперники. Итог: победа +1, ничья 0, поражение −1' : `Вклад = разница + напарник + соперники${odd ? '. Счёт пересчитан на матч до 16 очков' : ''}`}. Напарник и соперники: их ${win ? 'победы' : 'очки'} за матч на этом турнире. У напарника с минусом: с тем, кто играл хорошо, выиграть легче</div>
      <div class="mt"><span class="mh">Напарник<small>соперники</small></span><span class="mh">Счёт</span><span class="mh">${win ? 'Итог' : 'Разн.'}</span><span class="mh">Нап.</span><span class="mh">Соп.</span><span class="mh">Вклад</span>${ms.join('')}
      <span class="sum">Сумма ${same ? '' : '≈ '}${sgn(exact)} / ${ms.length} = ${sgn(exact / ms.length)} за матч: это ${win ? 'победы' : 'очки'} в шаге 1${same ? '' : '. Строки округлены, поэтому сумма по ним чуть другая'}</span></div></div>`;
  }

  // «i» рейтинга: формула по шагам. Пример на последнем турнире того, чью статистику смотрят, числа те же, что в расчёте
  function rateInfo() {
    const who = S.st.who, all = ratingAll(), K = E.RATING, mine = all.steps.filter((y) => y.rows[who]);
    const step = mine.filter((y) => !y.rows[who].isNew && !y.pairs).pop() || mine.filter((y) => !y.pairs).pop() || mine.pop(), x = step ? rateNums(step, who) : null, n = x ? x.q.n : 0;
    const k = (v) => `<span class="k">${String(r2(v)).replace('.', ',')}</span>`, kv = (v) => String(r2(v)).replace('.', ',');
    const op = (v) => `<span class="op">${v}</span>`, ch = (v, c) => `<span class="ch${c ? ' ' + c : ''}">${v}</span>`, fr = (a, b) => `<span class="fr"><span>${a}</span><span>${b}</span></span>`;
    const eq = (...xs) => `<div class="eq">${xs.join('')}</div>`, ex = (v) => (v ? `<div class="ex">${v}</div>` : ''), note = (v) => `<div class="fn">${v}</div>`;
    const why = (c, v) => `<div class="why">${k(c)}<span>${v}</span></div>`, blk = (i, h, ...xs) => `<div class="blk"><div class="bh"><span>${i}</span>${h}</div>${xs.join('')}</div>`;
    const par = (v) => (r2(v) < 0 ? sgn(v) : n2(v)), pm = (v) => (sgn(v, 1)[0] === '0' ? '+' : '') + sgn(v, 1), eqs = (ok) => (ok ? '=' : '≈');
    const down = '<svg class="fa" viewBox="0 0 16 18" aria-hidden="true"><path d="M8 1v15M2 10l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
    let m1 = '';
    const m = x && E.ratingMatches(step, who)[0];
    if (m) {
      const rd = (v) => Math.round(v * 10) / 10, at = (q) => (q == null ? 0 : rd(step.s.vo[q] || 0)), res = rd(m.got), mt = at(m.mate), opp = rd(at(m.them[0]) + at(m.them[1]));
      m1 = `${m.f}:${m.g}${m.mate == null ? '' : ', напарник ' + esc(name(m.mate))}, соперники ${m.them.map((q) => esc(name(q))).join(' и ')}<br>${pm(res)} ${pm(-mt)} ${pm(opp)} = <b>${pm(res - mt + opp)}</b>`;
    }
    const sums = (v, w) => (x ? [op('='), fr(sgn(v * n), n), op('='), ch(sgn(w))] : []);
    const avg = Object.values(all.R).reduce((y, v) => y + E.levelOf(v), 0) / Object.keys(all.R).length;
    const tail = ['Доверие: 10% за каждый турнир в рейтинге, 100% с 10-го. После одного турнира рейтинг ещё грубый, к 10-му почти перестаёт уточняться',
      'Не пришёл: рейтинг стоит, линия на графике ровная, без точки',
      'Идущий турнир: рейтинг не двигает, считается после завершения',
      'Турнир постоянными парами (круговой, король корта): в паре силу не разделить, поэтому всем в паре поровну. Турнир сыгран на: твой рейтинг плюс на сколько пара сыграла выше или ниже своего среднего рейтинга. Сыграли как ждали, рейтинг не меняется, какое бы место ни заняли',
      'Фильтры: стоят ниже рейтинга и на него не действуют',
      'Турнир на графике: нажми на точку или листай стрелками под графиком',
      'За турнир: изменение у тебя и у тех, кого сравниваешь. Нажми на человека, покажет расчёт и таблицу матчей',
      'Места в рейтинге: кто на каком месте сразу после выбранного турнира и на сколько мест сдвинулся',
      'Сравнить: до трёх человек на графике и в «За турнир»'];
    return `<div class="fi"><h3>Как считается рейтинг</h3>
      ${note(`Уровень игры по всем турнирам, шкала как в Playtomic. Игры не считаются. После каждого турнира по шагам${x ? `. Пример: ${esc(name(who))}, ${day(step.date)}, ${n} ${E.plural(n, 'матч', 'матча', 'матчей')}` : ''}. <span class="k">Синие</span> числа постоянные, под каждым сказано, откуда оно`)}
      ${blk(1, 'Каждый матч даёт вклад', eq(ch('разница в счёте'), op('+'), ch('напарник'), op('+'), ch('соперники'), op('='), ch('вклад', 'res')), ex(m1),
        note('Разница в счёте пересчитана на матч до 16 очков: 13:3 это +10'),
        note('Напарник: его очки за матч на этом турнире, с минусом. С тем, кто играл хорошо, выиграть легче. Соперники: их очки за матч, с плюсом. Таких обыграть труднее'),
        note('Для побед так же, только вместо разницы итог: победа +1, ничья 0, поражение −1'))}${down}
      ${blk(2, 'Вклады делим на матчи', eq('очки за матч', op('='), fr('сумма вкладов', 'матчей'), ...(x ? sums(x.q.vo, x.vo) : [])),
        eq('победы за матч', op('='), fr('сумма вкладов', 'матчей'), ...(x ? sums(x.q.vp, x.vp) : [])),
        note('На сколько игрок сыграл лучше, чем сыграл бы средний игрок с теми же напарниками против тех же соперников'))}${down}
      ${blk(3, 'Очки и победы в один результат', eq(ch('результат'), op('='), k(1 - K.w), op('×'), 'очки', op('+'), k(K.w), op('×'), k(K.win), op('×'), 'победы'),
        ex(x && `${kv(1 - K.w)} × ${par(x.vo)} + ${kv(K.w)} × ${kv(K.win)} × ${par(x.vp)} ${eqs(r2((1 - K.w) * x.vo + K.w * K.win * x.vp) === x.vk)} <b>${sgn(x.vk)}</b>`),
        why(K.win, 'Переводит победы в очки. На наших турнирах игроки отличаются по очкам за матч в 6,5 раза сильнее, чем по победам за матч: +1 победа за матч это как +6,5 очка'),
        why(1 - K.w, 'Очкам 80% веса, победам 20%. Очки точнее: в матче много розыгрышей и только один итог. С такой долей побед места почти так же точны, как по одним очкам'))}${down}
      ${blk(4, 'Результат в уровнях', eq(ch('турнир сыгран на'), op('='), ch('средний на турнире'), op('+'), k(K.scale), op('×'), 'результат'),
        ex(x && `${n2(x.fl)} + ${kv(K.scale)} × ${par(x.vk)} = ${n2(x.fl)} ${x.lv < 0 ? '−' : '+'} ${n2(Math.abs(x.lv))} ${eqs(r2(x.fl + x.lv) === x.t)} <b>${n2(x.t)}</b>`),
        why(K.scale, 'Шкала уровней: 5 очков за матч сверх среднего это целый уровень. Подобрана так, чтобы числа были похожи на уровни Playtomic'),
        note(`Средний на турнире: средний рейтинг пришедших до турнира, у каждого турнира свой${x ? `, ${day(step.date)} это ${n2(x.fl)}` : ''}. На первом турнире шкала начинается с ${n2(K.base)}`))}${down}
      ${blk(5, 'Рейтинг сдвигается к турниру', eq(ch('новый'), op('='), ch('старый'), op('+'), ch('вес'), op('×'), '(турнир − старый)', op('+'), k(K.grow)),
        eq('вес', op('='), fr('матчей на турнире', 'они же + прошлые'), ...(x && !x.q.isNew ? [op('='), fr(n, `${n} + ${x.q.exp}`), op('='), ch(x.sh + '%')] : [])),
        ex(x && (x.q.isNew ? `Первый турнир: рейтинг сразу равен ему, <b>${n2(x.a)}</b>`
          : `${n2(x.b)} + ${x.sh}% × (${n2(x.t)} − ${n2(x.b)}) + ${n2(x.gr)} ${eqs(r2(r2((x.t - x.b) * x.q.share) + x.gr) === x.d)} ${n2(x.b)} ${x.d < 0 ? '−' : '+'} ${n2(Math.abs(x.d))} = <b>${n2(x.a)}</b>`)),
        why(K.grow, 'Рост за каждый сыгранный турнир, кроме первого. Формула держит средний пришедших на месте: если вся группа стала играть лучше, без этой прибавки рейтинг бы стоял. Кто не пришёл, не растёт'),
        why(K.cap, 'Прошлых матчей в весе не больше 40: так рейтинг двигается и у тех, кто сыграл много турниров. Новичок сразу встаёт на свой первый турнир'))}
      <div class="blk"><div class="bh">Три средних, чтобы не путать</div><div class="avgs"><b>${n2(K.base)}</b><span>начало шкалы: средний на самом первом турнире</span>${x ? `<b>${n2(x.fl)}</b><span>средний на турнире ${day(step.date)}: у каждого турнира свой</span>` : ''}<b>${n2(avg)}</b><span>пунктир на графике: средний рейтинг у всех сейчас</span></div></div>
      <div class="gloss">${infoHtml(tail.join('\n'))}</div></div>`;
  }

  // Наверху статистики, над фильтрами (они на рейтинг не действуют): число и график, сравнение по выбору до трёх человек.
  // Турнир выбирают точкой графика или стрелками, под графиком изменение за него с расчётом или места после него
  function stRating(who) {
    const all = ratingAll(), R = all.R, st = S.st;
    if (!(who in R)) return '';
    const steps = all.steps, ids = Object.keys(R).sort((x, y) => R[y] - R[x]), lv = (p) => E.levelOf(R[p]), nt = steps.filter((x) => x.rows[who]).length;
    const avg = ids.reduce((x, p) => x + lv(p), 0) / ids.length;
    const sel = (st.rsel || []).filter((p) => p !== who && p in R).slice(0, 3), shown = [who].concat(sel), color = (p) => RCOL[shown.indexOf(p)];
    const nT = steps.length, found = steps.findIndex((x) => x.id === st.rt), ti = found < 0 ? nT - 1 : found, cur = steps[ti];
    // ось по видимым линиям и среднему: от минимума до максимума плюс 10% размаха
    const X0 = 40, X1 = 330, Y0 = 14, Y1 = 181, xOf = (i) => (nT < 2 ? (X0 + X1) / 2 : X0 + (i * (X1 - X0)) / (nT - 1));
    const series = shown.map((p) => { let cur = null; return steps.map((x) => (x.rows[p] ? (cur = E.levelOf(x.rows[p].after)) : cur)); });
    const vals = series.flat().filter((v) => v != null).concat(avg);
    let lo = Math.min(...vals), hi = Math.max(...vals);
    const pad = Math.max((hi - lo) * 0.1, 0.03);
    lo -= pad; hi += pad;
    const yOf = (v) => Math.round((Y1 - ((v - lo) / (hi - lo)) * (Y1 - Y0)) * 10) / 10;
    const tick = hi - lo < 0.3 ? 0.05 : [0.1, 0.2, 0.5, 1].find((x) => (hi - lo) / x <= 10), ticks = [], tl = (v) => (tick < 0.1 ? n2(v) : (Math.round(v * 10) / 10).toFixed(1).replace('.', ','));
    for (let v = Math.ceil(lo / tick) * tick; v <= hi + 1e-9; v += tick) ticks.push(v);
    // подпись на каждом турнире, пока помещается (40 по ширине на дату), иначе через одну от последнего
    const every = Math.ceil(40 / ((X1 - X0) / Math.max(1, nT - 1))), xl = steps.map((_, i) => i).filter((i) => (nT - 1 - i) % every === 0);
    const tById = Object.fromEntries(statAll().filter(over).map((t) => [t.id, t]));
    const medal = (k, p) => { const t = tById[steps[k].id], pl = t && t.places[p]; return pl && pl <= 3 ? [pl, t] : null; };
    const lines = shown.slice().reverse().map((p) => {
      const i = shown.indexOf(p), me = p === who, pts = series[i].map((v, k) => (v == null ? null : [xOf(k), yOf(v), k])).filter(Boolean);
      return `<path d="${pts.map(([x, y], k) => (k ? 'L' : 'M') + x + ' ' + y).join(' ')}" fill="none" stroke="${color(p)}" stroke-width="${me ? 4.5 : 2}" stroke-linejoin="round" stroke-linecap="round"/>`
        + pts.filter((x) => steps[x[2]].rows[p]).map(([x, y, k]) => { const m = medal(k, p); return `<circle cx="${x}" cy="${y}" r="${(me ? 5 : 3.5) + (m ? 1.5 : 0) + (k === ti ? 2 : 0)}" fill="${m ? `url(#mo${m[0]})` : color(p)}" stroke="${m ? METAL[m[0]][0] : 'var(--card)'}" stroke-width="${m ? 1.5 : 2}"/>`; }).join('');
    }).join('');
    // нажимать можно по всей высоте столбца турнира, а не только в точку
    const hw = nT < 2 ? 24 : Math.min(24, (X1 - X0) / (nT - 1) / 2);
    const hits = steps.map((x, i) => `<rect class="hit" x="${xOf(i) - hw}" y="0" width="${2 * hw}" height="211" data-act="rT" data-id="${esc(x.id)}"/>`).join('');
    const svg = `<svg class="rchart" viewBox="0 0 340 211" role="img" aria-label="Рейтинг по турнирам: ${esc(shown.map((p) => name(p) + ' ' + n2(lv(p))).join(', '))}, среднее у всех ${n2(avg)}">
      ${ticks.map((v) => `<line x1="${X0 - 6}" x2="${X1}" y1="${yOf(v)}" y2="${yOf(v)}" stroke="var(--line2)"/><text x="${X0 - 10}" y="${yOf(v) + 4}" text-anchor="end">${tl(v)}</text>`).join('')}
      ${xl.map((i) => `<text x="${xOf(i)}" y="203" text-anchor="middle"${i === ti ? ' class="on"' : ''}>${day(steps[i].date)}</text>`).join('')}
      <line class="rsel" x1="${xOf(ti)}" x2="${xOf(ti)}" y1="${Y0 - 8}" y2="${Y1 + 6}"/>
      <line x1="${X0 - 6}" x2="${X1}" y1="${yOf(avg)}" y2="${yOf(avg)}" stroke="var(--hint)" stroke-width="2" stroke-dasharray="6 5"/>${lines}${hits}</svg>`;
    const legend = sel.length ? shown.map((p) => `<span class="lg${p === who ? ' me' : ''}"><i style="background:${color(p)}"></i>${esc(name(p))} ${n2(lv(p))}</span>`).join('') : '';
    const pick = st.rpick ? `<div class="chips">${ids.filter((p) => p !== who).map((p) => `<button class="chip${sel.includes(p) ? ' sel' : ''}" data-act="rSel" data-id="${esc(p)}" aria-pressed="${sel.includes(p)}">${avaHtml(player(p), 26)}${esc(name(p))}</button>`).join('')}</div>` : '';
    const tr = byId(S.tournaments, cur.id);
    const nav = `<div class="rnav"><button class="arr" data-act="rStep" data-id="-1" aria-label="Турнир раньше"${ti > 0 ? '' : ' disabled'}>‹</button><span class="grow"><b>${day(cur.date)}</b><small>${tr ? esc(E.FORMATS[tr.format].title.toLowerCase()) + ', ' : ''}турнир ${ti + 1} из ${nT}</small></span><button class="arr" data-act="rStep" data-id="1" aria-label="Турнир позже"${ti < nT - 1 ? '' : ' disabled'}>›</button></div>
`;
    let body;
    {
      const was = (p) => { for (let k = ti; k >= 0; k--) if (steps[k].rows[p]) return E.levelOf(steps[k].rows[p].after); return null; };
      body = shown.map((p) => {
        const q = cur.rows[p], key = cur.id + '|' + p, open = !!q && st.ropen === key, m = medal(ti, p), me = p === who ? ' me' : '';
        const lead = `<i style="background:${color(p)}"></i><span class="grow">${esc(name(p))}${m ? medalDisc(m[0], medalRing(m[1].format, m[1].date), 22, medalAria(m[0], m[1].format, m[1].date)) : ''}</span>`;
        if (!q) { const v = was(p); return `<div class="rrow off${me}">${lead}<span class="rd"><b>не был</b><small>${v == null ? 'ещё не играл' : 'рейтинг ' + n2(v)}</small></span></div>`; }
        const b = E.levelOf(q.before), a = E.levelOf(q.after), d = r2(a) - r2(b);
        return `<button class="rrow${me}${open ? ' on' : ''}" data-act="rOpen" data-id="${esc(key)}" aria-expanded="${open}">${lead}<span class="rd">${q.isNew ? `<small>первый рейтинг ${n2(a)}</small>` : `<b class="${toneCls(d)}">${sgn(d)}</b><small>${n2(b)} → ${n2(a)}</small>`}</span>${openIc}</button>${open ? rateExplain(cur, p) : ''}`;
      }).join('');
    }
    return `<div class="card rt"><div class="row rhead"><h3 class="rnum">Рейтинг <b>${n2(lv(who))}</b></h3><span class="grow"></span>
        <button class="dd${sel.length ? ' on' : ''}" data-act="rPick" aria-expanded="${!!st.rpick}">${sel.length ? 'Сравнить: ' + sel.length : 'Сравнить'} ${caret}</button>${info('rating')}</div>
      <div class="tr">Доверие ${Math.round(Math.min(1, nt / E.RATING.trust) * 100)}%: ${nt < E.RATING.trust ? nt + ' из ' + E.RATING.trust : nt} ${E.plural(nt < E.RATING.trust ? E.RATING.trust : nt, 'турнир', 'турнира', 'турниров')}</div>
      ${pick}${legend ? `<div class="rleg">${legend}</div>` : ''}${svg}
      ${nav}<div class="rbody">${body}</div></div>`;
  }

  /* ---------- вкладка «Рейтинг»: таблица всех за период или за один турнир ---------- */

  // Сейчас: рейтинг на конец периода. Изм.: от первого рейтинга в периоде, то есть перед первым турниром периода (новичок начинает со среднего).
  // Стрелка: на сколько мест сдвинулся с начала периода; если до периода рейтинга ещё не было, с первого турнира периода.
  // По турнирам: всё то же за один турнир. Кто не играл в периоде, бледный внизу
  function ratingView() {
    const steps = ratingAll().steps, rt = S.rt;
    if (!steps.length) return '<div class="card hint">Рейтинг появится после первого турнира</div>';
    if (!rt.period) rt.period = curMonth();
    const one = rt.period === 'tour';
    if (one && !steps.some((x) => x.id === rt.tour)) rt.tour = steps[steps.length - 1].id;
    const k1 = one ? steps.findIndex((x) => x.id === rt.tour) : -1;
    const r = one ? [steps[k1].date, steps[k1].date] : rt.period === 'all' ? ['', ''] : rt.period === 'custom' ? [rt.from, rt.to] : periodOf(rt.period).range;
    const first = {}, now = {}, T = {}, fresh = {};
    let k0 = -1;
    steps.forEach((x, k) => {
      const inside = one ? k === k1 : inRange(x.date, r);
      if (one ? k > k1 : r[1] && x.date > r[1]) return;
      if (inside && k0 < 0) k0 = k;
      Object.entries(x.rows).forEach(([p, q]) => {
        // у новичка «до» это средний по группе, его первый рейтинг тот, что после первого турнира
        if (inside && !(p in first)) { first[p] = q.isNew ? q.after : q.before; if (q.isNew) fresh[p] = 1; }
        now[p] = q.after;
        if (inside) T[p] = (T[p] || 0) + 1;
      });
    });
    let base = {};
    steps.slice(0, k0 < 0 ? steps.length : k0).forEach((x) => Object.entries(x.rows).forEach(([p, q]) => (base[p] = q.after)));
    if (!one && k0 >= 0 && Object.keys(base).length < 2) { base = {}; Object.entries(steps[k0].rows).forEach(([p, q]) => (base[p] = q.after)); }
    const vis = (p) => rt.all || salokot(player(p)), ids = Object.keys(now).filter(vis), lv = (x) => r2(E.levelOf(x));
    const rank = (val, list) => { const o = {}; list.slice().sort((a, b) => val(b) - val(a)).forEach((p, i) => (o[p] = i + 1)); return o; };
    const endRank = rank((p) => now[p], ids), baseRank = rank((p) => base[p], ids.filter((p) => p in base));
    const tours = S.tournaments.map(E.statTour).filter((t) => t && t.kind === 'tour' && (one ? t.id === rt.tour : inRange(t.date, r))).sort((a, b) => (a.date < b.date ? -1 : 1));
    const msOf = (p) => tours.flatMap((t) => E.sideMatches(t, p)), allMs = tours.flatMap((t) => t.matches.map(([a, b, f, g]) => ({ t, f, g })));
    const share = unitsOf(allMs).filter(isShare)[0], win = winUnit(allMs), cur = S.st.psort.rating || (S.st.psort.rating = { k: 'now', dir: -1 });
    if (!['now', 'd', 'n', 'win', 'sh'].includes(cur.k)) cur.k = 'now';
    const rows = sortRows(ids.map((p) => {
      const ms = msOf(p), d = p in first && !(fresh[p] && T[p] === 1) ? lv(now[p]) - lv(first[p]) : null;
      return { p, n: T[p] || 0, few: !T[p], now: lv(now[p]), d, mv: one && p in baseRank ? baseRank[p] - endRank[p] : null,
        win: ms.length ? unitOf(ms, win).rate : null, sh: share && ms.length ? unitOf(ms, share).rate : null };
    }), cur);
    const me = (tgPlayer(S.me.id) || {}).id;
    const table = `<div class="tt rtab"><span class="h l">#</span><span class="h l">Игрок</span>${sortHead('rating', 'now', 'Сейчас', cur)}${sortHead('rating', 'd', 'Изм.', cur)}${sortHead('rating', 'n', 'Т', cur)}${sortHead('rating', 'win', wrHead(win), cur)}${share ? sortHead('rating', 'sh', wrHead(share), cur) : '<span class="h"></span>'}<span class="h"></span>
      ${rows.map((x) => `<span class="n${x.few ? ' few' : ''}"><b>${endRank[x.p]}</b>${x.mv ? `<small class="mv ${x.mv > 0 ? 'up' : 'dn'}">${x.mv > 0 ? '↑' + x.mv : '↓' + -x.mv}</small>` : ''}</span><button class="trow${x.few ? ' few' : ''}" data-act="rtWho" data-id="${esc(x.p)}">
        <span class="tn row" style="gap:6px">${avaHtml(player(x.p), 24)}<b class="${x.p === me ? 'me' : ''}">${esc(name(x.p))}</b></span><span class="r pc">${n2(x.now)}</span>
        <span class="r ${x.d == null ? '' : toneCls(x.d)}">${x.d == null ? '' : sgn(x.d)}</span><span class="r">${x.n || ''}</span><span class="r">${x.win == null ? '' : pct(x.win)}</span><span class="r">${x.sh == null ? '' : pct(x.sh)}</span>${goCell}</button>`).join('')}</div>`;
    const all = ratingAll().R, keys = Object.keys(all).filter(vis), top = keys.slice().sort((a, b) => all[b] - all[a])[0];
    const head = boardHead('Рейтинг', `${cnt(keys.length, 'игрок', 'игрока', 'игроков')}, ${cnt(steps.length, 'турнир', 'турнира', 'турниров')}, лидер ${name(top)}\u00a0${n2(E.levelOf(all[top]))}`, 'rating', `<svg viewBox="0 0 120 198" aria-hidden="true">${medalBody(1, 'SALO ★ PADEL ★ SALO ★ PADEL ★')}</svg>`);
    return `<div class="st">${head}${rtFilters(steps, k1)}<div class="card"><div class="row"><h3 class="grow">Рейтинг</h3>${info('rtable')}</div>${table}</div>${one ? '' : placesGrid(tours, rows, me)}</div>`;
  }

  // Места по турнирам периода: строка на игрока, столбец на турнир, 1-3 медалью
  function placesGrid(tours, rows, me) {
    const ts = tours.filter(over);
    if (ts.length < 2) return '';
    const ps = rows.filter((x) => !x.few);
    return `<div class="card"><div class="row"><h3 class="grow">Места по турнирам</h3>${info('rplaces')}</div>
      <div class="tt plc" style="grid-template-columns:var(--namew) repeat(${ts.length}, minmax(38px, 1fr))"><span class="h l">Игрок</span>${ts.map((t) => `<span class="h c"><button class="link" data-act="openTour" data-id="${esc(t.id)}">${day(t.date).replace(' ', '<br>')}</button></span>`).join('')}
        ${ps.map((x) => `<div class="trow"><span class="tn row" style="gap:6px">${avaHtml(player(x.p), 24)}<b class="${x.p === me ? 'me' : ''}">${esc(name(x.p))}</b></span>${ts.map((t) => { const k = t.places[x.p]; return `<span class="c">${k == null ? '' : k <= 3 ? medalDisc(k, medalRing(t.format, t.date), 24, medalAria(k, t.format, t.date)) : k}</span>`; }).join('')}</div>`).join('')}</div></div>`;
  }

  function rtFilters(steps, k1) {
    const rt = S.rt, month = rt.period.startsWith('m:'), one = rt.period === 'tour', today = todayIso();
    const ms = [...new Set(steps.map((x) => 'm:' + x.date.slice(0, 7)).concat(curMonth(), month ? rt.period : []))].sort().reverse();
    const t = one ? steps[k1] : null, tn = (x) => { const f = byId(S.tournaments, x.id); return `${day(x.date)}, ${f ? f.name || E.FORMATS[f.format].title.toLowerCase() : 'турнир'}`; };
    const label = rt.period === 'custom' ? `С ${rt.from ? day(rt.from) : '…'} по ${day(rt.to || today)}` : month ? periodOf(rt.period).title : 'За всё время';
    // фильтр только когда есть кого прятать: у кого стоит «не салокот»
    const who = S.players.some((p) => p.guest) ? `<label class="dd${rt.all ? ' on' : ''}">${rt.all ? 'Все игроки' : 'Салокоты'} ${caret}<select id="rt-who" aria-label="Кого показывать"><option value="">Салокоты</option><option value="all"${rt.all ? ' selected' : ''}>Все игроки</option></select></label>` : '';
    const prev = month || (one && k1 > 0), next = (month && monthShift(rt.period, 1) <= curMonth()) || (one && k1 < steps.length - 1), arrs = month || one;
    const sel = one ? `<label class="dd on">${esc(tn(t))} ${caret}<select id="rt-tour" aria-label="Турнир">${steps.slice().reverse().map((x) => `<option value="${esc(x.id)}"${x === t ? ' selected' : ''}>${esc(tn(x))}</option>`).join('')}</select></label>`
      : `<label class="dd${rt.period !== curMonth() ? ' on' : ''}">${esc(label)} ${caret}<select id="rt-period" aria-label="Период"><optgroup label="По месяцам">${ms.map((k) => `<option value="${k}"${rt.period === k ? ' selected' : ''}>${esc(periodOf(k).title)}</option>`).join('')}</optgroup>
          <option value="all"${rt.period === 'all' ? ' selected' : ''}>За всё время</option><option value="custom"${rt.period === 'custom' ? ' selected' : ''}>Свои даты…</option></select></label>`;
    return `<div class="card"><div class="seg">${[['period', 'За период'], ['tour', 'По турнирам']].map(([k, l]) => `<button class="${(k === 'tour') === one ? 'on' : ''}" data-act="rtMode" data-id="${k}">${l}</button>`).join('')}</div>
      <div class="filters"><div class="per">${arrs ? `<button class="arr" data-act="rtStep" data-id="-1" aria-label="${one ? 'Турнир раньше' : 'Месяц назад'}"${prev ? '' : ' disabled'}>‹</button>` : ''}${sel}${arrs ? `<button class="arr" data-act="rtStep" data-id="1" aria-label="${one ? 'Турнир позже' : 'Месяц вперёд'}"${next ? '' : ' disabled'}>›</button>` : ''}</div>${who}</div>
      ${rt.period === 'custom' ? `<div class="grid2"><div><label for="rt-from">С</label><input type="date" id="rt-from" value="${esc(rt.from)}"></div><div><label for="rt-to">По</label><input type="date" id="rt-to" value="${esc(rt.to)}"></div></div>` : ''}</div>`;
  }

  // Своя статистика по вкладкам и ниже отдельной карточкой все игроки, с теми же фильтрами из шапки
  function stSection(who, all) {
    const st = S.st, list = all.filter(inSection), mine = list.filter((t) => t.places[who] != null), tour = st.kind === 'tour', sm = stSummary(all);
    const subs = [['partners', 'Напарники'], ['rivals', 'Соперники']];
    if (!subs.some(([k]) => k === st.sub)) st.sub = 'partners';
    const body = stPeople(who, mine.flatMap((t) => E.sideMatches(t, who)), st.sub === 'rivals');
    const tip = st.sub === 'partners' ? (st.pmode === 'one' ? 'partners' : 'partners' + st.pmode) : 'rivals' + st.rmode;
    return `<div class="card"><div class="row"><h3 class="grow">С кем и против кого</h3><button class="i${sm.n ? ' on' : ''}" data-act="stFilters" aria-label="Фильтры${sm.n ? ', изменено ' + sm.n : ''}">${FUNNEL}${sm.n ? `<span class="bdg">${sm.n}</span>` : ''}</button>${info(tip)}</div><div class="hint fsum">${esc(sm.text)}</div><div class="seg">${subs.map(([k, t]) => `<button class="${st.sub === k ? 'on' : ''}" data-act="stSub" data-id="${k}">${t}</button>`).join('')}</div>
      ${body}</div>`;
  }

  function stPick() {
    return `<div class="st"><div class="card"><button class="dd" data-act="stPeople">Выбери игрока ${caret}</button>
      <div class="hint">Своей статистики пока нет, она появится после первого турнира с нами. А пока можно посмотреть любого игрока</div></div></div>${themeHtml()}`;
  }

  const statAll = () => S.tournaments.map(E.statTour).filter((t) => t && t.kind === 'tour').sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  function statsView() {
    // по дате: списки идут от старых к новым, новые показываем первыми
    const all = statAll();
    const mine = tgPlayer(S.me.id), played = (p) => all.some((t) => t.places[p.id] != null);
    // кто ни разу не играл, своей статистики не имеет: сначала выбирает, чью смотреть
    if (!player(S.st.who)) S.st.who = mine ? (played(mine) ? mine.id : '') : ((S.players.find(played) || S.players[0] || {}).id || '');
    const who = S.st.who;
    if (!who && mine && S.players.some(played)) return stPick();
    if (!who) return '<div class="card hint">Игроков пока нет. Статистика появится после первых игр</div>';
    if (!/^(m:\d{4}-\d\d|all|custom)$/.test(S.st.period)) S.st.period = curMonth();
    // «Лучшие моменты» (stWins) скрыты, пока Костя не решит, где их показывать и какие три в приоритете
    return `<div class="st">${stPerson(who, all)}${stRating(who)}${stMedals(who, all)}${stSection(who, all)}</div>${themeHtml()}`;
  }

  const wdl = (x) => `<span class="w">${x.wins}</span>-<span class="d">${x.draws}</span>-<span class="l">${x.losses}</span>`;

  // compact: для страницы «Итоги», без пояснений под таблицей
  function standingsHtml(t, compact) {
    const pairs = !!E.FORMATS[t.format].teamTable, table = E.standings(t);
    const who = (x) => (pairs ? esc(t.teams[x.id].map(name).join(' + ')) : `<div class="who">${avaHtml(player(x.id), 22)}<span>${esc(name(x.id))}</span></div>`);
    // WR как в лидерборде: доля выигранных матчей (ничья за половину) и доля набранных очков или геймов от всех разыгранных
    const unit = E.SCORING[t.scoring.type].unit, rate = (x) => (x.played ? (x.wins + x.draws / 2) / x.played : -1);
    const wrTh = `<th class="r">${wrHead('rounds')}</th><th class="r">${wrHead(unit)}</th>`;
    const wrTd = (x, bold) => `<td class="r">${x.played ? (bold ? `<b>${pct(rate(x))}</b>` : pct(rate(x))) : ''}</td><td class="r">${x.pf + x.pa ? pct(x.pf / (x.pf + x.pa)) : ''}</td>`;
    const wrNote = `WR ${UNITS[unit].head}: доля ${unit === 'games' ? 'выигранных геймов' : 'набранных очков'} от всех разыгранных`;
    if (isGame(t)) {
      const rows = table.slice().sort((x, y) => rate(y) - rate(x) || y.diff - x.diff || y.played - x.played);
      return `<table><tr><th>Игрок</th><th class="r">В-Н-П</th><th class="r">${unit === 'games' ? 'Геймы' : 'Очки'}</th>${wrTh}</tr>
        ${rows.map((x) => `<tr><td>${who(x)}</td><td class="r">${wdl(x)}</td><td class="r">${x.pf}:${x.pa}</td>${wrTd(x, true)}</tr>`).join('')}</table>
        <div class="hint" style="margin-top:6px">Без мест: это игра, а не турнир. WR матчи: доля выигранных матчей, ничья за половину. ${wrNote}. Не доиграли и вписали одно поле: второе считается нулём</div>`;
    }
    // по победам: жирным число побед, а если матчей сыграно не поровну, то WR матчи (доля побед).
    // Колонки «Очки» тут нет: седьмая колонка не влезает в телефон 375 px, очки видны в WR очки
    // по силе игры: «На» из расчёта рейтинга, у кого меньше половины матчей, тот ниже и бледный. Сдвиг рейтинга не здесь, а в «Рейтинг за турнир»:
    // вместо него сумма очков, о ней спрашивают (25.12)
    const lvl = table.by === 'level', ts = lvl || !compact ? tourStep(t) : null, on = (x) => (ts && ts.step && ts.step.rows[x.id] ? E.levelOf(ts.step.rows[x.id].res) : null);
    const wins = table.by === 'wins', avg = table.byAverage && !lvl, w = (x) => String(x.w).replace('.', ','), place = placesOf(table);
    const share = (x) => (x.pf + x.pa ? x.pf / (x.pf + x.pa) : -1);
    const ptsHead = unit === 'games' ? 'Геймы' : 'Очки';
    // столбец: ключ сортировки, заголовок, ячейка, значение для сортировки, как назвать в «Отсортировано по …»
    const cols = lvl ? [['wdl', 'В-Н-П', wdl, (x) => x.wins * 1000 + x.draws, 'победам, ничьим, поражениям'], ['wr', wrHead('rounds'), (x) => (x.played ? pct(rate(x)) : ''), rate, 'WR матчи'],
      ['pf', ptsHead, (x) => x.pf, (x) => x.pf, unit === 'games' ? 'геймам' : 'очкам'], ['wrp', wrHead(unit), (x) => (x.pf + x.pa ? pct(share(x)) : ''), share, `WR ${UNITS[unit].head}`],
      ['vk', 'На', (x) => (on(x) == null ? '' : `<b>${n2(on(x))}</b>`), (x) => x.vk, 'уровню игры']]
      : (wins ? [['w', 'Побед', (x) => (avg ? w(x) : `<b>${w(x)}</b>`), (x) => x.w, 'победам']]
      : avg ? [['avg', 'Сред.', (x) => `<b>${x.avg.toFixed(1)}</b>`, (x) => x.avg, 'среднему за матч'], ['pf', 'Очки', (x) => x.pf, (x) => x.pf, 'очкам']]
      : [['pf', 'Очки', (x) => `<b>${x.pf}</b>`, (x) => x.pf, 'очкам']]).concat([
      ['wdl', 'В-Н-П', wdl, (x) => x.wins * 1000 + x.draws, 'победам, ничьим, поражениям'],
      ['wr', wrHead('rounds'), (x) => (x.played ? (wins && avg ? `<b>${pct(rate(x))}</b>` : pct(rate(x))) : ''), rate, 'WR матчи'],
      ['wrp', wrHead(unit), (x) => (x.pf + x.pa ? pct(share(x)) : ''), share, `WR ${UNITS[unit].head}`],
    ]);
    // Сортировка только для просмотра: место в колонке # считается по правилу турнира и не меняется
    const so = !compact && S.tsort && S.tsort.id === t.id && cols.find((c) => c[0] === S.tsort.k) ? S.tsort : null, by = so && cols.find((c) => c[0] === so.k);
    const rows = so ? table.slice().sort((a, b) => (by[3](b) - by[3](a)) * so.dir || place[a.id] - place[b.id]) : table;
    const th = (k, label, cls) => (compact ? `<th class="${cls}">${label}</th>`
      : `<th class="${cls}${so && so.k === k ? ' on' : ''}"><button class="h" data-act="tSort" data-id="${k}">${label}${so && so.k === k ? `<i class="ar ${so.dir > 0 ? 'dn' : 'up'}"></i>` : ''}</button></th>`);
    const num = (x) => (t.finished && place[x.id] <= 3 ? medalDisc(place[x.id], medalRing(t.format, t.date), 22, medalAria(place[x.id], t.format, t.date)) : place[x.id]);
    const avgNote = `Матчей сыграно не поровну, поэтому места ${wins ? 'по доле побед, WR матчи' : 'по среднему за матч'}`;
    const notes = [`Места ${E.rankText(t)}${wins ? ', ничья за половину победы' : ''}`, 'В-Н-П: победы, ничьи, поражения', 'WR матчи: доля выигранных матчей, ничья за половину', wrNote, (wins ? `При равных победах выше тот, у кого больше WR ${UNITS[unit].head}, а при равном WR тот, кто выиграл личные встречи` : 'При равных очках выше тот, у кого больше WR матчи, а при равном WR тот, кто выиграл личные встречи') + '. Личные встречи: матчи друг против друга. Не встречались или поровну: место общее', 'Нажми на заголовок, чтобы отсортировать: места от этого не меняются'];
    if (lvl) notes.splice(0, 1, 'Места по уровню игры. «На»: на сколько сыгран турнир по шкале рейтинга, как в Playtomic: средний на турнире плюс результат по очкам и победам с поправкой на напарников и соперников. Расчёт каждого ниже, в «Рейтинг за турнир»', `${ptsHead}: сколько набрал за все матчи. Как сдвинулся рейтинг, ниже в «Рейтинг за турнир»`, 'Место только у сыгравших хотя бы половину матчей от медианы: остальные ниже, бледные');
    if (lvl && t.format === 'mexicano') notes.splice(1, 0, 'Пары на следующий матч по очкам: за первые матчи уровень ещё неточный');
    if (lvl) notes.splice(notes.length - 2, 1);
    if (avg) notes.push(avgNote);
    return `${compact ? '' : `<div class="row"><h3 class="grow">${isGame(t) ? 'Таблица' : 'Места'}</h3>${info(notes.join('\n'))}</div>`}${so ? `<div class="sortnote"><span class="hint grow">Отсортировано по ${esc(by[4])}. Место в турнире в колонке #, оно не меняется</span><button class="link" data-act="tSort" data-id="place">По местам</button></div>` : ''}
      <table class="ttour"><tr>${th('place', '#', '')}<th>${pairs ? 'Пара' : 'Игрок'}</th>${cols.map((c) => th(c[0], c[1], 'r')).join('')}</tr>
      ${rows.map((x) => `<tr${lvl && x.few ? ' class="few"' : ''}><td>${num(x)}</td><td>${who(x)}</td>${cols.map((c) => `<td class="r">${c[2](x)}</td>`).join('')}</tr>`).join('')}</table>
      ${compact && avg ? `<div class="hint" style="margin-top:6px">${avgNote}</div>` : ''}
      ${!compact && ts && ts.step ? rateSection(t, ts) : ''}`;
  }

  // Под таблицей турнира: на сколько сыгран турнир и как изменился рейтинг у каждого, по нажатию расчёт
  function rateSection(t, ts) {
    const rows = ts.step.rows, ids = Object.keys(rows).sort((a, b) => rows[b].res - rows[a].res);
    return `<div class="rsec"><div class="row"><h3 class="grow">Рейтинг за турнир</h3>${info((ts.rated ? '' : 'Турнир ещё идёт: так изменится рейтинг, если закончить сейчас\n') + '«На»: на сколько сыгран турнир\n' + (ts.step.pairs ? 'Постоянные пары: в паре силу не разделить, всем в паре поровну, на сколько пара сыграла выше или ниже своего среднего рейтинга\n' : '') + 'Нажми на строку, чтобы увидеть расчёт')}</div>
      <div class="rtt"><span class="h">Игрок</span><span class="h r">На</span><span class="h r">Рейтинг</span><span class="h r">Изм.</span><span class="h"></span>
      ${ids.map((p) => {
        const q = rows[p], key = t.id + '|' + p, open = S.tro === key, a = E.levelOf(q.after), d = r2(a) - r2(E.levelOf(q.before));
        return `<button class="rtr${open ? ' on' : ''}" data-act="trOpen" data-id="${esc(key)}" aria-expanded="${open}"><span class="rw">${avaHtml(player(p), 22)}<span>${esc(name(p))}</span></span><span class="r"><b>${n2(E.levelOf(q.res))}</b></span><span class="r">${n2(a)}</span><span class="r ${q.isNew ? '' : toneCls(d)}">${q.isNew ? 'первый' : sgn(d)}</span>${openCell}</button>${open ? rateExplain(ts.step, p) : ''}`;
      }).join('')}</div></div>`;
  }

  // Место каждого в таблице: одинаковый ключ таблицы, одно место (двое вторых, следующий четвёртый, тумба 3 тогда пустая)
  function placesOf(table) {
    const at = {};
    table.forEach((x, i) => (at[x.id] = i && table.key(table[i - 1]) === table.key(x) ? at[table[i - 1].id] : i + 1));
    return at;
  }

  // Под таблицей: «Завершить турнир» у автора и организатора, после него пьедестал у всех.
  // Объёмные тумбы 2-1-3 как на картинке Кости. Подъём только в момент завершения, а не при каждой перерисовке
  function podiumHtml(t, manage) {
    if (isGame(t)) return '';
    if (!t.finished) return manage && t.rounds.some(scored) ? `<div class="card"><button class="btn wide" data-act="finishTour">Завершить турнир</button>
      <div class="hint" style="margin-top:6px">Все увидят пьедестал. Счёт и расписание после этого не меняются, пока не вернёшь турнир</div></div>` : '';
    return manage ? '<div class="card"><button class="btn ghost wide" data-act="unfinishTour">Вернуть турнир</button></div>' : '';
  }

  // Кто-то играет меньше: одна строка предупреждения под матчами и когда станет поровну. Поровну: ничего
  function fairnessHtml(t) {
    const f = E.FORMATS[t.format], part = E.participation(t);
    const most = Math.max(...part.map((x) => x.played)), least = Math.min(...part.map((x) => x.played));
    const even = most === least, n = t.rounds.length;
    const stops = f.dynamic ? [] : E.fairStops(t);
    const games = (x) => cnt(x, 'игре', 'игры', 'игр');
    let summary = f.dynamic ? `Пока сыграно матчей: ${n}. ${even ? 'Все сыграли поровну' : `От ${least} до ${most} игр, выравнивается по ходу`}`
      : even ? `Все сыграют поровну: по ${games(most)}` : `Не поровну: от ${least} до ${most} игр. Поровну после матчей: ${stops.join(', ') || 'нет'}`;
    let plan = '';
    // Мексиканка: отдых по очереди, поэтому видно заранее, после какого матча у всех будет поровну
    if (t.format === 'mexicano') {
      const { k, cycle } = E.restPlan(t.players.length, E.courtsUsed(t), 1), m = E.evenIn(t);
      summary = `Матчей: ${n}. ${even ? `Поровну: у всех по ${games(most)}` : `Не поровну: от ${least} до ${most} игр`}`;
      plan = !k ? (even ? 'Отдыхающих нет, все играют каждый матч' : 'Отдыхающих нет, поэтому само не выровняется. Поправь кнопкой «Состав»')
        : `Каждый матч отдыхает ${k}, по очереди. ` + (m === null ? 'Само не выровняется, поправь кнопкой «Состав»'
          : m ? `Поровну будет после матча ${n + m}, это ещё ${cnt(m, 'матч', 'матча', 'матчей')}. Дальше поровну каждые ${cnt(cycle, 'матч', 'матча', 'матчей')}`
          : `Следующий раз поровну после матча ${n + cycle}`);
    }
    return even ? '' : `<div class="card fair uneven"><div class="sum">${esc(summary)}</div>${plan ? `<div class="hint">${esc(plan)}</div>` : ''}</div>`;
  }

  // Игрок в матче. У кого есть право, нажимает на двух игроков одного матча и меняет их местами
  function personHtml(ri, id, edit, tag) {
    const sel = S.pick && S.pick.ri === ri && (S.pick.id === id || S.pick.id2 === id);
    return `<${tag} class="who${edit ? ' tap' : ''}${sel ? ' sel' : ''}"${edit ? ` data-act="pickSwap" data-id="${ri}|${esc(id)}"` : ''}>${avaHtml(player(id), 22)}<span>${esc(name(id))}</span></${tag}>`;
  }

  function swapAskHtml(ri) {
    const p = S.pick;
    if (!p || p.ri !== ri || !p.id2) return '';
    return `<div class="confirm"><div>Поменять местами: <b>${esc(name(p.id))}</b> и <b>${esc(name(p.id2))}</b></div>
      <div class="btns"><button class="btn small" data-act="doSwap" data-id="one">Только в матче ${ri + 1}</button>
        ${ri < S.view.t.rounds.length - 1 || E.FORMATS[S.view.t.format].pairs ? `<button class="btn ghost small" data-act="doSwap" data-id="on">С матча ${ri + 1} и дальше</button>` : ''}
        <button class="btn ghost small" data-act="cancelSwap">Отмена</button></div></div>`;
  }

  // Корт сверху: сетка, большой номер, четверо на своих местах, по бокам таблички счёта. Нажатие на табличку открывает сетку чисел
  const COURT_BG = ['#1f5fb8', '#2a6fc4', '#1b6e8f', '#5b4bc4'], SPOT = [[30.4, 26.7], [30.4, 73.3], [69.6, 26.7], [69.6, 73.3]];
  const COURT_SVG = '<svg viewBox="0 0 408 232" preserveAspectRatio="none" aria-hidden="true"><g stroke="#fff" stroke-opacity=".9" stroke-width="2" fill="none" vector-effect="non-scaling-stroke"><rect x="6" y="6" width="396" height="220"/><path d="M72 6v220M336 6v220M72 116h264"/></g><rect x="201" width="6" height="232" fill="#e9edf2"/><rect x="207" width="3" height="232" fill="#000" fill-opacity=".18"/></svg>';
  // Маленький корт для таблиц пара на пару: я с напарником слева, соперники справа, каждый в середине квадрата у сетки. Имя по нажатию на аватарку
  const MSPOT = [[33.5, 26.3], [33.5, 73.7], [66.9, 26.3], [66.9, 73.7]];
  const miniCourt = (left, right) => {
    const four = [left[0], left[1], right[0], right[1]], key = four.join(',');
    return `<span class="mct">${COURT_SVG}${four.map((id, k) => (id ? `<button class="mp${k % 2 ? ' lo' : ''}${k === 0 ? ' me' : ''}${S.mctWho === key + ':' + k ? ' on' : ''}" style="left:${MSPOT[k][0]}%;top:${MSPOT[k][1]}%" data-act="mctWho" data-id="${esc(key + ':' + k)}" aria-label="${esc(name(id))}">${avaHtml(player(id), 30)}${S.mctWho === key + ':' + k ? `<span class="nm">${esc(name(id))}</span>` : ''}</button>` : '')).join('')}</span>`;
  };
  function courtHtml(t, m, ri, mi, edit) {
    const bad = E.scoreIssue(t.scoring, m.sa, m.sb), sel = (id) => S.pick && S.pick.ri === ri && (S.pick.id === id || S.pick.id2 === id);
    const who = (id, k) => (id ? `<${edit ? 'button' : 'span'} class="cp${sel(id) ? ' sel' : ''}" style="left:${SPOT[k][0]}%;top:${SPOT[k][1]}%"${edit ? ` data-act="pickSwap" data-id="${ri}|${esc(id)}"` : ''}>${avaHtml(player(id), 34)}<span class="nm">${esc(name(id))}</span></${edit ? 'button' : 'span'}>` : '');
    const plate = (side) => {
      const v = side === 'a' ? m.sa : m.sb, o = side === 'a' ? m.sb : m.sa, cls = v == null ? 'none' : o != null && v < o ? 'lost' : 'won';
      return `<button class="sc ${side} ${cls}${bad && bad.level === 'error' ? ' bad' : ''}" ${edit ? `data-act="scoreOpen" data-id="${ri}:${mi}:${side}"` : `data-act="deny" data-id="${esc(scoreWhy(t))}" aria-disabled="true"`} aria-label="Корт ${m.court}, ${esc((side === 'a' ? m.a : m.b).map(name).join(' и '))}: ${v == null ? 'ввести счёт' : v}">${v == null ? '–' : v}</button>`;
    };
    return `<div class="ctw" data-m="${ri}:${mi}"><div class="ct" style="background:${COURT_BG[(m.court - 1) % COURT_BG.length]}"><span class="no">${E.courtNo(t, m.court)}</span>
      ${COURT_SVG}
      ${[m.a[0], m.a[1], m.b[0], m.b[1]].map(who).join('')}${plate('a')}${plate('b')}</div>
      ${rotationGap(t, m)}
      <div class="msg ${bad ? bad.level : ''}" id="msg-${ri}-${mi}">${bad ? esc(bad.text) : ''}</div></div>`;
  }

  // Ротация: средний рейтинг пар на момент создания и чего ждать. 0,1 разницы это около очка из 16 (модель рейтинга)
  function rotationGap(t, m) {
    if (t.format !== 'rotation' || !t.seeds) return '';
    const lv = (x) => (t.seeds[x[0]] + t.seeds[x[1]]) / 2, a = lv(m.a), b = lv(m.b), gap = Math.abs(a - b);
    const fav = (a >= b ? m.a : m.b).map(name).join(' и '), half = (x) => String(Math.round(x * 2) / 2).replace('.', ',');
    const N = t.scoring.target, lead = Math.round((5 * gap * N) / 8) / 2, total = t.scoring.type === 'total';
    const tail = !lead ? ', пары равны' + (total ? `, ждём ${half(N / 2)}:${half(N / 2)}` : '') : `, сильнее ${esc(fav)}` + (total ? `, ждём около ${half(N / 2 + lead)}:${half(N / 2 - lead)}` : '');
    return `<div class="hint" style="margin-top:4px">Рейтинг пар ${n2(a)} и ${n2(b)}${tail}</div>`;
  }

  // Сетка 0…N: в «N на матч» у соперников станет N минус число, в «до N» меньше N значит, что соперники дошли до N
  function scoreSheet(ri, mi, side) {
    const t = S.view.t, m = t.rounds[ri].matches[mi], N = t.scoring.target, max = t.scoring.type === 'bestof' ? N + 1 : N, cur = side === 'a' ? m.sa : m.sb;
    const mine = side === 'a' ? m.a : m.b, them = side === 'a' ? m.b : m.a, el = document.getElementById('sheet'), nums = [];
    for (let n = 0; n <= max; n++) nums.push(n);
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Счёт"><div class="row"><div class="grow"><b>Корт ${E.courtNo(t, m.court)}: ${esc(mine.map(name).join(' и '))}</b><div class="hint">Против: ${esc(them.map(name).join(' и '))}</div></div><button class="icon" data-act="scoreClose" aria-label="Закрыть">✕</button></div>
      <div class="sgrid">${nums.map((n) => `<button class="${n === cur ? 'on' : ''}" data-act="scorePick" data-id="${ri}:${mi}:${side}:${n}">${n}</button>`).join('')}</div>
      ${m.sa != null || m.sb != null ? `<button class="btn ghost wide" data-act="scorePick" data-id="${ri}:${mi}:${side}:x">Стереть счёт</button>` : ''}</div>`;
    el.hidden = false;
    el.onclick = (e) => { if (e.target === el) ACTIONS.scoreClose(); };
  }

  // Кто с кем играл в паре и кто против кого: сколько раз, по всему расписанию. Нажатие на аватарку подсвечивает строку и столбец в обеих
  const MX = ['var(--bg2)', '#dbe8ff', '#a9c8ff', '#5f9bff', '#0c73fe'];
  function matesHtml(t) {
    const key = (a, b) => (a < b ? a + '|' + b : b + '|' + a), sel = S.mx && S.mx.id === t.id ? S.mx.p : '', mates = {}, rivals = {};
    const inc = (o, a, b) => (o[key(a, b)] = (o[key(a, b)] || 0) + 1);
    t.rounds.forEach((r) => r.matches.forEach((m) => { [m.a, m.b].forEach((x) => x.length === 2 && inc(mates, x[0], x[1])); m.a.forEach((a) => m.b.forEach((b) => inc(rivals, a, b))); }));
    return mxGrid(t, mates, sel, 'В паре', 'сколько раз в паре с каждым', 'с кем он играл') + mxGrid(t, rivals, sel, 'Друг против друга', 'сколько раз против каждого', 'против кого он играл');
  }
  function mxGrid(t, n, sel, title, what, tip) {
    const ids = t.players, key = (a, b) => (a < b ? a + '|' + b : b + '|' + a), top = Math.max(4, ...Object.values(n));
    const cols = `grid-template-columns:40px repeat(${ids.length}, minmax(0, 1fr))`;
    const av = (id) => `<button class="mh${id === sel ? ' on' : ''}" data-act="mxSel" data-id="${esc(id)}" aria-label="${esc(name(id))}">${avaHtml(player(id), 30)}</button>`;
    return `<div class="card mxc"><h3>${title}</h3><div class="mxn${sel ? '' : ' hint'}">${sel ? `${esc(name(sel))}: ${what}` : `Нажми на аватарку: покажу имя и ${tip}`}</div>
      <div class="mx" style="${cols}"><span></span>${ids.map(av).join('')}</div>
      ${ids.map((a) => `<div class="mx" style="${cols}">${av(a)}${ids.map((b) => {
        const c = a === b ? 0 : n[key(a, b)] || 0, k = Math.min(4, Math.round((c * 4) / top)), lit = !sel || a === sel || b === sel;
        return a === b ? '<span></span>' : `<span class="mc${lit ? '' : ' dim'}" style="background:${MX[k]};color:${k >= 3 ? '#fff' : '#0c131d'}">${c || ''}</span>`;
      }).join('')}</div>`).join('')}</div>`;
  }

  // Подтверждение перемешивания: кнопку надо удерживать 2 секунды, чтобы случайно не стереть внесённый счёт
  function reshuffleHtml(t) {
    const scored = t.rounds.reduce((s, r) => s + r.matches.filter((m) => m.sa != null || m.sb != null).length, 0);
    return `<div class="confirm"><div>Составить ${E.FORMATS[t.format].pairs ? 'пары и ' : ''}расписание заново, с новым случайным составом?
        ${scored ? `<b>Счёт в ${cnt(scored, 'матче', 'матчах', 'матчах')} удалится.</b>` : 'Счёт ещё не вносили, ничего не потеряется.'}</div>
      <div class="btns"><button class="btn hold" data-hold="reshuffle"><span>Удерживай 2 секунды</span></button>
        <button class="btn ghost" data-act="cancelReshuffle">Отмена</button></div></div>`;
  }

  let lastSaved = '';
  const scored = (r) => r.matches.some((m) => m.sa != null || m.sb != null); // есть ли в матче хоть одно число
  const clock = (iso) => (iso ? new Date(iso).toTimeString().slice(0, 5) : '');
  const tourCourts = (t) => ((t.courtNos || []).length ? t.courtNos.slice(0, t.courts) : Array.from({ length: t.courts }, (_, i) => i + 1));

  // Шапка турнира и игры как форма создания: название, правила строками одного вида, правки в шторках
  function tourHead(t, edit, manage) {
    const f = E.FORMATS[t.format], game = isGame(t), sc = t.scoring, eds = t.editors || [], fresh = !t.rounds.some(scored), rules = edit && manage && fresh ? 'editRules' : '';
    const row = (act, id, k, v) => `<${act ? 'button' : 'div'} class="drow"${act ? ` data-act="${act}"${id ? ` data-id="${id}"` : ''}` : ''}><span class="grow dk">${k}</span>${v}</${act ? 'button' : 'div'}>`;
    const min = t.started && t.ended ? Math.round((Date.parse(t.ended) - Date.parse(t.started)) / 6e4) : 0;
    const time = min > 0 ? `${clock(t.started)}–${clock(t.ended)}` : t.started ? `с ${clock(t.started)}` : 'не записано';
    const keepers = [tgPlayer(t.owner)].concat(eds.map(tgPlayer)).filter(Boolean);
    const pairs = f.pairs ? t.teams : t.format === 'game' && t.mode === 'fixed' ? t.pairs : null;
    return `<div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Игры</button><div class="grow"></div>
        ${manage ? '<button class="btn danger" data-act="deleteTour">Удалить</button>' : ''}</div>
        <div class="hint" style="margin-top:14px">${game ? 'Игра' : 'Турнир'}${t.finished ? (game ? ', завершена' : ', завершён') : ''}</div>
        ${manage ? `<label class="dname"><input id="t-name" value="${esc(t.name || '')}" placeholder="${esc(tourTitle(Object.assign({}, t, { name: '' })))}" maxlength="60" enterkeyhint="done" aria-label="Название">${PEN}</label>` : `<h2 class="dtitle">${esc(tourTitle(t))}</h2>`}</div>
      <div class="card"><div class="row"><h3 class="grow">Правила</h3>${info('tourrules')}</div>
        ${row('', '', 'Формат', `<span class="dv${game ? '' : ' t-' + (FMT_TONE[t.format] || 'blue')}">${game ? 'Игра' : f.title}</span>`)}
        ${edit ? `<label class="drow ddate"><span class="grow dk">Дата</span><span class="dv t-red">${dateChip(t.date)}</span><input type="date" id="t-date" value="${esc(t.date)}" aria-label="Дата"></label>` : row('', '', 'Дата', `<span class="dv t-red">${dateChip(t.date)}</span>`)}
        ${row(edit ? 'tSheet' : '', 'courts', 'Корты', tourCourts(t).map((c) => `<span class="dv sq">${c}</span>`).join(''))}
        ${manage || t.started ? row(manage ? 'tSheet' : '', 'times', 'Время', `<span class="dv">${time}</span>`) : ''}
        ${row(rules, '', 'Счёт', `<span class="dv t-green">${SC_SHORT[sc.type] || E.SCORING[sc.type].title}</span><span class="dv sq">${sc.target}</span>`)}
        ${E.SCORING[sc.type].unit === 'games' ? row(rules, '', 'При 40:40', `<span class="dv t-green">${E.DEUCE[sc.deuce || 'golden'].title}</span>`) : ''}
        ${game ? '' : row('', '', 'Места', `<span class="dv t-purple">${esc(E.rankText(t))}</span>`)}
        ${t.format === 'rotation' ? row('', '', 'Допуск', `<span class="dv">${String(t.tolerance != null ? t.tolerance : E.ROTATION.tolerance).replace('.', ',')}</span>`) : ''}
        ${t.format === 'roundrobin' ? row('', '', 'Круг', `<span class="dv">${t.double ? 'двойной' : 'один'}</span>`) : ''}
        ${row(manage ? 'tSheet' : '', 'rights', 'Счёт вносят', `<span class="dv dws"><span class="dstack">${keepers.slice(0, 4).map((p) => avaHtml(p, 24)).join('')}</span>${esc(userName(t.owner))}${eds.length ? ' и ещё ' + eds.length : ''}</span>`)}
        ${t.finished ? `<div class="hint dfoot">${game ? 'Игра завершена' : 'Турнир завершён'}: счёт и расписание не меняются</div>` : ''}
        ${edit ? `<div class="row dfoot"><span class="grow"><span id="saved" class="saved ok">${lastSaved ? 'Сохранено в ' + lastSaved : 'Всё сохранено в таблице'}</span></span>
          ${S.reshuffle || !manage || t.format === 'game' || t.format === 'rotation' ? '' : '<button class="dv" data-act="askReshuffle">Перемешать</button>'}</div>` : ''}
        ${S.reshuffle && manage ? reshuffleHtml(t) : ''}</div>
      ${pairs ? `<div class="card pairs"><h3>Пары</h3>${pairs.map((team, i) => `<div class="item"><div class="num">${i + 1}</div><div class="row wrap grow">${team.map((id) => `<span class="pick">${avaHtml(player(id), 24)}<b>${esc(name(id))}</b></span>`).join('')}</div></div>`).join('')}</div>` : ''}`;
  }

  // Шторки страницы турнира: номера кортов, время, счёт до первого результата, кто вносит счёт
  function tourSheet(k) {
    const t = S.view.t, save = (act, label) => `<div class="btns"><button class="btn wide" data-act="${act}">${label}</button></div>`;
    if (k === 'courts') {
      const on = S.tcourts, N = t.courts;
      return `<div class="row dsh"><h3 class="grow">Номера кортов</h3></div><div class="hint">Выбери ${cnt(N, 'корт', 'корта', 'кортов')}: выбрано ${on.length}</div>
        <div class="dcourts">${[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `<button class="dv${on.includes(n) ? ' sq' : ''}" data-act="tCourt" data-id="${n}" aria-pressed="${on.includes(n)}">${n}</button>`).join('')}</div>
        <div class="btns"><button class="btn wide" data-act="tCourtsSave"${on.length === N ? '' : ' disabled'}>Сохранить</button></div>`;
    }
    if (k === 'times') {
      const n = t.rounds.filter(E.roundDone).length, min = t.started && t.ended ? Math.round((Date.parse(t.ended) - Date.parse(t.started)) / 6e4) : 0;
      return `<div class="row dsh"><h3 class="grow">Время</h3></div>
        <div class="grid2"><div><label for="t-start">Начали</label><input type="time" id="t-start" value="${clock(t.started)}"></div><div><label for="t-end">Закончили</label><input type="time" id="t-end" value="${clock(t.ended)}"></div></div>
        <div class="hint" style="margin-top:8px">${min > 0 ? `Играли ${hm(min)}${n >= 3 ? `, матч в среднем ${String(Math.round((min / n) * 10) / 10).replace('.', ',')} мин` : ''}. ` : ''}По времени считается темп: сколько матчей успеем в следующий раз</div>${save('saveTimes', 'Сохранить')}`;
    }
    if (k === 'score') {
      const sc = S.rulesEdit.scoring, dc = sc.deuce || 'golden';
      return `<div class="row dsh"><h3 class="grow">Счёт матча</h3></div>
        <div class="dtags">${Object.keys(E.SCORING).map((x) => `<button class="dv t-green${x === sc.type ? ' on' : ''}" data-act="tScore" data-id="${x}" aria-pressed="${x === sc.type}">${SC_SHORT[x] || E.SCORING[x].title}</button>`).join('')}</div>
        <div class="drow"><span class="grow dk">${SC_N[sc.type] || 'N'}</span>${stepper('tN', sc.target, 1, 'Меньше', 'Больше')}</div>
        ${E.SCORING[sc.type].unit === 'games' ? `<div class="dk" style="margin-top:8px">При 40:40</div><div class="dtags">${Object.entries(E.DEUCE).map(([x, v]) => `<button class="dv t-green${x === dc ? ' on' : ''}" data-act="tDeuce" data-id="${x}" aria-pressed="${x === dc}">${v.title}</button>`).join('')}</div>` : ''}
        <div class="hint" style="margin-top:8px">Менять можно, пока не внесён ни один счёт. Расписание останется как есть</div>${save('saveRules', 'Сохранить')}`;
    }
    const eds = (t.editors || []).map(String), owner = String(t.owner), mine = (id) => !!tgPlayer(id) && t.players.includes(tgPlayer(id).id);
    const ids = new Set(S.players.filter((p) => playing(p) && p.tg_id).map((p) => String(p.tg_id)).concat(eds));
    ids.delete(owner);
    const list = [...ids].sort((a, b) => mine(b) - mine(a) || userName(a).localeCompare(userName(b), 'ru'));
    return `<div class="row dsh"><h3 class="grow">Кто вносит счёт</h3></div>
      <div class="drow">${avaHtml(tgPlayer(owner), 32)}<span class="grow">${esc(userName(owner))}</span><span class="hint">автор</span></div>
      ${list.map((id) => `<button class="drow" role="switch" aria-checked="${eds.includes(id)}" data-act="tEditor" data-id="${esc(id)}">${avaHtml(tgPlayer(id), 32)}<span class="grow">${esc(userName(id))}</span><span class="dsw${eds.includes(id) ? ' on' : ''}"></span></button>`).join('')}
      <div class="hint" style="margin-top:8px">В списке те, кто хоть раз открывал «Падел» или голосовал в опросе бота. Право позволяет вносить счёт, менять дату и составлять следующий матч. Удалить турнир и перемешать его могут только автор и организатор</div>${save('dClose', 'Готово')}`;
  }

  function tourView(t) {
    // «здесь можно честно закончить» нужно, только когда кто-то отдыхает: иначе поровну после каждого матча
    const resting = t.rounds.some((r) => r.rest.length);
    const f = E.FORMATS[t.format], stops = !resting ? [] : E.fairStops(t), block = f.dynamic ? E.nextBlocker(t) : '';
    const edit = canEdit(t) && !t.finished, manage = canManage(t);
    const views = [['courts', 'Корты'], ['places', isGame(t) ? 'Таблица' : 'Места']].concat(f.pairs ? [] : [['mates', 'Кто с кем']]);
    const tv = views.some(([k]) => k === S.tv[t.id]) ? S.tv[t.id] : t.finished ? 'places' : 'courts';
    // на экране один матч, стрелками к соседним; по умолчанию тот, что сейчас на кортах
    const nR = t.rounds.length, ri0 = S.tri[t.id] != null && S.tri[t.id] < nR ? S.tri[t.id] : curRound(t);
    const rounds = t.rounds.slice(ri0, ri0 + 1).map((r) => {
      const ri = ri0, time = E.roundTime(t, ri), last = ri === nR - 1;
      const share = S.me.admin && S.chat && r.matches.some((m) => m.sa != null && m.sb != null);
      const tools = [share ? `<button class="btn ghost small" data-act="sendRound" data-id="${ri}">Итог в чат</button>` : '', edit && !f.pairs ? `<button class="btn ghost small" data-act="editRound" data-id="${ri}">Состав</button>` : '',
        edit && nR > 1 && !scored(r) ? `<button class="btn ghost small" data-act="dropRound" data-id="${ri}">Удалить</button>` : ''].join('');
      return `<div class="card"><div class="rnav"><button class="arr" data-act="tRound" data-id="-1" aria-label="Матч раньше"${ri > 0 ? '' : ' disabled'}>‹</button><span class="grow"><b>Матч ${ri + 1} из ${nR}</b>${time ? `<small>${time}</small>` : ''}<span class="mbar${nR > 24 ? ' solid' : ''}" aria-hidden="true">${nR > 24 ? `<i class="on" style="width:${((ri + 1) / nR) * 100}%"></i>` : t.rounds.map((_, i) => `<i${i <= ri ? ' class="on"' : ''}></i>`).join('')}</span></span><button class="arr" data-act="tRound" data-id="1" aria-label="Матч позже"${last ? ' disabled' : ''}>›</button></div>
        ${tools ? `<div class="btns" style="justify-content:center">${tools}</div>` : ''}
        ${r.matches.map((m, mi) => courtHtml(t, m, ri, mi, edit)).join('')}
        ${r.rest.length ? `<div class="rest"><span class="hint">Отдыхают:</span>${r.rest.map((id) => personHtml(ri, id, edit, 'span')).join('')}</div>` : ''}
        ${swapAskHtml(ri)}
        ${f.dynamic && last && t.format === 'king' && r.queue && r.queue.length ? `<div class="hint">Очередь: ${r.queue.map((i) => esc(t.teams[i].map(name).join(' + '))).join(', ')}</div>` : ''}
        ${stops.includes(ri + 1) && !last ? '<div class="stop">После этого матча все сыграли поровну, здесь можно честно закончить</div>' : ''}
      </div>`;
    }).join('');
    return `${tourHead(t, edit, manage)}
      <div class="seg tvseg">${views.map(([k, l]) => `<button class="${tv === k ? 'on' : ''}" data-act="tvSeg" data-id="${k}">${l}</button>`).join('')}</div>
      ${tv === 'courts' ? `${rounds}
      ${(f.dynamic || t.format === 'americano' || t.format === 'rotation') && edit ? `<div class="card"><button class="btn wide" data-act="nextRound"${block ? ' disabled' : ''}>${t.format === 'game' || t.format === 'americano' || t.format === 'rotation' ? '+ Матч' : 'Следующий матч'}</button>
        ${block ? `<div class="hint" style="margin-top:6px">${esc(block)}</div>` : ''}
        ${t.format === 'game' ? `<div class="hint" style="margin-top:6px">${t.mode === 'fixed' ? 'Новый матч подставится сам: заходит пара, которая дольше ждала' : 'Новый матч повторит прошлый, поменять можно кнопкой «Состав»'}</div>` : ''}
        ${t.format === 'rotation' ? '<div class="hint" style="margin-top:6px">Лишний матч в конец расписания: отдыхают те, кто отдыхал меньше, пары по рейтингу, как в остальных матчах</div>' : ''}
        ${t.format === 'americano' ? '<div class="hint" style="margin-top:6px">Лишний матч в конец расписания: отдыхают те, кто отдыхал меньше, а пары и соперники с учётом всех прошлых матчей, чтобы повторялись как можно реже. Поменять можно кнопкой «Состав», удалить кнопкой «Удалить», пока нет счёта</div>' : ''}</div>` : ''}
      ${fairnessHtml(t)}` : tv === 'mates' ? matesHtml(t) : `${(t.finished || t.date < todayIso()) && t.rounds.some(scored) && !isGame(t) ? `<div class="card" id="podium">${podLine(t)}</div>` : ''}
      <div class="card"><div id="standings">${standingsHtml(t)}</div>${tourSendHtml(t)}</div>
      ${podiumHtml(t, manage)}`}`;
  }

  // Под таблицей: в какой чат и что отправить. Нажатие открывает окно с видом сообщения, отправка только после «Отправить»
  function tourSendHtml(t) {
    if (!S.me.admin || !S.chats.length) return '';
    const cur = String(S.sendChat || (S.chats.find((c) => c.main) || S.chats[0]).id);
    return `<div class="sendbox"><label>Отправить в чат</label>
      ${S.chats.length > 1 ? `<select id="t-chat">${S.chats.map((c) => `<option value="${esc(c.id)}"${String(c.id) === cur ? ' selected' : ''}>${esc(chatName(c))}</option>`).join('')}</select>` : `<div><b>${esc(chatName(S.chats[0]))}</b></div>`}
      <div class="btns"><button class="btn ghost" data-act="sendResults">Итоги: таблица</button><button class="btn ghost" data-act="sendSchedule">${E.FORMATS[t.format].dynamic ? 'Последний матч' : 'Расписание: кто с кем'}</button></div>
      <div class="hint">Перед отправкой покажу, как будет выглядеть сообщение, и спрошу ещё раз</div></div>`;
  }

  /* ---------- состав матча: кто на каком корте ---------- */
  // Черновик в S.medit: корты по четыре места [a1, a2, b1, b2], выбранный человек (из свободных или с места).
  // Нажатиями, а не перетаскиванием: в Telegram перетаскивание спорит с прокруткой и свайпом. Сохраняется только по «Сохранить»
  function openMatchEdit(ri) {
    const r = S.view.t.rounds[ri];
    S.medit = { ri, courts: r.matches.map((m) => [m.a[0], m.a[1], m.b[0], m.b[1]].map((x) => x || '')), extra: [], sel: null };
    paintMatchEdit();
  }

  function paintMatchEdit() {
    const el = document.getElementById('sheet'), d = S.medit, t = S.view.t;
    const everyone = t.players.concat(d.extra), placed = d.courts.flat().filter(Boolean), free = everyone.filter((id) => !placed.includes(id));
    const others = S.players.filter((p) => playing(p) && !everyone.includes(p.id)).sort((a, b) => a.name.localeCompare(b.name, 'ru'));
    const slot = (ci, si) => {
      const id = d.courts[ci][si], k = ci + ':' + si, on = d.sel && d.sel.k === k;
      return `<button class="slot${id ? '' : ' empty'}${on ? ' sel' : ''}" data-act="meSlot" data-id="${k}">${id ? avaHtml(player(id), 26) + `<span>${esc(name(id))}</span>` : '<span>+</span>'}</button>`;
    };
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Состав матча"><h3>Состав матча ${d.ri + 1}</h3>
      <div class="hint">На каждом корте верхние двое играют против нижних двоих. Нажми на человека, потом на место: двое на местах меняются так же</div>
      ${d.courts.map((c, ci) => `<div class="mcourt"><div class="row"><span class="hint grow">Корт ${ci + 1}</span>${d.courts.length > 1 ? `<button class="btn ghost small" data-act="meDropCourt" data-id="${ci}">Убрать корт</button>` : ''}</div>
        <div class="slots">${slot(ci, 0)}${slot(ci, 1)}<span class="vs">против</span>${slot(ci, 2)}${slot(ci, 3)}</div></div>`).join('')}
      <div class="btns"><button class="btn ghost small" data-act="meAddCourt">+ Корт</button><button class="btn ghost small" data-act="meRandom">Случайно</button>
        ${d.sel && d.sel.k ? `<button class="btn ghost small" data-act="meOut">Убрать с корта</button>` : ''}</div>
      <label>Свободны</label>
      <div class="chips">${free.map((id) => `<button class="chip${d.sel && !d.sel.k && d.sel.id === id ? ' sel' : ''}" data-act="mePick" data-id="${esc(id)}">${avaHtml(player(id), 26)}${esc(name(id))}</button>`).join('') || '<span class="hint">Все на кортах</span>'}</div>
      ${others.length ? `<select id="me-add" style="margin-top:8px"><option value="">Добавить игрока…</option>${others.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>` : ''}
      <div class="btns"><button class="btn" data-act="meSave">Сохранить</button><button class="btn ghost" data-act="meCancel">Отмена</button></div></div>`;
    el.hidden = false;
    el.onclick = (e) => { if (e.target === el) closeMatchEdit(); };
  }

  function closeMatchEdit() {
    const el = document.getElementById('sheet');
    S.medit = null;
    el.hidden = true;
    el.innerHTML = '';
    el.onclick = null;
  }

  // Счёт остаётся у корта: так же исправляют, кто на самом деле играл. Новый игрок становится участником игры или турнира
  function saveMatchEdit() {
    const d = S.medit, courts = d.courts.filter((c) => c.some(Boolean)), bad = courts.findIndex((c) => c.some((x) => !x));
    if (!courts.length) return toast('Нужен хотя бы один корт с четырьмя игроками', true);
    if (bad >= 0) return toast(`Корт ${bad + 1}: нужно четверо`, true);
    // Правка накладывается на текущую версию турнира. Если его успели сохранить с другого телефона (или с этого,
    // пока страница держала старую версию), saveTour подставит свежую: накладываем ещё раз, а не теряем правку молча
    const build = () => {
      const t = JSON.parse(JSON.stringify(S.view.t)), r = t.rounds[d.ri], placed = courts.flat();
      if (!r) throw new Error('Этого матча уже нет: его удалили с другого телефона');
      t.players = t.players.concat(d.extra.filter((id) => !t.players.includes(id)));
      r.matches = courts.map((c, i) => Object.assign({}, r.matches[i] || { sa: null, sb: null }, { court: i + 1, a: [c[0], c[1]], b: [c[2], c[3]] }));
      r.rest = t.players.filter((id) => !placed.includes(id));
      // у игры следующий «+ Матч» берёт столько кортов, сколько в последнем
      if (t.format === 'game' && d.ri === t.rounds.length - 1) t.courts = courts.length;
      return t;
    };
    run(async () => {
      try {
        await saveTour(build());
      } catch (e) {
        if (!e.conflict) throw e;
        await saveTour(build());
      }
      closeMatchEdit();
      render();
    }, 'Состав сохранён');
  }

  function setSaved(cls, text) {
    const el = document.getElementById('saved');
    if (el) {
      el.className = 'saved ' + cls;
      el.textContent = text;
    }
  }

  // Пока счёт не сохранён, Telegram переспросит перед закрытием страницы
  const guardClose = (on) => tg && tg.isVersionAtLeast('6.2') && (on ? tg.enableClosingConfirmation() : tg.disableClosingConfirmation());

  // Перерисовать один корт после своего счёта или чужого с сервера
  function paintMatch(t, ri, mi) {
    const el = document.querySelector(`.ctw[data-m="${ri}:${mi}"]`);
    if (el) el.outerHTML = courtHtml(t, t.rounds[ri].matches[mi], ri, mi, canEdit(t) && !t.finished);
  }


  const repaintTable = (t) => {
    const el = document.getElementById('standings');
    if (el) el.innerHTML = standingsHtml(t);
    decorate();
  };

  // Свежая версия турнира вместо старой: в списке и на экране
  function putTour(fresh) {
    const i = S.tournaments.findIndex((x) => x.id === fresh.id);
    if (i >= 0) S.tournaments[i] = fresh;
    else S.tournaments.push(fresh);
    if (S.view && S.view.type === 'tour' && S.view.t.id === fresh.id) S.view.t = fresh;
  }

  // Счёт уходит на сервер по одному матчу через 0,7 секунды после ввода. Пока матч ждёт отправки или летит,
  // свежая версия с сервера его не перетирает
  const timers = new Map(), sending = new Map();
  const busy = (k) => timers.has(k) || sending.has(k);
  // k пустой: печатают в любом поле счёта
  const typingIn = (k) => {
    const a = document.activeElement, sc = a && a.dataset && !a.readOnly && a.dataset.score;
    return !!sc && (!k || sc.startsWith(k + ':'));
  };
  let saveErr = false, edits = 0; // edits растёт при каждом вводе и каждом сохранённом счёте

  function saveScoreSoon(t, ri, mi) {
    const k = `${ri}:${mi}`;
    clearTimeout(timers.get(k));
    setSaved('wait', 'Сохраняю…');
    guardClose(true);
    timers.set(k, setTimeout(() => sendScore(t, ri, mi), 700));
  }

  // Счёт уходит строго по одному запросу за раз. Два одновременных Google может выполнить в обратном порядке:
  // тогда «10 : пусто» записалось бы после «10 : 4», и опрос через 20 секунд стёр бы четвёрку с экрана (04.12)
  let scoreQueue = Promise.resolve();
  function sendScore(t, ri, mi) {
    const k = `${ri}:${mi}`, m = t.rounds[ri].matches[mi];
    timers.delete(k);
    const p = scoreQueue.catch(() => {}).then(() => api('setScore', { id: t.id, ri: Number(ri), mi: Number(mi), a: m.a, b: m.b, sa: m.sa, sb: m.sb }))
      .then((r) => {
        saveErr = false;
        if (!r.conflict) return mergeTour(r.tournament);
        putTour(r.tournament);
        render();
        toast('Расписание поменяли с другого телефона, этот счёт не записался. Проверь и внеси заново', true);
      }, (e) => {
        saveErr = true;
        // связь пропала: повторяем, пока турнир открыт. Отказ сервера повтором не лечится
        const retry = !e.server && S.view && S.view.t === t;
        setSaved('err', `Не сохранилось: ${e.message}. ${retry ? 'Счёт на экране, повторю через 10 секунд' : ''}`);
        if (retry) timers.set(k, setTimeout(() => sendScore(t, ri, mi), 10000));
        else toast(e.message, true);
      })
      .finally(() => {
        if (sending.get(k) === p) sending.delete(k);
        edits++;
        if (!timers.size && !sending.size && !saveErr) {
          lastSaved = hhmm();
          setSaved('ok', 'Сохранено в ' + lastSaved);
          if (!moneyBusy) guardClose(false);
        }
      });
    sending.set(k, p);
    scoreQueue = p;
    return p;
  }

  // «Следующий матч»: матч сразу на экране, расписание уходит на сервер фоном в той же очереди, что и счёт.
  // Счёт нового матча встаёт в очередь за ним и не придёт раньше самого матча. Не дошло: повтор через 10 секунд.
  // Если запись прошла, а ответ потерялся, повтор сервер отклонит как старую версию: матчи те же, значит, всё записано
  let tourRetry = null;
  function saveRoundBg(t) {
    tourRetry = null;
    for (const k of [...timers.keys()]) {
      clearTimeout(timers.get(k));
      const [ri, mi] = k.split(':');
      sendScore(t, ri, mi);
    }
    setSaved('wait', 'Сохраняю…');
    guardClose(true);
    const plan = (x) => JSON.stringify(x.rounds.map((r) => r.matches.map((m) => [m.a, m.b, m.ta, m.tb])));
    const p = scoreQueue.catch(() => {}).then(() => api('saveTournament', { tournament: t, reset: false }))
      .then((r) => {
        saveErr = false;
        if (!r.conflict || plan(r.tournament) === plan(t)) {
          t.rev = r.tournament.rev;
          return putTour(t);
        }
        putTour(r.tournament);
        render();
        toast('Турнир поменяли с другого телефона. Показываю свежую версию, проверь следующий матч', true);
      }, (e) => {
        if (!e.server || e.busy) {
          saveErr = true;
          setSaved('err', `Матч на экране, но ещё не на сервере: ${e.busy ? 'сервер занят' : 'нет связи'}. Повторю через 10 секунд`);
          tourRetry = { t, id: setTimeout(() => saveRoundBg(t), 10000) };
          return;
        }
        // отказ сервера (турнир завершили, нет прав): показываем, что на самом деле записано
        toast(e.message, true);
        api('getTournament', { id: t.id }).then((r) => { putTour(r.tournament); render(); }, () => {});
      })
      .finally(() => {
        if (sending.get('tour') === p) sending.delete('tour');
        edits++;
        if (!timers.size && !sending.size && !saveErr && !tourRetry) {
          lastSaved = hhmm();
          setSaved('ok', 'Сохранено в ' + lastSaved);
          if (!moneyBusy) guardClose(false);
        }
        decorate();
      });
    sending.set('tour', p);
    scoreQueue = p;
    decorate();
  }

  // Перед сохранением расписания отправляем весь набранный счёт и неотправленный матч, иначе свежая версия с сервера их сотрёт
  async function flushScores() {
    if (tourRetry) {
      clearTimeout(tourRetry.id);
      saveRoundBg(tourRetry.t);
    }
    for (const k of [...timers.keys()]) {
      clearTimeout(timers.get(k));
      const [ri, mi] = k.split(':');
      sendScore(S.view.t, ri, mi);
    }
    await Promise.all([...sending.values()]);
  }

  // Расписание, дата, права: турнир целиком. Если его успели поменять с другого телефона, показываем свежую версию
  async function saveTour(t, reset) {
    if (S.view && S.view.type === 'tour') await flushScores();
    const r = await api('saveTournament', { tournament: t, reset: !!reset });
    putTour(r.tournament);
    if (r.conflict) {
      render();
      throw Object.assign(new Error('Турнир только что поменяли с другого телефона. Показываю свежую версию, повтори действие'), { conflict: true });
    }
    lastSaved = hhmm();
    return r.tournament;
  }

  // Свежая версия с сервера: подтягиваем чужой счёт. Если поменялось расписание, перерисовываем всё, когда никто не печатает
  function mergeTour(fresh) {
    const t = S.view && S.view.type === 'tour' && S.view.t;
    if (!fresh) return;
    if (!t || t.id !== fresh.id) return putTour(fresh);
    if (fresh.rev !== t.rev) {
      // Ответ автообновления, запрошенный до «Сохранить», приходит позже и несёт старую версию: она откатывала
      // экран на прежний состав, хотя на сервере уже новый (04.12). Версию старше своей не берём
      if (Number(fresh.rev || 0) < Number(t.rev || 0)) return;
      if (timers.size || sending.size || typingIn('')) return;
      putTour(fresh);
      return render();
    }
    let changed = false;
    fresh.rounds.forEach((r, ri) => r.matches.forEach((m, mi) => {
      const k = `${ri}:${mi}`, loc = t.rounds[ri] && t.rounds[ri].matches[mi];
      if (!loc || busy(k) || typingIn(k) || (loc.sa === m.sa && loc.sb === m.sb)) return;
      loc.sa = m.sa;
      loc.sb = m.sb;
      paintMatch(t, ri, mi);
      changed = true;
    }));
    if (changed) repaintTable(t);
  }

  // Пока турнир открыт и экран включён, раз в 20 секунд забираем свежий счёт: его вносят и с других телефонов
  let polling = false;
  setInterval(() => {
    const v = S.view;
    if (!v || v.type !== 'tour' || document.hidden || polling) return;
    polling = true;
    const e0 = edits;
    api('getTournament', { id: v.t.id }).then((r) => edits === e0 && mergeTour(r.tournament), () => {}).finally(() => (polling = false));
  }, 20000);

  /* ---------- игроки ---------- */

  // Тема приложения: как в Telegram, светлая или тёмная. Выбор хранится на этом телефоне
  const THEMES = [['auto', 'Telegram'], ['light', 'Светлая'], ['dark', 'Тёмная']];
  let theme = (() => { try { return localStorage.getItem('padel-theme') || 'auto'; } catch (e) { return 'auto'; } })();
  const themeSeg = () => `<div class="seg" id="theme-seg">${THEMES.map(([k, t]) => `<button class="${theme === k ? 'on' : ''}" data-act="setTheme" data-id="${k}">${t}</button>`).join('')}</div>`;
  // У всех игроков тема в меню «⋮» Telegram, пункт «Настройки» (Telegram 6.10+). Где его нет, старый Telegram или браузер, карточкой внизу статистики
  const nativeSettings = () => !!tg && tg.isVersionAtLeast('6.10');
  const themeHtml = () => (nativeSettings() ? '' : `<div class="card"><h3>Тема</h3>${themeSeg()}</div>`);
  function showTheme() {
    const el = document.getElementById('sheet');
    el.innerHTML = `<div class="panel" role="dialog" aria-label="Тема"><h3>Тема</h3>${themeSeg()}<div class="btns"><button class="btn" id="sheet-ok">Готово</button></div></div>`;
    el.hidden = false;
    const done = () => { el.hidden = true; el.innerHTML = ''; };
    el.querySelector('#sheet-ok').onclick = done;
    el.onclick = (e) => { if (e.target === el) done(); };
  }

  // Человек в три узких ряда: имя и «не играет», Telegram или поле для ника, действия. Фото с телефона по нажатию на аватарку
  function playersView() {
    const row = (p) => `<div class="pi">
        <label class="pava" aria-label="Фото с телефона для ${esc(p.name)}">${avaHtml(p, 36)}<input type="file" accept="image/*" data-photo="${esc(p.id)}" hidden></label>
        <div class="grow">
          <div class="r1"><input data-rename="${esc(p.id)}" value="${esc(p.name)}" class="grow"></div>
          <div class="r2"><label class="off"><input type="checkbox" data-hidden="${esc(p.id)}"${p.hidden ? ' checked' : ''}>не играет</label><label class="off"><input type="checkbox" data-guest="${esc(p.id)}"${p.guest ? ' checked' : ''}>не салокот</label></div>
          ${p.tg_id ? `<div class="hint meta">${p.seen ? '<span class="tag">в боте</span>' : ''}${esc(p.tg_name) + (p.username ? ' @' + esc(p.username) : '')}</div>`
            : `<input data-nick="${esc(p.id)}" value="${p.username ? '@' + esc(p.username) : ''}" placeholder="@ник в Telegram, если знаешь">`}
          <div class="r3">${p.tg_id ? `<button class="btn ghost small" data-act="tgPhoto" data-id="${esc(p.id)}">Фото из TG</button>` : ''}
            <span class="btn ghost small merge">Объединить${caret}<select data-merge="${esc(p.id)}" aria-label="Это тот же человек, что…"><option value="">Это тот же, что…</option>
              ${S.players.filter((x) => x.id !== p.id).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select></span>
            <button class="btn danger small del" data-act="delPlayer" data-id="${esc(p.id)}" aria-label="Удалить ${esc(p.name)}">✕</button></div>
        </div></div>`;
    return `
      <div class="card"><div class="row"><h2 class="grow" style="margin:0">Игроки</h2>${info('players')}</div>
        <div class="row" style="margin-top:12px"><input id="p-new" class="grow" placeholder="Имена через запятую"><button class="btn ghost" data-act="addPlayers">Добавить</button></div></div>
      <div class="card plist">${S.players.map(row).join('') || '<div class="hint">Пока никого</div>'}</div>`;
  }

  // Фото с телефона ужимаем до 200px: в ячейке таблицы помещается до 50 тысяч символов
  function shrinkPhoto(file) {
    return new Promise((ok, fail) => {
      const r = new FileReader();
      r.onerror = () => fail(new Error('Не прочитать файл'));
      r.onload = async () => {
        const img = await loadImg(r.result);
        if (!img) return fail(new Error('Это не картинка'));
        const c = document.createElement('canvas'), s = 200, k = Math.max(s / img.naturalWidth, s / img.naturalHeight);
        c.width = c.height = s;
        c.getContext('2d').drawImage(img, (s - img.naturalWidth * k) / 2, (s - img.naturalHeight * k) / 2, img.naturalWidth * k, img.naturalHeight * k);
        ok(c.toDataURL('image/jpeg', 0.85));
      };
      r.readAsDataURL(file);
    });
  }

  /* ---------- отрисовка и события ---------- */

  // старые имена вкладок из кнопок «‹ Назад»: анонсы и игроки теперь в «Управлении»
  const TAB_ALIAS = { stats: 'me', games: 'admin', players: 'admin' };

  // Памятка организатору. Цифры из модели на составе Кости, 8 игроков, 12 матчей, 800 турниров (research/live_snake_sim.js, 22.12)
  function formatsGuideHtml() {
    const row = (f, win, place, rate) => `<tr><td>${f}</td><td>${win}</td><td>${place}</td><td>${rate}</td></tr>`;
    return `<div class="card"><details class="rules"><summary>Памятка: форматы, места и рейтинг</summary>
      <p class="cur">Честность бывает двух видов. Первый: побеждает тот, кто играет лучше всех. Второй: у всех равные шансы, побеждает тот, кто сыграл выше своего рейтинга. Один турнир не даёт оба сразу</p>
      <table><tr><th>Формат</th><th>Лучший в тройке</th><th>Места</th><th>Рейтинг</th></tr>
        ${row('Американо', '93%', 'по уровню', 'свой')}
        ${row('Мексиканка', '93%', 'по уровню', 'свой')}
        ${row('Ротация', '28%', 'по очкам', 'свой')}
        ${row('Круговой парами', 'решает пара', 'по победам', 'паре поровну')}
        ${row('Король корта', 'не считал', 'по победам', 'паре поровну')}
        ${row('Игры', '', '', 'нет')}</table>
      <p>Лучший в тройке: как часто самый сильный по рейтингу попадает в тройку. Модель на нашем составе, 8 игроков, 12 матчей. Случайно было бы 38%</p>
      <p class="cur">Ротация и круговой парами нарочно уравнивают: сильному дают слабого напарника, и его преимущество уходит на то, чтобы вытянуть пару. В американо у Миши за 12 матчей ждём около 18 очков сверх соперников, везение даёт плюс-минус 7, поэтому он почти всегда в тройке. В ротации каждый матч ждём около 8:8, и места решают те, кто сыграл выше рейтинга, и везение. В круговом место у пары, а пара сильнейшего обычно не сильнее других</p>
      <h3 style="margin-top:12px">Какой выбрать</h3>
      <p class="cur">Чтобы победил лучший: мексиканка или американо, места по уровню игры. Чтобы матчи были ровные и шанс был у каждого: ротация по рейтингу. Чтобы играть одной парой весь турнир: круговой парами</p>
      <h3 style="margin-top:12px">Места по уровню игры</h3>
      <p class="cur">Уровень считается по разнице очков в каждом матче с поправкой на то, с кем ты играл и против кого. Он работает, когда напарники меняются вразнобой: в американо и мексиканке. В ротации пары подобраны ровными, и турнир не отличает «сильные сильнее» от «слабый слабее», поэтому места по очкам. В постоянных парах уровень пары не разделить на двоих</p>
      <h3 style="margin-top:12px">Рейтинг</h3>
      <p class="cur">Американо, мексиканка, ротация: турнир сравнивает, на каком уровне ты сыграл, с твоим рейтингом до турнира. Вес турнира тем больше, чем меньше у тебя матчей: у постоянного игрока 12 матчей дают около четверти</p>
      <p class="cur">Ротация: чего турнир не различает, остаётся как до турнира. Например, Настя играет только с сильными: если их пары сыграли выше ожидания, плюс получат все в этих парах поровну</p>
      <p class="cur">Круговой парами и король корта: пара сравнивается со своим средним рейтингом, оба получают одинаковый сдвиг. Сыграли как ждали: ноль при любом месте</p>
      <p class="cur">Игры в рейтинг не идут. Идущий турнир рейтинг не двигает, только завершённый или прошедший</p>
      <h3 style="margin-top:12px">Ротация: на что смотреть</h3>
      <p class="cur">Допуск 0,2: самый неровный корт около 9:7. Меньше допуск: ровнее корты и чаще повторяются напарники. Под каждым кортом видно рейтинг пар и чего ждать</p>
      <p class="cur">Самый слабый по рейтингу почти всегда в более слабой паре на корте: по очкам у него ждём около 6 очков минуса за 12 матчей, в тройку он попадает редко</p>
      <h3 style="margin-top:12px">Сколько матчей</h3>
      <p class="cur">Когда кто-то отдыхает, поровну все сыграют только при числе матчей, кратном циклу. Форма нового турнира подсказывает, после каких матчей можно честно остановиться</p>
    </details></div>`;
  }

  function adminView() {
    const ps = S.players.filter(playing), L = S.money ? ledgerNow() : null;
    const money = L ? `<div class="card"><h3>Деньги</h3><div class="btns"><button class="btn" data-act="mPay">+ Внести деньги</button><button class="btn ghost" data-act="mCharge">Списать с балансов</button><button class="btn ghost" data-act="mClubAdd">Пополнить депозит</button>${L.clubIn ? '<button class="btn ghost" data-act="mClubSpend">Списать с депозита</button>' : ''}</div></div>` : '';
    return gamesView() + money + `<div class="card"><div class="row"><h3 class="grow">Игроки <span class="hint">${ps.length}</span></h3><button class="btn small ghost" data-act="openPlayers">+ Игрок</button></div>
      <button class="avstack" data-act="openPlayers" aria-label="Все игроки">${ps.slice(0, 9).map((p) => avaHtml(p, 32)).join('')}${ps.length > 9 ? `<span class="more">+${ps.length - 9}</span>` : ''}<span class="hint">›</span></button></div>` + adminsHtml() + `<button class="card pasthd" data-act="info" data-id="roles"><span class="grow">Кто что видит</span>${goIc}</button>` + chatsHtml() + (S.sheet ? `<div class="card">${sheetBtn()}</div>` : '') + formatsGuideHtml();
  }

  // Админы: могут всё, что организатор, кроме назначения админов. Назначает только организатор, из тех, у кого есть Telegram в таблице
  function adminsHtml() {
    const ids = S.admins || [], me = tgPlayer(S.me.id), own = S.me.owner;
    const cands = S.players.filter((p) => playing(p) && p.tg_id && !ids.includes(p.id) && p !== me);
    return `<div class="card"><div class="row"><h3 class="grow">Админы</h3>${info('admins')}</div>
      ${ids.length ? ids.map((id) => `<div class="item">${avaHtml(player(id), 28)}<span class="grow">${esc(name(id))}</span>${own ? `<button class="btn danger" data-act="setAdmin" data-id="${esc(id)}|0">Убрать</button>` : ''}</div>`).join('') : '<div class="hint">Пока только организатор</div>'}
      ${S.me.owner === undefined ? '<div class="hint" style="margin-top:8px">Выбор админов появится здесь, когда развернёшь новый Code.gs</div>' : ''}
      ${own && cands.length ? `<div class="row" style="margin-top:8px"><select id="admin-add" class="grow"><option value="">Сделать админом…</option>${cands.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
        <button class="btn ghost" data-act="setAdmin">Назначить</button></div>` : ''}</div>`;
  }


  function render() {
    const v = S.view;
    let html;
    if (v && v.type === 'game') html = gameView(v.ev);
    else if (v && v.type === 'newTour') html = newTourView();
    else if (v && v.type === 'newGame') html = newGameView();
    else if (v && v.type === 'tour') html = tourView(v.t);
    else if (v && v.type === 'mgame') html = moneyGameView(v.id);
    else if (v && v.type === 'players') html = '<button class="btn ghost" data-act="tab" data-id="admin" style="margin-bottom:12px">‹ Управление</button>' + playersView();
    else html = ({ me: statsView, ann: annView, rating: ratingView, tours: toursView, money: moneyView, admin: adminView }[S.tab] || statsView)();
    $app.innerHTML = (API ? '' : '<div class="card hint">Тестовый режим: данные выдуманные, в Telegram ничего не уходит</div>') + html;
    decorate();
    if (S.st.fsheet) stFilterSheet();
    if (v && v.type === 'game') drawPreviews(v.ev).catch((e) => toast(e.message, true));
  }

  function decorate() {
    document.querySelector('.dock').hidden = false;
    document.querySelectorAll('.dock button').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === S.tab);
      b.hidden = !S.me.admin && b.dataset.tab === 'admin';
    });
    // «Места по турнирам»: даты слева направо, открываем на последних; что раньше, листается вбок под закреплёнными именами
    document.querySelectorAll('.tt.plc').forEach((t) => {
      t.scrollLeft = t.scrollWidth;
      t.classList.toggle('more', t.scrollWidth > t.clientWidth);
    });
    if (S.view && S.view.type === 'tour') {
      const b = document.querySelector('[data-act=nextRound]');
      // пока прошлый матч летит на сервер, новый не делаем: два сохранения разом поспорили бы за версию турнира
      if (b) b.disabled = !!E.nextBlocker(S.view.t) || sending.has('tour');
    }
  }

  const ACTIONS = {
    setTheme: (k) => {
      theme = k;
      try { localStorage.setItem('padel-theme', k); } catch (e) { /* без хранилища выбор живёт до закрытия приложения */ }
      paintTheme();
      render();
      const open = document.querySelector('#sheet #theme-seg');
      if (open) open.outerHTML = themeSeg();
    },
    openPlayers: () => { S.view = { type: 'players' }; render(); },
    tab: (id) => { S.tab = TAB_ALIAS[id] || id; S.view = null; S.reshuffle = false; S.pick = null; render(); },

    // деньги: правят только организатор, сервер проверяет сам
    mGame: (id) => { S.view = { type: 'mgame', id, edit: false }; render(); scrollTo(0, 0); },
    mCostEdit: () => { S.view.edit = true; render(); },
    mCostCancel: () => { S.view.edit = false; render(); },
    mCostSave: () => run(() => {
      const g = mGameOf(ledgerNow(), S.view.id), rate = numIn('mc-rate'), total = numIn('mc-total');
      if (rate === null || rate === false || total === false) throw new Error('Цена и сумма: целое число бат');
      const courts = Number(inVal('mc-courts')), hours = Number(inVal('mc-hours')), m = Object.assign({}, g.ev.money);
      // храним только отличия от анонса: поменяют корты в анонсе, деньги пойдут за ним
      ['courts', 'hours', 'rate', 'total'].forEach((k) => delete m[k]);
      if (courts !== g.ev.courts) m.courts = courts;
      if (hours !== E.hoursIn(g.ev.length)) m.hours = hours;
      if (rate !== E.MONEY.rate) m.rate = rate;
      if (total !== null) m.total = total;
      mSaveEvMoney(g.ev.id, m, 'Стоимость игры ' + dateLabel(g.ev.date));
      S.view.edit = false;
      render();
    }),
    mPerson: (id) => mPersonSheet(id),
    mPart: (id) => mPartSheet(id),
    mPartSave: (id) => run(() => {
      const g = mGameOf(ledgerNow(), S.view.id), own = numIn('mx-own'), cash = numIn('mx-cash'), pay = courtPay(g.ev.id, id);
      if (own === false || cash === false) throw new Error('Нужно целое число бат');
      if ((g.own[id] != null ? g.own[id] : null) !== own) {
        const m = Object.assign({}, g.ev.money), o = Object.assign({}, m.own);
        if (own === null) delete o[id];
        else o[id] = own;
        m.own = o;
        mSaveEvMoney(g.ev.id, m, `${name(id)}, своя доля`);
      }
      // одна запись «на корте» на человека и игру: сервер сам правит старую, а не добавляет вторую
      if (cash && (!pay || Number(pay.amount) !== cash)) {
        moneyLater(`${name(id)}, на корте ${baht(cash)}`, async () => {
          S.money = (await api('savePay', { pay: { kind: 'pay', player_id: id, event_id: g.ev.id, date: g.ev.date, amount: cash } })).money;
        }, { add: { kind: 'pay', player_id: id, event_id: g.ev.id, date: g.ev.date, amount: String(cash) }, hide: cashKey(g.ev.id, id) });
      } else if (!cash && pay) {
        moneyLater(`${name(id)}, убрать оплату на корте`, async () => {
          const p = courtPay(g.ev.id, id, S.money || []);
          if (p) S.money = (await api('deletePay', { id: p.id })).money;
        }, { hide: cashKey(g.ev.id, id) });
      }
      mClose();
      render();
    }),
    mPartDrop: (id) => run(() => {
      mSetPlayed(mGameOf(ledgerNow(), S.view.id), [id], false, `${name(id)}, убрать из игры`);
      mClose();
      render();
    }),
    mAddPart: () => mAddSheet(),
    mAddPlayed: (id) => run(() => {
      mSetPlayed(mGameOf(ledgerNow(), S.view.id), [id], true, `${name(id)}, в игру`);
      render();
      if (!document.getElementById('sheet').hidden) mAddSheet();
    }),
    mTakeGoing: () => run(() => {
      mSetPlayed(mGameOf(ledgerNow(), S.view.id), C.going(S.votes, S.view.id), true, 'Все записавшиеся сыграли');
      render();
    }),
    mPay: () => mSheet(`<h3>Внести деньги</h3>${moneyPayForm('', ledgerNow())}`),
    mPaySave: (fixed) => run(() => {
      const id = fixed || inVal('mp-who'), a = numIn('mp-amount');
      if (!id) throw new Error('Кто отдал деньги?');
      if (!a) throw new Error('Сколько бат? Целое число');
      const k = inVal('mp-kind'), pay = { kind: k === 'charge' ? 'charge' : 'pay', player_id: id, date: inVal('mp-date') || todayIso(), amount: k === 'in' ? a : -a, note: inVal('mp-note') };
      moneyLater(`${name(id)}, ${pay.amount > 0 ? '+' : '−'}${baht(a)}`, async () => {
        S.money = (await api('savePay', { pay })).money;
      }, { add: Object.assign({}, pay, { amount: String(pay.amount) }) });
      if (fixed) mPersonSheet(id);
      else mClose();
      render();
    }),
    mPayDel: (id) => run(async () => {
      if (!(await ask('Удалить запись?'))) return false;
      const again = mReopen, m = byId(S.money || [], id);
      moneyLater(`Удалить ${m && m.player_id ? name(m.player_id) + ', ' : ''}${m ? baht(m.amount) : 'запись'}`, async () => {
        S.money = (await api('deletePay', { id })).money;
      }, { hide: id });
      render();
      if (again) again();
    }),
    mClub: () => mClubSheet(false),
    mClubAdd: () => mClubSheet('add'),
    mCharge: () => mChargeSheet(),
    mChargePick: (id) => {
      const b = document.querySelector(`[data-act="mChargePick"][data-id="${CSS.escape(id)}"]`);
      b.setAttribute('aria-pressed', String(b.classList.toggle('sel')));
    },
    mChargeSave: () => run(() => {
      const ids = [...document.querySelectorAll('[data-act="mChargePick"].sel')].map((b) => b.dataset.id), a = numIn('mch-amount');
      if (!ids.length) throw new Error('С кого списать? Отметь людей');
      if (!a) throw new Error('Сколько бат? Целое число');
      const date = inVal('mch-date') || todayIso(), note = inVal('mch-note');
      ids.forEach((id) => {
        const pay = { kind: 'charge', player_id: id, date, amount: -a, note };
        moneyLater(`${name(id)}, −${baht(a)}`, async () => {
          S.money = (await api('savePay', { pay })).money;
        }, { add: Object.assign({}, pay, { amount: String(-a) }) });
      });
      mClose();
      render();
    }),
    mClubSpend: () => mClubSheet('spend'),
    mClubSave: (kind) => run(() => {
      const a = numIn('mk-amount'), spend = kind === 'spend';
      if (!a) throw new Error('Сколько бат? Целое число');
      const pay = { kind: 'club', date: inVal('mk-date') || todayIso(), amount: spend ? -a : a, note: spend ? inVal('mk-note') || 'Без анонса' : 'Пополнение' };
      moneyLater(`Депозит ${spend ? '−' : '+'}${baht(a)}`, async () => {
        S.money = (await api('savePay', { pay })).money;
      }, { add: Object.assign({}, pay, { amount: String(pay.amount) }) });
      mClose();
      render();
    }),
    mFailOk: () => { moneyFailed.length = 0; render(); },
    mClose: () => mClose(),
    profEdit: () => meSheet(),
    profSave: () => {
      const n = (document.getElementById('me-name') || {}).value || '', me = tgPlayer(S.me.id);
      if (!me || !n.trim() || n.trim() === me.name) return ACTIONS.scoreClose();
      run(async () => { Object.assign(me, (await api('saveMe', { name: n })).player); ACTIONS.scoreClose(); render(); }, 'Имя сохранено');
    },
    winOpen: (i) => { S.st.wopen = S.st.wopen === Number(i) ? null : Number(i); render(); },
    stTour: (n) => {
      const xs = statAll().filter((t) => t.kind === S.st.kind && t.places[S.st.who] != null), i = xs.findIndex((t) => t.id === S.st.tour) + Number(n);
      if (xs[i]) { S.st.tour = xs[i].id; S.st.open = ''; render(); }
    },
    tvSeg: (k) => { S.tv[S.view.t.id] = k; render(); },
    tRound: (n) => { const t = S.view.t, cur = S.tri[t.id] != null && S.tri[t.id] < t.rounds.length ? S.tri[t.id] : curRound(t); S.tri[t.id] = Math.max(0, Math.min(t.rounds.length - 1, cur + Number(n))); S.pick = null; render(); },
    mxSel: (id) => { const t = S.view.t; S.mx = S.mx && S.mx.id === t.id && S.mx.p === id ? null : { id: t.id, p: id }; render(); },
    scoreOpen: (v) => { const [ri, mi, side] = v.split(':'); scoreSheet(Number(ri), Number(mi), side); },
    scoreClose: () => { const el = document.getElementById('sheet'); el.hidden = true; el.innerHTML = ''; el.onclick = null; },
    scorePick: (v) => {
      const [ri, mi, side, x] = v.split(':'), t = S.view.t, m = t.rounds[ri].matches[mi], N = t.scoring.target, o = side === 'a' ? 'sb' : 'sa';
      ACTIONS.scoreClose();
      if (x === 'x') { m.sa = null; m.sb = null; } else {
        const n = Number(x);
        m[side === 'a' ? 'sa' : 'sb'] = n;
        if (E.SCORING[t.scoring.type].kind === 'sum') m[o] = Math.max(0, N - n);
        else if (n < N) m[o] = N;
      }
      edits++;
      paintMatch(t, ri, mi);
      repaintTable(t);
      saveScoreSoon(t, ri, mi);
    },
    rtWho: (id) => { S.st.who = id; S.st.open = ''; S.tab = 'me'; render(); window.scrollTo(0, 0); },
    rtMode: (k) => {
      const rt = S.rt;
      if (k === 'tour' && rt.period !== 'tour') Object.assign(rt, { back: rt.period, period: 'tour' });
      else if (k === 'period' && rt.period === 'tour') rt.period = rt.back || curMonth();
      render();
    },
    rtStep: (n) => {
      const rt = S.rt, steps = ratingAll().steps;
      if (rt.period.startsWith('m:')) { const k = monthShift(rt.period, Number(n)); if (k <= curMonth()) rt.period = k; } else {
        const i = steps.findIndex((x) => x.id === rt.tour) + Number(n);
        if (steps[i]) rt.tour = steps[i].id;
      }
      render();
    },
    annOpt: (k) => { S.annOpen = S.annOpen === k ? '' : k; render(); },
    annPast: () => { S.annPast = !S.annPast; render(); },
    deny: (why) => toast(why),
    openPoll: (id) => { const u = pollUrl(byId(S.events, id)); if (tg && tg.openTelegramLink) tg.openTelegramLink(u); else window.open(u, '_blank'); },
    openGame: (id) => {
      S.view = { type: 'game', id, ev: byId(S.events, id) };
      render();
      ACTIONS.refresh(true).then(autoUpdateCards);
    },
    // Свежие голоса: сервер забирает их из Telegram при каждом запросе состояния.
    // Тихо (при открытии анонса) кнопки не блокируем: голоса подтянутся фоном
    refresh: (quiet) => {
      const pull = async () => {
        const before = S.votes.length;
        Object.assign(S, await api('state'));
        S.votes = S.votes.concat(pendingVotes);
        if (S.view && S.view.type === 'game') S.view.ev = byId(S.events, S.view.id);
        if (!quiet || S.votes.length !== before) render();
      };
      return quiet ? pull().catch(() => {}) : run(pull);
    },
    newGame: () => run(async () => {
      const date = nextGameDate();
      const { event } = await api('saveEvent', { event: Object.assign({ date, time: '09:30', length: '1,5 часа', courts: 2, third: false }, defaultOptions()) });
      S.events.push(event);
      ACTIONS.openGame(event.id);
    }),
    saveGame: () => run(async () => { await saveGame(S.view.ev); render(); }, 'Сохранено'),
    deleteGame: async () => {
      if (!(await ask('Удалить анонс из «Падел»? Опрос и карточки в чате останутся, их убирают кнопками «Удалить … из чата»'))) return;
      run(async () => {
        await api('deleteEvent', { id: S.view.ev.id });
        S.events = S.events.filter((e) => e.id !== S.view.ev.id);
        ACTIONS.tab('games');
      });
    },
    // Напоминание перед игрой в любой привязанный чат и известную боту тему (/here и /remind). Первой выбрана последняя /remind
    // в чате анонса. В предпоказе отметки как в Telegram: синим те, кому придёт уведомление
    remind: () => run(async () => {
      const ev = S.view.ev, ids = going(ev), main = (S.chats.find((c) => c.main) || {}).id, own = S.chats.find((c) => c.id === String(ev.chat || main));
      const places = [].concat(...S.chats.map((c) => (c.places || []).map((t) => [c.id + '|' + t.id, chatName(c) + (c.places.length > 1 || t.id !== 'general' ? ', ' + t.name : '')])));
      if (!places.length) throw new Error('Некуда отправить: привяжи чат командой /here@salo_padel_bot');
      const def = own && own.places ? own.id + '|' + (own.remind || own.places[0].id) : places[0][0];
      const text = remindText(ev), at = (id) => {
        const p = player(id) || { name: '?' }, nick = String(p.username || '').trim().replace(/^(https?:\/\/)?t\.me\//i, '').replace(/^@/, '').toLowerCase();
        return nick ? `<span class="at">@${esc(nick)}</span>` : p.tg_id ? `<span class="at">${esc(p.name)}</span>` : esc(p.name);
      };
      // под текстом можно переслать опрос и карточки анонса: пересланный опрос тот же, голоса в нём идут в общий
      const can = [ev.poll_msg && ['poll', 'Опрос'], (ev.card_msgs || []).length && ['cards', ev.card_msgs.length > 1 ? 'Карточки' : 'Карточку']].filter(Boolean);
      let body = text, forward = [];
      const to = await confirmSend({ what: 'Напоминание перед игрой', chat: def, places,
        preview: `<textarea id="sheet-text" rows="4" aria-label="Текст напоминания">${esc(text)}</textarea><pre class="pvtext">${ids.map(at).join(', ')}</pre>
          ${can.length ? `<div class="hint" style="margin-top:8px">Переслать под текстом</div>${can.map(([k, l]) => `<label class="row"><input type="checkbox" data-fwd="${k}" checked> <span>${l}</span></label>`).join('')}` : ''}`,
        onOk: (el) => {
          body = el.querySelector('#sheet-text').value.trim();
          forward = [...el.querySelectorAll('[data-fwd]:checked')].map((x) => x.dataset.fwd);
        } });
      if (!to) return false;
      if (!body) throw new Error('Пустой текст: напиши, что отправить');
      const r = await api('sendReminder', { eventId: ev.id, text: body, going: ids, to, forward });
      Object.assign(ev, r.event);
      render();
      if (r.warn) throw new Error(r.warn);
    }, 'Напоминание в чате'),
    unpostPoll: () => unpost('poll'),
    unpostCards: () => unpost('cards'),
    unpostRemind: () => unpost('remind'),
    publishPoll: () => run(async () => {
      const draft = Object.assign({}, S.view.ev, readGame(S.view.ev));
      const to = await confirmSend({ what: 'Опрос анонса', pick: true, chat: draft.chat, ok: 'Опубликовать',
        preview: `<b>${esc(draft.question || C.title(draft))}</b><br>${(draft.options.length ? draft.options : defaultOptions().options).map((o) => '☐ ' + esc(o)).join('<br>')}<br><span class="hint">Можно выбрать несколько и потом передумать</span>` });
      if (!to) return false;
      S.view.ev.chat = to;
      const ev = await saveGame(S.view.ev);
      const { event } = await api('publishPoll', { eventId: ev.id });
      Object.assign(ev, event);
      render();
    }, 'Опрос в чате'),
    linkTour: () => {
      const id = document.getElementById('f-link').value;
      if (!id) return toast('Выбери турнир или игру', true);
      linkTo(id, S.view.ev.id);
    },
    unlinkTour: (id) => linkTo(id, ''),
    vote: () => {
      const pid = document.getElementById('f-add').value;
      if (!pid) return toast('Выбери игрока', true);
      voteNow(pid, 1);
    },
    unvote: (pid) => voteNow(pid, 0),
    sendCards: () => sendCards(false),
    editCards: () => sendCards(true),
    newTour: () => { S.draft = newDraft(); S.view = { type: 'newTour' }; render(); },
    pickColor: (c) => { S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev), { color: c }); render(); },
    optAdd: () => {
      S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev));
      S.view.ev.options.push('');
      render();
      const all = document.querySelectorAll('[data-opt]');
      all[all.length - 1].focus();
    },
    optDel: (i) => {
      document.querySelectorAll('.opt')[Number(i)].remove();
      S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev));
      render();
    },
    newPlay: () => { S.gdraft = newGameDraft(); S.gpick = null; S.view = { type: 'newGame' }; render(); window.scrollTo(0, 0); },
    toursKind: (k) => { S.toursKind = k; render(); },
    gOff: (id) => { const d = S.gdraft; d.players = d.players.filter((x) => x !== id); d.pairs = d.pairs.filter((p) => !p.includes(id)); render(); },
    gReseed: () => { S.gdraft.seed = Math.floor(Math.random() * 1e9); render(); },
    gMode: (m) => { S.gdraft.mode = m; render(); },
    // пара из двух нажатых подряд
    gPick: (id) => {
      if (!S.gpick || S.gpick === id) S.gpick = S.gpick === id ? null : id;
      else { S.gdraft.pairs.push([S.gpick, id]); S.gpick = null; }
      render();
    },
    gUnpair: (i) => { S.gdraft.pairs.splice(Number(i), 1); render(); },
    gUp: (i) => { const p = S.gdraft.pairs; i = Number(i); [p[i - 1], p[i]] = [p[i], p[i - 1]]; render(); },
    createGame: () => run(async () => {
      const d = S.gdraft;
      const t = { id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: d.name.trim(), format: 'game', mode: d.mode, courts: d.courts, date: d.date, event: d.fromEvent || '',
        players: d.players.slice(), pairs: d.mode === 'fixed' ? d.pairs.map((p) => p.slice()) : [], scoring: Object.assign({}, d.scoring), double: false, rounds: [], started: new Date().toISOString() };
      if (d.mode === 'fixed') t.players = t.pairs.flat();
      const plan = gamePlan(d);
      if (!plan) throw new Error(d.mode === 'fixed' ? 'Составь хотя бы 2 пары' : 'Нужно хотя бы 4 игрока');
      t.rounds = JSON.parse(JSON.stringify(plan.rounds));
      S.toursKind = 'game';
      S.view = { type: 'tour', t: await saveTour(t) };
      render();
    }),
    // Любой матч без счёта, например созданный случайно. Матчи после него сдвигаются на номер вперёд
    dropRound: (ri) => run(async () => {
      const i = Number(ri);
      if (!(await ask(`Удалить матч ${i + 1}? Счёта в нём нет, остальные матчи останутся как есть`))) return false;
      const t = JSON.parse(JSON.stringify(S.view.t));
      if (scored(t.rounds[i])) throw new Error('В матче уже есть счёт: сначала сотри его');
      t.rounds.splice(i, 1);
      if (t.roundsPlanned) t.roundsPlanned = t.rounds.length;
      await saveTour(t);
      render();
    }, 'Матч удалён'),
    swapPick: (id) => {
      readDraft();
      if (!S.swap) S.swap = id;
      else {
        const p = S.draft.players, i = p.indexOf(S.swap), j = p.indexOf(id);
        if (i >= 0 && j >= 0) [p[i], p[j]] = [p[j], p[i]];
        S.swap = null;
      }
      render();
    },
    setRounds: (n) => { readDraft(); S.draft.roundsPlanned = Number(n); render(); },
    minStep: (k) => {
      const d = readDraft();
      d.minutes = Math.min(600, Math.max(15, d.minutes + Number(k)));
      render();
    },
    dOff: (id) => { const d = readDraft(); d.players = d.players.filter((x) => x !== id); render(); },
    dEdit: () => { const d = readDraft(); d.edit = !d.edit; d.picking = false; render(); },
    dPick: () => { readDraft().picking = true; render(); },
    dAdd: (id) => { const d = readDraft(); if (!d.players.includes(id)) d.players.push(id); d.picking = false; render(); },
    dEvent: (id) => {
      const d = readDraft(), ev = byId(S.events, id);
      if (!ev) return;
      Object.assign(d, { players: going(ev), fromEvent: ev.id, courts: ev.courts, courtNos: [], date: ev.date, minutes: evMinutes(ev) });
      if (!d.fmtManual) d.format = pollWinner(pollVotes(ev)) || d.format;
      render();
    },
    dSheet: (k) => { readDraft(); dSheetOpen(k); },
    dClose: () => mClose(),
    dFormat: (k) => { Object.assign(readDraft(), { format: k, fmtManual: true }); mClose(); render(); },
    dCourt: (n) => {
      const d = readDraft(), x = Number(n), now = courtList(d), next = now.includes(x) ? now.filter((c) => c !== x) : now.concat(x).sort((a, b) => a - b);
      if (!next.length) return toast('Нужен хотя бы один корт');
      Object.assign(d, { courtNos: next, courts: next.length });
      dRedraw();
    },
    dScore: (k) => { const d = readDraft(); if (k !== d.scoring.type) d.scoring = { type: k, target: E.SCORING[k].target, deuce: d.scoring.deuce || 'golden' }; dRedraw(); },
    dN: (k) => { const d = readDraft(); d.scoring.target = Math.min(99, Math.max(1, d.scoring.target + Number(k))); dRedraw(); },
    dDeuce: (k) => { readDraft().scoring.deuce = k; dRedraw(); },
    dRank: () => { const d = readDraft(), t = draftTour(d), ks = rankKeys(t); d.rankBy = ks[(ks.indexOf(E.rankOf(t)) + 1) % ks.length]; render(); },
    dTol: () => { const d = readDraft(), xs = E.ROTATION.tolerances, cur = d.tolerance != null ? d.tolerance : E.ROTATION.tolerance; d.tolerance = xs[(xs.indexOf(cur) + 1) % xs.length]; render(); },
    dDouble: () => { const d = readDraft(); d.double = !d.double; render(); },
    dEditor: (id) => { const d = readDraft(), e = d.editors || []; d.editors = e.includes(id) ? e.filter((x) => x !== id) : e.concat(id); dRedraw(); },
    dRounds: (k) => { const d = readDraft(); d.roundsPlanned = Math.max(1, draftTour(d).roundsPlanned + Number(k)); render(); },
    openSheet: () => (tg ? tg.openLink(S.sheet) : window.open(S.sheet, '_blank')),
    createTour: () => run(async () => {
      const t = draftTour(readDraft());
      t.id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      t.started = new Date().toISOString();
      // ротация с тем же сидом, что план в форме: создастся ровно то расписание, что показано
      E.generate(t, t.format === 'rotation' ? 1 : undefined);
      S.view = { type: 'tour', t: await saveTour(t) };
      render();
    }),
    // Сначала то, что уже загружено, следом свежая версия с сервера
    openTour: (id) => {
      const opened = byId(S.tournaments, id);
      if (opened) S.toursKind = isGame(opened) ? 'game' : 'tour';
      S.reshuffle = false;
      S.pick = null;
      S.view = { type: 'tour', t: byId(S.tournaments, id) };
      render();
      window.scrollTo(0, 0);
      api('getTournament', { id }).then((r) => mergeTour(r.tournament), () => {});
    },
    askReshuffle: () => { S.reshuffle = true; render(); },
    cancelReshuffle: () => { S.reshuffle = false; render(); },
    deleteTour: async () => {
      if (!(await ask('Удалить турнир со всеми результатами?'))) return;
      run(async () => {
        await flushScores();
        await api('deleteTournament', { id: S.view.t.id });
        S.tournaments = S.tournaments.filter((t) => t.id !== S.view.t.id);
        ACTIONS.tab('tours');
      });
    },
    nextRound: () => {
      const t = S.view.t;
      try {
        E.nextRound(t);
      } catch (e) {
        return toast(e.message, true);
      }
      S.tri[t.id] = t.rounds.length - 1;
      render();
      saveRoundBg(t);
    },
    sendSchedule: () => sendTourText(E.FORMATS[S.view.t.format].dynamic ? 'Последний матч текстом' : 'Расписание текстом: кто с кем на каких кортах, без счёта', E.scheduleText(S.view.t, name, E.FORMATS[S.view.t.format].dynamic)),
    sendResults: () => sendTourText('Итоги текстом: таблица', E.resultsText(S.view.t, name, `Итоги: ${tourTitleTg(S.view.t).toLowerCase()}`)),
    editRound: (ri) => openMatchEdit(Number(ri)),
    // нажали на тот же заголовок: в обратную сторону; «#» или «По местам»: как в турнире
    tSort: (k) => {
      const t = S.view.t, cur = S.tsort && S.tsort.id === t.id ? S.tsort : null;
      S.tsort = k === 'place' ? null : { id: t.id, k, dir: cur && cur.k === k ? -cur.dir : 1 };
      repaintTable(t);
    },
    finishTour: () => run(async () => {
      const t = S.view.t, open = t.rounds.reduce((n, r) => n + r.matches.filter((m) => m.sa == null && m.sb == null).length, 0);
      const warn = open ? `. В ${cnt(open, 'матче', 'матчах', 'матчах')} нет счёта, ${open > 1 ? 'они не войдут' : 'он не войдёт'} в таблицу` : '';
      if (!(await ask(`Завершить турнир? Все увидят пьедестал, а счёт и расписание не будут меняться, пока не вернёшь турнир${warn}`))) return false;
      await flushScores();
      putTour((await api('finishTour', { id: t.id, finished: true })).tournament);
      S.tv[t.id] = 'places';
      render();
      const p = document.getElementById('podium');
      if (p) p.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }, 'Турнир завершён'),
    unfinishTour: () => run(async () => {
      putTour((await api('finishTour', { id: S.view.t.id, finished: false })).tournament);
      render();
    }, 'Турнир снова открыт, счёт можно менять'),
    saveTimes: () => run(async () => {
      const t = S.view.t, at = (id) => { const v = document.getElementById(id).value; return v ? new Date(`${t.date}T${v}`).toISOString() : ''; };
      const s0 = at('t-start');
      let e = at('t-end');
      if (!s0 || !e) throw new Error('Укажи и начало, и конец');
      if (e <= s0) e = new Date(Date.parse(e) + 864e5).toISOString(); // закончили после полуночи
      putTour((await api('setTimes', { id: t.id, started: s0, ended: e })).tournament);
      mClose();
      render();
    }, 'Время сохранено'),
    editRules: () => {
      const t = S.view.t;
      // счёт мог появиться после отрисовки кнопки: ввод счёта перерисовывает только матч
      if (t.rounds.some(scored)) return render(), toast('Счёт уже вносили, правила поменять нельзя', true);
      S.rulesEdit = { id: t.id, scoring: Object.assign({ deuce: 'golden' }, t.scoring) };
      dSheetOpen('t:score');
    },
    tScore: (k) => { const r = S.rulesEdit; if (k !== r.scoring.type) r.scoring = { type: k, target: E.SCORING[k].target, deuce: r.scoring.deuce || 'golden' }; dSheetOpen('t:score'); },
    tN: (k) => { const sc = S.rulesEdit.scoring; sc.target = Math.min(99, Math.max(1, sc.target + Number(k))); dSheetOpen('t:score'); },
    tDeuce: (k) => { S.rulesEdit.scoring.deuce = k; dSheetOpen('t:score'); },
    tSheet: (k) => { if (k === 'courts') S.tcourts = tourCourts(S.view.t); dSheetOpen('t:' + k); },
    tCourt: (n) => {
      const x = Number(n), on = S.tcourts;
      if (on.includes(x)) S.tcourts = on.filter((c) => c !== x);
      else if (on.length < S.view.t.courts) S.tcourts = on.concat(x).sort((a, b) => a - b);
      else return toast('Сначала убери лишний корт');
      dSheetOpen('t:courts');
    },
    tCourtsSave: () => run(async () => {
      const t = S.view.t, on = S.tcourts;
      t.courtNos = on.every((c, i) => c === i + 1) ? [] : on.slice();
      await saveTour(t);
      mClose();
      render();
    }, 'Номера кортов сохранены'),
    tEditor: (id) => run(async () => {
      const t = S.view.t, e = (t.editors || []).map(String);
      t.editors = e.includes(id) ? e.filter((x) => x !== id) : e.concat(id);
      await saveTour(t);
      render();
      dSheetOpen('t:rights');
    }),
    saveRules: () => run(async () => {
      const r = S.rulesEdit, t = JSON.parse(JSON.stringify(S.view.t));
      if (t.rounds.some(scored)) throw new Error('Счёт уже вносили, правила поменять нельзя');
      t.scoring = Object.assign({}, r.scoring);
      await saveTour(t);
      S.rulesEdit = null;
      mClose();
      render();
    }, 'Правила сохранены'),
    mePick: (id) => {
      const d = S.medit;
      d.sel = d.sel && !d.sel.k && d.sel.id === id ? null : { id };
      paintMatchEdit();
    },
    // на место: из свободных или с другого места (тогда двое меняются), повторное нажатие снимает выбор
    meSlot: (k) => {
      const d = S.medit, [ci, si] = k.split(':').map(Number), here = d.courts[ci][si];
      if (!d.sel) d.sel = here ? { k, id: here } : null;
      else if (d.sel.k === k) d.sel = null;
      else {
        if (d.sel.k) {
          const [cj, sj] = d.sel.k.split(':').map(Number);
          d.courts[cj][sj] = here;
        }
        d.courts[ci][si] = d.sel.id;
        d.sel = null;
      }
      paintMatchEdit();
    },
    meOut: () => {
      const d = S.medit, [ci, si] = d.sel.k.split(':').map(Number);
      d.courts[ci][si] = '';
      d.sel = null;
      paintMatchEdit();
    },
    meAddCourt: () => { S.medit.courts.push(['', '', '', '']); paintMatchEdit(); },
    meDropCourt: (ci) => { S.medit.courts.splice(Number(ci), 1); S.medit.sel = null; paintMatchEdit(); },
    // случайно, но честно: первыми выходят те, кто меньше играл в остальных матчах, среди равных жребий
    meRandom: () => {
      const d = S.medit, t = S.view.t, everyone = t.players.concat(d.extra), played = {};
      t.rounds.forEach((r, i) => i !== d.ri && r.matches.forEach((m) => m.a.concat(m.b).forEach((id) => (played[id] = (played[id] || 0) + 1))));
      const order = everyone.map((id) => [id, (played[id] || 0) + Math.random() * 0.9]).sort((x, y) => x[1] - y[1]).map((x) => x[0]);
      const n = Math.max(1, Math.min(d.courts.length, Math.floor(everyone.length / 4)));
      d.courts = Array.from({ length: n }, (_, c) => [0, 1, 2, 3].map((j) => order[c * 4 + j] || ''));
      d.sel = null;
      paintMatchEdit();
    },
    meSave: () => saveMatchEdit(),
    meCancel: () => closeMatchEdit(),
    sendRound: (ri) => sendTourText(`Итог матча ${Number(ri) + 1} текстом`, E.roundText(S.view.t, Number(ri), name, tourTitleTg(S.view.t)), true),
    bScope: (k) => { Object.assign(S.st, { bscope: k, bupto: null }); render(); },
    bStep: (n) => { const b = document.querySelectorAll('.bnav .tick'), cur = [...b].findIndex((x) => x.classList.contains('on')); S.st.bupto = Math.max(0, Math.min(b.length - 1, cur + Number(n))); S.bAnim = Number(n) > 0; render(); },
    medalShow, medalHide,
    bTo: (k) => { S.bAnim = Number(k) > ([...document.querySelectorAll('.bnav .tick')].findIndex((x) => x.classList.contains('on'))); S.st.bupto = Number(k); render(); },
    stSub: (k) => { S.st.sub = k; render(); },
    stOpen: (id) => { S.st.open = S.st.open === id ? '' : id; render(); },
    stWho: (id) => { S.st.who = id; S.st.open = ''; render(); window.scrollTo(0, 0); },
    stPeople: () => openPeople(),
    stFilters: () => { S.st.fsheet = true; stFilterSheet(); },
    stFiltersClose: () => { S.st.fsheet = false; mClose(); },
    stWhoPick: (id) => { closePeople(); ACTIONS.stWho(id); },
    closePeople: () => closePeople(),
    stHome: () => ACTIONS.stWho((tgPlayer(S.me.id) || {}).id || ''),
    stAll: (k) => { S.st.all[k] = !S.st.all[k]; render(); },
    stMonth: (n) => { const k = monthShift(S.st.period, Number(n)); if (k <= curMonth()) { S.st.period = k; S.st.open = ''; render(); } },
    rPick: () => { S.st.rpick = !S.st.rpick; render(); },
    mTab: (k) => { S.mt = k; render(); },
    rT: (id) => { S.st.rt = id; render(); },
    rStep: (n) => {
      const xs = ratingAll().steps, at = xs.findIndex((x) => x.id === S.st.rt), i = (at < 0 ? xs.length - 1 : at) + Number(n);
      if (xs[i]) { S.st.rt = xs[i].id; render(); }
    },
    rSel: (id) => {
      const st = S.st, sel = (st.rsel || []).filter((p) => p !== st.who);
      if (!sel.includes(id) && sel.length >= 3) return toast('Сравнить можно до трёх человек: убери кого-то');
      st.rsel = sel.includes(id) ? sel.filter((p) => p !== id) : sel.concat(id);
      render();
    },
    rOpen: (k) => { S.st.ropen = S.st.ropen === k ? '' : k; render(); },
    trOpen: (k) => { S.tro = S.tro === k ? '' : k; render(); },
    stSort: (id) => {
      const [scope, k] = id.split('|'), cur = S.st.psort[scope];
      S.st.psort[scope] = cur.k === k ? { k, dir: -cur.dir } : { k, dir: -1 };
      render();
    },
    info: (k) => showInfo(INFO[k] || k),
    stRmode: (k) => { S.st.rmode = k; render(); },
    stPmode: (k) => { S.st.pmode = k; render(); },
    mctWho: (id) => { S.mctWho = S.mctWho === id ? null : id; render(); },
    setAdmin: (arg) => run(async () => {
      const [id, off] = arg ? arg.split('|') : [document.getElementById('admin-add').value];
      if (!id) throw new Error('Выбери, кого сделать админом');
      S.admins = (await api('setAdmin', { id, on: off !== '0' })).admins;
      render();
    }, 'Готово'),
    forgetChat: async (id) => {
      const c = S.chats.find((x) => x.id === id);
      if (!(await ask(`Отвязать «${c.title}»? Бот перестанет туда писать и пускать в «Падел» его участников. Сам из чата не выйдет, вернуть можно командой /here`))) return;
      run(async () => {
        S.chats = (await api('forgetChat', { id })).chats;
        Object.assign(S, await api('state'));
        render();
      }, 'Чат отвязан');
    },
    // Замена в матче: первое нажатие выбирает игрока, второе в том же матче спрашивает, только здесь или и дальше
    pickSwap: (key) => {
      const i = key.indexOf('|'), ri = Number(key.slice(0, i)), id = key.slice(i + 1), p = S.pick;
      if (p && p.ri === ri && p.id === id) S.pick = null;
      else if (p && p.ri === ri && !p.id2) p.id2 = id;
      else S.pick = { ri, id };
      render();
    },
    cancelSwap: () => { S.pick = null; render(); },
    doSwap: (mode) => run(async () => {
      const p = S.pick, t = S.view.t;
      await flushScores();
      E.swapPlayers(t, p.ri, p.id, p.id2, mode === 'on');
      S.pick = null;
      await saveTour(t);
      render();
    }, 'Поменял'),
    // Несколько имён за один запрос: каждый запрос к Google идёт пару секунд
    addPlayers: () => run(async () => {
      const names = document.getElementById('p-new').value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      if (!names.length) throw new Error('Впиши имя');
      const { players } = await api('addPlayers', { names });
      S.players.push(...players);
      render();
    }, 'Добавлено'),
    delPlayer: async (id) => {
      const p = player(id);
      if (!(await ask(`Удалить «${p.name}»? Его голоса в анонсах тоже удалятся. Если он проголосует снова или откроет «Падел», появится заново`))) return;
      run(async () => {
        const r = await api('deletePlayer', { id });
        S.players = r.players;
        S.votes = r.votes;
        render();
      }, 'Удалено');
    },
    tgPhoto: (id) => run(async () => {
      Object.assign(player(id), (await api('refreshAvatar', { id })).player);
      render();
    }, 'Фото обновлено'),
  };

  // auto: состав поменялся после отправки, страница перерисовывает отправленные карточки сама
  // Текст турнира в чат: только организатор, с подтверждением и выбором чата. Под сообщением кнопка «Открыть турнир»
  // pick: выбрать чат прямо в окне (итог одного матча). Итоги и расписание берут чат, выбранный под таблицей
  function sendTourText(what, text, pick) {
    return run(async () => {
      const to = await confirmSend({ what: what + ', под ним кнопка «Открыть»', preview: textPreview(text), chat: S.sendChat, pick: !!pick });
      if (!to) return false;
      S.sendChat = to;
      await api('sendText', { tournamentId: S.view.t.id, chat: to, text });
    }, 'Отправлено');
  }

  async function sendCards(edit, auto) {
    await run(async () => {
      // голоса могли поменяться, пока страница открыта: рисуем по свежим, сервер забирает их из Telegram
      const ev = await saveGame(S.view.ev, true);
      const images = await cardImages(ev), sent = !!(ev.card_msgs && ev.card_msgs.length);
      let to = ev.chat;
      if (!auto) {
        to = await confirmSend({
          what: edit ? 'Перерисовать карточки в отправленном сообщении. Нового сообщения и уведомления не будет' : sent ? 'Карточки ещё раз, новым сообщением' : 'Две карточки альбомом',
          chat: ev.chat, pick: !ev.poll_id && !sent, why: ev.poll_id ? 'Там опрос, карточки идут к нему' : sent ? 'Там уже карточки' : '',
          preview: `<div class="previews"><img src="${images[0]}" alt=""><img src="${images[1]}" alt=""></div>${ev.caption ? `<div class="hint" style="margin-top:6px">Подпись: ${esc(ev.caption)}</div>` : ''}`,
          ok: edit ? 'Перерисовать' : 'Отправить',
        });
        if (!to) return false;
      }
      const { event } = await api('sendCards', { eventId: ev.id, images, caption: ev.caption, edit, going: going(ev), to });
      Object.assign(ev, event);
      render();
    }, auto ? 'Состав поменялся, карточки в чате перерисованы' : edit ? 'Карточки в чате обновлены' : 'Карточки в чате');
  }

  // Убрать из чата опрос или карточки, анонс в «Падел» остаётся. Удаление не отменить, поэтому спрашиваем
  async function unpost(what) {
    const [q, done] = {
      poll: ['Удалить опрос из чата? Голоса в «Падел» останутся, новых из этого опроса не будет', 'Опрос удалён из чата'],
      cards: ['Удалить карточки анонса из чата? В «Падел» анонс останется', 'Карточки удалены из чата'],
      remind: ['Удалить из чата напоминания этого анонса? Все, что отправлены, в какие бы чаты ни ушли', 'Напоминания удалены из чата'],
    }[what];
    if (!(await ask(q))) return;
    run(async () => {
      const { event } = await api('deleteFromChat', { eventId: S.view.ev.id, what });
      Object.assign(S.view.ev, event);
      render();
    }, done);
  }

  // Карточки в чате устарели: кто-то записался или передумал после отправки. Только у организатора и только для игр
  // с сегодняшнего дня. Одна попытка на заход в анонс: упала (сервер не ответил, сеть), следующий заход пробует снова
  let autoCardsTried = '';
  async function autoUpdateCards() {
    const v = S.view, ev = v && v.type === 'game' && v.ev;
    if (!ev || !S.me.admin || !(ev.card_msgs && ev.card_msgs.length) || ev.date < todayIso()) return;
    const now = going(ev).join(','), sig = ev.id + ':' + now;
    if (now === (ev.cards_going || '') || sig === autoCardsTried) return;
    autoCardsTried = sig;
    await sendCards(true, true);
    // удачная правка записывает нарисованный состав в анонс; не записала, значит, попытка упала
    if ((ev.cards_going || '') !== now) autoCardsTried = '';
  }

  const HOLD = {
    reshuffle: () => run(async () => {
      const t = S.view.t;
      E.reshuffle(t);
      S.reshuffle = false;
      await saveTour(t, true);
      render();
    }, 'Расписание составлено заново'),
  };

  // Удержание: полоска заполняется 2 секунды, отпустил раньше или повёл пальцем, значит отмена
  let holdTimer;
  const stopHold = () => {
    clearTimeout(holdTimer);
    document.querySelectorAll('.holding').forEach((b) => b.classList.remove('holding'));
  };
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-hold]');
    if (!b || b.disabled) return;
    b.classList.add('holding');
    holdTimer = setTimeout(() => {
      stopHold();
      HOLD[b.dataset.hold]();
    }, 2000);
  });
  ['pointerup', 'pointercancel'].forEach((ev) => document.addEventListener(ev, stopHold));
  document.addEventListener('contextmenu', (e) => e.target.closest('[data-hold]') && e.preventDefault());

  document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.closest && e.target.closest('.dname')) e.target.blur(); });
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-tab]');
    if (!b || b.disabled) return;
    if (b.dataset.tab) return ACTIONS.tab(b.dataset.tab);
    ACTIONS[b.dataset.act](b.dataset.id);
  });

  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.cash) return mCash(el);
    if (el.dataset.rename) {
      const p = player(el.dataset.rename), n = el.value.trim();
      if (!n || n === p.name) return;
      run(async () => {
        Object.assign(p, (await api('savePlayer', { player: { id: p.id, name: n } })).player);
      }, 'Имя сохранено');
    } else if (el.dataset.photo && el.files[0]) {
      run(async () => {
        const avatar = await shrinkPhoto(el.files[0]);
        Object.assign(player(el.dataset.photo), (await api('savePlayer', { player: { id: el.dataset.photo, avatar } })).player);
        render();
      }, 'Фото сохранено');
    } else if (el.dataset.nick) {
      run(async () => {
        Object.assign(player(el.dataset.nick), (await api('savePlayer', { player: { id: el.dataset.nick, username: el.value } })).player);
        render();
      }, 'Ник сохранён');
    } else if (el.dataset.hidden) {
      run(async () => {
        Object.assign(player(el.dataset.hidden), (await api('savePlayer', { player: { id: el.dataset.hidden, hidden: el.checked } })).player);
        render();
      }, el.checked ? 'Убрал из выбора участников' : 'Вернул в выбор участников');
    } else if (el.dataset.guest) {
      run(async () => {
        Object.assign(player(el.dataset.guest), (await api('savePlayer', { player: { id: el.dataset.guest, guest: el.checked } })).player);
        render();
      }, el.checked ? 'В рейтинге только с фильтром «Все игроки»' : 'Снова в рейтинге салокотов');
    } else if (el.dataset.merge && el.value) {
      const from = player(el.dataset.merge), into = player(el.value);
      if (!(await ask(`«${from.name}» и «${into.name}» один человек? Останется «${into.name}», голоса и Telegram перейдут к нему`))) return (el.value = '');
      run(async () => {
        await api('mergePlayer', { from: from.id, into: into.id });
        // сервер переписал id и в турнирах, деньгах, анонсах: забираем всё заново, иначе там «?» до перезапуска
        Object.assign(S, await api('state'));
        render();
      }, 'Объединено');
    } else if (el.id === 'me-add' && el.value) {
      S.medit.extra.push(el.value);
      S.medit.sel = { id: el.value };
      paintMatchEdit();
    } else if (el.id === 't-chat') {
      S.sendChat = el.value;
    } else if (['f-date', 'f-time', 'f-length'].includes(el.id)) {
      // вопрос и подпись, которые не правили руками, идут за датой, началом и длительностью
      const f = readGame(S.view.ev);
      if (!f.date || !f.time) return;
      const t = C.title(f);
      ['f-question', 'f-caption'].forEach((id) => {
        const x = document.getElementById(id);
        if (x.value.trim() === x.dataset.auto) x.value = t;
        x.dataset.auto = t;
      });
    } else if (el.id === 't-name' && S.view && S.view.t) {
      const t = S.view.t;
      run(async () => { putTour((await api('renameTour', { id: t.id, name: el.value })).tournament); render(); }, 'Название сохранено');
    } else if (el.id === 't-date' && el.value) {
      const t = S.view.t;
      t.date = el.value;
      run(async () => { await saveTour(t); render(); }, 'Дата сохранена');
    } else if (el.dataset.chatLabel != null) {
      run(async () => { S.chats = (await api('labelChat', { id: el.dataset.chatLabel, label: el.value })).chats; }, 'Название сохранено');
    } else if (el.id === 'rt-who') {
      S.rt.all = el.value === 'all';
      render();
    } else if (['rt-period', 'rt-tour', 'rt-from', 'rt-to'].includes(el.id)) {
      const k = el.id.slice(3);
      S.rt[k] = el.value;
      if (k === 'period' && el.value === 'custom' && !S.rt.from) Object.assign(S.rt, { from: shift(todayIso(), 0, -1), to: todayIso() });
      render();
    } else if (el.id === 'st-period' && el.value.startsWith('t:')) {
      Object.assign(S.st, { tour: el.value.slice(2), period: 'all', format: '', score: '', open: '' });
      render();
    } else if (el.dataset.myphoto && el.files[0]) {
      run(async () => {
        const me = tgPlayer(S.me.id), avatar = await shrinkPhoto(el.files[0]);
        Object.assign(me, (await api('saveMe', { avatar })).player);
        ACTIONS.scoreClose();
        render();
      }, 'Фото сохранено');
    } else if (['st-period', 'st-format', 'st-score', 'st-from', 'st-to'].includes(el.id)) {
      const k = el.id.slice(3);
      S.st[k] = el.value;
      if (k !== 'tour') S.st.tour = '';
      if (k === 'period' && el.value === 'custom' && !S.st.from) Object.assign(S.st, { from: shift(todayIso(), 0, -1), to: todayIso() });
      S.st.open = '';
      render();
    } else if (el.id && el.id.startsWith('g-') && S.view && S.view.type === 'newGame') {
      const d = S.gdraft, k = el.id.slice(2);
      if (k === 'name') d.name = el.value;
      else if (k === 'date') d.date = el.value;
      else if (k === 'courts') d.courts = Number(el.value);
      else if (k === 'count') d.count = Number(el.value);
      else if (k === 'stype') d.scoring = { type: el.value, target: E.SCORING[el.value].target, deuce: d.scoring.deuce || 'golden' };
      else if (k === 'target') d.scoring.target = Math.max(1, parseInt(el.value, 10) || 1);
      else if (k === 'deuce') d.scoring.deuce = el.value;
      else if (k === 'add' && el.value && !d.players.includes(el.value)) d.players.push(el.value);
      else if (k === 'event') {
        const ev = byId(S.events, el.value);
        if (ev) Object.assign(d, { players: going(ev), fromEvent: ev.id, date: ev.date, pairs: [] });
      }
      if (k !== 'name') render();
    } else if (el.id && el.id.startsWith('d-')) {
      readDraft();
      render();
    } else if (el.id && el.id.startsWith('f-') && el.id !== 'f-add' && S.view && S.view.type === 'game') {
      S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev));
      drawPreviews(S.view.ev);
    }
  });


  // Палитра своя. Тема своя, если выбрана во вкладке «Игроки», иначе как в Telegram; шапку и фон Telegram красим под страницу
  function paintTheme() {
    const sys = tg ? tg.colorScheme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
    document.documentElement.dataset.theme = (theme === 'auto' ? sys : theme === 'dark') ? 'dark' : 'light';
    if (!tg) return;
    const css = getComputedStyle(document.documentElement), v = (k) => css.getPropertyValue(k).trim();
    if (tg.isVersionAtLeast('6.1')) tg.setBackgroundColor(v('--page'));
    if (tg.isVersionAtLeast('6.9')) tg.setHeaderColor(v('--card'));
  }

  // Кэш на телефоне: последний ответ сервера для этого аккаунта Telegram. Только с настоящим сервером, в тестовом режиме нет
  const CACHE = API && tg && tg.initDataUnsafe && tg.initDataUnsafe.user ? 'padel-state-' + tg.initDataUnsafe.user.id : '';
  const readCache = () => { try { return CACHE ? JSON.parse(localStorage.getItem(CACHE) || 'null') : null; } catch (e) { return null; } };
  const writeCache = (st) => { try { if (CACHE) localStorage.setItem(CACHE, JSON.stringify(st)); } catch (e) { /* хранилище полное или закрыто: просто без кэша */ } };
  // Хранилище закрыто: заставку не показываем, иначе ждали бы её при каждом входе
  const firstToday = () => {
    try {
      if (localStorage.getItem('padel-day') === todayIso()) return false;
      localStorage.setItem('padel-day', todayIso());
      return true;
    } catch (e) {
      return false;
    }
  };
  const dropCache = () => { try { if (CACHE) localStorage.removeItem(CACHE); } catch (e) { /* нет хранилища */ } };

  async function start() {
    paintTheme();
    if (tg) {
      tg.ready();
      tg.expand();
      tg.onEvent('themeChanged', paintTheme);
      if (nativeSettings()) {
        tg.SettingsButton.show();
        tg.SettingsButton.onClick(showTheme);
      }
      // Свайп вниз по таблице, которая листается вбок, iPhone отдавал Telegram, и тот сворачивал приложение.
      // Закрыть по-прежнему можно крестиком или свайпом за шапку Telegram
      if (tg.isVersionAtLeast('7.7')) tg.disableVerticalSwipes();
      if (tg.isVersionAtLeast('8.0') && (tg.platform === 'ios' || tg.platform === 'android')) tg.requestFullscreen();
    }
    if (!API && !window.MockApi) {
      await new Promise((ok, fail) => {
        const s = document.createElement('script');
        s.src = 'mock.js?' + Date.now();
        s.onload = ok;
        s.onerror = () => fail(new Error('Нет адреса бэкенда: открой страницу кнопкой бота'));
        document.head.append(s);
      });
    }
    // ссылка «Открыть турнир» из чата: t.me/бот?startapp=<id турнира>
    const start = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || new URLSearchParams(location.search).get('tgWebAppStartParam');
    const route = () => {
      if (!(start && byId(S.tournaments, start))) return render();
      S.tab = 'tours';
      ACTIONS.openTour(start);
    };
    // Первый вход за день на этом телефоне: мячик прыгает хотя бы 2 секунды, данные тем временем уже грузятся
    const freshP = api('state');
    freshP.catch(() => {});
    if (firstToday()) await new Promise((ok) => setTimeout(ok, 2000));
    // Данные прошлого входа с этого телефона показываем сразу, под вкладками бежит полоска, пока сервер отдаёт свежие
    const cached = readCache();
    if (cached) {
      Object.assign(S, cached);
      document.body.classList.add('stale');
      route();
    }
    let fresh;
    try {
      fresh = await freshP;
    } catch (e) {
      // сервер отказал (например, человек вышел из чата): прошлые данные не показываем. Нет сети: остаёмся на прошлых
      if (!cached || (e.server && !e.busy)) {
        dropCache();
        throw e;
      }
      return toast('Нет связи, показываю данные прошлого входа', true);
    } finally {
      document.body.classList.remove('stale');
    }
    writeCache(fresh);
    Object.assign(S, fresh);
    if (S.me.admin) loadFont();
    // открыт турнир или форма: под рукой не перерисовываем, турнир сам обновится запросом getTournament
    if (!cached) route();
    else if (!S.view) (start && byId(S.tournaments, start) ? route() : render());
  }

  ACTIONS.reload = () => location.reload();
  start().catch((e) => ($app.innerHTML = `<div class="card">Не загрузилось: ${esc(e.message)}<div class="btns"><button class="btn" data-act="reload">Повторить</button></div></div>`));
})();
