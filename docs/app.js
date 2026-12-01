// Страница бота: игры с опросом и карточками, турниры, игроки.
// Данные хранит Apps Script в Google-таблице (apps_script/Code.gs). Без ?api= страница работает на тестовых данных из mock.js
(() => {
  'use strict';
  const E = window.Engine, C = window.Cards;
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const API = new URLSearchParams(location.search).get('api') || '';
  const S = {
    me: { id: '', admin: false }, players: [], events: [], votes: [], tournaments: [], chat: '', sheet: '', tab: 'games', view: null, draft: null, swap: null, editId: null,
    filter: { from: '', to: '' }, res: 'tours', stat: { unit: 'points', format: '', player: '' },
  };
  const $app = document.getElementById('app');

  /* ---------- связь с бэкендом ---------- */

  async function api(action, data) {
    if (!API) return window.MockApi(action, JSON.parse(JSON.stringify(data || {})));
    // v: сервер не пускает старые страницы, которые писали турнир целиком
    const r = await fetch(API, { method: 'POST', body: JSON.stringify(Object.assign({ action, v: 4, initData: tg ? tg.initData : '' }, data)) });
    const j = await r.json();
    if (j.error) throw Object.assign(new Error(j.error), { server: true });
    return j;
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
      await fn();
      if (ok) toast(ok);
    } catch (e) {
      toast(e.message || String(e), true);
    } finally {
      live.forEach((b) => (b.disabled = false));
      decorate();
    }
  }

  const ask = (msg) => new Promise((ok) => (tg && tg.isVersionAtLeast('6.2') ? tg.showConfirm(msg, ok) : ok(confirm(msg))));

  /* ---------- справочники ---------- */

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const player = (id) => S.players.find((p) => p.id === id);
  const name = (id) => (player(id) || { name: '?' }).name;
  const byId = (list, id) => list.find((x) => String(x.id) === String(id));
  const todayIso = () => new Date(Date.now() - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const short = (iso) => { const d = C.parseDate(iso); return `${d.getDate()}.${d.getMonth() + 1}`; };
  const dateLabel = (iso) => {
    const d = C.parseDate(iso), y = d.getFullYear() === new Date().getFullYear() ? '' : ' ' + d.getFullYear();
    return `${C.DAYS[d.getDay()].toLowerCase()}, ${d.getDate()} ${C.MONTHS[d.getMonth()]}${y}`;
  };
  const hhmm = () => new Date().toTimeString().slice(0, 5);

  // Права: организатор всё, автор турнира свой турнир, кому автор дал право, вносит счёт и правит дату
  const canManage = (t) => S.me.admin || t.owner === S.me.id;
  const canEdit = (t) => canManage(t) || (t.editors || []).includes(S.me.id);
  const tgPlayer = (tgId) => S.players.find((p) => p.tg_id === String(tgId));
  // каждый, кто открывал «Падел», записан игроком; не нашёлся только организатор, пока его не объединили с ручным игроком
  const userName = (tgId) => (tgPlayer(tgId) || { name: 'организатор' }).name;

  function avaHtml(p, size) {
    const s = `width:${size || 40}px;height:${size || 40}px`;
    if (p && p.avatar) return `<img class="ava" style="${s}" src="${esc(p.avatar)}">`;
    return `<div class="ava" style="${s};background:#8a8f99">${esc(((p && p.name) || '?')[0].toUpperCase())}</div>`;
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

  function gamesView() {
    const list = S.events.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    return `
      <div class="card"><div class="row"><div class="grow"><h2>Анонсы</h2>
        <div class="hint">${S.chat ? 'Чат: ' + esc(S.chat) : 'Чат не привязан: добавь бота в чат падела и напиши там /here'}</div></div>
        <button class="btn" data-act="newGame">+ Анонс</button></div></div>
      <div class="card">${list.length ? list.map((ev) => {
        const n = going(ev).length, [need, hi] = C.capacity(ev), [flag] = C.status(n, need, hi);
        return `<div class="item tap" data-act="openGame" data-id="${esc(ev.id)}">
          <div class="ava" style="background:${C.eventColor(ev)};width:14px;height:14px"></div>
          <div class="grow"><div>${esc(C.title(ev))}</div><div class="hint">${n} записано, ${esc(flag.toLowerCase())}${ev.poll_id ? '' : ', опрос не опубликован'}</div></div></div>`;
      }).join('') : '<div class="hint">Анонсов пока нет</div>'}</div>`;
  }

  function gameView(ev) {
    const ids = going(ev), [need, hi] = C.capacity(ev), n = ids.length;
    const others = S.players.filter((p) => !ids.includes(p.id));
    const opts = (ev.options || []).join('\n');
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="games">‹ Анонсы</button><div class="grow"></div>
        <button class="btn danger" data-act="deleteGame">Удалить</button></div>
        <h2 style="margin-top:10px">${esc(C.title(ev))}</h2>
        <div class="grid2">
          <div><label>Дата</label><input type="date" id="f-date" value="${esc(ev.date)}"></div>
          <div><label>Начало</label><input type="time" id="f-time" value="${esc(ev.time)}"></div>
          <div><label>Длительность</label><select id="f-length">${Object.keys(C.LENGTHS).map((l) => `<option${l === ev.length ? ' selected' : ''}>${l}</option>`).join('')}</select></div>
          <div><label>Кортов</label><select id="f-courts">${[1, 2, 3].map((c) => `<option${c === ev.courts ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
        </div>
        <label class="row"><input type="checkbox" id="f-third"${ev.third ? ' checked' : ''}> <span>Есть опция взять ещё корт, если наберётся полная четвёрка</span></label>
        <label>Вопрос опроса</label><input id="f-question" value="${esc(ev.question || C.title(ev))}">
        <label>Варианты ответа, каждый с новой строки. Записанными считаются те, кто выбрал первый</label><textarea id="f-options">${esc(opts)}</textarea>
        <div class="btns"><button class="btn ghost" data-act="saveGame">Сохранить</button>
          ${ev.poll_id ? '<span class="hint" style="align-self:center">Опрос опубликован</span>' : `<button class="btn" data-act="publishPoll"${S.chat ? '' : ' disabled'}>Опубликовать опрос</button>`}</div>
      </div>
      <div class="card"><div class="row"><h3 class="grow">Кто идёт: ${n}</h3><button class="btn ghost" data-act="refresh">Обновить</button></div>
        ${ids.map((id, i) => `<div class="item"><div class="num">${i + 1}</div>${avaHtml(player(id))}
          <div class="grow">${esc(name(id))}${C.isRes(i, n, need, hi) && i < hi ? ' <span class="tag">запас</span>' : ''}</div>
          <button class="btn danger" data-act="unvote" data-id="${esc(id)}">✕</button></div>`).join('') || '<div class="hint">Пока никого. Голоса из опроса появятся здесь сами</div>'}
        <div class="row" style="margin-top:10px"><select id="f-add" class="grow"><option value="">Добавить вручную…</option>
          ${others.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
          <button class="btn ghost" data-act="vote">Добавить</button></div>
      </div>
      <div class="card"><h3>Карточки</h3>
        <label>Цвет</label><div class="swatches">
          <button class="swatch auto${ev.color ? '' : ' on'}" data-act="pickColor" data-id="">Авто</button>
          ${C.PALETTE.map(([c, title]) => `<button class="swatch${ev.color === c ? ' on' : ''}" style="background:${c}" data-act="pickColor" data-id="${c}" aria-label="${title}" title="${title}"></button>`).join('')}</div>
        <div class="hint" style="margin-top:4px">${ev.color ? 'Цвет выбран вручную' : 'Авто: вторник фиолетовый или синий, пятница зелёная или рыжая, через неделю меняются'}. Сохраняется кнопкой «Сохранить» или при отправке</div>
        <div class="previews"><img id="pv1" alt=""><img id="pv2" alt=""></div>
        <label>Текст под карточками</label><textarea id="f-caption">${esc(ev.caption || ev.question || C.title(ev))}</textarea>
        <div class="btns"><button class="btn" data-act="sendCards"${S.chat ? '' : ' disabled'}>${ev.card_msgs && ev.card_msgs.length ? 'Отправить заново' : 'Отправить в чат'}</button>
          ${ev.card_msgs && ev.card_msgs.length ? '<button class="btn ghost" data-act="editCards">Обновить отправленные</button>' : ''}</div>
      </div>`;
  }

  function readGame(ev) {
    const v = (id) => document.getElementById(id);
    return Object.assign({}, ev, {
      date: v('f-date').value, time: v('f-time').value, length: v('f-length').value,
      courts: Number(v('f-courts').value), third: v('f-third').checked,
      question: v('f-question').value.trim(), caption: v('f-caption').value.trim(),
      options: v('f-options').value.split('\n').map((s) => s.trim()).filter(Boolean),
    });
  }

  async function cardImages(ev) {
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

  async function saveGame(ev) {
    const next = readGame(ev);
    if (!next.options.length) next.options = ['Иду', 'Не смогу'];
    const { event } = await api('saveEvent', { event: next });
    Object.assign(ev, event);
    return ev;
  }

  /* ---------- турниры ---------- */

  const cnt = (n, one, few, many) => `${n} ${E.plural(n, one, few, many)}`;

  function newDraft() {
    const ev = S.events.filter((e) => e.date >= todayIso()).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || S.events[0];
    return {
      name: '', format: 'americano', courts: ev ? ev.courts : 2, scoring: { type: 'total', target: 16, deuce: 'golden' }, double: false, roundsPlanned: null,
      players: ev ? going(ev) : [], date: ev ? ev.date : todayIso(), fromEvent: ev ? ev.id : '',
    };
  }

  function draftTour(d) {
    const t = { name: (d.name || '').trim(), format: d.format, courts: d.courts, players: d.players.slice(), rounds: [], scoring: d.scoring, double: d.double, date: d.date };
    if (E.FORMATS[d.format].pairs) t.teams = E.makeTeams(d.players);
    if (d.format === 'americano') t.roundsPlanned = d.roundsPlanned || E.defaultRounds(t.players.length, E.courtsUsed(t));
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
      lines.push(p.k ? `На ${cnt(C, 'корте', 'кортах', 'кортах')} ${4 * C} мест, а игроков ${N}: каждый раунд ${p.k === 1 ? 'отдыхает 1' : 'отдыхают ' + p.k}. Отдыхают по очереди` : `Игроков ровно на ${cnt(C, 'корт', 'корта', 'кортов')}: играют все, без отдыха`);
      if (t.format === 'americano') {
        const R = t.roundsPlanned, most = R - p.low;
        if (p.fair) lines.push(`<b>${cnt(R, 'раунд', 'раунда', 'раундов')}: каждый сыграет ${cnt(most, 'раз', 'раза', 'раз')}${p.low ? ' и отдохнёт ' + cnt(p.low, 'раз', 'раза', 'раз') : ''}</b>`);
        else {
          const lo = Math.floor(R / p.cycle) * p.cycle, hi = lo + p.cycle;
          warn = `${cnt(R, 'раунд', 'раунда', 'раундов')}: поровну не выйдет. ${cnt(N - p.extra, 'игрок сыграет', 'игрока сыграют', 'игроков сыграют')} ${cnt(most, 'раз', 'раза', 'раз')}, а ${cnt(p.extra, 'игрок', 'игрока', 'игроков')} на раз меньше. Поровну выходит при ${lo ? lo + ' или ' : ''}${hi} раундах
            <div class="btns">${[lo, hi].filter(Boolean).map((n) => `<button class="btn ghost small" data-act="setRounds" data-id="${n}">Сделать ${n}</button>`).join('')}</div>`;
        }
        const stops = [];
        for (let r = p.cycle; r <= R; r += p.cycle) stops.push(r);
        if (p.k && stops.length) lines.push(`Честно закончить можно после раундов: ${stops.join(', ')}. Если время кончится раньше, остановитесь на ближайшем из них`);
        if (most > N - 1) lines.push(`Разных напарников у каждого ${N - 1}, а игр до ${most}: часть напарников повторится, это неизбежно`);
      } else if (p.k) lines.push(`Раунды составляются по одному после счёта. Поровну все сыграют после каждых ${cnt(p.cycle, 'раунда', 'раундов', 'раундов')}`);
    } else {
      const P = t.teams.length;
      const pair = (i) => esc(t.teams[i].map(name).join(' + '));
      if (t.format === 'fixed') {
        const { M, k, cycle } = E.fixedPlan(P, t.courts), R = t.roundsPlanned;
        lines.push(`<b>${cnt(R, 'раунд', 'раунда', 'раундов')}${k ? '' : ', соперники не меняются'}. Первый раунд:</b>`);
        for (let i = 0; i < 2 * M; i += 2) lines.push(`Корт ${i / 2 + 1}: ${pair(i)} против ${pair(i + 1)}`);
        if (k) {
          lines.push(`Ждут: ${Array.from({ length: k }, (_, j) => pair(P - 1 - j)).join(', ')}`);
          const stops = [];
          for (let r = cycle; r <= R; r += cycle) stops.push(r);
          lines.push(`Мест на ${cnt(M, 'матч', 'матча', 'матчей')}, поэтому каждый раунд ${k === 1 ? 'отдыхает 1 пара' : 'отдыхают ' + cnt(k, 'пара', 'пары', 'пар')}, по очереди с конца списка, соперники от этого меняются. Поровну все сыграют после раундов: ${stops.join(', ') || cycle}`);
          if (R % cycle) warn = `${cnt(R, 'раунд', 'раунда', 'раундов')}: поровну не выйдет, кто-то отдохнёт на раз больше. Поровну выходит при числе раундов, кратном ${cycle}`;
        }
        lines.push('Кто с кем и на каком корте: нажми на двух игроков в блоке «Пары». Уже по ходу игры любых двоих можно поменять прямо в раунде');
      } else if (t.format === 'roundrobin') {
        const games = (P * (P - 1)) / 2 * (t.double ? 2 : 1);
        lines.push(`${cnt(P, 'пара', 'пары', 'пар')}, ${cnt(games, 'матч', 'матча', 'матчей')}, раундов около ${Math.ceil(games / Math.max(1, C))}. Каждая пара сыграет ${cnt((P - 1) * (t.double ? 2 : 1), 'матч', 'матча', 'матчей')}`);
        if (P > 2 * C) lines.push(`На кортах помещается ${cnt(C, 'матч', 'матча', 'матчей')}, поэтому в каждом раунде кто-то из пар отдыхает`);
      } else lines.push(`${cnt(P, 'пара', 'пары', 'пар')} на ${cnt(C, 'корт', 'корта', 'кортов')}. Раунды составляются по одному после счёта${P > 2 * C ? ', лишние пары ждут в очереди' : ''}`);
      if (N % 2) lines.push('Нечётное число игроков: последние трое играют тройкой, в матч выходят двое, кто играл меньше');
    }
    if (C < t.courts) lines.push(`Игроков хватает только на ${cnt(C, 'корт', 'корта', 'кортов')}`);
    return (warn ? `<div class="note warn">${warn}</div>` : '') + lines.map((l) => `<div class="plan-line">${l}</div>`).join('');
  }

  const rulesHtml = (current) => `<details class="rules"><summary>Чем отличаются форматы</summary>
    ${Object.entries(E.FORMATS).map(([k, x]) => `<p${k === current ? ' class="cur"' : ''}><b>${x.title}.</b> ${esc(x.rules)}</p>`).join('')}</details>`;

  // Режимы счёта и правила гейма по FIP: чтобы никто не путал «до 16» и «16 на матч» и знал, что делать при 40:40
  const scoringHelpHtml = (sc) => `<details class="rules"><summary>Как считается счёт</summary>
    ${Object.entries(E.SCORING).map(([k, x]) => `<p${k === sc.type ? ' class="cur"' : ''}><b>${x.title}.</b> ${esc(x.rules)}</p>`).join('')}
    <h3 style="margin-top:12px">Гейм, сет и тай-брейк по правилам FIP</h3>
    ${E.GAME_RULES.map(([title, text]) => `<p${E.SCORING[sc.type].unit === 'games' && E.DEUCE[sc.deuce || 'golden'].title === title ? ' class="cur"' : ''}><b>${title}.</b> ${esc(text)}</p>`).join('')}</details>`;

  function newTourView() {
    const d = S.draft, f = E.FORMATS[d.format], t = draftTour(d), N = d.players.length;
    const upcoming = S.events.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Игры</button></div>
        <h2 style="margin-top:10px">${d.format === 'fixed' ? 'Новая игра' : 'Новый турнир'}</h2>
        <label>Название, по желанию</label><input id="d-name" value="${esc(d.name)}" placeholder="${esc(f.title + ', ' + short(d.date))}">
        <label>Состав из анонса</label><select id="d-event"><option value="">Выбрать вручную</option>
          ${upcoming.map((e) => `<option value="${esc(e.id)}"${e.id === d.fromEvent ? ' selected' : ''}>${esc(C.title(e))}, ${going(e).length} чел.</option>`).join('')}</select>
        <label>Формат</label><select id="d-format">${Object.entries(E.FORMATS).map(([k, x]) => `<option value="${k}"${k === d.format ? ' selected' : ''}>${x.title}</option>`).join('')}</select>
        <div class="hint" style="margin-top:4px">${esc(f.about[0].toUpperCase() + f.about.slice(1))}</div>
        ${rulesHtml(d.format)}
        <div class="grid2">
          <div><label>Дата</label><input type="date" id="d-date" value="${esc(d.date)}"></div>
          <div><label>Кортов</label><select id="d-courts">${[1, 2, 3].map((c) => `<option${c === d.courts ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
          <div><label>Счёт матча</label><select id="d-stype">${Object.entries(E.SCORING).map(([k, x]) => `<option value="${k}"${k === d.scoring.type ? ' selected' : ''}>${x.title}</option>`).join('')}</select></div>
          <div><label>N</label><input id="d-target" type="number" inputmode="numeric" min="1" value="${d.scoring.target}"></div>
          ${E.SCORING[d.scoring.type].unit === 'games' ? `<div><label>При 40:40</label><select id="d-deuce">${Object.entries(E.DEUCE).map(([k, x]) => `<option value="${k}"${k === (d.scoring.deuce || 'golden') ? ' selected' : ''}>${x.title}</option>`).join('')}</select></div>` : ''}
          ${d.format === 'americano' || d.format === 'fixed' ? `<div><label>Раундов</label><input id="d-rounds" type="number" inputmode="numeric" min="1" value="${t.roundsPlanned}"></div>` : ''}
        </div>
        <div class="hint" style="margin-top:6px">${esc(E.rulesText(t))}. ${esc(E.SCORING[d.scoring.type].rules)}</div>
        ${scoringHelpHtml(d.scoring)}
        ${d.format === 'roundrobin' ? `<label class="row"><input type="checkbox" id="d-double"${d.double ? ' checked' : ''}> <span>Двойной круг: каждая пара с каждой дважды</span></label>` : ''}
      </div>
      <div class="card"><h3>Игроки: ${N} из ${S.players.length}</h3>
        ${S.players.map((p) => `<div class="pickline">${S.editId === p.id
          ? `<input data-rename="${esc(p.id)}" value="${esc(p.name)}" class="grow" enterkeyhint="done">`
          : `<label class="pickrow"><input type="checkbox" data-pl="${esc(p.id)}"${d.players.includes(p.id) ? ' checked' : ''}>${avaHtml(p, 36)}<span class="grow">${esc(p.name)}</span></label>
             ${S.me.admin ? `<button class="icon" data-act="editName" data-id="${esc(p.id)}" aria-label="Переименовать">✎</button>` : ''}`}</div>`).join('') || '<div class="hint">Игроков пока нет, добавь ниже</div>'}
        <div class="row" style="margin-top:10px"><input id="d-new" class="grow" placeholder="Новые игроки через запятую"><button class="btn ghost" data-act="addPlayers" data-id="draft">Добавить</button></div>
      </div>
      ${f.pairs && N >= 4 ? `<div class="card"><h3>Пары</h3><div class="hint">Нажми на двух игроков, чтобы поменять их местами</div>
        ${t.teams.map((team, i) => `<div class="item"><div class="num">${i + 1}</div><div class="row wrap grow">${team.map((id) => `<span class="pick tap${S.swap === id ? ' sel' : ''}" data-act="swapPick" data-id="${esc(id)}">${esc(name(id))}</span>`).join('')}</div></div>`).join('')}
        <div class="btns"><button class="btn ghost" data-act="shufflePairs">Перемешать</button></div></div>` : ''}
      <div class="card"><h3>Как пройдёт ${d.format === 'fixed' ? 'игра' : 'турнир'}</h3>${planHtml(t)}
        <div class="btns"><button class="btn wide" data-act="createTour"${N >= 4 ? '' : ' disabled'}>Составить расписание</button></div></div>`;
  }

  function readDraft() {
    const d = S.draft, v = (id) => document.getElementById(id);
    if (!v('d-format')) return d;
    d.name = v('d-name').value;
    d.date = v('d-date').value || todayIso();
    d.format = v('d-format').value;
    d.courts = Number(v('d-courts').value);
    const type = v('d-stype').value;
    // сменили режим счёта: N из прошлого режима не подходит («сет до 16 геймов»), ставим обычное для нового
    const target = type === d.scoring.type ? Number(v('d-target').value) || E.SCORING[type].target : E.SCORING[type].target;
    d.scoring = { type, target, deuce: v('d-deuce') ? v('d-deuce').value : d.scoring.deuce || 'golden' };
    if (v('d-rounds')) d.roundsPlanned = Number(v('d-rounds').value) || null;
    d.double = v('d-double') ? v('d-double').checked : d.double;
    return d;
  }

  const tourTitle = (t) => t.name || `${E.FORMATS[t.format].title}, ${short(t.date)}`;

  const sheetBtn = () => (S.sheet ? '<button class="btn ghost" data-act="openSheet">Таблица с данными ↗</button>' : '');

  // Новые сверху: по дате турнира, в один день по времени создания
  const sortTours = (list) => list.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id > a.id ? 1 : -1));
  const scored = (t) => t.rounds.some((r) => r.matches.some((m) => m.sa != null && m.sb != null));
  const progress = (t) => `сыграно раундов: ${t.rounds.filter(E.roundDone).length} из ${t.rounds.length}`;

  function toursView() {
    const list = sortTours(S.tournaments);
    return `
      <div class="card"><div class="row"><h2 class="grow">Игры и турниры</h2></div>
        <div class="btns"><button class="btn" data-act="newPlay">+ Игра</button><button class="btn" data-act="newTour">+ Турнир</button></div>
        <div class="hint" style="margin-top:8px">Игра: свои пары и соперники без случайности, просто поиграть. Турнир: американо, мексиканка, круговой, король корта</div>
        ${S.sheet ? `<div class="btns">${sheetBtn()}</div>` : ''}</div>
      <div class="card">${list.length ? list.map((t) => `<div class="item tap" data-act="openTour" data-id="${esc(t.id)}"><div class="grow"><div>${esc(tourTitle(t))}</div>
          <div class="hint">${esc(dateLabel(t.date))}. ${esc(E.rulesText(t))}</div>
          <div class="hint">${cnt(t.players.length, 'игрок', 'игрока', 'игроков')}, ${progress(t)}. Автор: ${esc(userName(t.owner))}${canEdit(t) ? '' : ', только смотреть'}</div></div>
          <div class="hint">›</div></div>`).join('') : '<div class="hint">Пока пусто</div>'}</div>`;
  }

  const pct = (x) => Math.round(x * 100) + '%';

  // Статистика по всем турнирам за выбранные даты. Розыгрыши и геймы отдельно: 10 из 16 розыгрышей и 4 из 6 геймов не складываются
  function statFiltersHtml() {
    const st = S.stat;
    return `<div class="grid2">
      <div><label>Счёт</label><select id="s-unit"><option value="points"${st.unit === 'points' ? ' selected' : ''}>Розыгрыши</option><option value="games"${st.unit === 'games' ? ' selected' : ''}>Геймы</option></select></div>
      <div><label>Формат</label><select id="s-format"><option value="">Все</option>${Object.entries(E.FORMATS).map(([k, x]) => `<option value="${k}"${k === st.format ? ' selected' : ''}>${x.title}</option>`).join('')}</select></div></div>`;
  }

  const statFilter = () => Object.assign({}, S.stat, S.filter);
  const statCells = (x) => `<td class="r">${x.played}</td><td class="r">${wdl(x)}</td><td class="r"><b>${pct(x.rate)}</b></td><td class="r">${pct(x.share)}</td>`;
  const statHead = (first) => `<tr><th>${first}</th><th class="r">Матчей</th><th class="r">В-Н-П</th><th class="r">Побед</th><th class="r">${S.stat.unit === 'games' ? 'Геймов' : 'Очков'}</th></tr>`;
  const statNote = () => `<div class="hint" style="margin-top:6px">Побед: доля выигранных матчей, ничья за половину. ${S.stat.unit === 'games' ? 'Геймов: доля выигранных геймов' : 'Очков: доля выигранных розыгрышей'} от всех сыгранных. Серым меньше ${E.MIN_MATCHES} матчей: процент пока случайный</div>`;

  function playersStatHtml() {
    const rows = E.playerStats(S.tournaments, statFilter());
    return `<div class="card">${statFiltersHtml()}</div>
      <div class="card"><h3>Игроки</h3>${rows.length ? `<table>${statHead('Игрок')}
        ${rows.map((x) => `<tr class="tap${x.few ? ' few' : ''}" data-act="statPlayer" data-id="${esc(x.id)}"><td><div class="who">${avaHtml(player(x.id), 22)}<span>${esc(name(x.id))}</span></div></td>${statCells(x)}</tr>`).join('')}</table>
        ${statNote()}<div class="hint">Нажми на игрока, чтобы увидеть, с кем в паре у него лучше всего</div>` : '<div class="hint">С такими фильтрами матчей со счётом нет</div>'}</div>`;
  }

  function partnersStatHtml() {
    const st = S.stat, f = statFilter();
    const everyone = E.playerStats(S.tournaments, Object.assign({}, f, { format: '' })).map((x) => x.id).sort((a, b) => name(a).localeCompare(name(b), 'ru'));
    const me = tgPlayer(S.me.id), pick = st.player || (me && everyone.includes(me.id) ? me.id : everyone[0]) || '';
    const rows = pick ? E.partnerStats(S.tournaments, f, pick) : [], sure = rows.filter((x) => !x.few);
    const best = sure[0], worst = sure.length > 1 ? sure[sure.length - 1] : null;
    return `<div class="card">${statFiltersHtml()}<label>Игрок</label><select id="s-player">${everyone.map((id) => `<option value="${esc(id)}"${id === pick ? ' selected' : ''}>${esc(name(id))}</option>`).join('')}</select></div>
      <div class="card"><h3>С кем ${esc(name(pick))} играет лучше</h3>
        ${best ? `<div class="plan-line">Лучший напарник: <b>${esc(name(best.id))}</b>, ${pct(best.rate)} побед за ${cnt(best.played, 'матч', 'матча', 'матчей')}</div>
          ${worst ? `<div class="plan-line">Хуже всего выходит в паре: <b>${esc(name(worst.id))}</b>, ${pct(worst.rate)} побед за ${cnt(worst.played, 'матч', 'матча', 'матчей')}</div>` : ''}`
          : rows.length ? `<div class="plan-line">Пока ни с кем нет ${E.MIN_MATCHES} матчей вместе, выводы делать рано</div>` : ''}
        ${rows.length ? `<table>${statHead('Напарник')}
          ${rows.map((x) => `<tr${x.few ? ' class="few"' : ''}><td><div class="who">${avaHtml(player(x.id), 22)}<span>${esc(name(x.id))}</span></div></td>${statCells(x)}</tr>`).join('')}</table>${statNote()}`
          : '<div class="hint">С такими фильтрами матчей со счётом нет</div>'}</div>`;
  }

  // Итоги: турниры со счётом, статистика игроков и напарников. Фильтр по датам общий
  function resultsView() {
    const f = S.filter, list = sortTours(S.tournaments).filter((t) => scored(t) && (!f.from || t.date >= f.from) && (!f.to || t.date <= f.to));
    const seg = [['tours', 'Игры'], ['players', 'Игроки'], ['partners', 'Напарники']];
    const head = `
      <div class="card"><h2>Итоги</h2>
        <div class="seg">${seg.map(([k, title]) => `<button class="${S.res === k ? 'on' : ''}" data-act="resTab" data-id="${k}">${title}</button>`).join('')}</div>
        <div class="grid2"><div><label>С</label><input type="date" id="r-from" value="${esc(f.from)}"></div>
          <div><label>По</label><input type="date" id="r-to" value="${esc(f.to)}"></div></div>
        ${f.from || f.to ? '<div class="btns"><button class="btn ghost small" data-act="clearFilter">Все даты</button></div>' : ''}</div>`;
    if (S.res === 'players') return head + playersStatHtml();
    if (S.res === 'partners') return head + partnersStatHtml();
    return `${head}
      ${list.map((t) => `<div class="card"><div class="row tap" data-act="openTour" data-id="${esc(t.id)}"><div class="grow"><h3>${esc(tourTitle(t))}</h3>
          <div class="hint">${esc(dateLabel(t.date))}${t.rounds.every(E.roundDone) ? '' : ', ещё идёт: ' + progress(t)}</div>
          <div class="rules-line">${esc(E.rulesText(t))}</div></div><div class="hint">›</div></div>
        ${standingsHtml(t, true)}</div>`).join('') || `<div class="card hint">${f.from || f.to ? 'За эти даты турниров со счётом нет' : 'Турниров со счётом пока нет'}</div>`}`;
  }

  // Победа, ничья или поражение стороны матча. Ошибочный счёт не подсвечиваем
  function sideClass(t, m, side) {
    if (!E.roundDone({ matches: [m] })) return '';
    const bad = E.scoreIssue(t.scoring, m.sa, m.sb);
    if (bad && bad.level === 'error') return '';
    const f = Number(side === 'a' ? m.sa : m.sb), a = Number(side === 'a' ? m.sb : m.sa);
    return f > a ? 'won' : f === a ? 'draw' : 'lost';
  }

  const wdl = (x) => `<span class="w">${x.wins}</span>-<span class="d">${x.draws}</span>-<span class="l">${x.losses}</span>`;

  // compact: для страницы «Итоги», без пояснений под таблицей
  function standingsHtml(t, compact) {
    const pairs = !!E.FORMATS[t.format].teamTable, table = E.standings(t);
    const who = (x) => (pairs ? esc(t.teams[x.id].map(name).join(' + ')) : `<div class="who">${avaHtml(player(x.id), 22)}<span>${esc(name(x.id))}</span></div>`);
    const head = pairs ? '<th class="r">Побед</th><th class="r">В-Н-П</th>'
      : table.byAverage ? '<th class="r">Сред.</th><th class="r">Очки</th><th class="r">В-Н-П</th>' : '<th class="r">Очки</th><th class="r">В-Н-П</th>';
    const cells = (x) => (pairs ? `<td class="r"><b>${x.wins + x.draws / 2}</b></td><td class="r">${wdl(x)}</td>`
      : table.byAverage ? `<td class="r"><b>${x.avg.toFixed(1)}</b></td><td class="r">${x.pf}</td><td class="r">${wdl(x)}</td>`
      : `<td class="r"><b>${x.pf}</b></td><td class="r">${wdl(x)}</td>`);
    const notes = ['В-Н-П: победы, ничьи, поражения', `При равных ${pairs ? 'победах' : 'очках'} выше тот, у кого больше разница набранного и пропущенного`];
    if (table.byAverage) notes.push('Раундов сыграно не поровну, поэтому места по среднему за раунд');
    return `<table><tr><th>#</th><th>${pairs ? 'Пара' : 'Игрок'}</th>${head}</tr>
      ${table.map((x, i) => `<tr><td>${i + 1}</td><td>${who(x)}</td>${cells(x)}</tr>`).join('')}</table>
      ${compact ? (table.byAverage ? '<div class="hint" style="margin-top:6px">Места по среднему за раунд</div>' : '') : `<div class="hint" style="margin-top:6px">${notes.join('. ')}</div>`}`;
  }

  // Кто сколько играет и отдыхает в этом расписании и почему, плюс повторы напарников
  function fairnessHtml(t) {
    const f = E.FORMATS[t.format], part = E.participation(t);
    const most = Math.max(...part.map((x) => x.played)), least = Math.min(...part.map((x) => x.played));
    const even = most === least;
    const stops = f.dynamic ? [] : E.fairStops(t);
    const summary = f.dynamic ? `Пока сыграно раундов: ${t.rounds.length}. ${even ? 'Все сыграли поровну' : `От ${least} до ${most} игр, выравнивается по ходу`}`
      : even ? `Все сыграют поровну: по ${cnt(most, 'игре', 'игры', 'игр')}` : `Не поровну: от ${least} до ${most} игр. Поровну после раундов: ${stops.join(', ') || 'нет'}`;
    const reps = f.pairs ? [] : E.partnerRepeats(t);
    return `<details class="fair${even || f.dynamic ? '' : ' uneven'}"><summary>${esc(summary)}</summary>
      <table><tr><th>Игрок</th><th class="r">Игр</th><th class="r">Отдых</th></tr>
        ${part.slice().sort((a, b) => b.played - a.played).map((x) => `<tr${x.played < most ? ' class="less"' : ''}><td>${esc(name(x.id))}</td><td class="r">${x.played}</td><td class="r">${x.rested}</td></tr>`).join('')}</table>
      ${f.pairs ? '' : `<div class="hint" style="margin-top:6px">${reps.length ? 'Напарники повторяются: ' + reps.map(([a, b, n]) => `${esc(name(a))} + ${esc(name(b))} ${cnt(n, 'раз', 'раза', 'раз')}`).join(', ') : 'Напарники ни у кого не повторяются'}</div>`}</details>`;
  }

  // Игрок в раунде. У кого есть право, нажимает на двух игроков одного раунда и меняет их местами
  function personHtml(ri, id, edit, tag) {
    const sel = S.pick && S.pick.ri === ri && (S.pick.id === id || S.pick.id2 === id);
    return `<${tag} class="who${edit ? ' tap' : ''}${sel ? ' sel' : ''}"${edit ? ` data-act="pickSwap" data-id="${ri}|${esc(id)}"` : ''}>${avaHtml(player(id), 22)}<span>${esc(name(id))}</span></${tag}>`;
  }

  function swapAskHtml(ri) {
    const p = S.pick;
    if (!p || p.ri !== ri || !p.id2) return '';
    return `<div class="confirm"><div>Поменять местами: <b>${esc(name(p.id))}</b> и <b>${esc(name(p.id2))}</b></div>
      <div class="btns"><button class="btn small" data-act="doSwap" data-id="one">Только в раунде ${ri + 1}</button>
        ${ri < S.view.t.rounds.length - 1 || E.FORMATS[S.view.t.format].pairs ? `<button class="btn ghost small" data-act="doSwap" data-id="on">С раунда ${ri + 1} и дальше</button>` : ''}
        <button class="btn ghost small" data-act="cancelSwap">Отмена</button></div></div>`;
  }

  // Без права на турнир поля счёта только для чтения
  function matchHtml(t, m, ri, mi, edit) {
    const bad = E.scoreIssue(t.scoring, m.sa, m.sb), val = (x) => (x == null ? '' : x);
    const people = (ids) => ids.map((id) => personHtml(ri, id, edit, 'div')).join('');
    const inp = (side, v) => `<input inputmode="numeric" maxlength="2" data-score="${ri}:${mi}:${side}" value="${val(v)}"${bad && bad.level === 'error' ? ' class="bad"' : ''}${edit ? '' : ' readonly tabindex="-1"'}>`;
    const label = t.format === 'king' && t.rounds[ri].matches.length > 1 ? (m.court === 1 ? 'верхний корт' : `корт ${m.court}`) : `корт ${m.court}`;
    return `<div class="court">${label}</div><div class="match" data-m="${ri}:${mi}">
      <div class="side ${sideClass(t, m, 'a')}">${people(m.a)}</div>${inp('a', m.sa)}<div class="colon">:</div>${inp('b', m.sb)}
      <div class="side b ${sideClass(t, m, 'b')}">${people(m.b)}</div></div>
      <div class="msg ${bad ? bad.level : ''}" id="msg-${ri}-${mi}">${bad ? esc(bad.text) : ''}</div>`;
  }

  // Подтверждение перемешивания: кнопку надо удерживать 2 секунды, чтобы случайно не стереть внесённый счёт
  function reshuffleHtml(t) {
    const scored = t.rounds.reduce((s, r) => s + r.matches.filter((m) => m.sa != null || m.sb != null).length, 0);
    return `<div class="confirm"><div>Составить ${E.FORMATS[t.format].pairs ? 'пары и ' : ''}расписание заново, с новым случайным составом?
        ${scored ? `<b>Счёт в ${cnt(scored, 'матче', 'матчах', 'матчах')} удалится.</b>` : 'Счёт ещё не вносили, ничего не потеряется.'}</div>
      <div class="btns"><button class="btn hold" data-hold="reshuffle"><span>Удерживай 2 секунды</span></button>
        <button class="btn ghost" data-act="cancelReshuffle">Отмена</button></div></div>`;
  }

  // Кто вносит счёт: автор и те, кому он дал право. Выбрать можно тех, кто хоть раз открывал «Падел» или голосовал в опросе бота
  function rightsHtml(t) {
    const eds = t.editors || [], who = (id) => `${avaHtml(tgPlayer(id), 28)}<span class="grow">${esc(userName(id))}</span>`;
    const cands = S.players.filter((p) => p.tg_id && p.tg_id !== t.owner && !eds.includes(p.tg_id));
    return `<details class="rights"${S.rightsOpen ? ' open' : ''}><summary>Кто вносит счёт: ${eds.length ? 'автор и ещё ' + eds.length : 'только автор'}</summary>
      <div class="item">${who(t.owner)}<span class="hint">автор</span></div>
      ${eds.map((id) => `<div class="item">${who(id)}<button class="btn danger" data-act="dropEditor" data-id="${esc(id)}">Убрать</button></div>`).join('')}
      <div class="row" style="margin-top:8px"><select id="t-editor" class="grow"><option value="">Дать право…</option>
        ${cands.map((p) => `<option value="${esc(p.tg_id)}">${esc(p.name)}</option>`).join('')}</select>
        <button class="btn ghost" data-act="addEditor">Дать</button></div>
      <p>В списке те, кто хоть раз открывал «Падел» или голосовал в опросе бота. Право позволяет вносить счёт, менять дату и составлять следующий раунд. Удалить турнир и перемешать его могут только автор и организатор</p></details>`;
  }

  let lastSaved = '';
  function tourView(t) {
    // «здесь можно честно закончить» нужно, только когда кто-то отдыхает: иначе поровну после каждого раунда
    const resting = t.rounds.some((r) => r.rest.length);
    const f = E.FORMATS[t.format], stops = f.dynamic || !resting ? [] : E.fairStops(t), block = f.dynamic ? E.nextBlocker(t) : '';
    const edit = canEdit(t), manage = canManage(t);
    const rounds = t.rounds.map((r, ri) => {
      const time = E.roundTime(t, ri), last = ri === t.rounds.length - 1;
      const share = edit && S.chat && r.matches.some((m) => m.sa != null && m.sb != null);
      return `<div class="card"><div class="row"><h3 class="grow">Раунд ${ri + 1}${time ? ', ' + time : ''}</h3>
        ${share ? `<button class="btn ghost small" data-act="sendRound" data-id="${ri}">Итог в чат</button>` : ''}</div>
        ${r.matches.map((m, mi) => matchHtml(t, m, ri, mi, edit)).join('')}
        ${r.rest.length ? `<div class="rest"><span class="hint">Отдыхают:</span>${r.rest.map((id) => personHtml(ri, id, edit, 'span')).join('')}</div>` : ''}
        ${swapAskHtml(ri)}
        ${f.dynamic && last && t.format === 'king' && r.queue && r.queue.length ? `<div class="hint">Очередь: ${r.queue.map((i) => esc(t.teams[i].map(name).join(' + '))).join(', ')}</div>` : ''}
        ${stops.includes(ri + 1) && !last ? '<div class="stop">После этого раунда все сыграли поровну, здесь можно честно закончить</div>' : ''}
      </div>`;
    }).join('');
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Игры</button><div class="grow"></div>
        ${manage ? '<button class="btn danger" data-act="deleteTour">Удалить</button>' : ''}</div>
        <h2 style="margin-top:10px">${esc(tourTitle(t))}</h2>
        ${edit ? `<div class="row" style="margin-top:4px"><span class="hint">Дата</span><input type="date" id="t-date" value="${esc(t.date)}" style="width:auto"></div>`
          : `<div class="hint">${esc(dateLabel(t.date))}</div>`}
        <div class="rules-line">${esc(E.rulesText(t))}</div>
        <div class="hint">${esc(f.about[0].toUpperCase() + f.about.slice(1))}. Автор: ${esc(userName(t.owner))}${edit ? '. Поменять игроков в раунде, например, кто играет, а кто ждёт: нажми на двух в этом раунде' : '. Счёт вносят автор и те, кому он дал право, здесь он обновляется сам'}</div>
        ${f.pairs ? `<div style="margin-top:8px">${t.teams.map((team, i) => `${i + 1}. ${team.map((id) => esc(name(id))).join(' + ')}`).join('<br>')}</div>` : ''}
        ${rulesHtml(t.format)}
        ${scoringHelpHtml(t.scoring)}
        ${fairnessHtml(t)}
        ${manage ? rightsHtml(t) : ''}
        ${edit ? `<div id="saved" class="saved ok">${lastSaved ? 'Сохранено в ' + lastSaved : 'Всё сохранено в таблице'}</div>
        <div class="btns"><button class="btn ghost" data-act="sendSchedule"${S.chat ? '' : ' disabled'}>${f.dynamic ? 'Раунд в чат' : 'Расписание в чат'}</button>
          <button class="btn ghost" data-act="sendResults"${S.chat ? '' : ' disabled'}>Итоги в чат</button>${sheetBtn()}
          ${S.reshuffle || !manage ? '' : '<button class="btn ghost" data-act="askReshuffle">Перемешать заново</button>'}</div>` : ''}
        ${S.reshuffle && manage ? reshuffleHtml(t) : ''}
      </div>
      ${rounds}
      ${f.dynamic && edit ? `<div class="card"><button class="btn wide" data-act="nextRound"${block ? ' disabled' : ''}>Следующий раунд</button>
        ${block ? `<div class="hint" style="margin-top:6px">${esc(block)}</div>` : ''}</div>` : ''}
      <div class="card"><h3>Таблица</h3><div class="rules-line">${esc(E.rulesText(t))}</div><div id="standings">${standingsHtml(t)}</div></div>`;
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

  // Перекрасить один матч после своего ввода или чужого счёта с сервера. Поле, в котором сейчас пишут, не трогаем
  function paintMatch(t, ri, mi) {
    const row = document.querySelector(`.match[data-m="${ri}:${mi}"]`), msg = document.getElementById(`msg-${ri}-${mi}`);
    if (!row || !msg) return;
    const m = t.rounds[ri].matches[mi], bad = E.scoreIssue(t.scoring, m.sa, m.sb);
    row.firstElementChild.className = 'side ' + sideClass(t, m, 'a');
    row.lastElementChild.className = 'side b ' + sideClass(t, m, 'b');
    row.querySelectorAll('input').forEach((x) => {
      const v = m[x.dataset.score.endsWith(':a') ? 'sa' : 'sb'];
      if (x !== document.activeElement) x.value = v == null ? '' : v;
      x.classList.toggle('bad', !!bad && bad.level === 'error');
    });
    msg.className = 'msg ' + (bad ? bad.level : '');
    msg.textContent = bad ? bad.text : '';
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
  let saveErr = false;

  function saveScoreSoon(t, ri, mi) {
    const k = `${ri}:${mi}`;
    clearTimeout(timers.get(k));
    setSaved('wait', 'Сохраняю…');
    guardClose(true);
    timers.set(k, setTimeout(() => sendScore(t, ri, mi), 700));
  }

  function sendScore(t, ri, mi) {
    const k = `${ri}:${mi}`, m = t.rounds[ri].matches[mi];
    timers.delete(k);
    const p = api('setScore', { id: t.id, ri: Number(ri), mi: Number(mi), a: m.a, b: m.b, sa: m.sa, sb: m.sb })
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
        if (!timers.size && !sending.size && !saveErr) {
          lastSaved = hhmm();
          setSaved('ok', 'Сохранено в ' + lastSaved);
          guardClose(false);
        }
      });
    sending.set(k, p);
    return p;
  }

  // Перед сохранением расписания отправляем весь набранный счёт, иначе свежая версия с сервера его сотрёт
  async function flushScores() {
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
      throw new Error('Турнир только что поменяли с другого телефона. Показываю свежую версию, повтори действие');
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
    api('getTournament', { id: v.t.id }).then((r) => mergeTour(r.tournament), () => {}).finally(() => (polling = false));
  }, 20000);

  /* ---------- игроки ---------- */

  function playersView() {
    return `
      <div class="card"><h2>Игроки</h2>
        <div class="hint">Голосующие появляются сами, с именем и фото из Telegram. Имя можно поменять, оно пойдёт в карточки</div>
        <div class="row" style="margin-top:10px"><input id="p-new" class="grow" placeholder="Имена через запятую"><button class="btn ghost" data-act="addPlayers">Добавить</button></div></div>
      <div class="card">${S.players.map((p) => `<div class="item">${avaHtml(p, 44)}
        <div class="grow"><input data-rename="${esc(p.id)}" value="${esc(p.name)}">
          <div class="hint" style="margin-top:2px">${p.tg_id ? esc(p.tg_name) + (p.username ? ' @' + esc(p.username) : '') : 'без Telegram'}</div>
          <div class="row wrap" style="margin-top:6px;gap:6px">
            <label class="btn ghost" style="margin:0;font-size:14px;padding:6px 10px;color:inherit">Фото<input type="file" accept="image/*" data-photo="${esc(p.id)}" hidden></label>
            ${p.tg_id ? `<button class="btn ghost" style="font-size:14px;padding:6px 10px" data-act="tgPhoto" data-id="${esc(p.id)}">Фото из Telegram</button>` : ''}
            <select data-merge="${esc(p.id)}" style="width:auto;font-size:14px;padding:6px 8px"><option value="">Это тот же, что…</option>
              ${S.players.filter((x) => x.id !== p.id).map((x) => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>
          </div></div></div>`).join('') || '<div class="hint">Пока никого</div>'}</div>`;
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

  function render() {
    const v = S.view;
    let html;
    if (v && v.type === 'game') html = gameView(v.ev);
    else if (v && v.type === 'newTour') html = newTourView();
    else if (v && v.type === 'tour') html = tourView(v.t);
    else html = S.tab === 'tours' ? toursView() : S.tab === 'results' ? resultsView() : S.tab === 'players' ? playersView() : gamesView();
    $app.innerHTML = (API ? '' : '<div class="card hint">Тестовый режим: данные выдуманные, в Telegram ничего не уходит</div>') + html;
    decorate();
    if (v && v.type === 'game') drawPreviews(v.ev).catch((e) => toast(e.message, true));
  }

  function decorate() {
    document.querySelectorAll('header button').forEach((b) => {
      b.classList.toggle('on', b.dataset.tab === S.tab);
      b.hidden = !S.me.admin && (b.dataset.tab === 'games' || b.dataset.tab === 'players');
    });
    if (S.view && S.view.type === 'tour') {
      const b = document.querySelector('[data-act=nextRound]');
      if (b) b.disabled = !!E.nextBlocker(S.view.t);
    }
  }

  const ACTIONS = {
    tab: (id) => { S.tab = id; S.view = null; S.reshuffle = false; S.rightsOpen = false; S.pick = null; render(); },
    openGame: (id) => {
      S.view = { type: 'game', id, ev: byId(S.events, id) };
      render();
      ACTIONS.refresh(true).then(autoUpdateCards);
    },
    // Свежие голоса: сервер забирает их из Telegram при каждом запросе состояния
    refresh: (quiet) => run(async () => {
      const before = S.votes.length;
      Object.assign(S, await api('state'));
      if (S.view && S.view.type === 'game') S.view.ev = byId(S.events, S.view.id);
      if (!quiet || S.votes.length !== before) render();
    }),
    newGame: () => run(async () => {
      const date = nextGameDate();
      const { event } = await api('saveEvent', { event: { date, time: '09:30', length: '1,5 часа', courts: 2, third: false, options: ['Иду', 'Не смогу'] } });
      S.events.push(event);
      ACTIONS.openGame(event.id);
    }),
    saveGame: () => run(async () => { await saveGame(S.view.ev); render(); }, 'Сохранено'),
    deleteGame: async () => {
      if (!(await ask('Удалить анонс? Опрос и карточки в чате останутся'))) return;
      run(async () => {
        await api('deleteEvent', { id: S.view.ev.id });
        S.events = S.events.filter((e) => e.id !== S.view.ev.id);
        ACTIONS.tab('games');
      });
    },
    publishPoll: () => run(async () => {
      const ev = await saveGame(S.view.ev);
      const { event } = await api('publishPoll', { eventId: ev.id });
      Object.assign(ev, event);
      render();
    }, 'Опрос в чате'),
    vote: () => run(async () => {
      const pid = document.getElementById('f-add').value;
      if (!pid) throw new Error('Выбери игрока');
      S.votes = (await api('vote', { eventId: S.view.ev.id, playerId: pid, going: 1 })).votes;
      render();
    }),
    unvote: (pid) => run(async () => {
      S.votes = (await api('vote', { eventId: S.view.ev.id, playerId: pid, going: 0 })).votes;
      render();
    }),
    sendCards: () => sendCards(false),
    editCards: () => sendCards(true),
    newTour: () => { S.draft = newDraft(); S.view = { type: 'newTour' }; render(); },
    pickColor: (c) => { S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev), { color: c }); render(); },
    newPlay: () => { S.draft = Object.assign(newDraft(), { format: 'fixed' }); S.view = { type: 'newTour' }; render(); },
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
    shufflePairs: () => { readDraft(); S.draft.players.sort(() => Math.random() - 0.5); render(); },
    setRounds: (n) => { readDraft(); S.draft.roundsPlanned = Number(n); render(); },
    editName: (id) => {
      readDraft();
      S.editId = id;
      render();
      const el = document.querySelector(`[data-rename="${id}"]`);
      if (el) el.focus();
    },
    openSheet: () => (tg ? tg.openLink(S.sheet) : window.open(S.sheet, '_blank')),
    createTour: () => run(async () => {
      const t = draftTour(readDraft());
      t.id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      E.generate(t);
      S.view = { type: 'tour', t: await saveTour(t) };
      render();
    }),
    // Сначала то, что уже загружено, следом свежая версия с сервера
    openTour: (id) => {
      S.reshuffle = false;
      S.rightsOpen = false;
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
    nextRound: () => run(async () => {
      E.nextRound(S.view.t);
      await saveTour(S.view.t);
      render();
      window.scrollTo(0, document.body.scrollHeight);
    }),
    sendSchedule: () => run(() => api('sendText', { tournamentId: S.view.t.id, text: E.scheduleText(S.view.t, name, E.FORMATS[S.view.t.format].dynamic) }), 'Отправлено'),
    sendResults: () => run(() => api('sendText', { tournamentId: S.view.t.id, text: E.resultsText(S.view.t, name, `Итоги: ${tourTitle(S.view.t).toLowerCase()}`) }), 'Отправлено'),
    sendRound: (ri) => run(() => api('sendText', { tournamentId: S.view.t.id, text: E.roundText(S.view.t, Number(ri), name, tourTitle(S.view.t)) }), 'Итог раунда в чате'),
    resTab: (id) => { S.res = id; render(); },
    statPlayer: (id) => { S.stat.player = id; S.res = 'partners'; render(); window.scrollTo(0, 0); },
    addEditor: () => run(async () => {
      const id = document.getElementById('t-editor').value, t = S.view.t;
      if (!id) throw new Error('Выбери, кому дать право');
      t.editors = (t.editors || []).concat(id);
      S.rightsOpen = true;
      await saveTour(t);
      render();
    }, 'Право выдано'),
    dropEditor: (id) => run(async () => {
      const t = S.view.t;
      t.editors = (t.editors || []).filter((x) => x !== id);
      S.rightsOpen = true;
      await saveTour(t);
      render();
    }, 'Право забрано'),
    clearFilter: () => { S.filter = { from: '', to: '' }; render(); },
    // Замена в раунде: первое нажатие выбирает игрока, второе в том же раунде спрашивает, только здесь или и дальше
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
    addPlayers: (where) => run(async () => {
      const draft = where === 'draft', el = document.getElementById(draft ? 'd-new' : 'p-new');
      const names = el.value.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
      if (!names.length) throw new Error('Впиши имя');
      if (draft) readDraft();
      const { players } = await api('addPlayers', { names });
      S.players.push(...players);
      if (draft) S.draft.players.push(...players.map((p) => p.id));
      render();
    }, 'Добавлено'),
    tgPhoto: (id) => run(async () => {
      Object.assign(player(id), (await api('refreshAvatar', { id })).player);
      render();
    }, 'Фото обновлено'),
  };

  // auto: состав поменялся после отправки, страница перерисовывает отправленные карточки сама
  async function sendCards(edit, auto) {
    await run(async () => {
      await saveGame(S.view.ev);
      // голоса могли поменяться, пока страница открыта: рисуем по свежим, сервер забирает их из Telegram
      Object.assign(S, await api('state'));
      const ev = (S.view.ev = byId(S.events, S.view.id));
      if (!edit && ev.card_msgs && ev.card_msgs.length && !(await ask('Карточки уже отправлялись. Отправить ещё раз новым сообщением?'))) return;
      const images = await cardImages(ev);
      const { event } = await api('sendCards', { eventId: ev.id, images, caption: ev.caption, edit, going: going(ev) });
      Object.assign(ev, event);
      render();
    }, auto ? 'Состав поменялся, карточки в чате перерисованы' : edit ? 'Карточки в чате обновлены' : 'Карточки в чате');
  }

  // Карточки в чате устарели: кто-то записался или передумал после отправки. Только у организатора и только для игр
  // с сегодняшнего дня. Одна попытка на каждый новый состав, чтобы при ошибке не перерисовывать по кругу
  let autoCardsTried = '';
  async function autoUpdateCards() {
    const v = S.view, ev = v && v.type === 'game' && v.ev;
    if (!ev || !S.me.admin || !(ev.card_msgs && ev.card_msgs.length) || ev.date < todayIso()) return;
    const now = going(ev).join(','), sig = ev.id + ':' + now;
    if (now === (ev.cards_going || '') || sig === autoCardsTried) return;
    autoCardsTried = sig;
    await sendCards(true, true);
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

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act],[data-tab]');
    if (!b || b.disabled) return;
    if (b.dataset.tab) return ACTIONS.tab(b.dataset.tab);
    ACTIONS[b.dataset.act](b.dataset.id);
  });

  document.addEventListener('change', async (e) => {
    const el = e.target;
    if (el.dataset.rename) {
      const p = player(el.dataset.rename), n = el.value.trim();
      // переименование прямо в списке турнира: после сохранения строка снова становится галочкой
      const done = () => {
        if (S.editId && S.view && S.view.type === 'newTour') {
          S.editId = null;
          render();
        }
      };
      if (!n || n === p.name) return done();
      run(async () => {
        Object.assign(p, (await api('savePlayer', { player: { id: p.id, name: n } })).player);
        done();
      }, 'Имя сохранено');
    } else if (el.dataset.photo && el.files[0]) {
      run(async () => {
        const avatar = await shrinkPhoto(el.files[0]);
        Object.assign(player(el.dataset.photo), (await api('savePlayer', { player: { id: el.dataset.photo, avatar } })).player);
        render();
      }, 'Фото сохранено');
    } else if (el.dataset.merge && el.value) {
      const from = player(el.dataset.merge), into = player(el.value);
      if (!(await ask(`«${from.name}» и «${into.name}» один человек? Останется «${into.name}», голоса и Telegram перейдут к нему`))) return (el.value = '');
      run(async () => {
        const r = await api('mergePlayer', { from: from.id, into: into.id });
        S.players = r.players;
        S.votes = r.votes;
        render();
      }, 'Объединено');
    } else if (el.dataset.pl) {
      readDraft();
      const d = S.draft;
      d.players = el.checked ? d.players.concat(el.dataset.pl) : d.players.filter((x) => x !== el.dataset.pl);
      render();
    } else if (el.id === 'd-event') {
      const ev = byId(S.events, el.value);
      readDraft();
      Object.assign(S.draft, ev ? { players: going(ev), fromEvent: ev.id, courts: ev.courts, date: ev.date } : { fromEvent: '' });
      render();
    } else if (el.id === 't-date' && el.value) {
      const t = S.view.t;
      t.date = el.value;
      run(async () => { await saveTour(t); render(); }, 'Дата сохранена');
    } else if (el.id === 's-unit' || el.id === 's-format' || el.id === 's-player') {
      S.stat[el.id.slice(2)] = el.value;
      render();
    } else if (el.id === 'r-from' || el.id === 'r-to') {
      S.filter[el.id === 'r-from' ? 'from' : 'to'] = el.value;
      render();
    } else if (el.id && el.id.startsWith('d-')) {
      readDraft();
      render();
    } else if (el.id && el.id.startsWith('f-') && el.id !== 'f-add' && S.view && S.view.type === 'game') {
      S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev));
      drawPreviews(S.view.ev);
    }
  });

  // Счёт сохраняется сам через 0,7 секунды после ввода, таблица пересчитывается сразу
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.dataset.score || el.readOnly) return;
    const t = S.view.t, [ri, mi, side] = el.dataset.score.split(':');
    t.rounds[ri].matches[mi][side === 'a' ? 'sa' : 'sb'] = el.value.trim() === '' ? null : Math.max(0, parseInt(el.value, 10) || 0);
    paintMatch(t, ri, mi);
    repaintTable(t);
    saveScoreSoon(t, ri, mi);
  });

  async function start() {
    if (tg) {
      tg.ready();
      tg.expand();
    }
    if (!API && !window.MockApi) {
      await new Promise((ok, fail) => {
        const s = document.createElement('script');
        s.src = 'mock.js';
        s.onload = ok;
        s.onerror = () => fail(new Error('Нет адреса бэкенда: открой страницу кнопкой бота'));
        document.head.append(s);
      });
    }
    await C.fontReady('fonts/Inter.ttf').catch(() => toast('Шрифт не загрузился, карточки будут другим шрифтом', true));
    Object.assign(S, await api('state'));
    if (!S.me.admin) S.tab = 'tours';
    // ссылка «Открыть турнир» из чата: t.me/бот?startapp=<id турнира>
    const start = (tg && tg.initDataUnsafe && tg.initDataUnsafe.start_param) || new URLSearchParams(location.search).get('tgWebAppStartParam');
    if (start && byId(S.tournaments, start)) {
      S.tab = 'tours';
      ACTIONS.openTour(start);
    } else render();
  }

  start().catch((e) => ($app.innerHTML = `<div class="card">Не загрузилось: ${esc(e.message)}</div>`));
})();
