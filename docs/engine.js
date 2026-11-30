// Турнирный движок падела: расписание, следующий раунд, таблица, тексты в чат.
// Без DOM и сети: работает и в странице (window.Engine), и в node (тесты в test/).
(function (root) {
  'use strict';

  const FORMATS = {
    americano: {
      title: 'Американо', pairs: false, dynamic: false, about: 'каждый сам за себя, напарники меняются каждый раунд',
      rules: 'Каждый играет сам за себя. Всё расписание составляется сразу: в каждом раунде новый напарник и новые соперники. Счёт матча получают оба игрока пары: при 10:6 победители получают по 10 очков, проигравшие по 6. Если игроков больше, чем мест на кортах, отдыхают по очереди. Побеждает тот, у кого больше очков',
    },
    mexicano: {
      title: 'Мексиканка', pairs: false, dynamic: true, about: 'каждый сам за себя, после каждого раунда соперников сводят по таблице',
      rules: 'Каждый сам за себя, очки как в американо. Первый раунд случайный, следующий составляется после счёта: четвёрки берутся по местам в таблице, 1-е и 3-е место играют против 2-го и 4-го. Сильные встречаются с сильными, матчи выходят ровнее',
    },
    roundrobin: {
      title: 'Круговой парами', pairs: true, dynamic: false, about: 'пары постоянные, каждая играет с каждой',
      rules: 'Пары постоянные на весь турнир, каждая пара играет с каждой. Места по победам, ничья считается за половину победы, при равенстве смотрим разницу очков. Если игроков нечётное число, трое играют одной командой и выходят по очереди',
    },
    king: {
      title: 'Король корта', pairs: true, dynamic: true, about: 'пары постоянные, победители поднимаются на корт выше, проигравшие спускаются',
      rules: 'Пары постоянные. Следующий раунд составляется после счёта: победители поднимаются на корт выше, проигравшие спускаются. Победитель верхнего корта остаётся, проигравший на нижнем уходит в очередь, если она есть. На одном корте это «победитель остаётся». Ничьих не бывает, нужен победитель',
    },
  };

  const plural = (n, one, few, many) => {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  };

  // sum: счёт в сумме равен N. race: кто первым набрал N; в геймах бывает 7:5, поэтому больше N не ошибка
  const SCORING = {
    total: { title: 'До N розыгрышей в сумме', kind: 'sum', text: (n) => `до ${n} розыгрышей в сумме` },
    first: { title: 'До N очков', kind: 'race', text: (n) => `до ${n} ${plural(n, 'очка', 'очков', 'очков')}` },
    games: { title: 'Ровно N геймов', kind: 'sum', text: (n) => `ровно ${n} ${plural(n, 'гейм', 'гейма', 'геймов')}` },
    bestof: { title: 'До N побед в геймах', kind: 'race', text: (n) => `до ${n} ${plural(n, 'победы', 'побед', 'побед')} в геймах` },
  };

  const filled = (x) => x != null && x !== '';

  // Что не так со счётом. error: матч не идёт в таблицу, пока не исправят. warn: только подсветка
  function scoreIssue(scoring, sa, sb) {
    if (!filled(sa) || !filled(sb)) return null;
    const a = Number(sa), b = Number(sb), n = Number(scoring.target), s = SCORING[scoring.type];
    if (s.kind === 'sum') {
      if (a + b > n) return { level: 'error', text: `В сумме ${a + b}, а матч ${s.text(n)}. В таблицу не попадёт` };
      if (a + b < n) return { level: 'warn', text: `В сумме ${a + b} из ${n}: матч доигран?` };
    } else if (Math.max(a, b) < n) return { level: 'warn', text: `Никто не набрал ${n}: матч доигран?` };
    else if (a === b) return { level: 'warn', text: 'Ничья? В таком матче обычно есть победитель' };
    return null;
  }

  const gcd = (a, b) => (b ? gcd(b, a % b) : a);

  // Отдых при N игроках на C кортах за R раундов. Отдых идёт по кругу, разница между игроками не больше одного раза,
  // поэтому поровну выходит, только когда раундов кратно cycle
  function restPlan(N, C, R) {
    const k = Math.max(0, N - 4 * C), total = k * R, low = Math.floor(total / N);
    const cycle = k ? N / gcd(N, k) : 1;
    return { k, cycle, low, extra: total % N, fair: total % N === 0 };
  }

  // Раундов по умолчанию: целое число кругов отдыха и не меньше 10, а если круг длинный, то один круг
  function defaultRounds(N, C) {
    const { cycle } = restPlan(N, C, 1);
    return cycle >= 7 ? cycle : cycle * Math.ceil(10 / cycle);
  }

  // mulberry32: одинаковый seed даёт одинаковое расписание, это нужно тестам
  function rng(seed) {
    if (seed == null) return Math.random;
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function shuffle(a, rand) {
    a = a.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  const key = (x, y) => (x < y ? x + '|' + y : y + '|' + x);

  // Постоянные пары по порядку списка. Нечётное число: последние трое становятся тройкой и играют по очереди
  function makeTeams(players) {
    const teams = [];
    for (let i = 0; i + 1 < players.length; i += 2) teams.push([players[i], players[i + 1]]);
    if (players.length % 2) {
      if (!teams.length) return [];
      teams[teams.length - 1].push(players[players.length - 1]);
    }
    return teams;
  }

  // Сколько кортов реально занято: на корт нужно 4 игрока или 2 пары
  function courtsUsed(t) {
    return FORMATS[t.format].pairs ? Math.min(t.courts, Math.floor(t.teams.length / 2)) : Math.min(t.courts, Math.floor(t.players.length / 4));
  }

  function validate(t) {
    if (!FORMATS[t.format]) return 'Неизвестный формат';
    if (t.players.length < 4) return 'Нужно хотя бы 4 игрока';
    if (new Set(t.players).size !== t.players.length) return 'Игрок указан дважды';
    if (!(t.courts >= 1)) return 'Нужен хотя бы 1 корт';
    if (t.format === 'americano' && !(t.roundsPlanned >= 1)) return 'Укажи число раундов';
    return '';
  }

  // Кто отдыхает: у кого меньше всего отдыхов, а при равенстве не тот, кто отдыхал в прошлом раунде.
  // Так разница в отдыхах между любыми двумя игроками не больше одного
  function pickRest(units, k, restCount, lastRest, rand) {
    if (k <= 0) return [];
    const last = new Set(lastRest);
    return shuffle(units, rand)
      .sort((x, y) => (restCount[x] || 0) - (restCount[y] || 0) || last.has(x) - last.has(y))
      .slice(0, k);
  }

  // Кто из пары или тройки выходит на матч: в тройке играют двое, кто выходил реже
  function lineup(team, played) {
    const two = team.length === 2 ? team : team.slice().sort((x, y) => (played[x] || 0) - (played[y] || 0)).slice(0, 2);
    two.forEach((p) => (played[p] = (played[p] || 0) + 1));
    return two;
  }

  function playedCounts(t) {
    const played = {};
    for (const r of t.rounds) for (const m of r.matches) for (const p of m.a.concat(m.b)) played[p] = (played[p] || 0) + 1;
    return played;
  }

  function withRest(t, matches, extra) {
    const busy = new Set(matches.flatMap((m) => m.a.concat(m.b)));
    return Object.assign({ matches, rest: t.players.filter((p) => !busy.has(p)) }, extra || {});
  }

  const blank = (m) => Object.assign({ sa: null, sb: null }, m);

  // Американо: отдых по кругу, затем отжиг, чтобы напарники не повторялись, а соперники были разные
  function americano(t, rand) {
    const ids = t.players, N = ids.length, C = courtsUsed(t), k = N - 4 * C;
    const restCount = {}, plan = [];
    let last = [];
    for (let r = 0; r < t.roundsPlanned; r++) {
      const rest = pickRest(ids, k, restCount, last, rand);
      rest.forEach((p) => (restCount[p] = (restCount[p] || 0) + 1));
      last = rest;
      const restSet = new Set(rest);
      plan.push(shuffle(ids.map((p, i) => i).filter((i) => !restSet.has(ids[i])), rand));
    }
    optimize(plan, N, C, rand);
    return plan.map((act) => {
      const matches = [];
      for (let c = 0; c < C; c++) {
        const [a1, a2, b1, b2] = act.slice(4 * c, 4 * c + 4).map((i) => ids[i]);
        matches.push(blank({ court: c + 1, a: [a1, a2], b: [b1, b2] }));
      }
      return withRest(t, matches);
    });
  }

  // Штраф: повтор напарника в 50 раз хуже, чем лишняя встреча с тем же соперником
  function cost(plan, N, C) {
    const part = new Int16Array(N * N), opp = new Int16Array(N * N);
    let s = 0;
    for (const act of plan) {
      for (let c = 0; c < C; c++) {
        const a1 = act[4 * c], a2 = act[4 * c + 1], b1 = act[4 * c + 2], b2 = act[4 * c + 3];
        s += 50 * (2 * part[a1 * N + a2]++ + 1) + 50 * (2 * part[b1 * N + b2]++ + 1);
        part[a2 * N + a1]++;
        part[b2 * N + b1]++;
        for (const x of [a1, a2]) for (const y of [b1, b2]) {
          s += 2 * opp[x * N + y]++ + 1;
          opp[y * N + x]++;
        }
      }
    }
    return s;
  }

  function optimize(plan, N, C, rand) {
    if (!plan.length || C === 0) return;
    let cur = cost(plan, N, C), T = 20;
    const iters = 4000 * plan.length;
    for (let it = 0; it < iters; it++) {
      const r = plan[Math.floor(rand() * plan.length)];
      const x = Math.floor(rand() * r.length), y = Math.floor(rand() * r.length);
      if (x === y) continue;
      [r[x], r[y]] = [r[y], r[x]];
      const next = cost(plan, N, C);
      if (next <= cur || rand() < Math.exp((cur - next) / T)) cur = next;
      else [r[x], r[y]] = [r[y], r[x]];
      T = Math.max(0.05, T * 0.9995);
    }
  }

  // Мексиканка: первый раунд случайный, дальше четвёрки по местам в таблице: 1-е и 3-е место против 2-го и 4-го.
  // Если такие напарники уже играли вместе, берём другую расстановку
  function mexicanoNext(t, rand) {
    const C = courtsUsed(t), k = t.players.length - 4 * C;
    const restCount = {}, partners = {};
    for (const r of t.rounds) {
      r.rest.forEach((p) => (restCount[p] = (restCount[p] || 0) + 1));
      for (const m of r.matches) for (const s of [m.a, m.b]) partners[key(s[0], s[1])] = (partners[key(s[0], s[1])] || 0) + 1;
    }
    const last = t.rounds.length ? t.rounds[t.rounds.length - 1].rest : [];
    const rest = new Set(pickRest(t.players, k, restCount, last, rand));
    let act = t.players.filter((p) => !rest.has(p));
    if (!t.rounds.length) act = shuffle(act, rand);
    else {
      const place = {};
      standings(t).forEach((row, i) => (place[row.id] = i));
      act.sort((x, y) => place[x] - place[y]);
    }
    const matches = [];
    for (let c = 0; c < C; c++) {
      const [p1, p2, p3, p4] = act.slice(4 * c, 4 * c + 4);
      const options = [[[p1, p3], [p2, p4]], [[p1, p4], [p2, p3]], [[p1, p2], [p3, p4]]];
      const rep = (o) => (partners[key(o[0][0], o[0][1])] || 0) + (partners[key(o[1][0], o[1][1])] || 0);
      const best = options.reduce((b, o) => (rep(o) < rep(b) ? o : b));
      matches.push(blank({ court: c + 1, a: best[0], b: best[1] }));
    }
    return withRest(t, matches);
  }

  // Круговой: каждая пара с каждой (метод круга), встречи раскладываем по кортам, пара не играет дважды за раунд
  function roundRobin(t) {
    const P = t.teams.length, C = courtsUsed(t);
    const idx = [...Array(P).keys()];
    if (P % 2) idx.push(-1);
    const n = idx.length, games = [];
    for (let r = 0; r < n - 1; r++) {
      for (let i = 0; i < n / 2; i++) {
        const x = idx[i], y = idx[n - 1 - i];
        if (x >= 0 && y >= 0) games.push(r % 2 ? [y, x] : [x, y]);
      }
      idx.splice(1, 0, idx.pop());
    }
    const left = t.double ? games.concat(games.map(([x, y]) => [y, x])) : games;
    const played = {}, rounds = [];
    while (left.length) {
      const used = new Set(), ms = [];
      for (let i = 0; i < left.length && ms.length < C; ) {
        const [x, y] = left[i];
        if (!used.has(x) && !used.has(y)) {
          used.add(x);
          used.add(y);
          ms.push(left.splice(i, 1)[0]);
        } else i++;
      }
      rounds.push(withRest(t, ms.map(([x, y], c) => blank({ court: c + 1, ta: x, tb: y, a: lineup(t.teams[x], played), b: lineup(t.teams[y], played) }))));
    }
    return rounds;
  }

  // Король корта: победитель верхнего корта остаётся, победители ниже поднимаются на корт выше, проигравшие спускаются.
  // Проигравший на нижнем корте уходит в конец очереди, если она есть. На 1 корте это «победитель остаётся»
  function kingNext(t, rand) {
    const C = courtsUsed(t), P = t.teams.length, played = playedCounts(t);
    let courts = [], queue;
    if (!t.rounds.length) {
      const order = shuffle([...Array(P).keys()], rand);
      for (let c = 0; c < C; c++) courts.push([order[2 * c], order[2 * c + 1]]);
      queue = order.slice(2 * C);
    } else {
      const prev = t.rounds[t.rounds.length - 1];
      queue = prev.queue.slice();
      const W = [], L = [];
      for (const m of prev.matches) {
        const aWon = m.sa > m.sb;
        W.push(aWon ? m.ta : m.tb);
        L.push(aWon ? m.tb : m.ta);
      }
      for (let c = 0; c < C; c++) {
        const top = c === 0 ? W[0] : L[c - 1];
        let other;
        if (c < C - 1) other = W[c + 1];
        else if (queue.length) {
          other = queue.shift();
          queue.push(L[c]);
        } else other = L[c];
        courts.push([top, other]);
      }
    }
    const matches = courts.map(([x, y], c) => blank({ court: c + 1, ta: x, tb: y, a: lineup(t.teams[x], played), b: lineup(t.teams[y], played) }));
    return withRest(t, matches, { queue });
  }

  function roundDone(r) {
    return r.matches.every((m) => filled(m.sa) && filled(m.sb));
  }

  // Кто сколько играет и отдыхает в уже составленных раундах. Игрок тройки, который пропускает матч, тоже отдыхает
  function participation(t) {
    const rows = {};
    t.players.forEach((p) => (rows[p] = { id: p, played: 0, rested: 0 }));
    for (const r of t.rounds) {
      const busy = new Set(r.matches.flatMap((m) => m.a.concat(m.b)));
      t.players.forEach((p) => (busy.has(p) ? rows[p].played++ : rows[p].rested++));
    }
    return t.players.map((p) => rows[p]);
  }

  // Напарники, которые встречаются больше одного раза: [игрок, игрок, сколько раз]
  function partnerRepeats(t) {
    const c = {};
    for (const r of t.rounds) for (const m of r.matches) for (const s of [m.a, m.b]) c[key(s[0], s[1])] = (c[key(s[0], s[1])] || 0) + 1;
    return Object.entries(c).filter(([, n]) => n > 1).map(([k, n]) => k.split('|').concat(n));
  }

  // Почему нельзя сделать следующий раунд, или пусто, если можно
  function nextBlocker(t) {
    if (!FORMATS[t.format].dynamic) return 'Расписание этого формата составлено целиком';
    const last = t.rounds[t.rounds.length - 1];
    if (last && !roundDone(last)) return 'Сначала внеси счёт всех матчей раунда';
    if (t.format === 'king' && last && last.matches.some((m) => Number(m.sa) === Number(m.sb))) return 'В короле корта нужен победитель, ничья не подходит';
    return '';
  }

  function generate(t, seed) {
    const err = validate(t);
    if (err) throw new Error(err);
    const rand = rng(seed);
    if (FORMATS[t.format].pairs && !(t.teams && t.teams.length)) t.teams = makeTeams(t.players);
    if (FORMATS[t.format].pairs && t.teams.length < 2) throw new Error('Нужно хотя бы 2 пары');
    t.rounds = [];
    if (t.format === 'americano') t.rounds = americano(t, rand);
    else if (t.format === 'roundrobin') t.rounds = roundRobin(t);
    else t.rounds.push(t.format === 'mexicano' ? mexicanoNext(t, rand) : kingNext(t, rand));
    return t;
  }

  // Перемешать заново: новый случайный порядок игроков (а значит и пары) и новое расписание, весь счёт сбрасывается
  function reshuffle(t, seed) {
    t.players = shuffle(t.players, rng(seed));
    if (FORMATS[t.format].pairs) t.teams = makeTeams(t.players);
    return generate(t, seed == null ? null : seed + 1);
  }

  function nextRound(t, seed) {
    const err = nextBlocker(t);
    if (err) throw new Error(err);
    t.rounds.push(t.format === 'mexicano' ? mexicanoNext(t, rng(seed)) : kingNext(t, rng(seed)));
    return t;
  }

  // Таблица. Личный зачёт: сумма очков, а если раундов сыграно поровну не у всех, то среднее за раунд.
  // Пары: победы (ничья за половину), потом разница очков
  function standings(t) {
    const pairs = FORMATS[t.format].pairs;
    const rows = {};
    (pairs ? t.teams.map((_, i) => i) : t.players).forEach((id) => (rows[id] = { id, played: 0, wins: 0, draws: 0, losses: 0, pf: 0, pa: 0 }));
    for (const r of t.rounds) {
      for (const m of r.matches) {
        if (!filled(m.sa) || !filled(m.sb)) continue;
        const bad = scoreIssue(t.scoring, m.sa, m.sb);
        if (bad && bad.level === 'error') continue;
        const sa = Number(m.sa), sb = Number(m.sb);
        const sides = pairs ? [[[m.ta], sa, sb], [[m.tb], sb, sa]] : [[m.a, sa, sb], [m.b, sb, sa]];
        for (const [who, f, a] of sides) {
          for (const id of who) {
            const x = rows[id];
            x.played++;
            x.pf += f;
            x.pa += a;
            if (f > a) x.wins++;
            else if (f === a) x.draws++;
            else x.losses++;
          }
        }
      }
    }
    const list = Object.values(rows);
    list.forEach((x) => {
      x.diff = x.pf - x.pa;
      x.avg = x.played ? x.pf / x.played : 0;
    });
    const equal = list.every((x) => x.played === list[0].played);
    const cmp = pairs
      ? (x, y) => y.wins + y.draws / 2 - (x.wins + x.draws / 2) || y.diff - x.diff || y.pf - x.pf
      : equal
      ? (x, y) => y.pf - x.pf || y.diff - x.diff
      : (x, y) => y.avg - x.avg || y.diff - x.diff;
    list.sort(cmp);
    list.byAverage = !pairs && !equal;
    return list;
  }

  // После каких раундов все сыграли поровну: в эти моменты можно честно закончить
  function fairStops(t) {
    const pairs = FORMATS[t.format].pairs, cnt = {}, stops = [];
    const units = pairs ? t.teams.map((_, i) => i) : t.players;
    t.rounds.forEach((r, i) => {
      for (const m of r.matches) {
        if (pairs) [m.ta, m.tb].forEach((x) => (cnt[x] = (cnt[x] || 0) + 1));
        else m.a.concat(m.b).forEach((x) => (cnt[x] = (cnt[x] || 0) + 1));
      }
      if (units.every((u) => cnt[u] === cnt[units[0]])) stops.push(i + 1);
    });
    return stops;
  }

  function roundTime(t, i) {
    if (!t.start || !(t.minutes > 0)) return '';
    const [h, m] = t.start.split(':').map(Number);
    const x = h * 60 + m + i * t.minutes;
    return Math.floor(x / 60) % 24 + ':' + String(x % 60).padStart(2, '0');
  }

  function teamName(t, i, name) {
    return t.teams[i].map(name).join(' + ');
  }

  function scheduleText(t, name, onlyLast) {
    const f = FORMATS[t.format];
    const head = [`${t.name ? t.name + '. ' : ''}${f.title}: ${f.about}`, `Каждый матч ${SCORING[t.scoring.type].text(t.scoring.target)}`];
    if (f.pairs) head.push('', 'Пары:', ...t.teams.map((team, i) => `${i + 1}. ${team.map(name).join(' + ')}`));
    const out = onlyLast ? [] : head;
    t.rounds.forEach((r, i) => {
      if (onlyLast && i !== t.rounds.length - 1) return;
      const time = roundTime(t, i);
      out.push('', `Раунд ${i + 1}${time ? ', ' + time : ''}`);
      for (const m of r.matches) out.push(`Корт ${m.court}: ${m.a.map(name).join(' + ')} vs ${m.b.map(name).join(' + ')}`);
      if (r.rest.length) out.push(`Отдыхают: ${r.rest.map(name).join(', ')}`);
    });
    return out.join('\n').trim();
  }

  function resultsText(t, name, title) {
    const pairs = FORMATS[t.format].pairs, table = standings(t);
    const out = [title || `Итоги: ${FORMATS[t.format].title.toLowerCase()}`, ''];
    table.forEach((x, i) => {
      const who = pairs ? teamName(t, x.id, name) : name(x.id);
      const sign = x.diff > 0 ? '+' : '';
      if (pairs) out.push(`${i + 1}. ${who}: ${x.wins} ${plural(x.wins, 'победа', 'победы', 'побед')}, ${sign}${x.diff}`);
      else if (table.byAverage) out.push(`${i + 1}. ${who}: ${x.avg.toFixed(1).replace('.', ',')} за раунд (${x.pf} за ${x.played})`);
      else out.push(`${i + 1}. ${who}: ${x.pf}`);
    });
    if (table.byAverage) out.push('', 'Раундов сыграно не поровну, поэтому места по среднему за раунд');
    return out.join('\n');
  }

  const Engine = { FORMATS, SCORING, plural, rng, makeTeams, courtsUsed, validate, generate, nextRound, nextBlocker, roundDone, standings, fairStops, roundTime, scheduleText, resultsText, scoreIssue, reshuffle, restPlan, defaultRounds, participation, partnerRepeats };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(this);
