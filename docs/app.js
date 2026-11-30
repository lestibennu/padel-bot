// Страница бота: игры с опросом и карточками, турниры, игроки.
// Данные хранит Apps Script в Google-таблице (apps_script/Code.gs). Без ?api= страница работает на тестовых данных из mock.js
(() => {
  'use strict';
  const E = window.Engine, C = window.Cards;
  const tg = window.Telegram && Telegram.WebApp && Telegram.WebApp.initData ? Telegram.WebApp : null;
  const API = new URLSearchParams(location.search).get('api') || '';
  const S = { players: [], events: [], votes: [], tournaments: [], chat: '', tab: 'games', view: null, draft: null, swap: null };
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

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  function newDraft() {
    const ev = S.events.filter((e) => e.date >= todayIso()).sort((a, b) => (a.date < b.date ? -1 : 1))[0] || S.events[0];
    return {
      format: 'americano', courts: ev ? ev.courts : 2, scoring: { type: 'total', target: 16 }, double: false,
      start: ev ? ev.time : '09:00', total: ev ? C.LENGTHS[ev.length] || 90 : 90, minutes: 12, roundsPlanned: null,
      players: ev ? going(ev) : [], date: ev ? ev.date : todayIso(), fromEvent: ev ? ev.id : '',
    };
  }

  function draftTour(d) {
    const t = { format: d.format, courts: d.courts, players: d.players.slice(), rounds: [], scoring: d.scoring, double: d.double, start: d.start, minutes: d.minutes };
    t.roundsPlanned = d.roundsPlanned || Math.max(1, Math.floor(d.total / d.minutes));
    if (E.FORMATS[d.format].pairs) t.teams = E.makeTeams(d.players);
    return t;
  }

  function newTourView() {
    const d = S.draft, f = E.FORMATS[d.format], t = draftTour(d), N = d.players.length;
    const used = N >= 4 ? E.courtsUsed(t) : 0;
    let plan = '';
    if (N >= 4 && d.format === 'americano') {
      const k = N - 4 * used, L = k ? N / gcd(N, k) : 1;
      plan = `Раундов: ${t.roundsPlanned}. ` + (L === 1 ? 'Все играют каждый раунд, отдыхающих нет' : `Все сыграют поровну после каждых ${L} ${E.plural(L, 'раунда', 'раундов', 'раундов')}`);
    } else if (N >= 4 && d.format === 'roundrobin') {
      const P = t.teams.length, games = (P * (P - 1)) / 2 * (d.double ? 2 : 1);
      plan = `${P} ${E.plural(P, 'пара', 'пары', 'пар')}, ${games} ${E.plural(games, 'матч', 'матча', 'матчей')}, раундов около ${Math.ceil(games / Math.max(1, used))}`;
    } else if (N >= 4) plan = `Раунды составляются по одному после счёта. Ориентир по времени: ${t.roundsPlanned} ${E.plural(t.roundsPlanned, 'раунд', 'раунда', 'раундов')}`;
    const courtsNote = N >= 4 && used < d.courts ? `<div class="hint">Игроков хватает на ${used} ${E.plural(used, 'корт', 'корта', 'кортов')}</div>` : '';
    const upcoming = S.events.slice().sort((a, b) => (a.date < b.date ? 1 : -1));
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Турниры</button></div>
        <h2 style="margin-top:10px">Новый турнир</h2>
        <label>Состав из игры</label><select id="d-event"><option value="">Выбрать вручную</option>
          ${upcoming.map((e) => `<option value="${esc(e.id)}"${e.id === d.fromEvent ? ' selected' : ''}>${esc(C.title(e))}, ${going(e).length} чел.</option>`).join('')}</select>
        <label>Формат</label><select id="d-format">${Object.entries(E.FORMATS).map(([k, x]) => `<option value="${k}"${k === d.format ? ' selected' : ''}>${x.title}</option>`).join('')}</select>
        <div class="hint" style="margin-top:4px">${esc(f.about)}</div>
        <div class="grid2">
          <div><label>Кортов</label><select id="d-courts">${[1, 2, 3].map((c) => `<option${c === d.courts ? ' selected' : ''}>${c}</option>`).join('')}</select></div>
          <div><label>Счёт матча</label><select id="d-stype">${Object.entries(E.SCORING).map(([k, x]) => `<option value="${k}"${k === d.scoring.type ? ' selected' : ''}>${x.title}</option>`).join('')}</select></div>
          <div><label>N</label><input id="d-target" type="number" inputmode="numeric" min="1" value="${d.scoring.target}"></div>
          <div><label>Начало</label><input id="d-start" type="time" value="${esc(d.start)}"></div>
          <div><label>Всего минут</label><input id="d-total" type="number" inputmode="numeric" min="10" value="${d.total}"></div>
          <div><label>Минут на раунд</label><input id="d-minutes" type="number" inputmode="numeric" min="3" value="${d.minutes}"></div>
        </div>
        ${d.format === 'americano' ? `<label>Раундов (пусто: по времени)</label><input id="d-rounds" type="number" inputmode="numeric" min="1" value="${d.roundsPlanned || ''}">` : ''}
        ${d.format === 'roundrobin' ? `<label class="row"><input type="checkbox" id="d-double"${d.double ? ' checked' : ''}> <span>Двойной круг: каждая пара с каждой дважды</span></label>` : ''}
        ${courtsNote}<div class="hint" style="margin-top:8px">${esc(plan)}</div>
      </div>
      <div class="card"><h3>Игроки: ${N}</h3>
        ${S.players.map((p) => `<label class="item" style="margin:0;color:inherit"><input type="checkbox" data-pl="${esc(p.id)}"${d.players.includes(p.id) ? ' checked' : ''}>${avaHtml(p, 32)}<span class="grow">${esc(p.name)}</span></label>`).join('')}
      </div>
      ${f.pairs && N >= 4 ? `<div class="card"><h3>Пары</h3><div class="hint">Нажми на двух игроков, чтобы поменять их местами${N % 2 ? '. Нечётное число: последние трое играют тройкой по очереди' : ''}</div>
        ${t.teams.map((team, i) => `<div class="item"><div class="num">${i + 1}</div><div class="row wrap grow">${team.map((id) => `<span class="pick tap${S.swap === id ? ' sel' : ''}" data-act="swapPick" data-id="${esc(id)}">${esc(name(id))}</span>`).join('')}</div></div>`).join('')}
        <div class="btns"><button class="btn ghost" data-act="shufflePairs">Перемешать</button></div></div>` : ''}
      <div class="card"><button class="btn" data-act="createTour"${N >= 4 ? '' : ' disabled'}>Составить расписание</button>
        ${N < 4 ? '<div class="hint" style="margin-top:6px">Нужно хотя бы 4 игрока</div>' : ''}</div>`;
  }

  function readDraft() {
    const d = S.draft, v = (id) => document.getElementById(id);
    if (!v('d-format')) return d;
    d.format = v('d-format').value;
    d.courts = Number(v('d-courts').value);
    d.scoring = { type: v('d-stype').value, target: Number(v('d-target').value) || 16 };
    d.start = v('d-start').value;
    d.total = Number(v('d-total').value) || 90;
    d.minutes = Number(v('d-minutes').value) || 12;
    d.roundsPlanned = v('d-rounds') ? Number(v('d-rounds').value) || null : null;
    d.double = v('d-double') ? v('d-double').checked : d.double;
    return d;
  }

  const tourTitle = (t) => `${E.FORMATS[t.format].title}, ${short(t.date)}`;

  function toursView() {
    const list = S.tournaments.slice().sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id > a.id ? 1 : -1));
    return `
      <div class="card"><div class="row"><h2 class="grow">Турниры</h2><button class="btn" data-act="newTour">+ Турнир</button></div></div>
      <div class="card">${list.length ? list.map((t) => {
        const done = t.rounds.filter(E.roundDone).length;
        return `<div class="item tap" data-act="openTour" data-id="${esc(t.id)}"><div class="grow"><div>${esc(tourTitle(t))}</div>
          <div class="hint">${t.players.length} игроков, сыграно раундов: ${done} из ${E.FORMATS[t.format].dynamic ? t.roundsPlanned || t.rounds.length : t.rounds.length}</div></div></div>`;
      }).join('') : '<div class="hint">Турниров пока нет</div>'}</div>`;
  }

  function standingsHtml(t) {
    const pairs = E.FORMATS[t.format].pairs, table = E.standings(t);
    const who = (x) => (pairs ? t.teams[x.id].map(name).join(' + ') : name(x.id));
    const head = pairs ? '<th class="r">Победы</th><th class="r">±</th>' : table.byAverage ? '<th class="r">Очки</th><th class="r">Раунды</th><th class="r">Среднее</th>' : '<th class="r">Очки</th><th class="r">±</th>';
    const cells = (x) => (pairs ? `<td class="r">${x.wins + x.draws / 2}</td><td class="r">${x.diff > 0 ? '+' : ''}${x.diff}</td>`
      : table.byAverage ? `<td class="r">${x.pf}</td><td class="r">${x.played}</td><td class="r">${x.avg.toFixed(1)}</td>` : `<td class="r">${x.pf}</td><td class="r">${x.diff > 0 ? '+' : ''}${x.diff}</td>`);
    return `<table><tr><th>#</th><th>${pairs ? 'Пара' : 'Игрок'}</th>${head}</tr>
      ${table.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(who(x))}</td>${cells(x)}</tr>`).join('')}</table>
      ${table.byAverage ? '<div class="hint" style="margin-top:6px">Раундов сыграно не поровну, места по среднему за раунд</div>' : ''}`;
  }

  function tourView(t) {
    const f = E.FORMATS[t.format], stops = f.dynamic ? [] : E.fairStops(t), block = f.dynamic ? E.nextBlocker(t) : '';
    const val = (x) => (x == null ? '' : x);
    const rounds = t.rounds.map((r, ri) => {
      const time = E.roundTime(t, ri), last = ri === t.rounds.length - 1;
      return `<div class="card"><h3>Раунд ${ri + 1}${time ? ', ' + time : ''}${stops.includes(ri + 1) && ri + 1 < t.rounds.length ? ' <span class="hint">после него можно честно закончить</span>' : ''}</h3>
        ${r.matches.map((m, mi) => {
          const wa = m.sa != null && m.sb != null && Number(m.sa) > Number(m.sb), wb = m.sa != null && m.sb != null && Number(m.sb) > Number(m.sa);
          const label = t.format === 'king' && t.rounds[ri].matches.length > 1 ? (m.court === 1 ? 'верхний корт' : `корт ${m.court}`) : `корт ${m.court}`;
          return `<div class="hint" style="font-size:12px;margin-top:4px">${label}</div><div class="match">
            <div class="${wa ? 'won' : ''}">${m.a.map((id) => esc(name(id))).join('<br>')}</div>
            <input inputmode="numeric" data-score="${ri}:${mi}:a" value="${val(m.sa)}"><div style="text-align:center">:</div>
            <input inputmode="numeric" data-score="${ri}:${mi}:b" value="${val(m.sb)}">
            <div class="b ${wb ? 'won' : ''}">${m.b.map((id) => esc(name(id))).join('<br>')}</div></div>`;
        }).join('')}
        ${r.rest.length ? `<div class="hint" style="margin-top:6px">Отдыхают: ${r.rest.map((id) => esc(name(id))).join(', ')}</div>` : ''}
        ${f.dynamic && last && t.format === 'king' && r.queue && r.queue.length ? `<div class="hint">Очередь: ${r.queue.map((i) => esc(t.teams[i].map(name).join(' + '))).join(', ')}</div>` : ''}
      </div>`;
    }).join('');
    return `
      <div class="card"><div class="row"><button class="btn ghost" data-act="tab" data-id="tours">‹ Турниры</button><div class="grow"></div>
        <button class="btn danger" data-act="deleteTour">Удалить</button></div>
        <h2 style="margin-top:10px">${esc(tourTitle(t))}</h2>
        <div class="hint">${esc(f.about[0].toUpperCase() + f.about.slice(1))}. Матч ${esc(E.SCORING[t.scoring.type].text(t.scoring.target))}</div>
        ${f.pairs ? `<div style="margin-top:8px">${t.teams.map((team, i) => `${i + 1}. ${team.map((id) => esc(name(id))).join(' + ')}`).join('<br>')}</div>` : ''}
        ${!f.dynamic && stops.length ? `<div class="hint" style="margin-top:8px">Все сыграли поровну после раундов: ${stops.join(', ')}</div>` : ''}
        <div class="btns"><button class="btn ghost" data-act="sendSchedule"${S.chat ? '' : ' disabled'}>${f.dynamic ? 'Раунд в чат' : 'Расписание в чат'}</button>
          <button class="btn ghost" data-act="sendResults"${S.chat ? '' : ' disabled'}>Итоги в чат</button></div>
      </div>
      ${rounds}
      ${f.dynamic ? `<div class="card"><button class="btn" data-act="nextRound"${block ? ' disabled' : ''}>Следующий раунд</button>
        ${block ? `<div class="hint" style="margin-top:6px">${esc(block)}</div>` : ''}</div>` : ''}
      <div class="card"><h3>Таблица</h3><div id="standings">${standingsHtml(t)}</div></div>`;
  }

  let saveTimer;
  function saveTourSoon(t) {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => api('saveTournament', { tournament: t }).catch((e) => toast(e.message, true)), 700);
  }

  /* ---------- игроки ---------- */

  function playersView() {
    return `
      <div class="card"><h2>Игроки</h2>
        <div class="hint">Голосующие появляются сами, с именем и фото из Telegram. Имя можно поменять, оно пойдёт в карточки</div>
        <div class="row" style="margin-top:10px"><input id="p-new" class="grow" placeholder="Имя игрока без Telegram"><button class="btn ghost" data-act="addPlayer">Добавить</button></div></div>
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
    tab: (id) => { S.tab = id; S.view = null; render(); },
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
    createTour: () => run(async () => {
      const d = readDraft(), t = draftTour(d);
      Object.assign(t, { id: 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), date: d.date });
      E.generate(t);
      await api('saveTournament', { tournament: t });
      S.tournaments.push(t);
      S.view = { type: 'tour', t };
      render();
    }),
    openTour: (id) => { S.view = { type: 'tour', t: byId(S.tournaments, id) }; render(); },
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
    addPlayer: () => run(async () => {
      const n = document.getElementById('p-new').value.trim();
      if (!n) throw new Error('Впиши имя');
      S.players.push((await api('addPlayer', { name: n })).player);
      render();
    }),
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
      if (!n || n === p.name) return;
      run(async () => Object.assign(p, (await api('savePlayer', { player: { id: p.id, name: n } })).player), 'Имя сохранено');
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
      Object.assign(S.draft, ev ? { players: going(ev), fromEvent: ev.id, courts: ev.courts, start: ev.time, total: C.LENGTHS[ev.length] || 90, date: ev.date } : { fromEvent: '' });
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
    row.firstElementChild.classList.toggle('won', m.sa != null && m.sb != null && m.sa > m.sb);
    row.lastElementChild.classList.toggle('won', m.sa != null && m.sb != null && m.sb > m.sa);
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
