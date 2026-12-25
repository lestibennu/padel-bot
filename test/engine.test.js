// node --test test/  Проверки турнирного движка на всех составах, которые встречаются в жизни
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../docs/engine.js');

const ids = (n) => Array.from({ length: n }, (_, i) => 'p' + (i + 1));
const tour = (format, n, courts, extra) =>
  Object.assign({ format, players: ids(n), courts, roundsPlanned: 0, scoring: { type: 'total', target: 16 }, rounds: [] }, extra);

function partnerCounts(t) {
  const c = {};
  for (const r of t.rounds) for (const m of r.matches) for (const s of [m.a, m.b]) {
    const k = s.slice().sort().join('|');
    c[k] = (c[k] || 0) + 1;
  }
  return c;
}

function checkRests(t) {
  const rests = {}, n = t.players.length;
  t.rounds.forEach((r, i) => {
    const playing = r.matches.flatMap((m) => m.a.concat(m.b));
    assert.equal(new Set(playing).size, playing.length, `матч ${i + 1}: игрок дважды`);
    assert.equal(playing.length + r.rest.length, n, `матч ${i + 1}: потерялся игрок`);
    r.rest.forEach((p) => (rests[p] = (rests[p] || 0) + 1));
    const v = t.players.map((p) => rests[p] || 0);
    assert.ok(Math.max(...v) - Math.min(...v) <= 1, `матч ${i + 1}: отдых неравный ${v}`);
  });
  return rests;
}

const fill = (t, rand) => t.rounds[t.rounds.length - 1].matches.forEach((m) => {
  m.sa = Math.floor(rand() * 17);
  m.sb = 16 - m.sa;
  if (t.format === 'king' && m.sa === m.sb) m.sa++;
});

test('американо 10 на 2 корта, 10 матчей: напарники без повторов, отдых поровну', () => {
  const t = E.generate(tour('americano', 10, 2, { roundsPlanned: 10 }), 1);
  assert.equal(t.rounds.length, 10);
  assert.ok(Object.values(partnerCounts(t)).every((v) => v === 1), 'напарник повторился');
  const rests = checkRests(t);
  assert.ok(t.players.every((p) => rests[p] === 2));
  assert.deepEqual(E.fairStops(t), [5, 10]);
  for (let i = 1; i < 10; i++) {
    const both = t.rounds[i].rest.filter((p) => t.rounds[i - 1].rest.includes(p));
    assert.equal(both.length, 0, `кто-то отдыхает два матча подряд: ${i}`);
  }
});

for (const [n, courts, rounds, used] of [[4, 1, 3, 1], [5, 1, 5, 1], [6, 1, 6, 1], [7, 2, 7, 1], [8, 2, 7, 2], [9, 2, 9, 2], [11, 2, 11, 2], [12, 3, 11, 3], [13, 2, 13, 3 - 1]]) {
  test(`американо ${n} игроков, ${courts} корт(а), ${rounds} матчей`, () => {
    const t = E.generate(tour('americano', n, courts, { roundsPlanned: rounds }), 7);
    assert.equal(E.courtsUsed(t), used);
    assert.ok(t.rounds.every((r) => r.matches.length === used));
    checkRests(t);
    const rep = Object.values(partnerCounts(t)).filter((v) => v > 1).length;
    assert.equal(rep, 0, `повторы напарников: ${rep}`);
    assert.ok(E.fairStops(t).includes(rounds), 'в конце все сыграли поровну');
  });
}

// 01.12: 9 игроков, 9 матчей, а пять пар так ни разу и не сыграли друг против друга
test('американо по идеальной таблице: с каждым в паре 1 раз, против каждого 2 раза', () => {
  for (const n of [5, 8, 9, 12, 13]) for (const seed of [1, 2, 3]) {
    const courts = n >> 2, L = E.whist(n, courts).length;
    assert.equal(L, n % 4 ? n : n - 1);
    const t = E.generate(tour('americano', n, courts, { roundsPlanned: L }), seed), opp = {};
    t.rounds.forEach((r) => r.matches.forEach((m) => m.a.forEach((x) => m.b.forEach((y) => {
      const k = [x, y].sort().join('|');
      opp[k] = (opp[k] || 0) + 1;
    }))));
    const pairs = n * (n - 1) / 2, part = partnerCounts(t);
    assert.equal(Object.keys(part).length, pairs, `${n}: не все побывали напарниками`);
    assert.ok(Object.values(part).every((v) => v === 1), `${n}: напарник повторился`);
    assert.equal(Object.keys(opp).length, pairs, `${n}: кто-то ни разу не играл против кого-то`);
    assert.ok(Object.values(opp).every((v) => v === 2), `${n}: против кого-то не 2 раза`);
    const rests = checkRests(t);
    assert.ok(t.players.every((p) => (rests[p] || 0) === n % 4), `${n}: отдых не по разу`);
  }
  // сверх таблицы: 8 игроков, 10 матчей. Первые 7 по таблице, отдыха нет, повторы напарников только в последних 3
  const t = E.generate(tour('americano', 8, 2, { roundsPlanned: 10 }), 5);
  const first = Object.assign({}, t, { rounds: t.rounds.slice(0, 7) });
  assert.ok(Object.values(partnerCounts(first)).every((v) => v === 1));
  assert.equal(t.rounds.length, 10);
  checkRests(t);
  // корт один, а игроков 8: таблицы нет, работает обычный подбор
  assert.equal(E.whist(8, 1).length, 0);
});

test('мексиканка 10 на 2 корта: четвёрки по местам, отдых поровну', () => {
  const rand = E.rng(3);
  const t = E.generate(tour('mexicano', 10, 2), 3);
  assert.throws(() => E.nextRound(t, 4), /Сначала внеси счёт/);
  for (let i = 0; i < 9; i++) {
    fill(t, rand);
    E.nextRound(t, 10 + i);
    const table = E.standings(t).map((x) => x.id);
    const r = t.rounds[t.rounds.length - 1];
    const top = r.matches[0].a.concat(r.matches[0].b);
    const rankedActive = table.filter((p) => !r.rest.includes(p));
    assert.deepEqual(top.slice().sort(), rankedActive.slice(0, 4).sort(), 'на первом корте лучшие четверо');
  }
  checkRests(t);
  assert.ok(E.fairStops(t).includes(10));
});

test('круговой 5 пар на 2 корта: каждая с каждой, отдых по разу', () => {
  const t = E.generate(tour('roundrobin', 10, 2), 1);
  assert.equal(t.rounds.length, 5);
  const meet = {};
  for (const r of t.rounds) for (const m of r.matches) meet[[m.ta, m.tb].sort().join()] = (meet[[m.ta, m.tb].sort().join()] || 0) + 1;
  assert.equal(Object.keys(meet).length, 10);
  assert.ok(Object.values(meet).every((v) => v === 1));
  assert.ok(t.players.every((p) => t.rounds.filter((r) => r.rest.includes(p)).length === 1));
  const d = E.generate(tour('roundrobin', 10, 2, { double: true }), 1);
  assert.equal(d.rounds.length, 10);
  assert.deepEqual(E.fairStops(d), [5, 10]);
});

test('круговой 6 пар на 2 корта: все 15 встреч, пара не играет дважды за матч', () => {
  const t = E.generate(tour('roundrobin', 12, 2), 1);
  const all = t.rounds.flatMap((r) => r.matches);
  assert.equal(all.length, 15);
  for (const r of t.rounds) {
    const teams = r.matches.flatMap((m) => [m.ta, m.tb]);
    assert.equal(new Set(teams).size, teams.length);
    assert.ok(r.matches.length <= 2);
  }
});

test('круговой 7 игроков: одна тройка, внутри неё выходят по очереди', () => {
  const t = E.generate(tour('roundrobin', 7, 1, { double: true }), 1);
  assert.deepEqual(t.teams.map((x) => x.length), [2, 2, 3]);
  const trio = t.teams[2], played = {};
  for (const r of t.rounds) for (const m of r.matches) m.a.concat(m.b).forEach((p) => (played[p] = (played[p] || 0) + 1));
  const v = trio.map((p) => played[p]);
  assert.ok(Math.max(...v) - Math.min(...v) <= 1, `тройка играет неравно: ${v}`);
  assert.ok(t.rounds.every((r) => r.matches.every((m) => m.a.length === 2 && m.b.length === 2)));
});

test('король корта: 1 корт и 3 пары, победитель остаётся', () => {
  const t = E.generate(tour('king', 6, 1), 2);
  const m = t.rounds[0].matches[0];
  const waiting = t.rounds[0].queue[0];
  m.sa = 9; m.sb = 5;
  E.nextRound(t, 3);
  const n = t.rounds[1].matches[0];
  assert.deepEqual([n.ta, n.tb], [m.ta, waiting]);
  assert.deepEqual(t.rounds[1].queue, [m.tb]);
});

