// Подделки сервисов Google и Telegram, чтобы гонять apps_script/Code.gs в node (тесты) и в браузере (тестовый режим страницы)
(function (root) {
  'use strict';

  function create(opts) {
    opts = opts || {};
    const props = {}, sheets = {}, triggers = [], logs = [];
    // fail: метод Telegram, который ответит ошибкой, и её текст
    const tgState = { calls: [], updates: [], nextMsg: 100, nextPoll: 1, photos: {}, members: {}, fail: {} };
    const cache = {};
    // запуски workflow на GitHub: code, чем GitHub ответит
    const gh = { calls: [], code: 204 };

    const PropertiesService = {
      getScriptProperties: () => ({
        getProperty: (k) => (k in props ? props[k] : null),
        setProperty: (k, v) => { props[k] = String(v); },
      }),
    };

    function makeSheet(name) {
      const data = [];
      const range = (r, c, nr, nc) => {
        nr = nr || 1;
        nc = nc || 1;
        const self = {
          getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => {
            const v = (data[r - 1 + i] || [])[c - 1 + j];
            return v == null ? '' : v;
          })),
          setValues: (vals) => {
            if (vals.length !== nr || vals.some((row) => row.length !== nc)) throw new Error('setValues: размер не совпал с диапазоном');
            vals.forEach((row, i) => {
              data[r - 1 + i] = data[r - 1 + i] || [];
              row.forEach((v, j) => (data[r - 1 + i][c - 1 + j] = v));
            });
            return self;
          },
          setNumberFormat: () => self,
          clearContent: () => {
            for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = '';
            return self;
          },
        };
        return self;
      };
      return {
        name,
        data,
        getLastRow: () => {
          let n = data.length;
          while (n && (!data[n - 1] || data[n - 1].every((v) => v === '' || v == null))) n--;
          return n;
        },
        getMaxRows: () => Math.max(1000, data.length),
        insertRowsAfter: () => {},
        getRange: range,
      };
    }

    const book = { getId: () => 'sheet-1', getSheetByName: (n) => sheets[n] || null, insertSheet: (n) => (sheets[n] = makeSheet(n)) };
    const SpreadsheetApp = { getActiveSpreadsheet: () => book, openById: () => book };

    function reply(method, p) {
      switch (method) {
        case 'getUpdates':
          return tgState.updates.filter((u) => u.update_id >= Number(p.offset || 0)).slice(0, 100);
        case 'sendPoll':
          return { message_id: tgState.nextMsg++, poll: { id: 'poll' + tgState.nextPoll++ } };
        case 'sendMediaGroup':
          return JSON.parse(p.media).map(() => ({ message_id: tgState.nextMsg++ }));
        case 'getUserProfilePhotos':
          return { photos: tgState.photos[p.user_id] ? [[{ file_id: 'f' + p.user_id + 's', width: 160 }, { file_id: 'f' + p.user_id + 'm', width: 320 }]] : [] };
        case 'getFile':
          return { file_path: 'photos/' + p.file_id + '.jpg' };
        case 'getChatMember':
          return { status: tgState.members[p.chat_id + ':' + p.user_id] || tgState.members[p.user_id] || 'left', user: { id: p.user_id } };
        case 'getMe':
          return { username: 'test_padel_bot' };
        default:
          return true;
      }
    }

    const UrlFetchApp = {
      fetch: (url, opt) => {
        if (url.startsWith('https://api.github.com/')) {
          gh.calls.push({ url, headers: opt.headers, payload: JSON.parse(opt.payload) });
          return { getResponseCode: () => gh.code, getContentText: () => (gh.code < 300 ? '' : '{"message":"Bad credentials"}') };
        }
        if (url.includes('/file/bot')) {
          const user = url.match(/f(\d+)s\.jpg$/);
          return { getBlob: () => ({ getBytes: () => (user && tgState.photos[user[1]]) || [] }) };
        }
        const method = url.split('/').pop();
        const json = opt.contentType === 'application/json';
        const payload = json ? JSON.parse(opt.payload) : opt.payload;
        tgState.calls.push({ method, payload, multipart: !json });
        if (tgState.fail[method]) return { getContentText: () => JSON.stringify({ ok: false, description: tgState.fail[method] }) };
        return { getContentText: () => JSON.stringify({ ok: true, result: reply(method, payload) }) };
      },
    };

    const signed = (b) => (b > 127 ? b - 256 : b);
    let uuid = 0;
    const Utilities = {
      newBlob: (data, type, name) => ({
        type,
        name,
        getBytes: () => (typeof data === 'string' ? Array.from(new TextEncoder().encode(data), signed) : data),
      }),
      base64Encode: (bytes) => btoa(String.fromCharCode(...bytes.map((b) => b & 255))),
      base64Decode: (s) => Array.from(atob(s), (ch) => signed(ch.charCodeAt(0))),
      getUuid: () => 'uuid-' + ++uuid,
      // только поля, которые нужны Code.gs: yyyy MM dd HH mm
      formatDate: (d, tz, fmt) => {
        const p = {};
        new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
          .formatToParts(d).forEach((x) => (p[x.type] = x.value));
        return fmt.replace('yyyy', p.year).replace('MM', p.month).replace('dd', p.day).replace('HH', p.hour).replace('mm', p.minute);
      },
      computeHmacSha256Signature: (value, key) => {
        if (!opts.crypto) throw new Error('HMAC в браузерном макете не нужен');
        const buf = (x) => (typeof x === 'string' ? Buffer.from(x, 'utf8') : Buffer.from(x.map((b) => b & 255)));
        return Array.from(opts.crypto.createHmac('sha256', buf(key)).update(buf(value)).digest(), signed);
      },
    };

    const CacheService = { getScriptCache: () => ({ get: (k) => (k in cache ? cache[k] : null), put: (k, v) => { cache[k] = String(v); } }) };
    // busy: очередь занята другим запуском; taken: сколько раз вставали в очередь
    const lock = { busy: false, taken: 0 };
    const LockService = { getScriptLock: () => ({
      waitLock: () => { if (lock.busy) throw new Error('Lock timeout'); lock.taken++; },
      tryLock: () => (lock.busy ? false : (lock.taken++, true)),
      releaseLock: () => {},
    }) };
    const ContentService = {
      MimeType: { JSON: 'json' },
      createTextOutput: (text) => {
        const out = { text, setMimeType: () => out };
        return out;
      },
    };
    const ScriptApp = {
      getProjectTriggers: () => triggers.slice(),
      deleteTrigger: (t) => triggers.splice(triggers.indexOf(t), 1),
      newTrigger: (fn) => ({ timeBased: () => ({ everyMinutes: (n) => ({ create: () => triggers.push({ fn, n }) }) }) }),
    };
    const Logger = { log: (s) => logs.push(String(s)) };
    const Session = { getScriptTimeZone: () => opts.tz || 'UTC' };
    const quiet = { error: (s) => logs.push('error: ' + s), log: (s) => logs.push(String(s)) };

    const globals = { PropertiesService, SpreadsheetApp, UrlFetchApp, Utilities, CacheService, LockService, ContentService, ScriptApp, Logger, Session, console: quiet };
    return { globals, props, sheets, triggers, logs, cache, lock, tg: tgState, gh };
  }

  // Код Apps Script выполняется с подделками вместо глобальных сервисов Google
  function load(src, globals) {
    const names = Object.keys(globals);
    return new Function(...names, src + '\nreturn { setup, sync, doPost, doGet, handle, checkInit };')(...names.map((n) => globals[n]));
  }

  const Fakes = { create, load };
  if (typeof module !== 'undefined' && module.exports) module.exports = Fakes;
  else root.Fakes = Fakes;
})(this);
