// Правила мест перенесены из padel_cards/cards.py вместе с его проверками
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../docs/cards.js');

test('цвета по дню недели и чётности недели', () => {
  assert.deepEqual(['2026-12-01', '2026-12-04', '2026-12-08', '2026-12-11'].map((date) => C.eventColor({ date })), ['#6A45EE', '#11946A', '#0C73FE', '#FD8F22']);
  assert.equal(C.eventColor({ date: '2026-12-01', color: '#11946A' }), '#11946A', 'выбранный цвет главнее дня недели');
  assert.equal(C.eventColor({ date: '2026-12-01', color: 'red' }), '#6A45EE', 'цвет не из палитры не берём');
});

test('места и статусы как в cards.py', () => {
  assert.deepEqual(C.capacity({ courts: 2 }), [8, 8]);
  assert.deepEqual(C.capacity({ courts: 2, third: true }), [8, 12]);
  assert.deepEqual(C.capacity({ courts: 2, max: 10 }), [8, 10]);
  assert.deepEqual(C.status(3, 8, 8), ['Не хватает 5', 'Записано 3 из 8', true]);
  assert.deepEqual(C.status(6, 8, 8), ['Не хватает 2', 'Записано 6 из 8', true]);
  assert.deepEqual(C.status(8, 8, 8), ['Записано 8 из 8', '', true]);
  assert.deepEqual(C.status(10, 8, 8), ['Записано 10 из 8', '2 в запасе', true]);
  assert.deepEqual(C.status(8, 8, 12), ['Состав есть', 'Записано 8', false]);
  assert.deepEqual(C.status(10, 8, 12), ['Не хватает 2', 'Записано 10, 2 в запасе', true]);
  assert.equal(C.status(12, 8, 12)[0], 'Записано 12 из 12');
  assert.deepEqual([C.slots(3, 8, 8), C.slots(10, 8, 8), C.slots(10, 8, 12), C.slots(10, 8, 10)], [8, 10, 12, 10]);
  const res = (n, need, hi) => [...Array(n).keys()].map((i) => C.isRes(i, n, need, hi));
  assert.ok(!res(6, 8, 8).some(Boolean) && !res(10, 8, 10).some(Boolean));
  const want = Array(8).fill(false).concat([true, true]);
  assert.deepEqual(res(10, 8, 8), want);
  assert.deepEqual(res(10, 8, 12), want);
});

test('подпись опроса', () => {
  assert.equal(C.title({ date: '2026-12-08', time: '09:30', length: '1,5 часа' }), 'Вторник 8.12, 9:30-11:00');
  assert.equal(C.title({ date: '2026-12-01', time: '09:00', length: '2 часа' }), 'Вторник 1.12, 9:00-11:00');
});

test('порядок записи из журнала голосов', () => {
  const v = (seq, player_id, going) => ({ event_id: 'e1', seq: String(seq), player_id, going: String(going) });
  const votes = [v(1, 'a', 1), v(2, 'b', 1), v(3, 'c', 0), v(4, 'a', 0), v(5, 'd', 1), v(6, 'a', 1), v(7, 'b', 1), { event_id: 'e2', seq: '8', player_id: 'x', going: '1' }];
  // a отменил голос и вернулся: теперь он в конце; повторный голос b места не меняет
  assert.deepEqual(C.going(votes, 'e1'), ['b', 'd', 'a']);
  assert.deepEqual(C.going(votes.slice().reverse(), 'e1'), ['b', 'd', 'a'], 'порядок по seq, а не по строкам таблицы');
});

test('смена варианта: отмена и новый голос за 5 минут сохраняют место, позже человек встаёт в конец', () => {
  const t = (min) => new Date(Date.UTC(2026, 11, 8, 9, min)).toISOString();
  const v = (seq, player_id, going, min) => ({ event_id: 'e1', seq: String(seq), player_id, going: String(going), at: t(min) });
  const base = [v(1, 'a', 1, 0), v(2, 'b', 1, 0)];
  assert.deepEqual(C.going(base.concat(v(3, 'a', 0, 10), v(4, 'c', 1, 11), v(5, 'a', 1, 11)), 'e1'), ['a', 'b', 'c'], 'через минуту: место сохранилось, чужой голос между ними не мешает');
  assert.deepEqual(C.going(base.concat(v(3, 'a', 0, 10), v(4, 'a', 1, 15)), 'e1'), ['a', 'b'], 'ровно 5 минут ещё считаются');
  assert.deepEqual(C.going(base.concat(v(3, 'a', 0, 10), v(4, 'a', 1, 16)), 'e1'), ['b', 'a'], 'через 6 минут: в конец');
  assert.deepEqual(C.going(base.concat(v(3, 'a', 0, 10), v(4, 'a', 0, 11), v(5, 'a', 1, 12)), 'e1'), ['a', 'b'], 'выбрал «не иду» и вернулся в пределах 5 минут от отмены');
  assert.deepEqual(C.going(base.concat(v(3, 'a', 0, 10)), 'e1'), ['b'], 'отменил и не вернулся: его нет');
});