test('король корта: 2 корта и 5 пар, очередь и движение вверх-вниз', () => {
  const t = E.generate(tour('king', 10, 2), 5);
  const [c1, c2] = t.rounds[0].matches;
  const q = t.rounds[0].queue.slice();
  c1.sa = 9; c1.sb = 3;
  c2.sa = 2; c2.sb = 9;
  E.nextRound(t, 6);
  const [n1, n2] = t.rounds[1].matches;
  assert.deepEqual([n1.ta, n1.tb], [c1.ta, c2.tb]);
  assert.deepEqual([n2.ta, n2.tb], [c1.tb, q[0]]);
  assert.deepEqual(t.rounds[1].queue, [c2.ta]);
  n1.sa = 5; n1.sb = 5;
  n2.sa = 1; n2.sb = 9;
  assert.throws(() => E.nextRound(t, 7), /ничья не подходит/);
});

test('таблица: личный зачёт и пары', () => {
  const t = tour('americano', 4, 1, { rounds: [{ matches: [{ court: 1, a: ['p1', 'p2'], b: ['p3', 'p4'], sa: 10, sb: 6 }], rest: [] }] });
  const s = E.standings(t);
  assert.deepEqual(s.map((x) => [x.id, x.pf]), [['p1', 10], ['p2', 10], ['p3', 6], ['p4', 6]]);
  assert.equal(s.key(s[0]), s.key(s[1]), 'напарники друг против друга не играли: место общее');
  const p = tour('roundrobin', 6, 2, { teams: [['p1', 'p2'], ['p3', 'p4'], ['p5', 'p6']] });
  p.rounds = [
    { matches: [{ court: 1, ta: 0, tb: 1, a: ['p1', 'p2'], b: ['p3', 'p4'], sa: 8, sb: 8 }], rest: ['p5', 'p6'] },
    { matches: [{ court: 1, ta: 2, tb: 0, a: ['p5', 'p6'], b: ['p1', 'p2'], sa: 10, sb: 6 }], rest: ['p3', 'p4'] },
  ];
  assert.deepEqual(E.standings(p).map((x) => x.id), [2, 1, 0], 'победы поровну, у пары 1 больше WR очки');
});

test('равны победы и WR очки: решают личные встречи', () => {
  const p = tour('roundrobin', 8, 1, { teams: [['p1', 'p2'], ['p3', 'p4'], ['p5', 'p6'], ['p7', 'p8']] });
  const m = (ta, tb, sa, sb) => ({ matches: [{ court: 1, ta, tb, a: p.teams[ta], b: p.teams[tb], sa, sb }], rest: [] });
  // 0 и 1 по 2 победы и по 25 очков из 48, 0 выиграла у 1. 2 и 3 по победе и по 23 очка, 3 выиграла у 2
  p.rounds = [m(0, 1, 9, 7), m(0, 2, 5, 11), m(0, 3, 11, 5), m(1, 2, 9, 7), m(1, 3, 9, 7), m(2, 3, 5, 11)];
  assert.deepEqual(E.standings(p).map((x) => x.id), [0, 1, 3, 2]);
  const st = E.standings(p);
  assert.equal(new Set(st.map(st.key)).size, 4, 'общих мест нет');
});

test('тексты в чат: без длинного тире и точки-разделителя', () => {
  const t = E.generate(tour('americano', 10, 2, { roundsPlanned: 10, start: '09:05', minutes: 11 }), 1);
  fill(t, E.rng(1));
  const s = E.scheduleText(t, (x) => x) + E.resultsText(t, (x) => x);
  assert.ok(!/[—·]/.test(s));
  assert.match(s, /Матч 2, 9:16/);
  assert.match(E.resultsText(t, (x) => x), /^Итоги: американо\nАмерикано, 16 очков на матч\n\n1\. p\d+: .+ \(\d+-\d+-\d+\)\n/);
  const rr = E.generate(tour('roundrobin', 10, 2), 1);
  assert.match(E.scheduleText(rr, (x) => x), /Пары:\n1\. p1 \+ p2/);
  fill(rr, E.rng(2));
  assert.ok(!/, [+-]?\d+$/m.test(E.resultsText(rr, (x) => x)), 'в итогах пар нет разницы очков');
});

test('проверки ввода', () => {
  assert.throws(() => E.generate(tour('americano', 3, 1, { roundsPlanned: 3 })), /хотя бы 4/);
  assert.throws(() => E.generate(tour('americano', 8, 2)), /число матчей/);
  assert.equal(E.plural(1, 'гейм', 'гейма', 'геймов'), 'гейм');
  assert.equal(E.plural(12, 'гейм', 'гейма', 'геймов'), 'геймов');
  assert.equal(E.SCORING.games.text(2), '2 гейма на матч');
  assert.equal(E.SCORING.bestof.text(6), 'сет до 6 геймов');
});

test('счёт: сумма больше N не идёт в таблицу, недоигранный и ничья подсвечиваются', () => {
  const sum = { type: 'total', target: 16 }, race = { type: 'bestof', target: 6 };
  assert.equal(E.scoreIssue(sum, 10, 6), null);
  assert.equal(E.scoreIssue(sum, 1, 5151).level, 'error');
  assert.equal(E.scoreIssue(sum, 8, 4).level, 'warn');
  assert.equal(E.scoreIssue(sum, 8, null), null);
  assert.equal(E.scoreIssue(race, 7, 5), null);
  assert.equal(E.scoreIssue(race, 4, 3).level, 'warn');
  assert.equal(E.scoreIssue(race, 6, 6).level, 'warn');
  const t = tour('americano', 4, 1, { rounds: [
    { matches: [{ court: 1, a: ['p1', 'p2'], b: ['p3', 'p4'], sa: 1, sb: 5151 }], rest: [] },
    { matches: [{ court: 1, a: ['p1', 'p3'], b: ['p2', 'p4'], sa: 8, sb: 8 }], rest: [] },
  ] });
  const s = Object.fromEntries(E.standings(t).map((x) => [x.id, x]));
  assert.equal(s.p4.pf, 8, 'матч 1:5151 не засчитан');
  assert.deepEqual([s.p1.wins, s.p1.draws, s.p1.losses, s.p1.played], [0, 1, 0, 1]);
});

test('кто сколько играет: 10 человек на 2 корта поровну только при матчах кратных 5', () => {
  assert.deepEqual(E.restPlan(10, 2, 10), { k: 2, cycle: 5, low: 2, extra: 0, fair: true });
  const p13 = E.restPlan(10, 2, 13);
  assert.equal(p13.fair, false);
  assert.deepEqual([p13.low, p13.extra], [2, 6], '6 человек отдохнут 3 раза, 4 по 2');
  assert.equal(E.restPlan(9, 2, 9).cycle, 9);
  assert.equal(E.restPlan(8, 2, 7).fair, true);
  assert.equal(E.defaultRounds(10, 2), 10);
  assert.equal(E.defaultRounds(9, 2), 9);
  assert.equal(E.defaultRounds(6, 1), 12);
  for (const R of [10, 12, 13, 15]) {
    const t = E.generate(tour('americano', 10, 2, { roundsPlanned: R }), R);
    const part = E.participation(t), plan = E.restPlan(10, 2, R);
    assert.equal(part.filter((x) => x.rested === plan.low + 1).length, plan.extra, `${R} матчей: сколько отдохнут на раз больше`);
    part.forEach((x) => assert.equal(x.played + x.rested, R));
  }
  assert.deepEqual(E.partnerRepeats(E.generate(tour('americano', 10, 2, { roundsPlanned: 10 }), 1)), []);
});

test('перемешать заново: тот же состав, новое расписание, счёт сброшен', () => {
  const t = E.generate(tour('americano', 10, 2, { roundsPlanned: 10 }), 1);
  t.rounds[0].matches[0].sa = 10;
  t.rounds[0].matches[0].sb = 6;
  const before = JSON.stringify(t.rounds.map((r) => r.matches.map((m) => m.a.concat(m.b))));
  E.reshuffle(t, 7);
  assert.deepEqual(t.players.slice().sort(), ids(10).sort());
  assert.equal(t.rounds.length, 10);
  assert.ok(t.rounds.every((r) => r.matches.every((m) => m.sa == null && m.sb == null)));
  assert.notEqual(JSON.stringify(t.rounds.map((r) => r.matches.map((m) => m.a.concat(m.b)))), before);
  checkRests(t);
  const rr = E.generate(tour('roundrobin', 8, 2), 1);
  E.reshuffle(rr, 3);
  assert.deepEqual(rr.teams.flat().sort(), ids(8).sort());
  assert.equal(rr.rounds.reduce((s, r) => s + r.matches.length, 0), 6, '4 пары: 6 матчей');
});

