// Турнирный движок падела: расписание, следующий матч, таблица, тексты в чат.
// Без DOM и сети: работает и в странице (window.Engine), и в node (тесты в test/).
(function (root) {
  'use strict';

  const FORMATS = {
    americano: {
      title: 'Американо', pairs: false, dynamic: false, about: 'каждый сам за себя, напарники меняются каждый матч',
      rules: 'Каждый играет сам за себя. Всё расписание составляется сразу: в каждом матче новый напарник и новые соперники. Счёт матча получают оба игрока пары: при 10:6 победители получают по 10 очков, проигравшие по 6. Если игроков больше, чем мест на кортах, отдыхают по очереди. Побеждает тот, у кого больше очков',
    },
    mexicano: {
      title: 'Мексиканка', pairs: false, dynamic: true, about: 'каждый сам за себя, после каждого матча соперников сводят по таблице',
      rules: 'Каждый сам за себя, очки как в американо. Первый матч случайный, следующий составляется после счёта: четвёрки берутся по местам в таблице, а при местах по уровню игры по очкам. 1-е и 3-е место играют против 2-го и 4-го. Сильные встречаются с сильными, матчи выходят ровнее',
    },
    rotation: {
      title: 'Ротация по рейтингу', pairs: false, dynamic: false, about: 'каждый сам за себя, в каждом матче пары ровные по рейтингу, напарники меняются',
      rules: 'Каждый играет сам за себя, очки как в американо. Всё расписание составляется сразу по рейтингу на момент создания: пары собираются так, чтобы на каждом корте соперники были как можно ровнее, поэтому сильный обычно играет со слабым. Допуск задаёт, насколько неровным может быть корт: 0,1 по рейтингу пары это около очка разницы на 16. Корт неровнее допуска не появится, а в его пределах приложение берёт тех напарников, с кем ещё не играли. Чем меньше допуск, тем ровнее корты и тем чаще повторяются напарники. Места по очкам: на каждом корте пары примерно равны по рейтингу, поэтому очки показывают, кто сыграл выше своего рейтинга, и выиграть может любой',
    },
    roundrobin: {
      title: 'Круговой парами', pairs: true, teamTable: true, dynamic: false, about: 'пары постоянные, каждая играет с каждой',
      rules: 'Пары постоянные на весь турнир, каждая пара играет с каждой. Места по победам, ничья считается за половину победы, при равенстве выше доля набранных очков, дальше личные встречи, а если и они равны, пары делят место. Если игроков нечётное число, трое играют одной командой и выходят по очереди',
    },
    fixed: {
      title: 'Фиксированные пары', pairs: true, dynamic: false, about: 'пары и соперники не меняются, на каждом корте весь турнир одна и та же четвёрка',
      rules: 'Пары и соперники постоянные, случайного ничего нет. Пары 1 и 2 всегда играют на корте 1, пары 3 и 4 на корте 2 и так далее. Если пар больше, чем мест на кортах, лишние отдыхают по очереди с конца списка. Если игроков нечётное число, трое играют одной командой и выходят по очереди. По ходу игры можно поменять любых двоих в матче, например, кто играет, а кто ждёт. Таблица по игрокам: замены не путают очки',
    },
    king: {
      title: 'Король корта', pairs: true, teamTable: true, dynamic: true, about: 'пары постоянные, победители поднимаются на корт выше, проигравшие спускаются',
      rules: 'Пары постоянные. Следующий матч составляется после счёта: победители поднимаются на корт выше, проигравшие спускаются. Победитель верхнего корта остаётся, проигравший на нижнем уходит в очередь, если она есть. На одном корте это «победитель остаётся». Ничьих не бывает, нужен победитель',
    },
    game: {
      title: 'Игра', pairs: false, dynamic: true, about: 'просто играем: пары и порядок задаёшь сам, матчи добавляются по ходу',
      rules: 'Без формата турнира. Пары постоянные (в новый матч заходит пара, которая дольше ждала, соперники подбираются так, чтобы встречались реже) или меняются (новый матч повторяет прошлый). Любого игрока в матче можно заменить нажатием. Мест и медалей нет: в таблице матчи, победы и выигранные геймы или очки',
    },
  };

  const plural = (n, one, few, many) => {
    const a = n % 10, b = n % 100;
    return a === 1 && b !== 11 ? one : a >= 2 && a <= 4 && (b < 12 || b > 14) ? few : many;
  };

  // sum: счёт в сумме равен N. race: кто первым набрал N; в сете бывает 7:5, поэтому больше N не ошибка.
  // unit: в чём счёт. Очки и геймы в статистике не смешиваем. Очко это один розыгрыш мяча
  const SCORING = {
    total: {
      title: 'Очки: N на матч', kind: 'sum', unit: 'points', target: 16, text: (n) => `${n} ${plural(n, 'очко', 'очка', 'очков')} на матч`,
      rules: 'Играете ровно N очков. Очко это один розыгрыш мяча, его получает пара, которая розыгрыш выиграла. Геймов нет, счёт сразу в очках: при N = 16 бывает 10:6, 9:7, ничья 8:8. Все матчи идут примерно одинаковое время, поэтому так обычно играют американо и мексиканку',
    },
    first: {
      title: 'Очки: до N', kind: 'race', unit: 'points', target: 16, text: (n) => `до ${n} ${plural(n, 'очка', 'очков', 'очков')}`,
      rules: 'Матч идёт, пока одна пара не наберёт N очков: 16:9, 16:15. Ничьих нет, но длина матча плавает: 16:2 короче, чем 16:15',
    },
    games: {
      title: 'Геймы: N на матч', kind: 'sum', unit: 'games', target: 6, text: (n) => `${n} ${plural(n, 'гейм', 'гейма', 'геймов')} на матч`,
      rules: 'Играете ровно N геймов, в счёт идут выигранные геймы: при N = 6 бывает 4:2, 5:1, ничья 3:3. Как устроен гейм и что делать при 40:40, ниже',
    },
    bestof: {
      title: 'Геймы: сет до N', kind: 'race', unit: 'games', target: 6, text: (n) => `сет до ${n} ${plural(n, 'гейма', 'геймов', 'геймов')}`,
      rules: 'Обычный сет: побеждает пара, которая первой выиграла N геймов с перевесом в 2. Сет до 6 по правилам FIP: при 5:5 играют до 7 (7:5), при 6:6 тай-брейк, сет заканчивается 7:6. Мини-сет до 4: при 4:4 тай-брейк. Ничьих нет',
    },
  };

  // Что делать при 40:40 в геймах. Выбирают при создании турнира, по умолчанию золотой мяч
  const DEUCE = {
    golden: { title: 'Золотой мяч', text: 'при 40:40 золотой мяч' },
    star: { title: 'Star Point', text: 'при 40:40 Star Point' },
    adv: { title: 'Больше-меньше', text: 'при 40:40 больше-меньше' },
  };

  // Как устроены гейм, сет и тай-брейк. Источник: FIP Rules of Padel, редакция 01.01.2026, Rule 1 и смена сторон
  const GAME_RULES = [
    ['Гейм', 'Очки в гейме: 15, 30, 40, гейм. Счёта 45 нет: после 40 следующее выигранное очко забирает гейм. При 40:40 говорят «ровно», дальше одно из трёх правил ниже, о нём договариваются до матча'],
    ['Больше-меньше', 'Классика. После «ровно» выиграл очко, у тебя «больше», выиграл следующее, гейм твой. Проиграл, снова «ровно». Нужно два очка подряд, поэтому гейм может тянуться сколько угодно'],
    ['Золотой мяч', 'При 40:40 разыгрывают одно решающее очко, кто его выиграл, тот взял гейм. Принимающая пара выбирает, кто из них принимает: справа или слева. Самый быстрый вариант'],
    ['Star Point', 'Правило FIP с 2026 года, середина между двумя первыми. Сначала дважды играют «больше-меньше». Если и после второго «больше» снова «ровно», третье 40:40 решает одно очко, как золотой мяч. Сторону приёма тоже выбирает принимающая пара'],
    ['Сет', 'До 6 геймов с перевесом в 2. При 5:5 играют ещё два гейма, до 7:5. При 6:6 тай-брейк. Стороной корта меняются после 1-го, 3-го и каждого следующего нечётного гейма'],
    ['Тай-брейк', 'Счёт обычными числами: 1, 2, 3. Побеждает тот, кто первым набрал 7 с перевесом в 2: 7:5, 8:6, 10:8. Первым подаёт тот, чья очередь: одну подачу справа. Дальше подают по две подачи по очереди. Стороной меняются каждые 6 очков. Сет записывают 7:6'],
    ['Короткие варианты', 'Правила FIP разрешают договориться заранее: мини-сет до 4 геймов (при 4:4 тай-брейк) или супер тай-брейк до 10 очков с перевесом в 2 вместо решающего сета'],
  ];

  const filled = (x) => x != null && x !== '';
  // Счёт матча для таблиц и статистики. Не доиграли и вписали только одно поле: второе считаем нулём, «1 : пусто» это 1:0
  const scoreOf = (m) => (filled(m.sa) || filled(m.sb) ? [filled(m.sa) ? Number(m.sa) : 0, filled(m.sb) ? Number(m.sb) : 0] : null);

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

  // Отдых при N игроках на C кортах за R матчей. Отдых идёт по кругу, разница между игроками не больше одного раза,
  // поэтому поровну выходит, только когда матчей кратно cycle
  function restPlan(N, C, R) {
    const k = Math.max(0, N - 4 * C), total = k * R, low = Math.floor(total / N);
    const cycle = k ? N / gcd(N, k) : 1;
    return { k, cycle, low, extra: total % N, fair: total % N === 0 };
  }

  // Сколько матчей успеть за время. Темп по опыту Кости (14.12): «за 1,5 часа спокойно 9 матчей по 16 очков».
  // Розыгрыш очка с подачей и сбором мячей 34 с, переход между матчами 45 с: 16 очков = 9 мин 49 с, 9 матчей = 88 мин.
  // Корты играют одновременно, поэтому время матча от числа игроков не зависит
  const PACE = { point: 34, gap: 45 };

  // Сколько розыгрышей в среднем до победы, первый до n, каждый розыгрыш 50 на 50. lead2: с перевесом в 2
  function raceLen(n, lead2) {
    const memo = {};
    const f = (a, b) => {
      if (lead2 ? Math.max(a, b) >= n && Math.abs(a - b) >= 2 : Math.max(a, b) >= n) return 0;
      if (lead2 && a === b && a >= n - 1) return 4; // ровно с перевесом в 2: 2 + 0,5 × снова ровно
      const k = a + '|' + b;
      return k in memo ? memo[k] : (memo[k] = 1 + (f(a + 1, b) + f(a, b + 1)) / 2);
    };
    return f(0, 0);
  }
  // Гейм: золотой мяч это первый до 4. Больше-меньше: с перевесом в 2. Star Point: после двух «ровно» решающий мяч,
  // от 40:40 в среднем 3,25 розыгрыша вместо 4, а до 40:40 доходит 20 геймов из 64
  const gameLen = (deuce) => (deuce === 'adv' ? raceLen(4, true) : deuce === 'star' ? raceLen(4, true) - (20 / 64) * 0.75 : raceLen(4, false));
  // Сет до N геймов по FIP: с перевесом в 2, при N:N тай-брейк до 7 с перевесом в 2. Короткий сет (до 2, до 3)
  // играют без перевеса: кто первый выиграл N геймов
  function setLen(n, deuce) {
    const g = gameLen(deuce), tb = raceLen(7, true), memo = {};
    if (n < 4) return raceLen(n, false) * g;
    const f = (a, b) => {
      if (Math.max(a, b) >= n && Math.abs(a - b) >= 2) return 0;
      if (a === n && b === n) return tb;
      const k = a + '|' + b;
      return k in memo ? memo[k] : (memo[k] = g + (f(a + 1, b) + f(a, b + 1)) / 2);
    };
    return f(0, 0);
  }
  // Розыгрышей в матче: «N на матч» ровно N очков, остальное в среднем при равных парах (неравные матчи короче)
  function ralliesOf(sc) {
    const n = Number(sc.target) || 1;
    return sc.type === 'total' ? n : sc.type === 'first' ? raceLen(n, false) : sc.type === 'games' ? n * gameLen(sc.deuce) : setLen(n, sc.deuce);
  }
  // Матч вместе с переходом, в секундах
  // k: ваш темп из paceOf, 1 значит как в PACE
  const matchSec = (sc, k = 1) => Math.round((ralliesOf(sc) * PACE.point + PACE.gap) * k);
  // Сколько матчей влезает в minutes
  const roundsIn = (minutes, sc, k = 1) => Math.floor((minutes * 60) / matchSec(sc, k));

  // Темп по турнирам с записанным временем: во сколько раз раунд дольше (больше 1) или короче, чем по PACE.
  // Заведённый темп считается ещё одним турниром: после первого вечера выходит середина между ним и сыгранным.
  // Берём последние 5. Меньше 3 раундов или темп вдвое-втрое мимо (турнир создали накануне) не считаем
  function paceOf(tours) {
    const fs = tours.filter((t) => t.started && t.ended && t.scoring && SCORING[t.scoring.type])
      .sort((a, b) => (a.started < b.started ? -1 : 1))
      .map((t) => {
        const n = (t.rounds || []).filter(roundDone).length, sec = (Date.parse(t.ended) - Date.parse(t.started)) / 1000;
        return n >= 3 ? sec / n / matchSec(t.scoring) : NaN;
      })
      .filter((f) => f > 0.4 && f < 2.5)
      .slice(-5);
    return { k: (1 + fs.reduce((s, f) => s + f, 0)) / (1 + fs.length), n: fs.length };
  }

  // Матчей по умолчанию: целое число кругов отдыха и не меньше 10, а если круг длинный, то один круг
  function defaultRounds(N, C) {
    const { cycle } = restPlan(N, C, 1);
    return cycle >= 7 ? cycle : cycle * Math.ceil(10 / cycle);
  }

  // Римские цифры для любого n ≥ 1. С 4000 тысячи пишутся с чертой сверху: I̅V̅ = 4000, вторая черта умножает ещё на 1000
  const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
  function roman(n) {
    if (n >= 4000) return roman(Math.floor(n / 1000)).replace(/[IVXLCDM]\u0305*/g, '$&\u0305') + (n % 1000 ? roman(n % 1000) : '');
    return ROMAN.reduce((s, [v, c]) => { for (; n >= v; n -= v) s += c; return s; }, '');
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
    if ((t.format === 'americano' || t.format === 'fixed' || t.format === 'rotation') && !(t.roundsPlanned >= 1)) return 'Укажи число матчей';
    if (t.format === 'game' && t.mode === 'fixed' && !(t.pairs && t.pairs.length >= 2)) return 'Составь хотя бы 2 пары';
    return '';
  }

  // Кто отдыхает: у кого меньше всего отдыхов, а при равенстве не тот, кто отдыхал в прошлом матче.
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

  // Идеальные таблицы американо (whist): с каждым в паре ровно 1 раз и против каждого ровно 2 раза.
  // Бывают, когда играют все (игроков = 4 × корта) или отдыхает один (4 × корта + 1). Найдены перебором, проверка в тестах.
  // Строка = матч, символ = номер игрока в base36, по четыре на корт: a1 a2 b1 b2. Отжиг такого не находит:
  // 01.12 у 9 игроков пять пар так ни разу и не сыграли друг против друга, а кто-то встретился 4 раза
  const WHIST = {
    5: '1423 2034 3140 4201 0312',
    8: '01243657 12354067 23465107 34506217 45610327 56021437 60132547',
    9: '12364857 20475638 01583746 45607281 53718062 34826170 78031524 86142305 67250413',
    12: '0125378a496b 123648905a7b 234759a1608b 34586a02719b 4569701382ab 567a8124930b 67809235a41b 7891a346052b 89a20457163b 9a031568274b a0142679385b',
    13: '14273c685b9a 253840796cab 3649518a70bc 475a629b81c0 586b73ac9201 697c84b0a312 7a8095c1b423 8b91a602c534 9ca2b7130645 a0b3c8241756 b1c409352867 c2051a463978 03162b574a89',
  };
  const whist = (N, C) => (WHIST[N] && N >> 2 === C ? WHIST[N].split(' ').map((r) => [...r].map((c) => parseInt(c, 36))) : []);

  // Американо: сначала идеальная таблица, если она есть (игроки на номера случайно). Матчи сверх неё или все, если таблицы нет:
  // отдых по кругу, затем отжиг, чтобы напарники не повторялись, а соперники были разные
  // Ротация по рейтингу: неровность корта = разница средних рейтингов пар по t.seeds (рейтинг на момент создания),
  // пары по среднему подряд, на корт соседние. Допуск t.tolerance: из разбиений, где самый неровный корт не больше допуска
  // (или самый ровный из возможных, если в допуск не влезает ни одно), берём с меньшим числом повторов напарников, при равенстве ровнее.
  // Штраф за повтор пары не запрещал, а откладывал: на длинном турнире слабейший всё равно попадал к слабому.
  // Модель 22.12 (research/rotation_tolerance_sim.js): допуск 0,2 на составе Кости, Настя только с тройкой сильных, 5 напарников из 7
  const ROTATION = { tolerance: 0.2, tolerances: [0.1, 0.2, 0.3, 0.4, 0.6], brute: 12 };
  function* pairings(xs) {
    if (!xs.length) { yield []; return; }
    const [a, ...r] = xs;
    for (let i = 0; i < r.length; i++) for (const m of pairings(r.filter((_, j) => j !== i))) yield [[a, r[i]], ...m];
  }
  function rotationNext(t, rand) {
    const C = courtsUsed(t), k = t.players.length - 4 * C, seeds = t.seeds || {};
    const known = t.players.filter((p) => p in seeds), avg = known.length ? known.reduce((x, p) => x + seeds[p], 0) / known.length : 0;
    const lv = (p) => (p in seeds ? seeds[p] : avg), mean = (pr) => (lv(pr[0]) + lv(pr[1])) / 2;
    const restCount = {}, together = {};
    t.rounds.forEach((r) => {
      r.rest.forEach((p) => (restCount[p] = (restCount[p] || 0) + 1));
      r.matches.forEach((m) => [m.a, m.b].forEach((x) => (together[key(x[0], x[1])] = (together[key(x[0], x[1])] || 0) + 1)));
    });
    const last = t.rounds.length ? t.rounds[t.rounds.length - 1].rest : [];
    const rest = new Set(pickRest(t.players, k, restCount, last, rand));
    const act = t.players.filter((p) => !rest.has(p)).sort((x, y) => lv(y) - lv(x));
    const worst = (ps) => {
      const v = ps.map(mean).sort((x, y) => y - x);
      let w = 0;
      for (let c = 0; c + 1 < v.length; c += 2) w = Math.max(w, v[c] - v[c + 1]);
      return w;
    };
    const repeats = (ps) => ps.reduce((x, pr) => x + (together[key(pr[0], pr[1])] || 0), 0);
    let best = null;
    // shortcut: перебор до 12 человек на кортах (10 395 разбиений); с 4 кортов змейка без учёта повторов, сделать жадный подбор, если столько придёт
    if (act.length <= ROTATION.brute) {
      const all = [...pairings(act)].map((ps) => ({ ps, w: worst(ps), r: repeats(ps) }));
      const lim = Math.max(t.tolerance != null ? t.tolerance : ROTATION.tolerance, Math.min(...all.map((x) => x.w))) + 1e-9;
      best = all.filter((x) => x.w <= lim).reduce((b, x) => (!b || x.r < b.r || (x.r === b.r && x.w < b.w - 1e-9) ? x : b), null).ps;
    } else { const s = act.slice(); best = []; while (s.length) best.push([s.shift(), s.pop()]); }
    best.sort((x, y) => mean(y) - mean(x));
    return withRest(t, Array.from({ length: C }, (_, c) => blank({ court: c + 1, a: best[2 * c], b: best[2 * c + 1] })));
  }
  function rotation(t, rand) {
    const plan = Object.assign({}, t, { rounds: [] });
    for (let r = 0; r < t.roundsPlanned; r++) plan.rounds.push(rotationNext(plan, rand));
    return plan.rounds;
  }

  function americano(t, rand) {
    const ids = t.players, N = ids.length, C = courtsUsed(t), k = N - 4 * C;
    const table = whist(N, C), seat = table.length ? shuffle(ids.map((p, i) => i), rand) : [];
    const restCount = {}, plan = [];
    let last = [];
    for (let r = 0; r < t.roundsPlanned; r++) {
      const act = r < table.length ? table[r].map((x) => seat[x]) : null;
      const rest = act ? ids.filter((p, i) => !act.includes(i)) : pickRest(ids, k, restCount, last, rand);
      rest.forEach((p) => (restCount[p] = (restCount[p] || 0) + 1));
      last = rest;
      const restSet = new Set(rest);
      plan.push(act || shuffle(ids.map((p, i) => i).filter((i) => !restSet.has(ids[i])), rand));
    }
    optimize(plan, N, C, rand, Math.min(table.length, plan.length));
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

  // Ходы: поменять местами двух игроков или две пары с разных кортов. Второй ход напарников не ломает, меняет только соперников:
  // без него отжиг застревал, и у 10 игроков на 10 матчей в среднем 3 пары ни разу не играли друг против друга (с ним 1)
  // from: первые матчи из идеальной таблицы не трогаем, но штраф считаем по всем
  function optimize(plan, N, C, rand, from) {
    const n = plan.length - from;
    if (n <= 0 || C === 0) return;
    let cur = cost(plan, N, C), T = 20;
    const iters = 4000 * n;
    for (let it = 0; it < iters; it++) {
      const r = plan[from + Math.floor(rand() * n)];
      let sw;
      if (C > 1 && rand() < 0.5) {
        const p = Math.floor(rand() * 2 * C), q = Math.floor(rand() * 2 * C);
        if (p >> 1 === q >> 1) continue;
        sw = [[2 * p, 2 * q], [2 * p + 1, 2 * q + 1]];
      } else {
        const x = Math.floor(rand() * r.length), y = Math.floor(rand() * r.length);
        if (x === y) continue;
        sw = [[x, y]];
      }
      const flip = () => sw.forEach(([x, y]) => ([r[x], r[y]] = [r[y], r[x]]));
      flip();
      const next = cost(plan, N, C);
      if (next <= cur || rand() < Math.exp((cur - next) / T)) cur = next;
      else flip();
      T = Math.max(0.05, T * 0.9995);
    }
  }

  // «+ Матч» в американо: отдых по очереди, четвёрки и пары перебором с наименьшим штрафом по всем прошлым матчам, как в cost:
  // повтор напарника в 50 раз хуже лишней встречи с соперником. Раньше четвёрки были случайными, и напарники шли по третьему разу (25.12)
  function americanoNext(t, rand) {
    const C = courtsUsed(t), k = t.players.length - 4 * C, restCount = {}, part = {}, opp = {};
    const inc = (o, x, y) => (o[key(x, y)] = (o[key(x, y)] || 0) + 1);
    t.rounds.forEach((r) => {
      r.rest.forEach((p) => (restCount[p] = (restCount[p] || 0) + 1));
      r.matches.forEach((m) => { [m.a, m.b].forEach((s) => s.length === 2 && inc(part, s[0], s[1])); m.a.forEach((x) => m.b.forEach((y) => inc(opp, x, y))); });
    });
    const last = t.rounds.length ? t.rounds[t.rounds.length - 1].rest : [];
    const rest = new Set(pickRest(t.players, k, restCount, last, rand));
    const act = shuffle(t.players.filter((p) => !rest.has(p)), rand), ix = act.map((_, i) => i);
    const P = act.map((x) => act.map((y) => part[key(x, y)] || 0)), O = act.map((x) => act.map((y) => opp[key(x, y)] || 0));
    let best = null, low = Infinity, seen = 0;
    // shortcut: с 4 кортов (16 человек на кортах) перебор обрезан на 20 000 разбиений, сделать отжиг, если столько придёт
    for (const ps of pairings(ix)) {
      if (++seen > 20000) break;
      const base = ps.reduce((s, [x, y]) => s + 50 * P[x][y], 0);
      if (base >= low) continue;
      for (const ms of pairings(ps.map((_, i) => i))) {
        const c = ms.reduce((s, [i, j]) => s + ps[i].reduce((s2, x) => s2 + ps[j].reduce((s3, y) => s3 + O[x][y], 0), 0), base);
        if (c < low) { low = c; best = ms.map(([i, j]) => [ps[i], ps[j]]); }
      }
    }
    return withRest(t, best.map(([a, b], c) => blank({ court: c + 1, a: a.map((i) => act[i]), b: b.map((i) => act[i]) })));
  }

  // Мексиканка: первый матч случайный, дальше четвёрки по местам в таблице: 1-е и 3-е место против 2-го и 4-го.
  // Если такие напарники уже играли вместе, берём другую расстановку. Если повтор везде (из этих четверых любые двое
  // уже были в паре), берём ту, где напарники были вместе давнее всего: иначе тот же матч мог повториться подряд (04.12)
  function mexicanoNext(t, rand) {
    const C = courtsUsed(t), k = t.players.length - 4 * C;
    const restCount = {}, partners = {}, lastTogether = {};
    t.rounds.forEach((r, ri) => {
      r.rest.forEach((p) => (restCount[p] = (restCount[p] || 0) + 1));
      for (const m of r.matches) for (const s of [m.a, m.b]) {
        partners[key(s[0], s[1])] = (partners[key(s[0], s[1])] || 0) + 1;
        lastTogether[key(s[0], s[1])] = ri + 1;
      }
    });
    const last = t.rounds.length ? t.rounds[t.rounds.length - 1].rest : [];
    const rest = new Set(pickRest(t.players, k, restCount, last, rand));
    let act = t.players.filter((p) => !rest.has(p));
    if (!t.rounds.length) act = shuffle(act, rand);
    else {
      // При местах по уровню игры четвёрки всё равно по очкам: за первые матчи уровень почти случаен,
      // и корты по нему ставились хуже, чем по очкам (модель 18.12, research/mex_level_sim.js)
      const place = {};
      standings(rankOf(t) === 'level' ? Object.assign({}, t, { rankBy: 'points' }) : t).forEach((row, i) => (place[row.id] = i));
      act.sort((x, y) => place[x] - place[y]);
    }
    const matches = [];
    for (let c = 0; c < C; c++) {
      const [p1, p2, p3, p4] = act.slice(4 * c, 4 * c + 4);
      const options = [[[p1, p3], [p2, p4]], [[p1, p4], [p2, p3]], [[p1, p2], [p3, p4]]];
      const rep = (o) => (partners[key(o[0][0], o[0][1])] || 0) + (partners[key(o[1][0], o[1][1])] || 0);
      const recent = (o) => Math.max(lastTogether[key(o[0][0], o[0][1])] || 0, lastTogether[key(o[1][0], o[1][1])] || 0);
      const best = options.reduce((b, o) => (rep(o) < rep(b) || (rep(o) === rep(b) && recent(o) < recent(b)) ? o : b));
      matches.push(blank({ court: c + 1, a: best[0], b: best[1] }));
    }
    return withRest(t, matches);
  }

  // Круговой: каждая пара с каждой (метод круга), встречи раскладываем по кортам, пара не играет дважды за матч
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

  // Сколько пар отдыхает каждый матч в «Фиксированных парах» и через сколько матчей отдых выравнивается
  function fixedPlan(P, C) {
    const M = Math.min(C, Math.floor(P / 2)), k = P - 2 * M;
    return { M, k, cycle: k ? P / gcd(P, k) : 1 };
  }

  // Фиксированные пары: пары по порядку, 1 и 2 на корте 1, 3 и 4 на корте 2. Лишние пары отдыхают по очереди с конца списка,
  // остальные играют в том же порядке. Случайности нет. В тройке выходит тот, кто играл меньше
  function fixedRounds(t) {
    const P = t.teams.length, { M, k } = fixedPlan(P, t.courts), played = {};
    return Array.from({ length: t.roundsPlanned }, (_, r) => {
      const rest = new Set(Array.from({ length: k }, (_, j) => (((P - 1 - r * k - j) % P) + P) % P));
      const on = [...Array(P).keys()].filter((i) => !rest.has(i));
      return withRest(t, Array.from({ length: M }, (_, i) => blank({
        court: i + 1, ta: on[2 * i], tb: on[2 * i + 1], a: lineup(t.teams[on[2 * i]], played), b: lineup(t.teams[on[2 * i + 1]], played),
      })));
    });
  }

  // Поменять двух игроков местами в матче ri: только в нём или в нём и во всех следующих.
  // Счёт остаётся у матча: так же исправляют ошибку, кто на самом деле играл. «И дальше» в форматах с парами меняет и состав пар
  function swapPlayers(t, ri, x, y, onward) {
    const sw = (id) => (id === x ? y : id === y ? x : id);
    t.rounds.forEach((r, i) => {
      if (i < ri || (i > ri && !onward)) return;
      r.matches.forEach((m) => {
        m.a = m.a.map(sw);
        m.b = m.b.map(sw);
      });
      r.rest = r.rest.map(sw);
    });
    if (onward && FORMATS[t.format].pairs) t.teams = t.teams.map((team) => team.map(sw));
    // в игре с постоянными парами «и дальше» меняет и саму пару: следующие матчи подставятся уже с заменой
    if (onward && t.pairs) t.pairs = t.pairs.map((p) => p.map(sw));
    return t;
  }

  // Следующий матч игры. Постоянные пары (mode fixed, t.pairs): играют пары, которые играли меньше и дольше ждут,
  // соперники с самыми редкими встречами; у трёх пар на одном корте выходит круг 1:2, 1:3, 2:3.
  // Пары меняются: новый матч повторяет прошлый, кого поменять, меняют нажатием; первый матч по порядку игроков
  function gameNext(t) {
    const mk = (a, b) => ({ court: 0, a, b, sa: null, sb: null });
    let matches;
    if (t.mode === 'fixed') {
      const n = t.pairs.length, key = (p) => p.slice().sort().join('|'), idx = {};
      t.pairs.forEach((p, i) => (idx[key(p)] = i));
      const played = Array(n).fill(0), last = Array(n).fill(-1), met = {};
      t.rounds.forEach((r, ri) => r.matches.forEach((m) => {
        const a = idx[key(m.a)], b = idx[key(m.b)];
        [a, b].forEach((i) => { if (i != null) { played[i]++; last[i] = ri; } });
        if (a != null && b != null) met[Math.min(a, b) + '-' + Math.max(a, b)] = (met[Math.min(a, b) + '-' + Math.max(a, b)] || 0) + 1;
      }));
      // перебираем все расстановки на корты: сначала кто меньше играл, потом пары, которые ещё не встречались, потом кто дольше отдыхал.
      // Раньше сначала выбирали, кто выходит, и только среди них новые встречи: 4 пары на 1 корте ходили по кругу 1-2, 3-4
      const M = Math.min(t.courts, Math.floor(n / 2)), seen = (a, b) => met[Math.min(a, b) + '-' + Math.max(a, b)] || 0;
      const score = (acc) => acc.reduce((s, [a, b]) => [s[0] + played[a] + played[b], s[1] + seen(a, b), s[2] + last[a] + last[b]], [0, 0, 0]);
      const better = (x, y) => (x[0] - y[0] || x[1] - y[1] || x[2] - y[2]) < 0;
      let best = null;
      const pick = (left, acc, rests) => {
        if (acc.length === M) {
          const s = score(acc);
          if (!best || better(s, best.s)) best = { s, acc };
          return;
        }
        if (left.length < 2) return;
        const [a, ...others] = left;
        others.forEach((b, j) => pick(others.filter((_, x) => x !== j), acc.concat([[a, b]]), rests));
        if (rests > 0) pick(others, acc, rests - 1);
      };
      pick([...Array(n).keys()], [], n - 2 * M);
      matches = best.acc.map(([a, b]) => mk(t.pairs[a].slice(), t.pairs[b].slice()));
    } else {
      const prev = t.rounds[t.rounds.length - 1];
      if (prev) matches = prev.matches.map((m) => mk(m.a.slice(), m.b.slice()));
      else {
        matches = [];
        for (let c = 0; c < Math.min(t.courts, Math.floor(t.players.length / 4)); c++) matches.push(mk(t.players.slice(c * 4, c * 4 + 2), t.players.slice(c * 4 + 2, c * 4 + 4)));
      }
    }
    matches.forEach((m, i) => (m.court = i + 1));
    const busy = new Set(matches.flatMap((m) => m.a.concat(m.b)));
    return { matches, rest: t.players.filter((p) => !busy.has(p)) };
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

  // Кто сколько играет и отдыхает в уже составленных матчах. Игрок тройки, который пропускает матч, тоже отдыхает
  function participation(t) {
    const rows = {};
    t.players.forEach((p) => (rows[p] = { id: p, played: 0, rested: 0 }));
    for (const r of t.rounds) {
      const busy = new Set(r.matches.flatMap((m) => m.a.concat(m.b)));
      t.players.forEach((p) => (busy.has(p) ? rows[p].played++ : rows[p].rested++));
    }
    return t.players.map((p) => rows[p]);
  }

  // Мексиканка: через сколько ещё матчей все сыграют поровну, если отдыхают те, кто отдыхал меньше (как в mexicanoNext).
  // 0: уже поровну, null: само не выровняется (никто не отдыхает, а разница уже есть)
  function evenIn(t) {
    const k = t.players.length - 4 * courtsUsed(t), rest = participation(t).map((x) => x.rested).sort((a, b) => a - b);
    for (let m = 0; m < 1000; m++) {
      if (rest[0] === rest[rest.length - 1]) return m;
      if (k <= 0) return null;
      for (let i = 0; i < k; i++) rest[i]++;
      rest.sort((a, b) => a - b);
    }
    return null;
  }

  // Напарники, которые встречаются больше одного раза: [игрок, игрок, сколько раз]
  function partnerRepeats(t) {
    const c = {};
    for (const r of t.rounds) for (const m of r.matches) for (const s of [m.a, m.b]) c[key(s[0], s[1])] = (c[key(s[0], s[1])] || 0) + 1;
    return Object.entries(c).filter(([, n]) => n > 1).map(([k, n]) => k.split('|').concat(n));
  }

  // Почему нельзя сделать следующий матч, или пусто, если можно
  function nextBlocker(t) {
    // в игре и американо («+ Матч», лишний матч к расписанию) матчи добавляют по ходу, счёт прошлого для этого не нужен
    if (t.format === 'game' || t.format === 'americano' || t.format === 'rotation') return '';
    if (!FORMATS[t.format].dynamic) return 'Расписание этого формата составлено целиком';
    const last = t.rounds[t.rounds.length - 1];
    if (last && !roundDone(last)) return 'Сначала внеси счёт на всех кортах';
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
    else if (t.format === 'rotation') t.rounds = rotation(t, rand);
    else if (t.format === 'roundrobin') t.rounds = roundRobin(t);
    else if (t.format === 'fixed') t.rounds = fixedRounds(t);
    else if (t.format === 'game') t.rounds.push(gameNext(t));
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
    t.rounds.push(t.format === 'mexicano' ? mexicanoNext(t, rng(seed)) : t.format === 'americano' ? americanoNext(t, rng(seed)) : t.format === 'rotation' ? rotationNext(t, rng(seed))
      : t.format === 'game' ? gameNext(t) : kingNext(t, rng(seed)));
    if (t.roundsPlanned) t.roundsPlanned = t.rounds.length; // «Перемешать заново» составит столько же
    return t;
  }

  // По чему место в таблице, выбирают при создании турнира. points: очки или геймы, wins: выигранные матчи, ничья за половину.
  // Сет у нас и есть матч («сет до N»), поэтому «по сетам» это wins. Не выбрали: личный зачёт по очкам, пары по победам
  // level: по силе игры, «сыграл на» (ВК турнира). Только где каждый сам за себя: в постоянной паре силу не разделить
  // Ротации нет: пары там ровные по рейтингу, и сила сильных и слабых в одном турнире не разделяется (модель 22.12). Места по очкам
  const LEVEL_FORMATS = { americano: true, mexicano: true };
  // В рейтинге все турниры, игр («+ Игра») нет
  const RATED = { americano: true, mexicano: true, rotation: true, roundrobin: true, king: true, fixed: true };
  const FIXED_GAMES_BEFORE = '2026-12-24';
  const isGame = (t) => t.format === 'game' || (t.format === 'fixed' && t.date < FIXED_GAMES_BEFORE);
  const rankOf = (t) => (t.rankBy === 'level' && !LEVEL_FORMATS[t.format] ? '' : t.rankBy) || (FORMATS[t.format].teamTable ? 'wins' : 'points');
  const rankText = (t) => (rankOf(t) === 'level' ? 'по уровню игры' : rankOf(t) === 'wins' ? (t.scoring.type === 'bestof' ? 'по выигранным сетам' : 'по выигранным матчам')
    : SCORING[t.scoring.type].unit === 'games' ? 'по геймам' : 'по очкам');

  // Таблица. Личный зачёт по очкам: сумма, а если матчей сыграно поровну не у всех, то среднее за матч. По победам так же:
  // число побед или доля побед. Круговой и король, таблица по парам: всегда сумма.
  // При равных очках выше доля выигранных матчей (так в правилах американо), при равных победах доля очков, дальше личные встречи, дальше общее место
  function standings(t) {
    const pairs = !!FORMATS[t.format].teamTable;
    const rows = {}, done = [], scores = [];
    (pairs ? t.teams.map((_, i) => i) : t.players).forEach((id) => (rows[id] = { id, played: 0, wins: 0, draws: 0, losses: 0, pf: 0, pa: 0 }));
    for (const r of t.rounds) {
      for (const m of r.matches) {
        const sc = scoreOf(m);
        if (!sc) continue;
        const bad = scoreIssue(t.scoring, sc[0], sc[1]);
        if (bad && bad.level === 'error') continue;
        const [sa, sb] = sc;
        if (!pairs) scores.push([m.a, m.b, sa, sb]);
        const sides = pairs ? [[[m.ta], sa, sb], [[m.tb], sb, sa]] : [[m.a, sa, sb], [m.b, sb, sa]];
        done.push([sides[0][0], sides[1][0], Math.sign(sa - sb)]);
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
    const by = rankOf(t), avg = !pairs && !list.every((x) => x.played === list[0].played);
    list.forEach((x) => {
      x.w = x.wins + x.draws / 2;
      x.rate = x.played ? x.w / x.played : 0;
      x.share = x.pf + x.pa ? x.pf / (x.pf + x.pa) : 0;
      x.main = by === 'wins' ? (avg ? x.rate : x.w) : avg ? x.avg : x.pf;
    });
    // Второе после главного: по очкам доля побед (WR матчи), по победам доля набранных очков (WR очки).
    // Равны и они: решают личные встречи, матчи друг против друга, +1 за победу, −1 за поражение.
    // Равных трое и больше: считаем только матчи внутри этой группы. Ни разу не встречались или поровну: делят место
    const second = (x) => (by === 'wins' ? x.share : x.rate), tie = (x) => x.main + '|' + second(x);
    list.forEach((x) => (x.h2h = 0));
    for (const [a, b, r] of done) {
      if (r) for (const i of a) for (const j of b) if (rows[i] && rows[j] && tie(rows[i]) === tie(rows[j])) { rows[i].h2h += r; rows[j].h2h -= r; }
    }
    // ключ места: у кого он одинаковый, те делят место в статистике
    // По силе игры: выше ВК турнира. Место только у сыгравших хотя бы половину медианы матчей, остальные ниже их:
    // иначе можно уйти посреди вечера, пока первый. Личные встречи и второе правило тут не нужны, ВК почти не бывает равной
    if (by === 'level') {
      const vk = tourStrength(scores).vk, played = list.map((x) => x.played).filter(Boolean).sort((a, b) => a - b);
      const med = played.length ? played[Math.floor((played.length - 1) / 2)] : 0;
      list.forEach((x) => { x.vk = x.id in vk ? vk[x.id] : 0; x.few = !x.played || x.played < RATING.quota * med; x.main = x.vk; });
    }
    const key = by === 'level' ? (x) => [x.few ? 0 : 1, Math.round(x.vk * 1e6) / 1e6] : (x) => [x.main, second(x), x.h2h];
    list.sort((x, y) => { const a = key(x), b = key(y), i = a.findIndex((v, j) => v !== b[j]); return i < 0 ? 0 : b[i] - a[i]; });
    list.byAverage = avg;
    list.by = by;
    list.key = (x) => key(x).join('|');
    return list;
  }

  // После каких матчей все сыграли поровну: в эти моменты можно честно закончить
  function fairStops(t) {
    const pairs = !!FORMATS[t.format].teamTable, cnt = {}, stops = [];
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
    const head = [`${t.name ? t.name + '. ' : ''}${f.title}: ${f.about}`, `Счёт матча: ${scoreText(t)}`];
    if (f.pairs) head.push('', 'Пары:', ...t.teams.map((team, i) => `${i + 1}. ${team.map(name).join(' + ')}`));
    const out = onlyLast ? [] : head;
    // фиксированные пары: матчи одинаковые, расписывать каждый незачем
    if (t.format === 'fixed') {
      out.push('', `${t.rounds.length} ${plural(t.rounds.length, 'матч', 'матча', 'матчей')}, соперники не меняются:`);
      t.rounds[0].matches.forEach((m) => out.push(`Корт ${courtNo(t, m.court)}: ${teamName(t, m.ta, name)} vs ${teamName(t, m.tb, name)}`));
      return out.join('\n').trim();
    }
    t.rounds.forEach((r, i) => {
      if (onlyLast && i !== t.rounds.length - 1) return;
      const time = roundTime(t, i);
      out.push('', `Матч ${i + 1}${time ? ', ' + time : ''}`);
      for (const m of r.matches) out.push(`Корт ${courtNo(t, m.court)}: ${m.a.map(name).join(' + ')} vs ${m.b.map(name).join(' + ')}`);
      if (r.rest.length) out.push(`Отдыхают: ${r.rest.map(name).join(', ')}`);
    });
    return out.join('\n').trim();
  }

  // Формат и счёт матча одной строкой: по ней сравнивают турниры между собой
  const scoreText = (t) => {
    const s = SCORING[t.scoring.type];
    return s.text(t.scoring.target) + (s.unit === 'games' ? ', ' + DEUCE[t.scoring.deuce || 'golden'].text : '');
  };
  // места пишем, только если выбрали не как обычно для формата: старые тексты не меняются
  const rulesText = (t) => `${FORMATS[t.format].title}, ${scoreText(t)}${t.rankBy && t.rankBy !== rankOf(Object.assign({}, t, { rankBy: '' })) ? ', места ' + rankText(t) : ''}${t.format === 'mexicano' && rankOf(t) === 'level' ? ', пары по очкам' : ''}${t.format === 'rotation' ? ', допуск ' + String(t.tolerance != null ? t.tolerance : ROTATION.tolerance).replace('.', ',') : ''}`;

  // Таблица текстом для чата: место, очки или победы, в скобках победы-ничьи-поражения
  function tableLines(t, name) {
    const pairs = !!FORMATS[t.format].teamTable, table = standings(t);
    const out = table.map((x, i) => {
      const who = pairs ? teamName(t, x.id, name) : name(x.id), wdl = `(${x.wins}-${x.draws}-${x.losses})`;
      if (pairs && table.by === 'wins') return `${i + 1}. ${who}: ${x.wins} ${plural(x.wins, 'победа', 'победы', 'побед')} ${wdl}`;
      if (table.by === 'wins') return `${i + 1}. ${who}: побед ${String(x.w).replace('.', ',')} из ${x.played}, очков ${x.pf} ${wdl}`;
      if (table.byAverage) return `${i + 1}. ${who}: ${x.avg.toFixed(1).replace('.', ',')} за матч, ${x.pf} за ${x.played} ${wdl}`;
      return `${i + 1}. ${who}: ${x.pf} ${wdl}`;
    });
    out.push('', 'В скобках победы, ничьи, поражения');
    if (!pairs && table.by === 'wins') out.push('Места по выигранным матчам, ничья за половину');
    if (table.byAverage) out.push(`Матчей сыграно не поровну, поэтому места ${table.by === 'wins' ? 'по доле побед' : 'по среднему за матч'}`);
    return out;
  }

  function resultsText(t, name, title) {
    return [title || `Итоги: ${FORMATS[t.format].title.toLowerCase()}`, rulesText(t), '', ...tableLines(t, name)].join('\n');
  }

  // Итог одного матча: счёт матчей и таблица после этого матча
  function roundText(t, ri, name, title) {
    const r = t.rounds[ri], side = (ids) => ids.map(name).join(' + '), sc = (x) => (filled(x) ? x : '?');
    const out = [`${title || FORMATS[t.format].title}. Матч ${ri + 1}`, rulesText(t), ''];
    r.matches.forEach((m) => out.push(`Корт ${courtNo(t, m.court)}: ${side(m.a)} ${sc(m.sa)}:${sc(m.sb)} ${side(m.b)}`));
    if (r.rest.length) out.push(`Отдыхали: ${r.rest.map(name).join(', ')}`);
    out.push('', `Таблица после ${ri + 1}-го матча:`, ...tableLines(Object.assign({}, t, { rounds: t.rounds.slice(0, ri + 1) }), name));
    return out.join('\n');
  }

  /* ---------- статистика по всем турнирам ---------- */

  /* ---------- вкладка «Статистика» ---------- */

  // Меньше стольких матчей вместе (в играх игр) человек вне статистики напарников и соперников
  const MIN_MATCHES = 2;

  // Турнир для статистики: только матчи с верным счётом и место каждого игрока в таблице.
  // kind: «+ Игра» и фиксированные пары до 24.12 это игры, остальное турниры. unit: очки или геймы. null, если счёта ещё нет
  function statTour(t) {
    if (!t || !t.rounds || !t.scoring || !SCORING[t.scoring.type] || !FORMATS[t.format]) return null;
    const matches = [];
    t.rounds.forEach((r) => r.matches.forEach((m) => {
      const sc = scoreOf(m);
      if (!sc) return;
      const bad = scoreIssue(t.scoring, sc[0], sc[1]);
      if (!bad || bad.level !== 'error') matches.push([m.a, m.b, sc[0], sc[1]]);
    }));
    if (!matches.length) return null;
    // равные по правилам таблицы делят место; в круговом и короле место пары
    const st = standings(t), pairs = !!FORMATS[t.format].teamTable, key = st.key;
    const at = {};
    st.forEach((x, i) => (at[x.id] = i && key(st[i - 1]) === key(x) ? at[st[i - 1].id] : i + 1));
    const played = new Set(matches.flatMap(([a, b]) => a.concat(b))), places = {};
    t.players.forEach((id) => {
      if (!played.has(id)) return;
      places[id] = pairs ? at[t.teams.findIndex((team) => team.includes(id))] : at[id];
    });
    return { id: t.id, name: t.name || '', date: t.date, format: t.format, kind: isGame(t) ? 'game' : 'tour', scoring: t.scoring.type, target: t.scoring.target, unit: SCORING[t.scoring.type].unit, n: st.length, pairs, teams: pairs ? t.teams : null, places, matches };
  }

  // Матчи игрока с его стороны: своя пара, соперники, очки за (f) и против (g)
  const sideMatches = (st, who) => st.matches.map(([a, b, sa, sb]) => (a.includes(who) ? { mine: a, them: b, f: sa, g: sb, t: st } : b.includes(who) ? { mine: b, them: a, f: sb, g: sa, t: st } : null)).filter(Boolean);

  /* ---------- сила игры и рейтинг ---------- */

  // Сила за турнир по методу наименьших квадратов (Massey): у каждого сила = среднее по его матчам
  // (разница в счёте + сила соперников − сила напарника), сумма сил турнира 0. Разница пересчитана на матч до 16 очков.
  // ВК = 0,8 × сила по очкам + 0,2 × 6,5 × сила по победам (победа +1, поражение −1): победы весят пятую часть,
  // 6,5 уравнивает разброс сил по очкам и по победам. Шкала для людей: 1,79 + 0,2 × сила, подобрана по нашим турнирам
  // до 15.12.2026 так, чтобы сильнейшие были около 2,25, как в Playtomic; круглые 1,79 и 0,2, чтобы расчёт проверялся в уме. Рейтинг: после турнира сдвигается к «сыграл на»
  // на вес турнира = его матчи / (они же + прошлые матчи, не больше 40). Проверено моделью в research/
  // trust: доверие растёт на 10% за турнир; к 10-му рейтинг почти перестаёт уточняться (модель 16.12: ошибка 93-96% от предельной)
  // grow: рост за сыгранный турнир в уровнях. Формула держит средний пришедших на месте и общий рост группы не видит
  const RATING = { win: 6.5, w: 0.2, cap: 40, base: 1.79, scale: 0.2, quota: 0.5, trust: 10, grow: 0.01 };
  const levelOf = (s) => RATING.base + RATING.scale * s;

  // ms: [[своя пара, соперники, разница для своей пары]]
  // Наименьшие квадраты сопряжёнными градиентами от нуля. Пока матчей мало, счёт не говорит, кто в паре сильнее
  // (после 1-го матча известна только сумма пары): из одинаково точных ответов берём ближайший к нулю, разница делится
  // поровну. Шаги по одному игроку отдавали её первому в списке, после 1-го матча весь плюс уходил одному (18.12).
  // Когда матчей хватает (с 5-го при 8 на 2 корта), ответ один, и он прежний
  // x0: откуда начинать. Чего матчи не различают, остаётся как в x0, а не делится поровну
  function massey(ms, x0) {
    const my = {};
    ms.forEach(([a, b, d]) => [[a, b, d], [b, a, -d]].forEach(([x, y, v]) => x.forEach((p, i) => (my[p] = my[p] || []).push([v, x[1 - i], y]))));
    const ids = Object.keys(my), at = (x, p) => (p != null && p in x ? x[p] : 0);
    const mul = (x) => Object.fromEntries(ids.map((p) => [p, my[p].reduce((s, [, mate, them]) => s + x[p] + at(x, mate) - at(x, them[0]) - at(x, them[1]), 0)]));
    const dot = (u, w) => ids.reduce((s, p) => s + u[p] * w[p], 0);
    const r = {}, x = {}, q = {};
    ids.forEach((p) => { x[p] = x0 && p in x0 ? x0[p] : 0; r[p] = my[p].reduce((s, [v]) => s + v, 0); });
    if (x0) { const ax = mul(x); ids.forEach((p) => (r[p] -= ax[p])); }
    ids.forEach((p) => (q[p] = r[p]));
    let rr = dot(r, r);
    const stop = rr * 1e-24;
    for (let it = 0; it < 4 * ids.length && rr > stop; it++) {
      const aq = mul(q), qaq = dot(q, aq);
      if (!(qaq > 0)) break;
      ids.forEach((p) => { x[p] += (rr / qaq) * q[p]; r[p] -= (rr / qaq) * aq[p]; });
      const next = dot(r, r);
      ids.forEach((p) => (q[p] = r[p] + (next / rr) * q[p]));
      rr = next;
    }
    const mu = ids.reduce((s, p) => s + x[p], 0) / (ids.length || 1);
    ids.forEach((p) => (x[p] -= mu));
    return x;
  }

  // matches: [[a, b, sa, sb]] → vo по очкам, vp по победам, vk = ВК
  function tourStrength(matches, prior) {
    const ms = matches.map(([a, b, sa, sb]) => [a, b, Number(sa), Number(sb)]).filter(([, , sa, sb]) => sa + sb > 0);
    const vo = massey(ms.map(([a, b, sa, sb]) => [a, b, ((sa - sb) * 16) / (sa + sb)]), prior);
    const vp = massey(ms.map(([a, b, sa, sb]) => [a, b, Math.sign(sa - sb)]), prior && Object.fromEntries(Object.entries(prior).map(([p, v]) => [p, v / RATING.win])));
    const vk = {};
    Object.keys(vo).forEach((p) => (vk[p] = (1 - RATING.w) * vo[p] + RATING.w * RATING.win * vp[p]));
    return { vo, vp, vk, ms };
  }

  // Номер корта в клубе: из courtNos турнира, если их задали, иначе 1, 2, 3
  const courtNo = (t, c) => (t.courtNos && t.courtNos[c - 1]) || c;

  // tours: турниры из statTour по порядку. Шаг турнира на игрока: before и after (сила до и после), res (сыграл на, в силе),
  // share (вес турнира), n (матчей), exp (прошлых матчей в весе), vo и vp. Новичок начинает со среднего рейтинга
  function rating(tours) {
    const R = {}, N = {}, steps = [];
    for (const t of tours) {
      let s = tourStrength(t.matches);
      const ids = Object.keys(s.vk), known = Object.keys(R);
      if (!ids.length) continue;
      const avg = known.length ? known.reduce((x, p) => x + R[p], 0) / known.length : 0;
      const start = (p) => (p in R ? R[p] : avg), field = ids.reduce((x, p) => x + start(p), 0) / ids.length, rows = {};
      const b0 = Object.fromEntries(ids.map((p) => [p, start(p)]));
      // Ротация: Настя всегда с сильными, и турнир не различает «сильные сильнее» и «Настя слабее». С нуля это делилось
      // поровну, и при игре ровно по рейтингу выходило Миша 1,90 вместо 2,40. От рейтинга до турнира неразличимое не двигается
      if (t.format === 'rotation') s = tourStrength(t.matches, Object.fromEntries(ids.map((p) => [p, b0[p] - field])));
      // Постоянные пары: силу внутри пары не разделить, поэтому все в паре сдвигаются одинаково, на сколько пара
      // сыграла выше или ниже своего среднего рейтинга. Сыграли как ждали: ноль при любом месте (модель 21.12, research/pairs_rating_rules.js)
      const teamOf = (p) => (t.teams || []).find((x) => x.includes(p) && x.every((q) => q in b0));
      ids.forEach((p) => {
        const n = s.ms.filter(([a, b]) => a.includes(p) || b.includes(p)).length, exp = Math.min(N[p] || 0, RATING.cap);
        const before = b0[p], team = teamOf(p), mean = (f) => team.reduce((x, q) => x + f(q), 0) / team.length;
        const pair = team ? { team, res: mean((q) => s.vk[q] + field), before: mean((q) => b0[q]) } : null;
        const res = pair ? before + pair.res - pair.before : s.vk[p] + field, share = n / (n + exp), grow = p in R ? RATING.grow / RATING.scale : 0;
        R[p] = before + share * (res - before) + grow;
        N[p] = (N[p] || 0) + n;
        rows[p] = { isNew: !known.includes(p), before, res, share, grow, n, exp, vo: s.vo[p], vp: s.vp[p], after: R[p], pair };
      });
      steps.push({ id: t.id, date: t.date, field, rows, s, pairs: !!t.teams });
    }
    return { R, N, steps };
  }

  // Матчи игрока в шаге: разница на 16 (got) и что набрал бы средний игрок с тем же напарником против тех же (exp)
  function ratingMatches(step, p) {
    const vo = step.s.vo, at = (q) => (q != null && q in vo ? vo[q] : 0);
    return step.s.ms.map(([a, b, sa, sb]) => {
      const side = a.includes(p) ? [a, b, sa, sb] : b.includes(p) ? [b, a, sb, sa] : null;
      if (!side) return null;
      const [mine, them, f, g] = side, mate = mine.find((q) => q !== p);
      return { f, g, mate, them, got: ((f - g) * 16) / (f + g), exp: at(mate) - at(them[0]) - at(them[1]) };
    }).filter(Boolean);
  }

  // Доля побед: ничья за половину победы
  const rateOf = (list) => (list.length ? list.reduce((s, m) => s + (m.f > m.g ? 1 : m.f === m.g ? 0.5 : 0), 0) / list.length : 0);

  // Таблица по людям: fill(put), put(id, за, против). Кто вне статистики, тот в конце
  function tally(fill) {
    const rows = {};
    fill((id, f, a) => {
      const x = rows[id] || (rows[id] = { id, played: 0, wins: 0, draws: 0, losses: 0 });
      x.played++;
      if (f > a) x.wins++;
      else if (f === a) x.draws++;
      else x.losses++;
    });
    return Object.values(rows)
      .map((x) => Object.assign(x, { rate: (x.wins + x.draws / 2) / x.played, few: x.played < MIN_MATCHES }))
      .sort((x, y) => x.few - y.few || y.rate - x.rate || y.played - x.played);
  }

  // Лучшие моменты игрока who за период f: { from, to, prev: [от, до] такой же срок перед ним или null, months: в периоде хотя бы два месяца }.
  // Только хорошее: лучший турнир из верхней половины таблицы, лучший месяц от 50% побед, рост от 5 п.п. при 5+ матчах в обоих сроках
  function highlights(list, who, f) {
    const inside = (t, from, to) => (!from || t.date >= from) && (!to || t.date <= to);
    const mine = list.filter((t) => t.places[who] != null).sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
    const now = mine.filter((t) => inside(t, f.from, f.to)), ms = now.flatMap((t) => sideMatches(t, who));
    const out = {};
    // самая крупная победа отдельно в очках и в геймах: 12:4 и сет 2:0 не сравнить. Из равных берём последнюю
    const biggest = (unit) => ms.filter((m) => m.f > m.g && m.t.unit === unit).sort((x, y) => y.f - y.g - (x.f - x.g) || y.f - x.f || (y.t.date > x.t.date ? 1 : -1))[0] || null;
    out.big = { points: biggest('points'), games: biggest('games') };
    // из нескольких одинаково хороших берём последний
    // серия: выигранные матчи подряд, ничья и поражение её обрывают. Показываем от трёх
    let run = 0, best = 0;
    ms.forEach((m) => { run = m.f > m.g ? run + 1 : 0; best = Math.max(best, run); });
    out.streak = best >= 3 ? { best, now: run } : null;
    // сухая победа: соперник не взял ни очка или ни гейма, 16:0 или 6:0
    const dry = ms.filter((m) => m.f > 0 && m.g === 0);
    out.dry = dry.length ? { n: dry.length, last: dry[dry.length - 1] } : null;
    out.top = now.filter((t) => t.kind === 'tour' && t.places[who] <= Math.ceil(t.n / 2))
      .sort((x, y) => x.places[who] / x.n - y.places[who] / y.n || (y.date > x.date ? 1 : -1))[0] || null;
    const before = f.prev ? mine.filter((t) => inside(t, f.prev[0], f.prev[1])).flatMap((t) => sideMatches(t, who)) : [];
    out.grow = ms.length >= 5 && before.length >= 5 && rateOf(ms) - rateOf(before) >= 0.05 ? { now: rateOf(ms), before: rateOf(before) } : null;
    out.month = null;
    if (!out.grow && f.months) {
      const by = {};
      ms.forEach((m) => (by[m.t.date.slice(0, 7)] = (by[m.t.date.slice(0, 7)] || []).concat(m)));
      const best = Object.entries(by).filter(([, l]) => l.length >= 4 && rateOf(l) >= 0.5).sort((x, y) => rateOf(y[1]) - rateOf(x[1]))[0];
      if (best) out.month = { month: Number(best[0].slice(5)) - 1, rate: rateOf(best[1]), played: best[1].length };
    }
    // лидер по доле побед за всё время, от 10 матчей: обыграть его приятно даже тому, кто редко выигрывает
    const leader = tally((put) => list.forEach((t) => t.matches.forEach(([a, b, sa, sb]) => { a.forEach((id) => put(id, sa, sb)); b.forEach((id) => put(id, sb, sa)); })))
      .find((x) => x.played >= 10 && x.id !== who);
    const beat = leader && ms.filter((m) => m.f > m.g && m.them.includes(leader.id)).sort((x, y) => (y.t.date > x.t.date ? 1 : -1))[0];
    out.leader = beat ? { id: leader.id, rate: leader.rate, m: beat } : null;
    return out;
  }

  /* ---------- деньги ---------- */

  // Корт в час: 150 бат за 30 минут на каждого из четверых. Пока у организатора есть депозит в клубе, вдвое дешевле
  const MONEY = { full: 1200, rate: 600 };
  const hoursIn = (len) => Number((String(len || '').replace(',', '.').match(/\d+(\.\d+)?/) || [1.5])[0]);

  // Игры считаются с первого пополнения депозита в клубе и до сегодня: раньше платили по-другому.
  // Кто сыграл: все из турниров и игр, привязанных к анонсу, плюс добавленные руками (add), минус убранные (drop).
  // Стоимость: корты × часы × цена корта в час, или своя сумма (total). Своя доля (own) у кого задана,
  // остаток поровну на остальных, вверх до бата, чтобы организатор не доплачивал из своих.
  // Баланс: все деньги игрока организатору минус его доли; минус значит долг. Доля организатора идёт из его депозита.
  // Депозит: club с плюсом пополняет, с минусом списывает мимо анонсов (организатор сыграл сам), долгов не трогает
  function ledger({ events, tournaments, money, org, today }) {
    const club = money.filter((m) => m.kind === 'club'), pays = money.filter((m) => m.kind === 'pay' || m.kind === 'charge');
    const ins = club.filter((m) => Number(m.amount) > 0), spends = club.filter((m) => Number(m.amount) < 0);
    const start = ins.map((m) => m.date).sort()[0] || '';
    const games = (start ? events.filter((e) => e.date >= start && e.date <= today) : []).map((ev) => {
      const set = ev.money || {}, drop = set.drop || [], players = [];
      tournaments.forEach((t) => t.event === ev.id && (t.players || []).forEach((p) => players.push(p)));
      (set.add || []).forEach((p) => players.push(p));
      const list = players.filter((p, i) => players.indexOf(p) === i && drop.indexOf(p) < 0);
      const courts = Number(set.courts) || Number(ev.courts) || 1, hours = Number(set.hours) || hoursIn(ev.length), rate = set.rate != null ? Number(set.rate) : MONEY.rate;
      const cost = list.length ? (set.total != null ? Number(set.total) : Math.round(courts * hours * rate)) : 0;
      const own = set.own || {}, free = list.filter((p) => own[p] == null);
      const each = free.length ? Math.ceil(Math.max(0, cost - list.reduce((s, p) => s + (own[p] != null ? Number(own[p]) : 0), 0)) / free.length) : 0;
      const shares = {};
      list.forEach((p) => (shares[p] = own[p] != null ? Number(own[p]) : each));
      return { ev, players: list, courts, hours, rate, cost, full: Math.round(courts * hours * MONEY.full), total: set.total != null, own, each, shares };
    }).sort((a, b) => (a.ev.date + a.ev.time < b.ev.date + b.ev.time ? -1 : 1));
    const bal = {};
    games.forEach((g) => g.players.forEach((p) => (bal[p] = (bal[p] || 0) - g.shares[p])));
    pays.forEach((m) => (bal[m.player_id] = (bal[m.player_id] || 0) + Number(m.amount)));
    if (org) delete bal[org];
    const clubIn = ins.reduce((s, m) => s + Number(m.amount), 0), clubAll = club.reduce((s, m) => s + Number(m.amount), 0);
    return { start, games, bal, clubIn, spends, clubLeft: clubAll - games.reduce((s, g) => s + g.cost, 0) };
  }

  const Engine = { RATING, LEVEL_FORMATS, RATED, isGame, ROTATION, levelOf, tourStrength, rating, courtNo, ratingMatches, MONEY, ledger, hoursIn, PACE, raceLen, matchSec, roundsIn, paceOf, FORMATS, SCORING, plural, rng, makeTeams, courtsUsed, validate, generate, nextRound, nextBlocker, roundDone, standings, rankOf, rankText, fairStops, roundTime, scheduleText, resultsText, roundText, fixedPlan, swapPlayers, gcd, rulesText, DEUCE, GAME_RULES, MIN_MATCHES, statTour, sideMatches, rateOf, tally, highlights, scoreIssue, reshuffle, restPlan, defaultRounds, whist, roman, participation, evenIn, partnerRepeats };
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine;
  else root.Engine = Engine;
})(this);
