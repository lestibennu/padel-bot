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
    assert.equal(new Set(playing).size, playing.length, `раунд ${i + 1}: игрок дважды`);
    assert.equal(playing.length + r.rest.length, n, `раунд ${i + 1}: потерялся игрок`);
    r.rest.forEach((p) => (rests[p] = (rests[p] || 0) + 1));
    const v = t.players.map((p) => rests[p] || 0);
    assert.ok(Math.max(...v) - Math.min(...v) <= 1, `раунд ${i + 1}: отдых неравный ${v}`);
  });
  return rests;
}

const fill = (t, rand) => t.rounds[t.rounds.length - 1].matches.forEach((m) => {
  m.sa = Math.floor(rand() * 17);
  m.sb = 16 - m.sa;
  if (t.format === 'king' && m.sa === m.sb) m.sa++;
});

test('американо 10 на 2 корта, 10 раундов: напарники без повторов, отдых поровну', () => {
  const t = E.generate(tour('americano', 10, 2, { roundsPlanned: 10 }), 1);
  assert.equal(t.rounds.length, 10);
  assert.ok(Object.values(partnerCounts(t)).every((v) => v === 1), 'напарник повторился');
  const rests = checkRests(t);
  assert.ok(t.players.every((p) => rests[p] === 2));
  assert.deepEqual(E.fairStops(t), [5, 10]);
  for (let i = 1; i < 10; i++) {
    const both = t.rounds[i].rest.filter((p) => t.rounds[i - 1].rest.includes(p));
    assert.equal(both.length, 0, `кто-то отдыхает два раунда подряд: ${i}`);
  }
});

for (const [n, courts, rounds, used] of [[4, 1, 3, 1], [5, 1, 5, 1], [6, 1, 6, 1], [7, 2, 7, 1], [8, 2, 7, 2], [9, 2, 9, 2], [11, 2, 11, 2], [12, 3, 11, 3], [13, 2, 13, 3 - 1]]) {
  test(`американо ${n} игроков, ${courts} корт(а), ${rounds} раундов`, () => {
    const t = E.generate(tour('americano', n, courts, { roundsPlanned: rounds }), 7);
    assert.equal(E.courtsUsed(t), used);
    assert.ok(t.rounds.every((r) => r.matches.length === used));
    checkRests(t);
    const rep = Object.values(partnerCounts(t)).filter((v) => v > 1).length;
    assert.equal(rep, 0, `повторы напарников: ${rep}`);
    assert.ok(E.fairStops(t).includes(rounds), 'в конце все сыграли поровну');
  });
}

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

test('круговой 6 пар на 2 корта: все 15 встреч, пара не играет дважды за раунд', () => {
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
  const p = tour('roundrobin', 6, 2, { teams: [['p1', 'p2'], ['p3', 'p4'], ['p5', 'p6']] });
  p.rounds = [
    { matches: [{ court: 1, ta: 0, tb: 1, a: ['p1', 'p2'], b: ['p3', 'p4'], sa: 8, sb: 8 }], rest: ['p5', 'p6'] },
    { matches: [{ court: 1, ta: 2, tb: 0, a: ['p5', 'p6'], b: ['p1', 'p2'], sa: 10, sb: 6 }], rest: ['p3', 'p4'] },
  ];
  assert.deepEqual(E.standings(p).map((x) => x.id), [2, 1, 0]);
});

test('тексты в чат: без длинного тире и точки-разделителя', () => {
  const t = E.generate(tour('americano', 10, 2, { roundsPlanned: 10, start: '09:05', minutes: 11 }), 1);
  fill(t, E.rng(1));
  const s = E.scheduleText(t, (x) => x) + E.resultsText(t, (x) => x);
  assert.ok(!/[—·]/.test(s));
  assert.match(s, /Раунд 2, 9:16/);
  const rr = E.generate(tour('roundrobin', 10, 2), 1);
  assert.match(E.scheduleText(rr, (x) => x), /Пары:\n1\. p1 \+ p2/);
});

test('проверки ввода', () => {
  assert.throws(() => E.generate(tour('americano', 3, 1, { roundsPlanned: 3 })), /хотя бы 4/);
  assert.throws(() => E.generate(tour('americano', 8, 2)), /число раундов/);
  assert.equal(E.plural(1, 'гейм', 'гейма', 'геймов'), 'гейм');
  assert.equal(E.plural(12, 'гейм', 'гейма', 'геймов'), 'геймов');
  assert.equal(E.SCORING.games.text(2), 'ровно 2 гейма');
});