test('итог матча в чат: счёт матчей и таблица только по матчам до него включительно', () => {
  const t = tour('americano', 4, 1, { rounds: [
    { matches: [{ court: 1, a: ['p1', 'p2'], b: ['p3', 'p4'], sa: 10, sb: 6 }], rest: [] },
    { matches: [{ court: 1, a: ['p1', 'p3'], b: ['p2', 'p4'], sa: 2, sb: 14 }], rest: [] },
  ] });
  const r1 = E.roundText(t, 0, (x) => x, 'Кубок');
  assert.match(r1, /^Кубок\. Матч 1\nАмерикано, 16 очков на матч\n\nКорт 1: p1 \+ p2 10:6 p3 \+ p4/);
  assert.match(r1, /Таблица после 1-го матча:\n1\. p1: 10 \(1-0-0\)/);
  assert.match(E.roundText(t, 1, (x) => x), /Таблица после 2-го матча:\n1\. p2: 24 \(2-0-0\)/);
  assert.ok(!/[—·]/.test(r1));
  const games = tour('americano', 4, 1, { scoring: { type: 'bestof', target: 6, deuce: 'star' } });
  assert.equal(E.rulesText(games), 'Американо, сет до 6 геймов, при 40:40 Star Point');
  assert.equal(E.rulesText(tour('americano', 4, 1, { scoring: { type: 'games', target: 6 } })), 'Американо, 6 геймов на матч, при 40:40 золотой мяч');
});

test('статистика: только верный счёт, место с учётом равенства, игра отдельно от турнира, пары в круговом', () => {
  const m = (a, b, sa, sb) => ({ court: 1, a, b, sa, sb });
  const one = (format, id, matches, extra) => Object.assign(tour(format, 4, 1, { id, date: '2026-11-01', players: ['A', 'B', 'C', 'D'], rounds: matches.map((x) => ({ matches: [x], rest: [] })) }), extra);
  assert.equal(E.statTour(one('americano', 't0', [m(['A', 'B'], ['C', 'D'], null, null)])), null, 'без счёта турнира в статистике нет');

  const t = E.statTour(one('americano', 't1', [m(['A', 'B'], ['C', 'D'], 10, 6), m(['A', 'C'], ['B', 'D'], 9, 7), m(['A', 'D'], ['B', 'C'], 1, 5151)]));
  assert.equal(t.matches.length, 2, 'ошибочный счёт 1:5151 не считается');
  assert.deepEqual([t.kind, t.unit, t.n], ['tour', 'points', 4]);
  assert.deepEqual(t.places, { A: 1, B: 2, C: 3, D: 4 }, 'очки A 19, B 17, C 15, D 13');

  const tie = E.statTour(one('americano', 't2', [m(['A', 'B'], ['C', 'D'], 10, 6)]));
  assert.deepEqual(tie.places, { A: 1, B: 1, C: 3, D: 3 }, 'равные делят место, следующее место через одно');

  const game = E.statTour(one('fixed', 'g1', [m(['A', 'B'], ['C', 'D'], 6, 4), m(['A', 'B'], ['C', 'D'], 3, 6), m(['A', 'B'], ['C', 'D'], 7, 5)], { scoring: { type: 'bestof', target: 6 } }));
  assert.deepEqual([game.kind, game.unit], ['game', 'games'], 'фиксированные пары до 24.12 это игры, как 24 ноября');
  assert.equal(E.statTour(Object.assign(one('fixed', 'f1', [m(['A', 'B'], ['C', 'D'], 6, 4)]), { date: '2026-12-24' })).kind, 'tour', 'новые фиксированные пары это турнир');
  assert.equal(E.rateOf(E.sideMatches(game, 'A')), 2 / 3, 'считаем каждый матч (сет), а не игру целиком');
  assert.equal(E.statTour(Object.assign(one('americano', 'g2', [m(['A', 'B'], ['C', 'D'], 6, 4)]), { format: 'game' })).kind, 'game');
  assert.ok(E.RATED.fixed && !E.RATED.game, 'фиксированные пары в рейтинге, игры нет');

  const rr = Object.assign(tour('roundrobin', 4, 1, { id: 'r1', date: '2026-11-02', players: ['A', 'B', 'C', 'D'], teams: [['A', 'B'], ['C', 'D']] }), { rounds: [{ matches: [Object.assign(m(['A', 'B'], ['C', 'D'], 4, 2), { ta: 0, tb: 1 })], rest: [] }] });
  const r = E.statTour(rr);
  assert.deepEqual([r.n, r.pairs, r.places.A, r.places.B, r.places.D], [2, true, 1, 1, 2], 'в круговом место пары, из двух пар');

  const people = E.tally((put) => E.sideMatches(t, 'A').forEach((x) => x.mine.forEach((id) => id !== 'A' && put(id, x.f, x.g))));
  assert.deepEqual(people.map((x) => [x.id, x.played, x.few]), [['B', 1, true], ['C', 1, true]], 'один матч вместе: вне статистики');
  assert.equal(E.MIN_MATCHES, 2);
});

test('лучшие моменты: только хорошее, крупнейшая победа отдельно по очкам и геймам, рост против такого же срока', () => {
  const m = (a, b, sa, sb) => ({ court: 1, a, b, sa, sb });
  const st = (id, date, ms, extra) => E.statTour(Object.assign(tour('americano', 4, 1, { id, date, players: ['A', 'B', 'C', 'D'], rounds: ms.map((x) => ({ matches: [x], rest: [] })) }), extra));
  const win = m(['A', 'B'], ['C', 'D'], 10, 6), lose = m(['A', 'B'], ['C', 'D'], 6, 10);
  const list = [
    st('old', '2026-10-01', [lose, lose, lose, lose, lose]),
    st('w1', '2026-11-01', [win, m(['A', 'C'], ['B', 'D'], 14, 2), win, win, win]),
    st('w2', '2026-11-10', [win, win, win, win, win]),
    st('games', '2026-11-11', [m(['A', 'B'], ['C', 'D'], 5, 1)], { format: 'fixed', scoring: { type: 'games', target: 6 } }),
  ];
  const h = E.highlights(list, 'A', { from: '2026-11-01', to: '', prev: ['2026-10-01', '2026-10-31'], months: false });
  assert.deepEqual([h.big.points.f, h.big.points.g, h.big.points.t.id], [14, 2, 'w1'], 'крупнейшая победа в очках');
  assert.deepEqual([h.big.games.f, h.big.games.g], [5, 1], 'и отдельно в геймах: 14:2 и 5:1 не сравниваем');
  assert.equal(h.top.id, 'w2', 'два первых места: показываем последнее');
  assert.ok(h.grow && h.grow.before === 0, 'в прошлом сроке одни поражения, в этом победы');

  const d = E.highlights(list.slice(1), 'D', { from: '', to: '', prev: null, months: true });
  assert.equal(d.top, null, 'последнее место «лучшим турниром» не называем');
  assert.equal(d.grow, null);
  assert.equal(d.month, null, 'лучший месяц только от 50% побед');
  assert.deepEqual(d.big, { points: null, games: null }, 'побед нет: и крупнейшей нет');
});

test('фиксированные пары: каждый матч те же матчи, без случайности, тройка по очереди', () => {
  const four = E.generate(tour('fixed', 4, 1, { roundsPlanned: 5 }), 1);
  assert.equal(four.rounds.length, 5);
  assert.ok(four.rounds.every((r) => JSON.stringify(r.matches) === JSON.stringify(four.rounds[0].matches)), 'все 5 матчей одинаковые');
  assert.deepEqual([four.rounds[0].matches[0].a, four.rounds[0].matches[0].b], [['p1', 'p2'], ['p3', 'p4']]);

  const eight = E.generate(tour('fixed', 8, 2, { roundsPlanned: 3 }), 1);
  assert.deepEqual(eight.rounds[2].matches.map((m) => [m.court, m.a.join('+'), m.b.join('+')]), [[1, 'p1+p2', 'p3+p4'], [2, 'p5+p6', 'p7+p8']], 'пары 1 и 2 на корте 1, 3 и 4 на корте 2');
  assert.equal(JSON.stringify(E.generate(tour('fixed', 8, 2, { roundsPlanned: 3 }), 99).rounds), JSON.stringify(eight.rounds), 'от случайного числа ничего не зависит');
  assert.equal(E.scheduleText(eight, (x) => x).split('\n').filter((l) => /^Корт/.test(l)).length, 2, 'в чат матчи один раз, а не 3 матча подряд');

  const five = E.generate(tour('fixed', 5, 1, { roundsPlanned: 3 }), 1);
  assert.deepEqual(five.rounds.map((r) => r.rest).flat().sort(), ['p3', 'p4', 'p5'], 'в тройке за 3 матча каждый отдыхает ровно раз');

  assert.throws(() => E.generate(tour('fixed', 4, 1)), /число матчей/);
  fill(eight, E.rng(4));
  assert.equal(E.standings(eight).length, 8, 'таблица по игрокам, а не по парам');
});

