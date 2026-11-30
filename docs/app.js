// Страница бота: игры с опросом и карточками, турниры, игроки.
// Данные хранит Apps Script в Google-таблице (apps_script/Code.gs). Без ?api= страница работает на тестовых данных из mock.js
(() => {
  'use strict';
  const E = window.Engine, C = window.Cards;
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const API = new URLSearchParams(location.search).get('api') || '';
  const S = { players: [], events: [], votes: [], tournaments: [], chat: '', sheet: '', tab: 'games', view: null, draft: null, swap: null, editId: null };
  const $app = document.getElementById('app');

  /* ---------- связь с бэкендом ---------- */

  async function api(action, data) {
    if (!API) return window.MockApi(action, JSON.parse(JSON.stringify(data || {})));
    const r = await fetch(API, { method: 'POST', body: JSON.stringify(Object.assign({ action, initData: tg ? tg.initData : '' }, data)) });
    const j = await r.json();
    if (j.error) throw new Error(j.error);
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
      <div class="card"><div class="row"><div class="grow"><h2>Игры</h2>
        <div class="hint">${S.chat ? 'Чат: ' + esc(S.chat) : 'Чат не привязан: добавь бота в чат падела и напиши там /here'}</div></div>
        <button class="btn" data-act="newGame">+ Игра</button></div></div>
      <div class="card">${list.length ? list.map((ev) => {
        const n = going(ev).length, [need, hi] = C.capacity(ev), [flag] = C.status(n, need, hi);
        return `<div class="item tap" data-act="openGame" data-id="${esc(ev.id)}">
          <div class="ava" style="background:${C.eventColor(ev)};width:14px;height:14px"></div>
          <div class="grow"><div>${esc(C.title(ev))}</div><div class="hint">${n} записано, ${esc(flag.toLowerCase())}${ev.poll_id ? '' : ', опрос не опубликован'}</div></div></div>`;
      }).join('') : '<div class="hint">Игр пока нет</div>'}</div>`;
  }

  function gameView(ev) {
    const ids = going(ev), [need, hi] = C.capacity(ev), n = ids.length;
    const others = S.players.filter((p) => !ids.includes(p.id));
    const opts = (ev.options || []).join('\n');
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="games">‹ Игры</button><div class="grow"></div>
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
      name: '', format: 'americano', courts: ev ? ev.courts : 2, scoring: { type: 'total', target: 16 }, double: false, roundsPlanned: null,
      players: ev ? going(ev) : [], date: ev ? ev.date : todayIso(), fromEvent: ev ? ev.id : '',
    };
  }

  function draftTour(d) {
    const t = { name: (d.name || '').trim(), format: d.format, courts: d.courts, players: d.players.slice(), rounds: [], scoring: d.scoring, double: d.double, date: d.date };
    if (E.FORMATS[d.format].pairs) t.teams = E.makeTeams(d.players);
    if (d.format === 'americano') t.roundsPlanned = d.roundsPlanned || E.defaultRounds(t.players.length, E.courtsUsed(t));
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
      if (t.format === 'roundrobin') {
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

  function newTourView() {
    const d = S.draft, f = E.FORMATS[d.format], t = draftTour(d), N = d.players.length;
    const upcoming = S.events.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Турниры</button></div>
        <h2 style="margin-top:10px">Новый турнир</h2>
        <label>Название, по желанию</label><input id="d-name" value="${esc(d.name)}" placeholder="${esc(f.title + ', ' + short(d.date))}">
        <label>Состав из игры</label><select id="d-event"><option value="">Выбрать вручную</option>
          ${upcoming.map((e) => `<option value="${esc(e.id)}"${e.id === d.fromEvent ? ' selected' : ''}>${esc(C.title(e))}, ${going(e).length} чел.</option>`).join('')}</select>
        <label>Формат</label><select id="d-format">${Object.entries(E.FORMATS).map(([k, x]) => `<option value="${k}"${k === d.format ? ' selected' : ''}>${x.title}</option>`).join('')}</select>
        <div class="hint" style="margin-top:4px">${esc(f.about[0].toUpperCase() + f.about.slice(1))}</div>
        ${rulesHtml(d.format)}
        <div class="grid2">
          <div><label>Кортов</label><select id="d-courts">${[1, 2, 3].map((c) => `<option${c === d.courts ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
          <div><label>Счёт матча</label><select id="d-stype">${Object.entries(E.SCORING).map(([k, x]) => `<option value="${k}"${k === d.scoring.type ? ' selected' : ''}>${x.title}</option>`).join('')}</select></div>
          <div><label>N</label><input id="d-target" type="number" inputmode="numeric" min="1" value="${d.scoring.target}"></div>
          ${d.format === 'americano' ? `<div><label>Раундов</label><input id="d-rounds" type="number" inputmode="numeric" min="1" value="${t.roundsPlanned}"></div>` : ''}
        </div>
        ${d.format === 'roundrobin' ? `<label class="row"><input type="checkbox" id="d-double"${d.double ? ' checked' : ''}> <span>Двойной круг: каждая пара с каждой дважды</span></label>` : ''}
      </div>
      <div class="card"><h3>Игроки: ${N} из ${S.players.length}</h3>
        ${S.players.map((p) => `<div class="pickline">${S.editId === p.id
          ? `<input data-rename="${esc(p.id)}" value="${esc(p.name)}" class="grow" enterkeyhint="done">`
          : `<label class="pickrow"><input type="checkbox" data-pl="${esc(p.id)}"${d.players.includes(p.id) ? ' checked' : ''}>${avaHtml(p, 36)}<span class="grow">${esc(p.name)}</span></label>
             <button class="icon" data-act="editName" data-id="${esc(p.id)}" aria-label="Переименовать">✎</button>`}</div>`).join('') || '<div class="hint">Игроков пока нет, добавь ниже</div>'}
        <div class="row" style="margin-top:10px"><input id="d-new" class="grow" placeholder="Новые игроки через запятую"><button class="btn ghost" data-act="addPlayers" data-id="draft">Добавить</button></div>
      </div>
      ${f.pairs && N >= 4 ? `<div class="card"><h3>Пары</h3><div class="hint">Нажми на двух игроков, чтобы поменять их местами</div>
        ${t.teams.map((team, i) => `<div class="item"><div class="num">${i + 1}</div><div class="row wrap grow">${team.map((id) => `<span class="pick tap${S.swap === id ? ' sel' : ''}" data-act="swapPick" data-id="${esc(id)}">${esc(name(id))}</span>`).join('')}</div></div>`).join('')}
        <div class="btns"><button class="btn ghost" data-act="shufflePairs">Перемешать</button></div></div>` : ''}
      <div class="card"><h3>Как пройдёт турнир</h3>${planHtml(t)}
        <div class="btns"><button class="btn wide" data-act="createTour"${N >= 4 ? '' : ' disabled'}>Составить расписание</button></div></div>`;
  }

  function readDraft() {
    const d = S.draft, v = (id) => document.getElementById(id);
    if (!v('d-format')) return d;
    d.name = v('d-name').value;
    d.format = v('d-format').value;
    d.courts = Number(v('d-courts').value);
    d.scoring = { type: v('d-stype').value, target: Number(v('d-target').value) || 16 };
    if (v('d-rounds')) d.roundsPlanned = Number(v('d-rounds').value) || null;
    d.double = v('d-double') ? v('d-double').checked : d.double;
    return d;
  }

  const tourTitle = (t) => t.name || `${E.FORMATS[t.format].title}, ${short(t.date)}`;

  const sheetBtn = () => (S.sheet ? '<button class="btn ghost" data-act="openSheet">Таблица с данными ↗</button>' : '');

  function toursView() {
    const list = S.tournaments.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id > a.id ? 1 : -1));
    return `
      <div class="card"><div class="row"><h2 class="grow">Турниры</h2><button class="btn" data-act="newTour">+ Турнир</button></div>
        ${S.sheet ? `<div class="btns">${sheetBtn()}</div>` : ''}</div>
      <div class="card">${list.length ? list.map((t) => {
        const done = t.rounds.filter(E.roundDone).length;
        return `<div class="item tap" data-act="openTour" data-id="${esc(t.id)}"><div class="grow"><div>${esc(tourTitle(t))}</div>
          <div class="hint">${E.FORMATS[t.format].title}, ${t.players.length} игроков, сыграно раундов: ${done} из ${t.rounds.length}</div></div><div class="hint">›</div></div>`;
      }).join('') : '<div class="hint">Турниров пока нет</div>'}</div>`;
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

  function standingsHtml(t) {
    const pairs = E.FORMATS[t.format].pairs, table = E.standings(t);
    const who = (x) => (pairs ? esc(t.teams[x.id].map(name).join(' + ')) : `<div class="who">${avaHtml(player(x.id), 22)}<span>${esc(name(x.id))}</span></div>`);
    const sign = (n) => (n > 0 ? '+' : '') + n;
    const head = pairs ? '<th class="r">Побед</th><th class="r">В-Н-П</th><th class="r">±</th>'
      : table.byAverage ? '<th class="r">Сред.</th><th class="r">Очки</th><th class="r">В-Н-П</th>' : '<th class="r">Очки</th><th class="r">В-Н-П</th><th class="r">±</th>';
    const cells = (x) => (pairs ? `<td class="r"><b>${x.wins + x.draws / 2}</b></td><td class="r">${wdl(x)}</td><td class="r">${sign(x.diff)}</td>`
      : table.byAverage ? `<td class="r"><b>${x.avg.toFixed(1)}</b></td><td class="r">${x.pf}</td><td class="r">${wdl(x)}</td>`
      : `<td class="r"><b>${x.pf}</b></td><td class="r">${wdl(x)}</td><td class="r">${sign(x.diff)}</td>`);
    return `<table><tr><th>#</th><th>${pairs ? 'Пара' : 'Игрок'}</th>${head}</tr>
      ${table.map((x, i) => `<tr><td>${i + 1}</td><td>${who(x)}</td>${cells(x)}</tr>`).join('')}</table>
      <div class="hint" style="margin-top:6px">В-Н-П: победы, ничьи, поражения${table.byAverage ? '. Раундов сыграно не поровну, поэтому места по среднему за раунд' : ''}</div>`;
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

  function matchHtml(t, m, ri, mi) {
    const bad = E.scoreIssue(t.scoring, m.sa, m.sb), val = (x) => (x == null ? '' : x);
    const people = (ids) => ids.map((id) => `<div class="who">${avaHtml(player(id), 22)}<span>${esc(name(id))}</span></div>`).join('');
    const inp = (side, v) => `<input inputmode="numeric" maxlength="2" data-score="${ri}:${mi}:${side}" value="${val(v)}"${bad && bad.level === 'error' ? ' class="bad"' : ''}>`;
    const label = t.format === 'king' && t.rounds[ri].matches.length > 1 ? (m.court === 1 ? 'верхний корт' : `корт ${m.court}`) : `корт ${m.court}`;
    return `<div class="court">${label}</div><div class="match">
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

  let lastSaved = '';
  function tourView(t) {
    const f = E.FORMATS[t.format], stops = f.dynamic ? [] : E.fairStops(t), block = f.dynamic ? E.nextBlocker(t) : '';
    const rounds = t.rounds.map((r, ri) => {
      const time = E.roundTime(t, ri), last = ri === t.rounds.length - 1;
      return `<div class="card"><h3>Раунд ${ri + 1}${time ? ', ' + time : ''}</h3>
        ${r.matches.map((m, mi) => matchHtml(t, m, ri, mi)).join('')}
        ${r.rest.length ? `<div class="rest"><span class="hint">Отдыхают:</span>${r.rest.map((id) => `<span class="who">${avaHtml(player(id), 22)}<span>${esc(name(id))}</span></span>`).join('')}</div>` : ''}
        ${f.dynamic && last && t.format === 'king' && r.queue && r.queue.length ? `<div class="hint">Очередь: ${r.queue.map((i) => esc(t.teams[i].map(name).join(' + '))).join(', ')}</div>` : ''}
        ${stops.includes(ri + 1) && !last ? '<div class="stop">После этого раунда все сыграли поровну, здесь можно честно закончить</div>' : ''}
      </div>`;
    }).join('');
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Турниры</button><div class="grow"></div>
        <button class="btn danger" data-act="deleteTour">Удалить</button></div>
        <h2 style="margin-top:10px">${esc(tourTitle(t))}</h2>
        <div class="hint">${t.name ? esc(f.title) + ', ' : ''}${esc(f.about)}. Матч ${esc(E.SCORING[t.scoring.type].text(t.scoring.target))}</div>
        ${f.pairs ? `<div style="margin-top:8px">${t.teams.map((team, i) => `${i + 1}. ${team.map((id) => esc(name(id))).join(' + ')}`).join('<br>')}</div>` : ''}
        ${rulesHtml(t.format)}
        ${fairnessHtml(t)}
        <div id="saved" class="saved ok">${lastSaved ? 'Сохранено в ' + lastSaved : 'Всё сохранено в таблице'}</div>
        <div class="btns"><button class="btn ghost" data-act="sendSchedule"${S.chat ? '' : ' disabled'}>${f.dynamic ? 'Раунд в чат' : 'Расписание в чат'}</button>
          <button class="btn ghost" data-act="sendResults"${S.chat ? '' : ' disabled'}>Итоги в чат</button>${sheetBtn()}
          ${S.reshuffle ? '' : '<button class="btn ghost" data-act="askReshuffle">Перемешать заново</button>'}</div>
        ${S.reshuffle ? reshuffleHtml(t) : ''}
      </div>
      ${rounds}
      ${f.dynamic ? `<div class="card"><button class="btn wide" data-act="nextRound"${block ? ' disabled' : ''}>Следующий раунд</button>
        ${block ? `<div class="hint" style="margin-top:6px">${esc(block)}</div>` : ''}</div>` : ''}
      <div class="card"><h3>Таблица</h3><div id="standings">${standingsHtml(t)}</div></div>`;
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

  let saveTimer;
  function saveTourSoon(t) {
    clearTimeout(saveTimer);
    setSaved('wait', 'Сохраняю…');
    guardClose(true);
    saveTimer = setTimeout(() => api('saveTournament', { tournament: t })
      .then(() => {
        lastSaved = new Date().toTimeString().slice(0, 5);
        setSaved('ok', 'Сохранено в ' + lastSaved);
        guardClose(false);
      })
      .catch((e) => {
        setSaved('err', 'Не сохранилось: ' + e.message + '. Счёт на экране остался, сохраню при следующем вводе');
        toast('Счёт не сохранился, проверь связь', true);
      }), 700);
  }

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
    else html = S.tab === 'tours' ? toursView() : S.tab === 'players' ? playersView() : gamesView();
    $app.innerHTML = (API ? '' : '<div class="card hint">Тестовый режим: данные выдуманные, в Telegram ничего не уходит</div>') + html;
    decorate();
    if (v && v.type === 'game') drawPreviews(v.ev).catch((e) => toast(e.message, true));
  }

  function decorate() {
    document.querySelectorAll('header button').forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
    if (S.view && S.view.type === 'tour') {
      const b = document.querySelector('[data-act=nextRound]');
      if (b) b.disabled = !!E.nextBlocker(S.view.t);
    }
  }

  const ACTIONS = {
    tab: (id) => { S.tab = id; S.view = null; S.reshuffle = false; render(); },
    openGame: (id) => {
      S.view = { type: 'game', id, ev: byId(S.events, id) };
      render();
      ACTIONS.refresh(true);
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
      if (!(await ask('Удалить игру? Опрос в чате останется'))) return;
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
      await api('saveTournament', { tournament: t });
      S.tournaments.push(t);
      S.view = { type: 'tour', t };
      render();
    }),
    openTour: (id) => { S.reshuffle = false; S.view = { type: 'tour', t: byId(S.tournaments, id) }; render(); },
    askReshuffle: () => { S.reshuffle = true; render(); },
    cancelReshuffle: () => { S.reshuffle = false; render(); },
    deleteTour: async () => {
      if (!(await ask('Удалить турнир со всеми результатами?'))) return;
      run(async () => {
        await api('deleteTournament', { id: S.view.t.id });
        S.tournaments = S.tournaments.filter((t) => t.id !== S.view.t.id);
        ACTIONS.tab('tours');
      });
    },
    nextRound: () => run(async () => {
      E.nextRound(S.view.t);
      await api('saveTournament', { tournament: S.view.t });
      render();
      window.scrollTo(0, document.body.scrollHeight);
    }),
    sendSchedule: () => run(() => api('sendText', { text: E.scheduleText(S.view.t, name, E.FORMATS[S.view.t.format].dynamic) }), 'Отправлено'),
    sendResults: () => run(() => api('sendText', { text: E.resultsText(S.view.t, name, `Итоги: ${tourTitle(S.view.t).toLowerCase()}`) }), 'Отправлено'),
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

  async function sendCards(edit) {
    await run(async () => {
      const ev = await saveGame(S.view.ev);
      if (!edit && ev.card_msgs && ev.card_msgs.length && !(await ask('Карточки уже отправлялись. Отправить ещё раз новым сообщением?'))) return;
      const images = await cardImages(ev);
      const { event } = await api('sendCards', { eventId: ev.id, images, caption: ev.caption, edit });
      Object.assign(ev, event);
      render();
    }, edit ? 'Карточки в чате обновлены' : 'Карточки в чате');
  }

  const HOLD = {
    reshuffle: () => run(async () => {
      const t = S.view.t;
      E.reshuffle(t);
      S.reshuffle = false;
      await api('saveTournament', { tournament: t });
      lastSaved = new Date().toTimeString().slice(0, 5);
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
    } else if (el.id && el.id.startsWith('d-')) {
      readDraft();
      render();
    } else if (el.id && el.id.startsWith('f-') && el.id !== 'f-add' && S.view && S.view.type === 'game') {
      S.view.ev = Object.assign(S.view.ev, readGame(S.view.ev));
      drawPreviews(S.view.ev);
    }
  });

  // Счёт сохраняется сам через секунду после ввода, таблица пересчитывается сразу
  document.addEventListener('input', (e) => {
    const el = e.target;
    if (!el.dataset.score) return;
    const t = S.view.t, [ri, mi, side] = el.dataset.score.split(':');
    const v = el.value.trim() === '' ? null : Math.max(0, parseInt(el.value, 10) || 0);
    const m = t.rounds[ri].matches[mi], row = el.closest('.match');
    m[side === 'a' ? 'sa' : 'sb'] = v;
    const bad = E.scoreIssue(t.scoring, m.sa, m.sb), msg = document.getElementById(`msg-${ri}-${mi}`);
    row.firstElementChild.className = 'side ' + sideClass(t, m, 'a');
    row.lastElementChild.className = 'side b ' + sideClass(t, m, 'b');
    row.querySelectorAll('input').forEach((x) => x.classList.toggle('bad', !!bad && bad.level === 'error'));
    msg.className = 'msg ' + (bad ? bad.level : '');
    msg.textContent = bad ? bad.text : '';
    document.getElementById('standings').innerHTML = standingsHtml(t);
    decorate();
    saveTourSoon(t);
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
    render();
  }

  start().catch((e) => ($app.innerHTML = `<div class="card">Не загрузилось: ${esc(e.message)}</div>`));
})();
