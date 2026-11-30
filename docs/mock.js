// Тестовый режим: страница без ?api= гоняет настоящий apps_script/Code.gs на подделках Google и Telegram.
// Работает только локально из корня репозитория (python3 -m http.server), на GitHub Pages этих файлов нет
(function () {
  'use strict';
  const PEOPLE = ['Анна', 'Борис', 'Вера', 'Глеб', 'Дина', 'Егор', 'Жанна', 'Зоя', 'Илья', 'Кира'];
  let gs, fake;

  const loadScript = (src) => new Promise((ok, fail) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = ok;
    s.onerror = () => fail(new Error('Нет ' + src + ': тестовый режим работает только локально'));
    document.head.append(s);
  });

  const ready = (async () => {
    await loadScript('../test/fakes.js');
    const src = await (await fetch('../apps_script/Code.gs', { cache: 'no-store' })).text();
    fake = window.Fakes.create();
    gs = window.Fakes.load(src, fake.globals);
    Object.assign(fake.props, { BOT_TOKEN: 'test', ADMIN_ID: '1', CHAT_ID: '-100', CHAT_TITLE: 'Падел (тест)' });
    gs.setup();
  })();

  // После публикации опроса «голосуют» десять выдуманных людей, один передумывает
  function fakeVotes(pollId) {
    let id = 1000 + fake.tg.updates.length;
    PEOPLE.forEach((first, i) => fake.tg.updates.push({ update_id: id++, poll_answer: { poll_id: pollId, user: { id: 50 + i, first_name: first }, option_ids: [i === 2 ? 1 : 0] } }));
    fake.tg.updates.push({ update_id: id++, poll_answer: { poll_id: pollId, user: { id: 50, first_name: PEOPLE[0] }, option_ids: [] } });
  }

  window.MockApi = async (action, data) => {
    await ready;
    const out = JSON.parse(JSON.stringify(gs.handle(Object.assign({ action }, data))));
    if (action === 'publishPoll') fakeVotes(out.event.poll_id);
    const last = fake.tg.calls[fake.tg.calls.length - 1];
    if (last && /^send|^edit/.test(last.method)) console.log('[тест] в Telegram ушло:', last.method, last.payload);
    return out;
  };
})();