test('фиксированные пары: лишние пары отдыхают по очереди, поровну через полный круг', () => {
  const six = E.generate(tour('fixed', 6, 2, { roundsPlanned: 6 }), 1);
  assert.deepEqual(six.rounds.map((r) => r.matches.length), [1, 1, 1, 1, 1, 1], '3 пары: один матч, третья пара ждёт, даже если кортов 2');
  assert.deepEqual(six.rounds.slice(0, 3).map((r) => r.rest.join('+')), ['p5+p6', 'p3+p4', 'p1+p2'], 'отдыхают с конца списка по очереди');
  assert.deepEqual(E.fixedPlan(3, 1), { M: 1, k: 1, cycle: 3 });
  assert.deepEqual(E.fairStops(six), [3, 6]);
  const eight = E.generate(tour('fixed', 8, 1, { roundsPlanned: 4 }), 1);
  assert.deepEqual(eight.rounds.map((r) => r.matches[0].a.concat(r.matches[0].b).join(' ')), ['p1 p2 p3 p4', 'p5 p6 p7 p8', 'p1 p2 p3 p4', 'p5 p6 p7 p8'], '8 на одном корте: четвёрки по очереди');
});

test('замена игроков в матче: только в нём или дальше, счёт остаётся у матча', () => {
  const t = E.generate(tour('fixed', 6, 1, { roundsPlanned: 4 }), 1);
  t.rounds[0].matches[0].sa = 10;
  t.rounds[0].matches[0].sb = 6;
  // в 1-м матче играли p1+p2 против p3+p4, p5 и p6 ждали. На самом деле вместо p2 играл p5
  E.swapPlayers(t, 0, 'p2', 'p5', false);
  assert.deepEqual([t.rounds[0].matches[0].a, t.rounds[0].rest], [['p1', 'p5'], ['p2', 'p6']]);
  assert.deepEqual(t.rounds[1].matches[0].a, ['p1', 'p2'], 'в следующих матчах без изменений');
  assert.equal(t.rounds[0].matches[0].sa, 10, 'счёт у матча');
  const table = E.standings(t);
  assert.equal(table.find((x) => x.id === 'p5').pf, 10, 'очки получил тот, кто играл');
  assert.equal(table.find((x) => x.id === 'p2').played, 0);
  // с 3-го матча p3 и p6 меняются парами насовсем
  E.swapPlayers(t, 2, 'p3', 'p6', true);
  assert.deepEqual(t.teams, [['p1', 'p2'], ['p6', 'p4'], ['p5', 'p3']]);
  assert.ok(t.rounds.slice(2).every((r) => !r.rest.includes('p6') || !r.matches.some((m) => m.a.concat(m.b).includes('p6'))));
  assert.deepEqual(t.rounds[1].rest, ['p3', 'p4'], 'матчи до замены не трогаем');
  assert.deepEqual(t.rounds[3].matches[0].a.concat(t.rounds[3].matches[0].b).sort(), ['p1', 'p2', 'p4', 'p6']);
});

test('игра: матчи по ходу, постоянные пары по кругу как 24 ноября, замена «и дальше» меняет пару', () => {
  const g = { format: 'game', mode: 'fixed', players: ['K', 'N', 'V', 'S', 'T', 'W'], pairs: [['K', 'N'], ['V', 'S'], ['T', 'W']], courts: 1, scoring: { type: 'bestof', target: 2 }, rounds: [] };
  E.generate(g);
  assert.equal(g.rounds.length, 1, 'сразу только первый матч, а не все');
  assert.equal(E.nextBlocker(g), '', 'следующий матч можно добавить, не дожидаясь счёта');
  for (let i = 0; i < 5; i++) E.nextRound(g);
  const line = (r) => r.matches.map((m) => m.a.join('') + ':' + m.b.join('')).join() + ' отдых ' + r.rest.join('');
  assert.deepEqual(g.rounds.map(line), ['KN:VS отдых TW', 'KN:TW отдых VS', 'VS:TW отдых KN', 'KN:VS отдых TW', 'KN:TW отдых VS', 'VS:TW отдых KN'], 'тот же порядок, что вы играли 24 ноября');

  E.swapPlayers(g, 6, 'N', 'Q', true);
  g.players.push('Q');
  E.nextRound(g);
  assert.deepEqual(g.pairs[0], ['K', 'Q'], 'замена «и дальше» меняет состав пары');

  const free = { format: 'game', mode: 'free', players: ['A', 'B', 'C', 'D', 'E'], courts: 1, scoring: { type: 'total', target: 16 }, rounds: [] };
  E.generate(free);
  assert.deepEqual([free.rounds[0].matches[0].a, free.rounds[0].matches[0].b, free.rounds[0].rest], [['A', 'B'], ['C', 'D'], ['E']]);
  E.swapPlayers(free, 0, 'B', 'E', false);
  E.nextRound(free);
  assert.deepEqual(free.rounds[1].matches[0].a, ['A', 'E'], 'пары меняются: новый матч повторяет прошлый вместе с заменой');
  assert.equal(E.validate({ format: 'game', mode: 'fixed', players: ['A', 'B', 'C', 'D'], pairs: [['A', 'B']], courts: 1 }), 'Составь хотя бы 2 пары');
  assert.equal(E.statTour(Object.assign({}, free, { id: 'f', date: '2026-12-02', rounds: [{ matches: [Object.assign({}, free.rounds[1].matches[0], { sa: 10, sb: 6 })], rest: [] }] })).kind, 'game');
});

test('игра 24 ноября: «1 : пусто» считается как 1:0, сеты и геймы пар сходятся с ручным подсчётом', () => {
  const K = ['K', 'N'], V = ['V', 'S'], T = ['T', 'W'];
  const R = [[K, V, 0, 2], [K, T, 0, 2], [V, T, 1, 2], [K, V, 2, 0], [K, T, 0, 2], [V, T, 0, 2], [K, V, 1, null], [K, T, 1, 2], [V, T, 1, 2], [K, V, 0, 2], [K, T, 0, 2], [V, T, 2, 0], [K, V, 0, 1], [K, T, 0, 2], [V, T, 2, 0]];
  const g = { id: 'g24', date: '2026-11-24', format: 'game', mode: 'fixed', players: K.concat(V, T), pairs: [K, V, T], courts: 1, scoring: { type: 'bestof', target: 2 },
    rounds: R.map(([a, b, sa, sb]) => ({ matches: [{ court: 1, a, b, sa, sb }], rest: [] })) };
  const st = E.statTour(g);
  assert.equal(st.matches.length, 15, 'матч 7 с одним пустым полем тоже в статистике');
  const sum = (who) => E.sideMatches(st, who).reduce((x, m) => ({ sw: x.sw + (m.f > m.g), sl: x.sl + (m.f < m.g), gw: x.gw + m.f, gl: x.gl + m.g }), { sw: 0, sl: 0, gw: 0, gl: 0 });
  assert.deepEqual(sum('T'), { sw: 8, sl: 2, gw: 16, gl: 7 });
  assert.deepEqual(sum('V'), { sw: 5, sl: 5, gw: 11, gl: 9 });
  assert.deepEqual(sum('K'), { sw: 2, sl: 8, gw: 4, gl: 15 });
  assert.equal(E.standings(g).find((x) => x.id === 'K').played, 10, 'и в таблице игры');
});

test('серия побед и сухие победы: ничья обрывает серию, 16:0 и 6:0 считаются', () => {
  const m = (sa, sb) => ({ court: 1, a: ['A', 'B'], b: ['C', 'D'], sa, sb });
  const st = (id, date, ms, extra) => E.statTour(Object.assign(tour('americano', 4, 1, { id, date, players: ['A', 'B', 'C', 'D'], rounds: ms.map((x) => ({ matches: [x], rest: [] })) }), extra));
  const list = [
    st('a', '2026-11-01', [m(10, 6), m(16, 0), m(9, 7), m(8, 8), m(10, 6)]),
    st('b', '2026-11-02', [m(6, 0), m(2, 4)], { format: 'fixed', scoring: { type: 'games', target: 6 } }),
  ];
  const f = { from: '', to: '', prev: null, months: false };
  const a = E.highlights(list, 'A', f);
  assert.deepEqual(a.streak, { best: 3, now: 0 }, 'три подряд, ничья, ещё две, поражение');
  assert.deepEqual([a.dry.n, a.dry.last.f, a.dry.last.g, a.dry.last.t.id], [2, 6, 0, 'b']);
  const c = E.highlights(list, 'C', f);
  assert.equal(c.streak, null, 'одна победа подряд это не серия');
  assert.equal(c.dry, null);
});

test('игра, постоянные пары: 4 пары на 1 корте проходят полный круг за 6 матчей, а не 1-2, 3-4 по кругу', () => {
  for (const [P, C, need] of [[4, 1, 6], [4, 2, 3], [5, 1, 10], [5, 2, 5], [3, 1, 3]]) {
    const pairs = Array.from({ length: P }, (_, i) => ['a' + i, 'b' + i]);
    const g = { format: 'game', mode: 'fixed', players: pairs.flat(), pairs, courts: C, rounds: [] };
    for (let i = 0; i < need; i++) E.nextRound(g);
    const met = new Set(g.rounds.flatMap((r) => r.matches.map((m) => [m.a[0], m.b[0]].sort().join('-'))));
    assert.equal(met.size, P * (P - 1) / 2, `${P} пар на ${C} кортах: за ${need} матчей все встретились`);
    const played = pairs.map(([x]) => g.rounds.filter((r) => r.matches.some((m) => m.a[0] === x || m.b[0] === x)).length);
    assert.ok(Math.max(...played) - Math.min(...played) <= 1, 'сыграли поровну, плюс-минус один');
  }
});

