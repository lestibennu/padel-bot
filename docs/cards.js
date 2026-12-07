// Карточки анонса 1080x1080: правила мест и отрисовка на canvas.
// Правила и вёрстка перенесены из scripts/padel_cards/cards.py, проверки правил в test/cards.test.js
(function (root) {
  'use strict';

  const CLUB = 'Rawai Padel';
  const COLORS = ['#2D6BF6', '#6A45EE', '#11946A', '#219ADA'];
  // Вторник фиолетовый / синий бренда, пятница зелёная / рыжий-жёлтый, через неделю меняются (getDay: 2 вторник, 5 пятница)
  const DAY_COLORS = { 2: ['#6A45EE', '#0C73FE'], 5: ['#11946A', '#FD8F22'] };
  const ORANGE = '#FA742D';
  const ACCENT = { '#FD8F22': '#141A26' }; // на рыжем фоне рыжая подсветка не видна
  const INK = '#141A26', MUTED = '#A3A9B5';
  const DAYS = ['Воскресенье', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота'];
  const SHORT = ['Вс', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб'];
  const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
  const LENGTHS = { '1 час': 60, '1,5 часа': 90, '2 часа': 120 };

  const parseDate = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };

  function isoWeek(d) {
    const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    const day = t.getUTCDay() || 7;
    t.setUTCDate(t.getUTCDate() + 4 - day);
    return Math.ceil(((t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
  }

  // Цвета, которые можно выбрать для карточки: на всех белый текст читается. Пустой выбор: цвет по дню недели
  const PALETTE = [['#6A45EE', 'Фиолетовый'], ['#0C73FE', 'Синий'], ['#2D6BF6', 'Васильковый'], ['#219ADA', 'Голубой'], ['#11946A', 'Зелёный'], ['#FD8F22', 'Рыжий']];

  function eventColor(e) {
    if (e.color && PALETTE.some(([c]) => c === e.color)) return e.color;
    const d = parseDate(e.date), pair = DAY_COLORS[d.getDay()];
    return pair ? pair[isoWeek(d) % 2 === 0 ? 1 : 0] : COLORS[(isoWeek(d) + d.getDay()) % COLORS.length];
  }

  // [нужно, мест на игру]: корты по 4, опция третьего корта добавляет четвёрку, max для игр по старым правилам
  function capacity(e) {
    const need = 4 * e.courts;
    return [need, e.max != null && e.max !== '' ? Number(e.max) : e.third ? need + 4 : need];
  }

  const slots = (n, need, hi) => (n >= hi ? n : Math.max(need, Math.min(hi, Math.ceil(n / 4) * 4)));

  // Запас: сверх мест или неполная четвёрка на третий корт. До брони слово «запас» не пишем, звучит грубо
  const isRes = (i, n, need, hi) => i < n && (i >= hi || (need < n && n < hi && i >= Math.floor(n / 4) * 4));

  // [плашка, подпись, подсветить]. «Можно до 12» не пишем никогда: третьего корта может не быть
  function status(n, need, hi) {
    const extra = n % 4;
    // «Мест нет» не пишем: отпугивает, люди перестают голосовать. Вместо него «Записано 10 из 8» рыжим
    if (n >= hi) return [`Записано ${n} из ${hi}`, n > hi ? `${n - hi} в запасе` : '', true];
    if (n < need) return [`Не хватает ${need - n}`, `Записано ${n} из ${need}`, true];
    if (extra) return [`Не хватает ${4 - extra}`, `Записано ${n}, ${extra} в запасе`, true];
    return ['Состав есть', `Записано ${n}`, false];
  }

  const courtsWord = (n) => (n === 1 ? '1 корт' : `${n} корта`);
  const shortTime = (t) => t.replace(/^0(\d)/, '$1');

  function endTime(e) {
    const [h, m] = e.time.split(':').map(Number), x = h * 60 + m + (LENGTHS[e.length] || 90);
    return Math.floor(x / 60) % 24 + ':' + String(x % 60).padStart(2, '0');
  }

  // «Вторник 8.12, 9:30-11:00»: так он подписывает опросы и посты
  function title(e) {
    const d = parseDate(e.date);
    return `${DAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}, ${shortTime(e.time)}-${endTime(e)}`;
  }

  // Порядок записи из журнала голосов: место держится с первого «иду», отмена голоса отправляет в конец.
  // Сменить вариант в Telegram можно только отменой и новым голосом: если следующий голос того же человека снова «иду»
  // и сервер забрал его не позже KEEP после отмены, место сохраняется. Время голоса (at) это время, когда сервер его забрал
  const KEEP = 5 * 60 * 1000;
  function going(votes, eventId) {
    const order = new Map(); // кто записан → 0, пока идёт, или время отмены
    votes
      .filter((v) => String(v.event_id) === String(eventId))
      .sort((a, b) => Number(a.seq) - Number(b.seq))
      .forEach((v) => {
        const p = v.player_id, off = order.get(p), at = Date.parse(v.at);
        if (String(v.going) === '1') {
          if (off && !(at - off <= KEEP)) order.delete(p);
          order.set(p, 0);
        } else if (off === 0) order.set(p, at || -1);
      });
    return [...order.keys()].filter((p) => order.get(p) === 0);
  }

  /* ---------- отрисовка ---------- */

  const W = 1080, PAD = 80;
  // Inter: высота строки normal 1.21 и подъём 0.969 от кегля, отсюда положение базовой линии
  const ASC = 0.969, NORMAL = 1.21;
  const base = (top, size, lh) => top + ((lh || NORMAL) - NORMAL) * size / 2 + ASC * size;

  // Текст рисуем по буквам: межбуквенный интервал из старой вёрстки одинаково выглядит в любом браузере
  function measure(ctx, s, st) {
    ctx.font = `${st.weight} ${st.size}px Inter`;
    let w = 0;
    for (const ch of s) w += ctx.measureText(ch).width + (st.ls || 0) + (ch === ' ' ? st.ws || 0 : 0);
    return w - (st.ls || 0);
  }

  function text(ctx, s, x, y, st, color, alpha) {
    ctx.font = `${st.weight} ${st.size}px Inter`;
    ctx.fillStyle = color;
    ctx.globalAlpha = alpha == null ? 1 : alpha;
    if (st.align === 'right') x -= measure(ctx, s, st);
    for (const ch of s) {
      ctx.fillText(ch, x, y);
      x += ctx.measureText(ch).width + (st.ls || 0) + (ch === ' ' ? st.ws || 0 : 0);
    }
    ctx.globalAlpha = 1;
  }

  const S = { size: 44, weight: 700 };
  const M = { size: 76, weight: 800, ls: -1, ws: 6 };
  const L = { size: 156, weight: 850, ls: -5, ws: 14 };

  function roundRect(ctx, x, y, w, h, r, fill) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
  }

  function ball(ctx, x, y, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(44 / 24, 44 / 24);
    ctx.strokeStyle = color;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(12, 12, 9.5, 0, Math.PI * 2);
    ctx.stroke();
    ctx.stroke(new Path2D('M5.5 5.2c3 2.6 3 11 0 13.6M18.5 5.2c-3 2.6-3 11 0 13.6'));
    ctx.restore();
  }

  function top(ctx, iconBg, label, labelColor, right, rightColor) {
    roundRect(ctx, PAD, PAD, 80, 80, 22, iconBg);
    ball(ctx, PAD + 18, PAD + 18, '#fff');
    const y = base(PAD + (80 - NORMAL * 44) / 2, 44);
    text(ctx, label, PAD + 104, y, S, labelColor);
    text(ctx, right, W - PAD, y, Object.assign({ align: 'right' }, S), rightColor, 0.75);
  }

  function canvas() {
    const c = document.createElement('canvas');
    c.width = c.height = W;
    return c;
  }

  // Карточка «когда»: день, дата, время, длительность и статус набора с кружками мест
  function drawMain(e) {
    const c = canvas(), ctx = c.getContext('2d'), color = eventColor(e), accent = ACCENT[color] || ORANGE;
    const d = parseDate(e.date), n = e.players.length, [need, hi] = capacity(e);
    let [flag, sub, hot] = status(n, need, hi);
    if (e.swap && n > need) sub = 'Играем со сменами';
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, W, W);
    top(ctx, 'rgba(255,255,255,.18)', 'Падел', '#fff', CLUB, '#fff');

    let y = 160 + 56;
    text(ctx, DAYS[d.getDay()], PAD, base(y, 76), M, '#fff');
    y += NORMAL * 76 + 14;
    text(ctx, `${d.getDate()} ${MONTHS[d.getMonth()]}`, PAD - 6, base(y, 156, 0.95), L, '#fff');
    y += 0.95 * 156;
    text(ctx, e.time, PAD - 6, base(y, 156, 0.95), L, '#fff');
    y += 0.95 * 156 + 26;
    text(ctx, `${e.length}, ${courtsWord(e.courts)}`, PAD, base(y, 76), M, '#fff');

    // Низ: плашка статуса и подпись прижаты к нижнему краю
    const flagH = NORMAL * 76 + (hot ? 10 : 0), subTop = W - PAD - NORMAL * 44, flagTop = subTop - 14 - flagH;
    if (hot) roundRect(ctx, PAD - 24, flagTop, measure(ctx, flag, M) + 48, flagH, 18, accent);
    text(ctx, flag, PAD, base(flagTop + (hot ? 2 : 0), 76), M, '#fff');
    text(ctx, sub, PAD, base(subTop, 44), S, '#fff', 0.8);

    // Кружки: ряд на четвёрку. Белый в игре, полупрозрачный в запасе, рыжая обводка нужно добрать
    const k = slots(n, need, hi), rows = Math.ceil(k / 4), dotsTop = W - PAD - rows * 34 - (rows - 1) * 8;
    for (let i = 0; i < k; i++) {
      const cx = W - PAD - 160 + (i % 4) * 42 + 17, cy = dotsTop + Math.floor(i / 4) * 42 + 17;
      ctx.beginPath();
      if (isRes(i, n, need, hi)) {
        ctx.arc(cx, cy, 17, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,.45)';
        ctx.fill();
      } else if (i < n) {
        ctx.arc(cx, cy, 17, 0, Math.PI * 2);
        ctx.fillStyle = '#fff';
        ctx.fill();
      } else {
        ctx.arc(cx, cy, 17 - 2.5, 0, Math.PI * 2);
        ctx.lineWidth = 5;
        ctx.strokeStyle = accent;
        ctx.stroke();
      }
    }
    return c;
  }

  function avatar(ctx, p, x, y, size, color) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(x + size / 2, y + size / 2, size / 2, 0, Math.PI * 2);
    ctx.clip();
    if (p.img && p.img.complete && p.img.naturalWidth) {
      const iw = p.img.naturalWidth, ih = p.img.naturalHeight, s = Math.max(size / iw, size / ih);
      ctx.drawImage(p.img, x + (size - iw * s) / 2, y + (size - ih * s) / 2, iw * s, ih * s);
    } else {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, size, size);
      ctx.textAlign = 'center';
      ctx.font = '800 48px Inter';
      ctx.fillStyle = '#fff';
      ctx.fillText((p.name[0] || '?').toUpperCase(), x + size / 2, y + size / 2 + 17);
      ctx.textAlign = 'left';
    }
    ctx.restore();
  }

  // Имя не влезает в колонку: уменьшаем кегль до 70%, дальше обрезаем с многоточием
  function fitName(ctx, name, st, maxW) {
    let s = Object.assign({}, st);
    while (measure(ctx, name, s) > maxW && s.size > st.size * 0.7) s = Object.assign({}, s, { size: s.size - 2 });
    let out = name;
    while (out.length > 1 && measure(ctx, out, s) > maxW) out = out.slice(0, -2) + '…';
    return [out, s];
  }

  // Карточка «Кто идёт»: колонки по четвёркам с аватарками в порядке записи
  function drawList(e) {
    const c = canvas(), ctx = c.getContext('2d'), color = eventColor(e), accent = ACCENT[color] || ORANGE;
    const d = parseDate(e.date), n = e.players.length, [need, hi] = capacity(e), k = slots(n, need, hi);
    const c3 = k > 8, ava = c3 ? 76 : 100, gap = c3 ? 16 : 20, NAME = { size: c3 ? 40 : 52, weight: 700 }, TAG = { size: 34, weight: 700 };
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, W, W);
    top(ctx, color, 'Кто идёт', color, `${SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS[d.getMonth()]}, ${e.time}`, INK);

    const cols = Math.ceil(k / 4), colW = (W - 2 * PAD - 32 * (cols - 1)) / cols, nameLH = NAME.size * 1.1;
    const head = (col) => {
      if (e.swap && col >= need) return ['меняемся', MUTED];
      if (col >= hi) return ['запас', MUTED];
      const m = Math.min(4, Math.max(0, n - col));
      return m === 4 ? ['4 игрока', color] : [m ? `${m} из 4` : '', MUTED];
    };
    for (let ci = 0; ci < cols; ci++) {
      const x = PAD + ci * (colW + 32), col = ci * 4;
      let y = 160 + 40;
      if (!(e.max != null && e.max !== '' && !e.swap)) {
        const [h, hc] = head(col);
        text(ctx, h, x, base(y, 44), S, hc);
        y += NORMAL * 44 + 22;
      }
      for (let i = col; i < Math.min(col + 4, k); i++) {
        const p = e.players[i], tag = i < n && isRes(i, n, need, hi) && i < hi;
        const blockH = nameLH + (tag ? NORMAL * 34 : 0), rowH = Math.max(ava, blockH), blockTop = y + (rowH - blockH) / 2;
        if (p) {
          avatar(ctx, p, x, y + (rowH - ava) / 2, ava, color);
          const [nm, st] = fitName(ctx, p.name, NAME, colW - ava - gap);
          text(ctx, nm, x + ava + gap, base(blockTop, st.size, nameLH / st.size), st, INK);
          if (tag) text(ctx, 'запас', x + ava + gap, base(blockTop + nameLH, 34), TAG, accent);
        } else {
          ctx.save();
          ctx.setLineDash([12, 8]);
          ctx.lineWidth = 4;
          ctx.strokeStyle = color;
          ctx.beginPath();
          ctx.arc(x + ava / 2, y + (rowH - ava) / 2 + ava / 2, ava / 2 - 2, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
          text(ctx, c3 ? 'нужен' : 'нужен игрок', x + ava + gap, base(blockTop, NAME.size, 1.1), NAME, color);
        }
        y += rowH + 22;
      }
    }
    return c;
  }

  const fontReady = (url) =>
    typeof FontFace === 'undefined'
      ? Promise.resolve()
      : new FontFace('Inter', `url(${url})`, { weight: '100 900' }).load().then((f) => document.fonts.add(f));

  const Cards = { CLUB, LENGTHS, PALETTE, eventColor, capacity, slots, isRes, status, title, endTime, going, drawMain, drawList, fontReady, parseDate, DAYS, MONTHS };
  if (typeof module !== 'undefined' && module.exports) module.exports = Cards;
  else root.Cards = Cards;
})(this);
