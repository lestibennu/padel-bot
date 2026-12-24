// Тестовый режим: страница без ?api= гоняет настоящий apps_script/Code.gs на подделках Google и Telegram.
// Работает только локально из корня репозитория (python3 -m http.server), на GitHub Pages этих файлов нет.
// ?demo: сразу три турнира. ?as=51: смотреть глазами участника чата с Telegram id 51 (Борис), а не организатора
(function () {
  'use strict';
  const PEOPLE = ['Анна', 'Борис', 'Вера', 'Глеб', 'Дина', 'Егор', 'Жанна', 'Зоя', 'Илья', 'Кира'];
  const q = new URLSearchParams(location.search), ADMIN = { id: '1', admin: true, owner: true };
  const WHO = q.get('as') ? { id: q.get('as'), admin: false, owner: false } : ADMIN;
  let gs, fake;

  const loadScript = (src) => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('Нет ' + src + ': тестовый режим работает только локально'));
    document.head.append(s);
  });

  const ready = (async () => {
    await loadScript('../test/fakes.js?' + Date.now());
    const src = await (await fetch('../apps_script/Code.gs', { cache: 'no-store' })).text();
    fake = window.Fakes.create();
    gs = window.Fakes.load(src, fake.globals);
    Object.assign(fake.props, { BOT_TOKEN: 'test', ADMIN_ID: '1', CHAT_ID: '-1001000', CHAT_TITLE: 'Падел (тест)' });
    gs.setup();
    if (q.has('demo') || q.has('as')) demo();
  })();

  // Турнир организатора, мексиканка Анны (tg 50) и круговой организатора, где право вносить счёт есть у Бориса (tg 51)
  function demo() {
    const E = window.Engine, H = (action, data, who) => gs.handle(Object.assign({ action }, data), who || ADMIN);
    // два чата, как у тестовой группы и основного чата: последний /here делает основным «Падел (тест)»
    fake.tg.updates.push({ update_id: 1, message: { text: '/here', chat: { id: -200, type: 'supergroup', title: 'Тестовая группа' }, from: { id: 1 } } });
    fake.tg.updates.push({ update_id: 2, message: { text: '/here', chat: { id: -1001000, type: 'supergroup', title: 'Падел (тест)' }, from: { id: 1 } } });
    // отдельная тема того же чата для напоминаний перед игрой
    fake.tg.updates.push({ update_id: 3, message: { text: '/remind', chat: { id: -1001000, type: 'supergroup', title: 'Падел (тест)' }, from: { id: 1 }, is_topic_message: true, message_thread_id: 7, reply_to_message: { forum_topic_created: { name: 'Напоминания' } } } });
    gs.sync();
    const day = (n) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
    const ev = H('saveEvent', { event: { date: day(0), time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Не смогу'] } }).event;
    fakeVotes(H('publishPoll', { eventId: ev.id }).event.poll_id);
    // анонс через три дня с вариантами формата: Борис (?as=51) идёт на мексиканку, видна синяя карточка «Иду»
    const ev2 = H('saveEvent', { event: { date: day(-3), time: '19:00', length: '2 часа', courts: 2, third: true, options: ['Иду. Американо', 'Иду. Мексиканка', 'Иду. Фиксированные пары', 'Не иду'], on_card: [0, 1, 2] } }).event;
    fakeVotes(H('publishPoll', { eventId: ev2.id }).event.poll_id, [[0], [1], [0, 1], [3], [0], [2], [1], [0], [3], [0, 2]]);
    // прошедшие, в свёрнутом блоке «Прошедшие»: неделю назад Анна (tg 50) ходила, три дня назад нет
    [[7, [[0], [0], [1], [0], [0], [0], [0], [0], [1], [0]]], [3, [[1], [0], [0], [0], [1], [0], [0], [0], [0], [0]]]].forEach(([n, picks]) => {
      const e = H('saveEvent', { event: { date: day(n), time: '09:30', length: '1,5 часа', courts: 2, options: ['Иду', 'Не смогу'] } }).event;
      fakeVotes(H('publishPoll', { eventId: e.id }).event.poll_id, picks);
    });
    gs.sync();
    // Анна и Борис уже открывали «Падел»: в «Игроках» у них метка «в боте». Вход в демо идёт мимо whoIs, поэтому прямо в лист
    const pl = fake.sheets.players.data, seen = pl[0].indexOf('seen');
    pl.filter((r) => r[2] === '50' || r[2] === '51').forEach((r) => (r[seen] = day(1)));
    const ids = H('state').players.map((p) => p.id).slice(0, 8), rand = E.rng(3);
    const score = (r, n) => r.matches.forEach((m) => { m.sa = Math.floor(rand() * (n + 1)); m.sb = n - m.sa; });
    const make = (id, name, date, format, who, rounds, extra) => {
      const t = Object.assign({ id, name, date, format, courts: 2, players: ids.slice(), rounds: [], scoring: { type: 'total', target: 16 }, double: false }, extra);
      if (E.FORMATS[format].pairs) t.teams = E.makeTeams(t.players);
      E.generate(t, 7);
      t.rounds.slice(0, rounds).forEach((r) => score(r, t.scoring.target));
      return H('saveTournament', { tournament: t }, who);
    };
    make('tA', 'Кубок ноября', day(14), 'americano', ADMIN, 7, { roundsPlanned: 7 });
    make('tB', '', day(7), 'mexicano', { id: '50', admin: false }, 1);
    make('tC', 'Пары, вторник', day(0), 'roundrobin', ADMIN, 2, { editors: ['51'], event: ev.id, scoring: { type: 'games', target: 6, deuce: 'star' } });
    // start и minutes как в турнирах первой версии страницы
    make('tD', 'Октябрьский', day(40), 'americano', ADMIN, 7, { roundsPlanned: 7, start: '09:30', minutes: 11 });
    // ещё шесть прошедших: в «Местах по турнирам» столбцов больше, чем влезает, таблица листается вбок
    [17, 21, 24, 28, 31, 35].forEach((n, i) => make('tP' + i, '', day(n), i % 2 ? 'mexicano' : 'americano', ADMIN, 7, { roundsPlanned: 7 }));
    // «+ Игра»: три постоянные пары на одном корте, шесть матчей по 6 геймов
    const g = { id: 'tE', name: 'Вечерняя игра', date: day(3), format: 'game', mode: 'fixed', courts: 1, players: ids.slice(0, 6), pairs: [ids.slice(0, 2), ids.slice(2, 4), ids.slice(4, 6)], scoring: { type: 'games', target: 6 }, double: false, rounds: [] };
    E.generate(g);
    for (let i = 0; i < 5; i++) E.nextRound(g);
    g.rounds.forEach((r) => score(r, 6));
    H('saveTournament', { tournament: g });
    // «Деньги»: депозит в клубе с сегодня, один закинул заранее, один отдал на корте
    H('savePay', { pay: { kind: 'club', date: day(0), amount: 50000, note: 'Депозит в клуб' } });
    H('savePay', { pay: { kind: 'pay', player_id: ids[1], date: day(0), amount: 5000, note: 'перевод на карту' } });
    H('savePay', { pay: { kind: 'pay', player_id: ids[2], date: day(0), amount: 300, event_id: ev.id } });
  }

  // После публикации опроса «голосуют» десять выдуманных людей: один передумывает, один выбирает два варианта
  function fakeVotes(pollId, picks) {
    let id = 1000 + fake.tg.updates.length;
    PEOPLE.forEach((first, i) => fake.tg.updates.push({ update_id: id++, poll_answer: { poll_id: pollId, user: { id: 50 + i, first_name: first }, option_ids: picks ? picks[i] : i === 2 ? [1] : i === 3 ? [0, 1] : [0] } }));
    if (!picks) fake.tg.updates.push({ update_id: id++, poll_answer: { poll_id: pollId, user: { id: 50, first_name: PEOPLE[0] }, option_ids: [] } });
  }

  window.MockApi = async (action, data) => {
    await ready;
    const out = JSON.parse(JSON.stringify(gs.handle(Object.assign({ action }, data), WHO)));
    if (action === 'publishPoll') fakeVotes(out.event.poll_id);
    const last = fake.tg.calls[fake.tg.calls.length - 1];
    if (last && /^send|^edit/.test(last.method)) console.log('[тест] в Telegram ушло:', last.method, last.payload);
    return out;
  };
})();