test('мексиканка 9 на 2 корта: поровну каждые 9 матчей, evenIn знает заранее', () => {
  const players = Array.from({ length: 9 }, (_, i) => 'p' + i);
  const t = { format: 'mexicano', players, courts: 2, rounds: [], scoring: { type: 'total', target: 16 } };
  E.generate(t, 5);
  for (let n = 1; n <= 18; n++) {
    t.rounds[n - 1].matches.forEach((m) => { m.sa = 10; m.sb = 6; });
    assert.equal(E.evenIn(t), n % 9 ? 9 - n % 9 : 0, `после матча ${n}`);
    const played = E.participation(t).map((x) => x.played);
    assert.equal(Math.max(...played) === Math.min(...played), n % 9 === 0, `матч ${n}: поровну только на 9 и 18`);
    E.nextRound(t, 5);
  }
  const eight = { format: 'mexicano', players: players.slice(0, 8), courts: 2, rounds: [] };
  E.generate(eight, 1);
  assert.equal(E.evenIn(eight), 0, '8 на 2 корта: никто не отдыхает, всегда поровну');
  eight.rounds[0].matches[0].a[1] = 'p8';
  eight.players.push('p8');
  assert.equal(E.evenIn(eight), 8, 'девятый добавлен через «Состав» вместо одного: остальным восьми надо отдохнуть по разу');
});

test('мексиканка: когда повтор напарников везде, не повторяет прошлый матч, а берёт пары, что были вместе давнее (04.12)', () => {
  const pair = (s) => s.slice().sort().join('+');
  const t = { format: 'mexicano', players: ['A', 'B', 'C', 'D'], courts: 1, rounds: [], scoring: { type: 'total', target: 14 } };
  [[['A', 'B'], ['C', 'D'], 9, 5], [['A', 'C'], ['B', 'D'], 6, 8], [['A', 'D'], ['B', 'C'], 7, 7]].forEach(([a, b, sa, sb]) =>
    t.rounds.push({ matches: [{ court: 1, a, b, sa, sb }], rest: [] }));
  E.nextRound(t, 1);
  const m = t.rounds[3].matches[0];
  assert.deepEqual([pair(m.a), pair(m.b)].sort(), ['A+B', 'C+D'], 'все три расстановки уже были, берём самую давнюю, а не A+D против B+C из прошлого матча');
});

test('американо: «+ Матч» после расписания, отдыхают те, кто отдыхал меньше, счёт старых матчей не трогает', () => {
  const t = E.generate(tour('americano', 9, 2, { roundsPlanned: 9 }), 3);
  t.rounds.forEach((r) => r.matches.forEach((m) => ((m.sa = 9), (m.sb = 7))));
  assert.equal(E.nextBlocker(t), '', 'кнопка не заблокирована');
  const before = JSON.stringify(t.rounds);
  E.nextRound(t, 5);
  assert.equal(t.rounds.length, 10);
  assert.equal(t.roundsPlanned, 10, '«Перемешать заново» составит столько же');
  assert.equal(JSON.stringify(t.rounds.slice(0, 9)), before);
  checkRests(t);
  E.nextRound(t, 6);
  const m = t.rounds[10].matches;
  assert.equal(m.length, 2);
  assert.ok(m.every((x) => x.sa == null && x.sb == null));
  checkRests(t);
});

test('американо: «+ Матч» учитывает прошлые матчи, напарник не повторяется третий раз, соперники ровнее (25.12)', () => {
  for (const [n, courts, planned, add] of [[8, 2, 11, 2], [8, 2, 7, 7], [10, 2, 10, 5], [12, 3, 11, 3]]) {
    for (let seed = 1; seed <= 5; seed++) {
      const t = E.generate(tour('americano', n, courts, { roundsPlanned: planned }), seed);
      for (let i = 0; i < add; i++) E.nextRound(t, seed * 10 + i);
      checkRests(t);
      const pc = partnerCounts(t), all = [];
      for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) all.push(pc[[t.players[i], t.players[j]].sort().join('|')] || 0);
      assert.ok(Math.max(...all) - Math.min(...all) <= 1, `${n} игроков, ${planned}+${add}, seed ${seed}: напарники ${Math.min(...all)}..${Math.max(...all)}`);
    }
  }
});

test('первое место по очкам или по матчам: мексиканка 04.12, текст в чат и места в статистике', () => {
  const R = [
    [['Сева', 'Валя', 'Настя', 'Катя', 9, 5], ['Костя', 'Миша', 'Виталя', 'Макс', 8, 6]],
    [['Сева', 'Миша', 'Валя', 'Костя', 6, 8], ['Макс', 'Катя', 'Виталя', 'Стас', 5, 9]],
    [['Стас', 'Валя', 'Костя', 'Сева', 7, 7], ['Миша', 'Катя', 'Макс', 'Настя', 8, 6]],
    [['Валя', 'Виталя', 'Стас', 'Костя', 7, 7], ['Сева', 'Макс', 'Катя', 'Настя', 11, 3]],
    [['Сева', 'Стас', 'Валя', 'Костя', 10, 4], ['Миша', 'Настя', 'Виталя', 'Катя', 6, 8]],
    [['Сева', 'Виталя', 'Стас', 'Макс', 6, 8], ['Миша', 'Катя', 'Костя', 'Настя', 6, 8]],
    [['Стас', 'Макс', 'Сева', 'Виталя', 5, 9], ['Валя', 'Катя', 'Миша', 'Настя', 5, 9]],
    [['Стас', 'Миша', 'Виталя', 'Костя', 6, 8], ['Макс', 'Катя', 'Валя', 'Настя', 8, 6]],
    [['Сева', 'Стас', 'Виталя', 'Костя', 7, 7], ['Макс', 'Настя', 'Миша', 'Валя', 2, 12]],
  ];
  const players = ['Сева', 'Валя', 'Настя', 'Катя', 'Костя', 'Миша', 'Виталя', 'Макс', 'Стас'];
  const rounds = R.map((r) => {
    const matches = r.map(([a1, a2, b1, b2, sa, sb], i) => ({ court: i + 1, a: [a1, a2], b: [b1, b2], sa, sb }));
    const busy = matches.flatMap((m) => m.a.concat(m.b));
    return { matches, rest: players.filter((p) => !busy.includes(p)) };
  });
  const t = { id: 'x', date: '2026-12-04', format: 'mexicano', players, courts: 2, rounds, scoring: { type: 'total', target: 14 } };
  const top = (x) => E.standings(x).slice(0, 3).map((r) => r.id);
  assert.deepEqual(top(t), ['Сева', 'Миша', 'Виталя'], 'как было: по очкам');
  assert.equal(E.rulesText(t), 'Мексиканка, 14 очков на матч', 'обычный выбор в тексте не пишем');
  const w = Object.assign({}, t, { rankBy: 'wins' });
  assert.deepEqual(top(w), ['Костя', 'Сева', 'Виталя'], 'по победам: Костя 5,5 из 8, у Севы и Витали по 5, Сева выше по разнице');
  assert.equal(E.rulesText(w), 'Мексиканка, 14 очков на матч, места по выигранным матчам');
  assert.match(E.resultsText(w, (id) => id), /1\. Костя: побед 5,5 из 8, очков 57 \(4-3-1\)/);
  assert.equal(E.statTour(w).places['Костя'], 1);
  // сет до 6: матч это и есть сет
  assert.equal(E.rankText(Object.assign({}, w, { scoring: { type: 'bestof', target: 6 } })), 'по выигранным сетам');
  // у пар по умолчанию победы, можно выбрать очки
  const rr = E.generate(tour('roundrobin', 8, 2), 1);
  rr.rounds.forEach((r) => r.matches.forEach((m, i) => ((m.sa = i ? 9 : 15), (m.sb = 16 - m.sa))));
  assert.equal(E.standings(rr).by, 'wins');
  assert.equal(E.standings(Object.assign({}, rr, { rankBy: 'points' })).by, 'points');
});

test('мексиканка по победам: следующий матч собирается по той же таблице', () => {
  const t = { format: 'mexicano', players: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'], courts: 2, rankBy: 'wins', scoring: { type: 'total', target: 16 }, rounds: [] };
  // по очкам E выше A и B (18 против 17), по победам ниже (1 против 1,5)
  t.rounds.push({ matches: [{ court: 1, a: ['A', 'B'], b: ['G', 'H'], sa: 9, sb: 7 }, { court: 2, a: ['E', 'F'], b: ['C', 'D'], sa: 16, sb: 0 }], rest: [] });
  t.rounds.push({ matches: [{ court: 1, a: ['A', 'C'], b: ['B', 'D'], sa: 8, sb: 8 }, { court: 2, a: ['E', 'G'], b: ['F', 'H'], sa: 2, sb: 14 }], rest: [] });
  const order = E.standings(t).map((x) => x.id);
  assert.deepEqual(order.slice(0, 4).sort(), ['A', 'B', 'F', 'H'], 'F 2 победы, A и B по 1,5, H 1 с лучшей разницей. По очкам была бы E вместо A или B');
  E.nextRound(t, 1);
  const court1 = t.rounds[2].matches[0].a.concat(t.rounds[2].matches[0].b).sort();
  assert.deepEqual(court1, order.slice(0, 4).sort(), 'на первом корте четверо лучших по победам');
});

// Номер турнира в списке и в статистике: «V Американо». С 4000 тысячи с чертой сверху, и так без предела
test('римские цифры, в том числе 4000 и больше', () => {
  const cases = { 1: 'I', 4: 'IV', 5: 'V', 9: 'IX', 14: 'XIV', 40: 'XL', 49: 'XLIX', 90: 'XC', 400: 'CD', 1994: 'MCMXCIV', 3999: 'MMMCMXCIX',
    4000: 'I̅V̅', 5001: 'V̅I', 1000000: 'M̅', 4000000: 'I̅̅V̅̅' };
  for (const [n, r] of Object.entries(cases)) assert.equal(E.roman(Number(n)), r, n);
});

test('деньги: игра 8 дек, 2 корта на 1,5 часа, записались 10, сыграли 9, пятеро отдали на корте', () => {
  const nine = ['k', 'seva', 'misha', 'stas', 'ruslan', 'valya', 'a', 'b', 'c'];
  const events = [
    { id: 'e0', date: '2026-12-01', time: '09:30', length: '2 часа', courts: 2 }, // до депозита: не считается
    { id: 'e1', date: '2026-12-08', time: '09:30', length: '1,5 часа', courts: 2 },
    { id: 'e2', date: '2026-12-10', time: '09:30', length: '1,5 часа', courts: 1 }, // ещё не наступила
  ];
  const tournaments = [{ id: 't0', event: 'e0', players: nine }, { id: 't1', event: 'e1', players: nine }, { id: 't2', event: 'e2', players: ['seva'] }];
  const money = [{ kind: 'club', date: '2026-12-08', amount: '50000' }]
    .concat(['seva', 'misha', 'stas', 'ruslan', 'valya'].map((p) => ({ kind: 'pay', player_id: p, date: '2026-12-08', amount: '200', event_id: 'e1' })));
  const L = E.ledger({ events, tournaments, money, org: 'k', today: '2026-12-08' });
  assert.deepEqual(L.games.map((g) => g.ev.id), ['e1']);
  const g = L.games[0];
  assert.equal(g.cost, 1800);
  assert.equal(g.full, 3600);
  assert.equal(g.each, 200);
  assert.equal(L.clubLeft, 48200);
  assert.deepEqual(L.bal, { seva: 0, misha: 0, stas: 0, ruslan: 0, valya: 0, a: -200, b: -200, c: -200 }, 'у организатора баланса нет');

  // депозит игрока 5 000 и своя цена: c играл час из полутора, остальные делят остаток, вверх до бата
  money.push({ kind: 'pay', player_id: 'a', date: '2026-12-08', amount: '5000' }, { kind: 'pay', player_id: 'seva', date: '2026-12-09', amount: '-100' });
  events[1].money = { own: { c: 100 } };
  const M = E.ledger({ events, tournaments, money, org: 'k', today: '2026-12-08' });
  assert.equal(M.games[0].each, 213); // (1 800 - 100) / 8 = 212,5
  assert.equal(M.bal.a, 5000 - 213);
  assert.equal(M.bal.c, -100);
  assert.equal(M.bal.seva, 200 - 213 - 100, 'возврат денег уменьшает баланс');
  const T = E.ledger({ events, tournaments, money: money.concat({ kind: 'charge', player_id: 'a', date: '2026-12-08', amount: '-725', note: 'Тренер' }), org: 'k', today: '2026-12-08' });
  assert.equal(T.bal.a, M.bal.a - 725, 'списание за тренера уменьшает баланс');
  assert.equal(T.clubLeft, M.clubLeft, 'и не трогает депозит');

  // руками: убрать, добавить, свои корты, часы, цена и своя сумма
  events[1].money = { drop: ['c'], add: ['zoya'], courts: 1, hours: 2, rate: 500 };
  const N = E.ledger({ events, tournaments, money, org: 'k', today: '2026-12-08' });
  assert.equal(N.games[0].players.length, 9);
  assert.ok(!N.games[0].players.includes('c') && N.games[0].players.includes('zoya'));
  assert.equal(N.games[0].cost, 1000);
  assert.ok(!N.bal.c, 'убранный из игры ничего не должен');
  events[1].money = { total: 900 };
  assert.equal(E.ledger({ events, tournaments, money, org: 'k', today: '2026-12-08' }).games[0].each, 100);

  // анонс без привязанной игры: в списке, но ничего не стоит, пока не отметили, кто играл
  tournaments[1].event = '';
  events[1].money = {};
  const P = E.ledger({ events, tournaments, money, org: 'k', today: '2026-12-08' });
  assert.equal(P.games[0].cost, 0);
  assert.equal(P.clubLeft, 50000);
  assert.deepEqual(E.ledger({ events, tournaments, money: [], org: 'k', today: '2026-12-08' }).games, [], 'без депозита в клубе игры не считаются');

  // организатор сыграл сам, без анонса: 150 с депозита, долги и «из 50 000» не меняются
  money.push({ kind: 'club', date: '2026-12-07', amount: '-150', note: 'Играл сам' });
  const Q = E.ledger({ events, tournaments, money, org: 'k', today: '2026-12-08' });
  assert.equal(Q.clubLeft, 50000 - 150);
  assert.equal(Q.clubIn, 50000);
  assert.equal(Q.start, '2026-12-08', 'списание раньше депозита не сдвигает начало');
  assert.deepEqual(Q.spends.map((m) => m.amount), ['-150']);
  assert.deepEqual(Q.bal, P.bal);
});

test('по очкам: при равных очках выше доля выигранных матчей, а не общее место', () => {
  // 14 очков на матч: разница очков повторяет очки, поэтому раньше A и E делили 1-е место, а B был третьим
  const m = (a, b, sa, rest) => ({ matches: [{ court: 1, a, b, sa, sb: 14 - sa }], rest });
  const t = tour('americano', 5, 1, { players: ['A', 'B', 'C', 'D', 'E'], scoring: { type: 'total', target: 14 }, rounds: [
    m(['A', 'B'], ['C', 'D'], 14, ['E']), m(['A', 'C'], ['B', 'E'], 6, ['D']), m(['A', 'E'], ['C', 'D'], 14, ['B']),
    m(['B', 'D'], ['C', 'E'], 4, ['A']), m(['A', 'D'], ['B', 'E'], 6, ['C']),
  ] });
  const s = E.standings(t);
  assert.deepEqual(s.map((x) => [x.id, x.pf, x.w]), [['E', 40, 4], ['A', 40, 2], ['B', 34, 3], ['C', 16, 1], ['D', 10, 0]]);
  assert.deepEqual(E.statTour(t).places, { A: 2, B: 3, C: 4, D: 5, E: 1 }, 'места без повторов');
  // всё равно: очки, доля побед и разница, место общее
  const tie = tour('americano', 4, 1, { scoring: { type: 'total', target: 14 }, rounds: [m(['p1', 'p2'], ['p3', 'p4'], 7, [])] });
  assert.deepEqual(Object.values(E.statTour(tie).places), [1, 1, 1, 1]);
});

test('сколько матчей успеть: темп по опыту 14.12, 9 матчей по 16 очков за 1,5 часа', () => {
  assert.equal(E.raceLen(4, false), 5.8125, 'гейм с золотым мячом: первый до 4');
  assert.equal(E.raceLen(4, true), 6.75, 'больше-меньше: с перевесом в 2');
  assert.equal(E.roundsIn(90, { type: 'total', target: 16 }), 9);
  assert.equal(E.roundsIn(75, { type: 'total', target: 8 }), 14, 'вдвое короче матч, но переход тот же: не 16, а 14');
  for (let n = 2; n <= 30; n++) assert.ok(E.roundsIn(90, { type: 'total', target: n }) <= E.roundsIn(90, { type: 'total', target: n - 1 }), 'больше очков, не больше матчей');
  assert.ok(E.matchSec({ type: 'first', target: 16 }) > E.matchSec({ type: 'total', target: 16 }), '«до 16» дольше «16 на матч»');
  assert.ok(E.matchSec({ type: 'bestof', target: 6, deuce: 'adv' }) > E.matchSec({ type: 'bestof', target: 6, deuce: 'golden' }));
});

test('темп по сыгранным турнирам: заведённый темп как ещё один турнир', () => {
  const sc = { type: 'total', target: 16 }, sec = E.matchSec(sc), done = (n) => Array.from({ length: n }, () => ({ matches: [{ sa: 9, sb: 7 }] }));
  const at = (min) => new Date(Date.parse('2026-12-16T19:00:00Z') + min * 6e4).toISOString();
  const tour = (rounds, min) => ({ scoring: sc, rounds: done(rounds), started: at(0), ended: at(min) });
  assert.deepEqual(E.paceOf([]), { k: 1, n: 0 }, 'без записанного времени темп как заведён');
  const fast = tour(12, (12 * sec * 0.8) / 60);
  assert.equal(Math.round(E.paceOf([fast]).k * 100), 90, 'раунд на 20% быстрее: после одного турнира середина, 0,9');
  assert.equal(E.paceOf([fast, fast, fast, fast, fast, fast, fast]).k.toFixed(3), ((1 + 5 * 0.8) / 6).toFixed(3), 'берём последние 5');
  assert.equal(E.paceOf([tour(2, 10), tour(10, 60 * 24), { scoring: sc, rounds: done(10), started: at(0) }]).n, 0, 'меньше 3 раундов, создан накануне, без конца: не считаем');
  assert.ok(E.roundsIn(95, sc, 0.8) > E.roundsIn(95, sc), 'быстрее темп, больше матчей');
});

test('сила игры: ВК по очкам и победам, места по силе и зачёт от половины матчей, рейтинг шагами', () => {
  // четверо по кругу: p1 всегда выигрывает 12:4, p5 сыграл один матч и ушёл
  const t = { format: 'americano', players: ['p1', 'p2', 'p3', 'p4', 'p5'], courts: 1, rankBy: 'level', scoring: { type: 'total', target: 16 },
    rounds: [
      { matches: [{ a: ['p1', 'p2'], b: ['p3', 'p4'], sa: 12, sb: 4 }] },
      { matches: [{ a: ['p1', 'p3'], b: ['p2', 'p4'], sa: 12, sb: 4 }] },
      { matches: [{ a: ['p1', 'p4'], b: ['p2', 'p3'], sa: 12, sb: 4 }] },
      { matches: [{ a: ['p5', 'p2'], b: ['p3', 'p4'], sa: 16, sb: 0 }] },
    ] };
  const table = E.standings(t);
  assert.equal(table.by, 'level');
  assert.equal(table[0].id, 'p1', 'сильнейший первый');
  assert.equal(table[table.length - 1].id, 'p5', 'один матч из медианы 3: меньше половины, ниже всех, хоть и выиграл 16:0');
  assert.ok(table[table.length - 1].few && !table[0].few);
  const s = E.tourStrength(t.rounds.map((r) => { const m = r.matches[0]; return [m.a, m.b, m.sa, m.sb]; }));
  const sum = Object.values(s.vk).reduce((x, v) => x + v, 0);
  assert.ok(Math.abs(sum) < 1e-6, 'сумма сил турнира ноль');
  for (const p of Object.keys(s.vk)) assert.ok(Math.abs(s.vk[p] - (0.8 * s.vo[p] + 1.3 * s.vp[p])) < 1e-9, 'ВК = 0,8 ВО + 1,3 ВП');
  // ВО = среднее по матчам (разница − что набрал бы средний игрок на этом месте)
  const st = E.rating([{ id: 'x', date: '2026-12-01', matches: s.ms }]), ms = E.ratingMatches(st.steps[0], 'p1');
  assert.ok(Math.abs(ms.reduce((x, m) => x + m.got - m.exp, 0) / ms.length - s.vo.p1) < 1e-6);
  // ВП так же: среднее по матчам (итог +1/0/−1 − ВП напарника + ВП соперников), это обещает таблица «Победы» в расчёте
  const vp = st.steps[0].s.vp;
  assert.ok(Math.abs(ms.reduce((x, m) => x + Math.sign(m.f - m.g) - (vp[m.mate] || 0) + vp[m.them[0]] + vp[m.them[1]], 0) / ms.length - s.vp.p1) < 1e-6);
  // второй турнир: вес = матчи / (матчи + прошлые), рейтинг идёт к «сыграл на»
  const two = E.rating([{ id: 'x', date: '2026-12-01', matches: s.ms }, { id: 'y', date: '2026-12-02', matches: s.ms }]), r = two.steps[1].rows.p1;
  assert.equal(r.share, 3 / 6);
  assert.ok(Math.abs(r.after - (r.before + 0.5 * (r.res - r.before) + E.RATING.grow / E.RATING.scale)) < 1e-12, 'плюс рост за сыгранный турнир');
  assert.equal(two.steps[0].rows.p1.grow, 0, 'новичку за первый турнир роста нет');
  assert.ok(two.steps[0].rows.p1.isNew && !r.isNew);
  // у пар силу не разделить: «по силе игры» там не действует
  assert.equal(E.rankOf({ format: 'roundrobin', rankBy: 'level' }), 'wins');
});

test('мексиканка по уровню игры: места по уровню, а четвёрки на следующий матч по очкам', () => {
  let differ = 0;
  for (let seed = 1; seed <= 30; seed++) {
    const t = E.generate(tour('mexicano', 8, 2, { rankBy: 'level' }), seed), rand = E.rng(seed);
    for (let r = 0; r < 3; r++) { fill(t, rand); E.nextRound(t, seed + r); }
    fill(t, rand);
    const byPts = E.standings(Object.assign({}, t, { rankBy: 'points' })).map((x) => x.id), byLvl = E.standings(t);
    assert.equal(byLvl.by, 'level', 'места по уровню');
    E.nextRound(t, 99);
    const court1 = t.rounds[t.rounds.length - 1].matches[0], four = court1.a.concat(court1.b).sort();
    assert.deepEqual(four, byPts.slice(0, 4).sort(), 'на первом корте четверо лучших по очкам');
    if (byLvl.slice(0, 4).map((x) => x.id).sort().join() !== four.join()) differ++;
  }
  assert.ok(differ > 0, 'есть случаи, где по уровню первая четвёрка была бы другой');
  assert.equal(E.rulesText(tour('mexicano', 8, 2, { rankBy: 'level' })), 'Мексиканка, 16 очков на матч, места по уровню игры, пары по очкам');
});

test('сила после 1-го матча: разница пары поровну, порядок имён не важен', () => {
  // пара p1 + p2 выиграла 10:6: кто из двоих сильнее, счёт не говорит, поэтому обоим поровну, а не всё первому в списке
  const s = E.tourStrength([[['p1', 'p2'], ['p3', 'p4'], 10, 6], [['p5', 'p6'], ['p7', 'p8'], 6, 10]]);
  for (const [p, v] of [['p1', 1], ['p2', 1], ['p3', -1], ['p4', -1], ['p5', -1], ['p6', -1], ['p7', 1], ['p8', 1]]) {
    assert.ok(Math.abs(s.vo[p] - v) < 1e-9, `${p}: ${s.vo[p]}`);
  }
  const back = E.tourStrength([[['p8', 'p7'], ['p6', 'p5'], 10, 6], [['p2', 'p1'], ['p4', 'p3'], 10, 6]]);
  for (const p of Object.keys(s.vk)) assert.ok(Math.abs(s.vk[p] - back.vk[p]) < 1e-9, p);
});

test('сила за 10 матчей мексиканки: те же «На», что показало приложение 18.12 до правки', () => {
  const M = [
    ['p1', 'p5', 10, 6, 'p6', 'p4'], ['p2', 'p7', 9, 7, 'p3', 'p8'], ['p1', 'p2', 10, 6, 'p5', 'p7'], ['p3', 'p4', 14, 2, 'p8', 'p6'],
    ['p3', 'p2', 9, 7, 'p1', 'p4'], ['p5', 'p8', 8, 8, 'p7', 'p6'], ['p3', 'p1', 9, 7, 'p2', 'p4'], ['p5', 'p6', 10, 6, 'p7', 'p8'],
    ['p3', 'p5', 4, 12, 'p1', 'p2'], ['p4', 'p7', 12, 4, 'p6', 'p8'], ['p1', 'p4', 5, 11, 'p2', 'p3'], ['p7', 'p6', 10, 6, 'p5', 'p8'],
    ['p2', 'p7', 6, 10, 'p3', 'p1'], ['p4', 'p8', 5, 11, 'p5', 'p6'], ['p2', 'p1', 14, 2, 'p3', 'p7'], ['p4', 'p5', 12, 4, 'p6', 'p8'],
    ['p2', 'p4', 8, 8, 'p1', 'p5'], ['p3', 'p6', 14, 2, 'p7', 'p8'], ['p2', 'p3', 6, 10, 'p1', 'p4'], ['p5', 'p8', 4, 12, 'p6', 'p7'],
  ].map(([a1, a2, sa, sb, b1, b2]) => [[a1, a2], [b1, b2], sa, sb]);
  const vk = E.tourStrength(M).vk, on = (p) => (1.91 + 0.2 * vk[p]).toFixed(2);
  assert.deepEqual(['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'].map(on), ['2.72', '2.56', '2.35', '1.96', '1.86', '1.65', '1.58', '0.59']);
});

test('номера кортов: в тексте для чата корты клуба, без номеров 1, 2', () => {
  const t = E.generate(tour('fixed', 8, 2, { roundsPlanned: 3, courtNos: [3, 4] }), 1);
  assert.deepEqual(E.scheduleText(t, (x) => x).split('\n').filter((l) => /^Корт/.test(l)).map((l) => l.slice(0, 6)), ['Корт 3', 'Корт 4']);
  assert.equal(E.courtNo({ courts: 2 }, 2), 2);
  assert.equal(E.courtNo({ courts: 2, courtNos: [7] }, 2), 2, 'номера на второй корт не задали: остаётся 2');
});

test('рейтинг, постоянные пары: в паре сдвиг одинаковый, сильный не теряет, когда пара сыграла выше ожидания', () => {
  const hist = { id: 'h', date: '2026-12-01', matches: [
    [['p1', 'p2'], ['p3', 'p4'], 12, 4], [['p1', 'p3'], ['p2', 'p4'], 11, 5], [['p1', 'p4'], ['p2', 'p3'], 10, 6],
    [['p1', 'p2'], ['p3', 'p4'], 11, 5], [['p1', 'p3'], ['p2', 'p4'], 10, 6], [['p1', 'p4'], ['p2', 'p3'], 9, 7]] };
  const R0 = E.rating([hist]).R;
  assert.ok(R0.p1 > R0.p2 && R0.p2 > R0.p3 && R0.p3 > R0.p4, 'история задаёт порядок p1 > p2 > p3 > p4');
  // сильнейший со слабейшим выигрывает у середины: по рейтингу пары почти равны, а они выиграли все три матча
  const pairs = { id: 'q', date: '2026-12-02', teams: [['p1', 'p4'], ['p2', 'p3']], matches: [
    [['p1', 'p4'], ['p2', 'p3'], 10, 6], [['p1', 'p4'], ['p2', 'p3'], 10, 6], [['p1', 'p4'], ['p2', 'p3'], 10, 6]] };
  const st = E.rating([hist, pairs]).steps[1], d = (p) => st.rows[p].after - st.rows[p].before;
  assert.ok(st.pairs);
  assert.ok(Math.abs(d('p1') - d('p4')) < 1e-9 && Math.abs(d('p2') - d('p3')) < 1e-9, 'в паре сдвиг одинаковый');
  assert.ok(d('p1') > 0 && d('p4') > 0, 'пара выше ожидания: плюс обоим, и сильному тоже');
  assert.ok(d('p2') < 0 && d('p3') < 0);
  const grow = E.RATING.grow / E.RATING.scale;
  assert.ok(Math.abs(d('p1') + d('p2') - 2 * grow) < 1e-9, 'без роста за турнир сумма сдвигов ноль');
});

test('рейтинг, постоянные пары: тройка при нечётном составе сдвигается одинаково, личные турниры как раньше', () => {
  const t = { id: 'q', date: '2026-12-02', teams: [['a', 'b', 'c'], ['d', 'e']], matches: [
    [['a', 'b'], ['d', 'e'], 9, 7], [['b', 'c'], ['d', 'e'], 7, 9], [['a', 'c'], ['d', 'e'], 10, 6]] };
  const rows = E.rating([t]).steps[0].rows;
  assert.ok(Math.abs(rows.a.res - rows.b.res) < 1e-9 && Math.abs(rows.a.res - rows.c.res) < 1e-9);
  const solo = Object.assign({}, t, { teams: null });
  assert.equal(E.rating([solo]).steps[0].pairs, false);
  assert.equal(E.rating([solo]).steps[0].rows.a.pair, null);
});

test('ротация по рейтингу, 8 на 2 корта: допуск 0,2 держит корты и слабейшего с тройкой сильных, 0,6 даёт ему всех', () => {
  const seeds = { a: 2.4, b: 2.33, c: 2.31, d: 1.89, e: 1.87, f: 1.77, g: 1.59, h: 0.95 };
  const mean = (x) => (seeds[x[0]] + seeds[x[1]]) / 2;
  const mates = (t, p) => Object.keys(partnerCounts(t)).filter((k) => k.split('|').includes(p)).map((k) => k.split('|').find((x) => x !== p)).sort();
  const t = E.generate(tour('rotation', 8, 2, { players: Object.keys(seeds), roundsPlanned: 24, seeds }), 1);
  assert.equal(t.rounds.length, 24);
  for (const r of t.rounds) {
    assert.equal(r.rest.length, 0);
    for (const m of r.matches) assert.ok(Math.abs(mean(m.a) - mean(m.b)) <= 0.2 + 1e-9, 'корт не неровнее допуска');
  }
  assert.deepEqual(mates(t, 'h'), ['a', 'b', 'c'], 'слабейший только с теми, с кем корт укладывается в допуск');
  assert.ok(Math.max(...Object.values(partnerCounts(t))) <= 9);
  const wide = E.generate(tour('rotation', 8, 2, { players: Object.keys(seeds), roundsPlanned: 12, seeds, tolerance: 0.6 }), 1);
  assert.equal(mates(wide, 'h').length, 7, 'широкий допуск: слабейший играет со всеми');
  const tight = E.generate(tour('rotation', 8, 2, { players: Object.keys(seeds), roundsPlanned: 2, seeds, tolerance: 0 }), 1);
  assert.ok(tight.rounds.every((r) => r.matches.length === 2), 'допуск меньше возможного: берётся самый ровный вариант');
});

test('ротация по рейтингу, 10 на 2 корта: отдых по очереди, «+ Матч» добавляет матч, без рейтинга у новичка средний', () => {
  const seeds = { p1: 2.3, p2: 2.2, p3: 2.1, p4: 2.0, p5: 1.9, p6: 1.8, p7: 1.7, p8: 1.6, p9: 1.5 };
  const t = E.generate(tour('rotation', 10, 2, { roundsPlanned: 10, seeds }), 3);
  const rest = {};
  t.rounds.forEach((r, i) => {
    assert.equal(r.rest.length, 2);
    r.rest.forEach((p) => (rest[p] = (rest[p] || 0) + 1));
    if (i) assert.ok(!r.rest.some((p) => t.rounds[i - 1].rest.includes(p)), 'не отдыхает два матча подряд');
  });
  assert.ok(Math.max(...Object.values(rest)) - Math.min(...Object.values(rest)) <= 1);
  assert.equal(E.nextBlocker(t), '');
  E.nextRound(t, 5);
  assert.equal(t.rounds.length, 11);
  assert.equal(E.validate(tour('rotation', 8, 2)), 'Укажи число матчей');
});

test('ротация в рейтинге: сыграли ровно по рейтингу, рейтинг не плывёт; места по очкам', () => {
  const lv = { a: 2.4, b: 2.33, c: 2.31, d: 1.89, e: 1.87, f: 1.77, g: 1.59, h: 0.95 }, ids = Object.keys(lv);
  const raw = (p) => (lv[p] - E.RATING.base) / E.RATING.scale;
  const exact = (rounds) => rounds.flatMap((r) => r.matches.map((m) => {
    const d = raw(m.a[0]) + raw(m.a[1]) - raw(m.b[0]) - raw(m.b[1]);
    return [m.a, m.b, 8 + d / 2, 8 - d / 2];
  }));
  const tours = [];
  for (let i = 0; i < 6; i++) {
    const a = E.generate(tour('americano', 8, 2, { players: ids, roundsPlanned: 14 }), i + 1);
    tours.push({ id: 'a' + i, date: '2026-11-0' + (i + 1), format: 'americano', matches: exact(a.rounds), teams: null });
  }
  const rot = E.generate(tour('rotation', 8, 2, { players: ids, roundsPlanned: 12, seeds: lv }), 1);
  tours.push({ id: 'r', date: '2026-12-23', format: 'rotation', matches: exact(rot.rounds), teams: null });
  const st = E.rating(tours).steps.pop();
  for (const p of ids) assert.ok(Math.abs(st.rows[p].res - st.rows[p].before) < 1, p + ': сыграл около своего рейтинга, без стягивания к середине');
  assert.ok(E.levelOf(st.rows.a.res) > 2.2 && E.levelOf(st.rows.h.res) < 1.1);
  assert.equal(E.rankOf(tour('rotation', 8, 2, { rankBy: 'level' })), 'points');
});

test('шторки: onclick на фоне не возвращает false, иначе нажатие внутри отменяется (выбор фото, галочки)', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../docs/app.js'), 'utf8');
  assert.doesNotMatch(app, /\.on[a-z]+ = \([^)]*\) => [^{\n]*&&/);
});

test('пончик: каждый следующий укус съедает больше, последний почти всё', () => {
  const app = require('node:fs').readFileSync(require('node:path').join(__dirname, '../docs/app.js'), 'utf8');
  const code = app.slice(app.indexOf('  // Золотой пончик'), app.indexOf('  function donutSvg'));
  const area = new Function('E', code + '\nreturn BITE_AREA;')(E);
  assert.equal(area.length, 30);
  area.slice(1).forEach((v, i) => assert.ok(v > area[i], `укус ${i + 2}`));
  assert.ok(area[29] > 0.85, String(area[29]));
});
