'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const { Readable } = require('stream');

const UA = `NeoLauncher/${require('../../package.json').version} (+https://github.com/GlebKorol2013/neo-launcher)`;

/*
 * Резервный транспорт (встроенный fetch Node) по умолчанию знает только сертификаты Mozilla.
 * Антивирусы с проверкой HTTPS (Kaspersky, ESET, Avast…) и корпоративные прокси подменяют
 * сертификат своим корневым, установленным в хранилище Windows, — Node такие соединения рвал
 * («fetch failed»). Добавляем системное хранилище к встроенному списку (проверка сертификатов
 * остаётся включённой: доверяем ровно тому, чему доверяют Windows и Chromium).
 */
(function useSystemCertificates() {
  try {
    const tls = require('tls');
    if (typeof tls.getCACertificates !== 'function' || typeof tls.setDefaultCACertificates !== 'function') return;
    const all = [...new Set([...tls.getCACertificates('default'), ...tls.getCACertificates('system')])];
    tls.setDefaultCACertificates(all);
  } catch {
    /* старый Node — остаётся встроенный список */
  }
})();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Языконезависимое сообщение для интерфейса: ⟦ключ|{"параметр":"значение"}⟧.
 * Интерфейс переводит его на выбранный язык (src/lib/i18n.ts → tr()).
 */
function msg(key, vars) {
  return vars && Object.keys(vars).length ? `⟦${key}|${JSON.stringify(vars)}⟧` : `⟦${key}⟧`;
}
/** Ошибка с локализуемым текстом */
function err(key, vars, cause) {
  const e = new Error(msg(key, vars), cause ? { cause } : undefined);
  e.i18nKey = key;
  return e;
}

const REQUEST_TIMEOUT = 30000; // ожидание ответа сервера
const IDLE_TIMEOUT = 45000; // максимальная пауза между кусками данных при скачивании

function isTimeout(e) {
  return !!e && (e.name === 'TimeoutError' || e.name === 'AbortError' || e.code === 'ETIMEDOUT' || e.code === 'UND_ERR_CONNECT_TIMEOUT');
}

/*
 * Сетевой стек Chromium (electron.net) — запасной транспорт: он использует системный
 * прокси/VPN/PAC и DNS браузера. Основной — встроенный fetch (см. «Выбор транспорта» ниже).
 */
function chromiumNet() {
  try {
    const el = require('electron');
    if (el && typeof el === 'object' && el.net && typeof el.net.fetch === 'function' && el.app && typeof el.app.isReady === 'function' && el.app.isReady()) return el.net;
  } catch {
    /* не Electron */
  }
  return null;
}

function hostOf(url) {
  try {
    return new URL(String(url)).hostname;
  } catch {
    return String(url);
  }
}

/** Ошибка уровня сети (нет ответа сервера), а не HTTP-статус */
const FS_SYSCALLS = new Set(['open', 'write', 'rename', 'mkdir', 'unlink', 'stat', 'close', 'fsync']);
function isNetworkError(e) {
  if (!e || e.status || e.fatal || e.i18nKey) return false;
  if (e.syscall && FS_SYSCALLS.has(e.syscall)) return false; // диск, а не сеть
  return true;
}

/** HTTP-статусы, при которых имеет смысл повторить запрос */
function retryableStatus(st) {
  return st === 408 || st === 425 || st === 429 || st >= 500;
}

/** Пауза перед повтором: Retry-After (если сервер его прислал), иначе экспоненциальная с разбросом */
function retryDelay(i, retryAfter) {
  if (retryAfter != null) return Math.min(Math.max(retryAfter * 1000, 500), 15000);
  return Math.min(600 * 2 ** i, 6000) + Math.floor(Math.random() * 300);
}

function parseRetryAfter(v) {
  if (!v) return null;
  const n = Number(v);
  if (Number.isFinite(n)) return Math.max(0, n);
  const d = Date.parse(v);
  return Number.isFinite(d) ? Math.max(0, (d - Date.now()) / 1000) : null;
}

/**
 * Подсказка по типу сетевой ошибки (коды Chromium net::ERR_* и Node).
 * Возвращает языконезависимое сообщение ⟦net.hint.*⟧ или ''.
 */
function netHint(e) {
  const d = networkErrorDetails(e);
  const exe = process.execPath;
  if (/ERR_NETWORK_ACCESS_DENIED|ERR_ACCESS_DENIED|\bEACCES\b|\bEPERM\b|WSAEACCES/i.test(d)) return msg('net.hint.blocked', { exe });
  if (/ERR_CERT_|ERR_SSL_|CERT_|SELF_SIGNED|UNABLE_TO_GET_ISSUER|UNABLE_TO_VERIFY_LEAF|certificate/i.test(d)) return msg('net.hint.cert');
  if (/ERR_PROXY|ERR_TUNNEL_CONNECTION_FAILED|ERR_MANDATORY_PROXY|ERR_PAC_/i.test(d)) return msg('net.hint.proxy');
  if (/ERR_NAME_NOT_RESOLVED|ERR_NAME_RESOLUTION_FAILED|ENOTFOUND|EAI_AGAIN/i.test(d)) return msg('net.hint.dns');
  if (/ERR_FAILED\b|ERR_ABORTED\b|network service|ERR_NETWORK_CHANGED/i.test(d)) return msg('net.hint.sandbox', { exe });
  if (/ERR_CONNECTION_(RESET|CLOSED|REFUSED|TIMED_OUT)|ERR_TIMED_OUT|ECONNRESET|ECONNREFUSED|ETIMEDOUT|UND_ERR_SOCKET|ERR_EMPTY_RESPONSE|ERR_ADDRESS_UNREACHABLE|ERR_INTERNET_DISCONNECTED/i.test(d)) return msg('net.hint.connection');
  return '';
}

/** Ошибки интерфейса (упавшая вкладка, сбой окна): <папка данных>/logs/ui-errors.log, до ~512 КБ */
function uiError(e) {
  try {
    const P = require('./paths.cjs');
    if (!P.root()) return false;
    const dir = path.join(P.root(), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'ui-errors.log');
    try {
      if (fs.statSync(file).size > 512 * 1024) fs.renameSync(file, file + '.1');
    } catch {
      /* файла ещё нет */
    }
    const text = typeof e === 'string' ? e : JSON.stringify(e || {});
    fs.appendFileSync(file, `${new Date().toISOString()} ${text.slice(0, 8000)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

/** Журнал сетевых ошибок: <папка данных>/logs/network.log (для диагностики, до ~1 МБ) */
function logNet(kind, url, e) {
  try {
    const P = require('./paths.cjs');
    if (!P.root()) return;
    const dir = path.join(P.root(), 'logs');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, 'network.log');
    try {
      if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file + '.1');
    } catch {
      /* файла ещё нет */
    }
    fs.appendFileSync(file, `${new Date().toISOString()} [${kind}] ${String(url)} :: ${networkErrorDetails(e)}\n`);
  } catch {
    /* журнал не критичен */
  }
}

/** Локализуемая сетевая ошибка с хостом, цепочкой причин и подсказкой вместо голого «fetch failed» */
function networkError(url, e) {
  const out = err('err.network', { host: hostOf(url), reason: networkErrorDetails(e) }, e);
  const hint = netHint(e);
  if (hint) out.message += '\n' + hint;
  return out;
}

/**
 * Одна попытка запроса. useFallback — использовать встроенный fetch вместо Chromium.
 * Возвращает стандартный Response.
 */
/*
 * Выбор транспорта на всю сессию.
 * Основной — встроенный fetch Node: он качает файлы в десятки раз быстрее, чем net.request
 * Chromium (замер на моде 29 МБ: 87 МБ/с против 3,5 МБ/с), а с 1.1.3 доверяет системным
 * сертификатам. Chromium — запасной: через него идут запросы, если встроенный fetch не может
 * достучаться (например, интернет только через системный прокси). Если запасной сработал,
 * а основной нет, лаунчер переключается до конца сессии; то же и в обратную сторону.
 */
const transport = { prefer: 'node', reason: 'default (fastest)', since: '' };
function setTransport(kind, reason) {
  if (kind === 'chromium' && !chromiumNet()) return;
  if (transport.prefer === kind) return;
  transport.prefer = kind;
  transport.reason = String(reason || '');
  transport.since = new Date().toISOString();
  logNet('transport', kind, new Error(`Switched to ${kind} transport: ${transport.reason}`));
}
/** Сетевой процесс Chromium упал — его больше не используем как основной */
function useNodeTransport(reason) {
  setTransport('node', reason);
}
function transportState() {
  return { ...transport, chromium: !!chromiumNet() };
}
/** Какой транспорт использовать для попытки: основной, а при alt — другой */
function pickTransport(alt) {
  if (!chromiumNet()) return 'node';
  const main = transport.prefer;
  return alt ? (main === 'node' ? 'chromium' : 'node') : main;
}
/** Попытка через запасной транспорт удалась после сбоя основного — делаем его основным */
function noteAltWorked(kind, mainErr) {
  if (mainErr) setTransport(kind, `${kind === 'node' ? 'chromium' : 'node'}: ${isTimeout(mainErr) ? 'timeout' : networkErrorDetails(mainErr)}`);
}

/** Одна попытка запроса через указанный транспорт ('node' | 'chromium'; true = node, false = основной) */
function rawFetch(url, init, kind) {
  if (kind === true) kind = 'node';
  else if (kind === false || kind == null) kind = pickTransport(false);
  const n = kind === 'chromium' ? chromiumNet() : null;
  if (n) return n.fetch(String(url), { credentials: 'omit', cache: 'no-store', ...init });
  return fetch(url, init);
}

/**
 * fetch с повторами и таймаутом. opts.timeout (мс) — общий лимит на попытку,
 * включая чтение тела для fetchJson/fetchText. 0 — без общего лимита.
 * Повторяются сетевые сбои, таймауты, 408/425/429/5xx (с учётом Retry-After).
 * После сетевой ошибки следующая попытка идёт через другой транспорт.
 */
async function fetchRetry(url, opts = {}, tries = 4) {
  const { timeout = REQUEST_TIMEOUT, signal: outer, ...rest } = opts;
  let lastErr;
  const netErrs = {}; // последняя сетевая ошибка каждого транспорта
  let mainErr = null; // сбой основного транспорта в этом запросе
  let alt = false;
  for (let i = 0; i < tries; i++) {
    let retryAfter = null;
    const kind = pickTransport(alt);
    try {
      const signals = [];
      if (timeout > 0) signals.push(AbortSignal.timeout(timeout));
      if (outer) signals.push(outer);
      const signal = signals.length > 1 ? AbortSignal.any(signals) : signals[0];
      const res = await rawFetch(url, { redirect: 'follow', ...rest, signal, headers: { 'User-Agent': UA, ...(rest.headers || {}) } }, kind);
      if (!res.ok) {
        retryAfter = parseRetryAfter(res.headers.get('retry-after'));
        res.body?.cancel().catch(() => {});
        const e = res.status === 429
          ? err('err.rateLimited', { host: hostOf(url), sec: Math.ceil(retryAfter == null ? 30 : Math.max(1, retryAfter)) })
          : err('err.http', { status: res.status, url: String(url) });
        e.status = res.status;
        throw e;
      }
      if (alt) noteAltWorked(kind, mainErr);
      return res;
    } catch (e) {
      if (outer && outer.aborted) {
        lastErr = e;
        break;
      }
      if (e.status) lastErr = e;
      else if (isTimeout(e)) {
        lastErr = err('err.timeout', { sec: Math.round((timeout || REQUEST_TIMEOUT) / 1000), url: String(url) }, e);
        if (!alt) mainErr = e;
        alt = !alt; // зависание одного транспорта — пробуем другой
      } else if (isNetworkError(e)) {
        netErrs[kind] = e;
        if (!alt) mainErr = e;
        // причина от Chromium (net::ERR_…) понятнее, чем «fetch failed»
        lastErr = networkError(url, netErrs.chromium || e);
        alt = !alt; // чередуем транспорты
      } else lastErr = e;
      if (e.status && !retryableStatus(e.status)) break;
      if (i < tries - 1) await sleep(retryDelay(i, retryAfter));
    }
  }
  if (!(outer && outer.aborted) && (!lastErr.status || lastErr.status >= 500)) logNet('fetch', url, netErrs.chromium || netErrs.node || lastErr);
  throw lastErr;
}

async function readBody(url, opts, kind) {
  const res = await fetchRetry(url, opts);
  try {
    return kind === 'json' ? await res.json() : await res.text();
  } catch (e) {
    if (isTimeout(e)) throw err('err.timeout', { sec: Math.round(((opts && opts.timeout) || REQUEST_TIMEOUT) / 1000), url: String(url) }, e);
    if (kind === 'json' && e instanceof SyntaxError) throw err('err.badJson', { url: String(url) }, e);
    throw networkError(url, e);
  }
}

/** JSON/текст: обрыв соединения во время чтения тела тоже повторяется */
async function fetchBody(url, opts, kind) {
  try {
    return await readBody(url, opts, kind);
  } catch (e) {
    if (e.i18nKey !== 'err.network' && e.i18nKey !== 'err.timeout') throw e;
    if (opts && opts.signal && opts.signal.aborted) throw e;
    await sleep(800);
    return readBody(url, opts, kind);
  }
}
const fetchJson = (url, opts) => fetchBody(url, opts, 'json');
const fetchText = (url, opts) => fetchBody(url, opts, 'text');

/**
 * Поток для скачивания через Chromium с ручной обработкой перенаправлений:
 * каждый адрес перенаправления проверяется по allowedHosts ДО перехода на него.
 */
function chromiumStream(n, url, { signal, allowedHosts }) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let response = null;
    const req = n.request({ url: String(url), method: 'GET', redirect: 'manual', credentials: 'omit', useSessionCookies: false, cache: 'no-store' });
    req.setHeader('User-Agent', UA);
    const cleanup = () => signal && signal.removeEventListener('abort', onAbort);
    const fail = (e) => {
      if (response) {
        response.destroy(e);
        return;
      }
      if (settled) return;
      settled = true;
      cleanup();
      try {
        req.abort();
      } catch {
        /* уже закрыт */
      }
      reject(e);
    };
    function onAbort() {
      const reason = signal.reason || new DOMException('aborted', 'AbortError');
      try {
        req.abort();
      } catch {
        /* уже закрыт */
      }
      fail(reason);
    }
    if (signal) {
      if (signal.aborted) return onAbort();
      signal.addEventListener('abort', onAbort, { once: true });
    }
    let hops = 0;
    req.on('redirect', (_status, _method, redirectUrl) => {
      if (++hops > 10) return fail(err('err.http', { status: 310, url: String(redirectUrl) }));
      if (allowedHosts ? !hostAllowed(redirectUrl, allowedHosts) : !/^https?:\/\//i.test(redirectUrl)) {
        const e = err('err.untrustedRedirect', { url: String(redirectUrl) });
        e.fatal = true;
        return fail(e);
      }
      req.followRedirect();
    });
    req.on('response', (res) => {
      if (settled) return;
      settled = true;
      response = res;
      res.once('end', cleanup);
      res.once('error', cleanup);
      const get = (name) => {
        const v = res.headers[String(name).toLowerCase()];
        return v == null ? null : Array.isArray(v) ? v.join(', ') : String(v);
      };
      resolve({ status: res.statusCode, headers: { get }, stream: res });
    });
    req.on('error', (e) => fail(e));
    req.end();
  });
}

/** Одна попытка открыть поток скачивания (Chromium или встроенный fetch) */
async function openStream(url, { signal, allowedHosts, kind }) {
  const n = kind === 'chromium' ? chromiumNet() : null;
  if (n) return chromiumStream(n, url, { signal, allowedHosts });
  const res = await fetch(url, { redirect: 'follow', signal, headers: { 'User-Agent': UA } });
  // финальный адрес после перенаправлений тоже обязан быть доверенным
  if (allowedHosts && res.url && !hostAllowed(res.url, allowedHosts)) {
    res.body?.cancel().catch(() => {});
    const e = err('err.untrustedRedirect', { url: String(res.url) });
    e.fatal = true;
    throw e;
  }
  return { status: res.status, headers: res.headers, stream: res.body ? Readable.fromWeb(res.body) : null };
}

function sha1File(p) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    const s = fs.createReadStream(p);
    s.on('error', reject);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

async function fileOk(p, { sha1, size } = {}) {
  try {
    const st = await fs.promises.stat(p);
    if (!st.isFile() || st.size === 0) return false;
    if (size != null && st.size !== size) return false;
    if (sha1) return (await sha1File(p)) === String(sha1).toLowerCase();
    return true;
  } catch {
    return false;
  }
}

function networkErrorDetails(error) {
  const parts = [];
  let current = error;
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    if (current.message) parts.push(current.message);
    if (current.code) parts.push(`code ${current.code}`);
    current = current.cause;
  }
  return [...new Set(parts)].join(' → ') || String(error);
}

/** Проверка, что URL использует HTTPS и ведёт на один из разрешённых хостов */
function hostAllowed(url, hosts) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:') return false;
  if (u.username || u.password) return false;
  const h = u.hostname.toLowerCase();
  return hosts.some((x) => h === x || h.endsWith('.' + x));
}

/**
 * Скачивание с проверкой.
 *  opts.sha1 / opts.size — обязательное совпадение контрольной суммы/размера;
 *  opts.allowedHosts — список доменов, на которые разрешено попасть после перенаправлений (только HTTPS);
 *  opts.validate(tmpPath) — дополнительная проверка содержимого до установки (например, целостность ZIP);
 *  opts.onProgress(done, total) — прогресс по байтам;
 *  opts.maxSize — защита от неожиданно огромных файлов.
 */
async function download(url, dest, opts = {}) {
  if (!opts.force && (await fileOk(dest, opts))) {
    if (opts.onProgress) opts.onProgress(1, 1);
    return false;
  }
  if (opts.allowedHosts && !hostAllowed(url, opts.allowedHosts)) throw err('err.untrustedUrl', { url: String(url) });
  await fs.promises.mkdir(path.dirname(dest), { recursive: true });
  let lastErr;
  const netErrs = {};
  let mainErr = null;
  let alt = false;
  const attempts = opts.attempts || 4;
  for (let i = 0; i < attempts; i++) {
    const kind = pickTransport(alt);
    const tmp = dest + '.part';
    const ctrl = new AbortController();
    let idle = setTimeout(() => ctrl.abort(new DOMException('idle', 'TimeoutError')), REQUEST_TIMEOUT);
    const bump = () => {
      clearTimeout(idle);
      idle = setTimeout(() => ctrl.abort(new DOMException('idle', 'TimeoutError')), IDLE_TIMEOUT);
    };
    let retryAfter = null;
    try {
      const res = await openStream(url, { signal: ctrl.signal, allowedHosts: opts.allowedHosts, kind });
      bump();
      if (res.status < 200 || res.status >= 300) {
        retryAfter = parseRetryAfter(res.headers.get('retry-after'));
        if (res.stream) res.stream.destroy();
        const e = res.status === 429 ? err('err.rateLimited', { host: hostOf(url), sec: Math.ceil(retryAfter == null ? 30 : Math.max(1, retryAfter)) }) : err('err.http', { status: res.status, url: String(url) });
        e.status = res.status;
        throw e;
      }
      if (!res.stream) throw err('err.emptyBody');
      const total = Number(res.headers.get('content-length')) || opts.size || 0;
      if (opts.maxSize && total > opts.maxSize) {
        res.stream.destroy();
        const e = err('err.tooLarge', { size: (total / 1048576).toFixed(1) });
        e.fatal = true;
        throw e;
      }
      let got = 0;
      const src = res.stream;
      src.on('data', (chunk) => {
        got += chunk.length;
        bump();
        if (opts.maxSize && got > opts.maxSize) src.destroy(err('err.tooLarge', { size: (got / 1048576).toFixed(1) }));
        if (opts.onProgress) opts.onProgress(got, total);
      });
      // прерывание по таймауту простоя должно оборвать и чтение тела
      const stopOnAbort = () => src.destroy(ctrl.signal.reason);
      ctrl.signal.addEventListener('abort', stopOnAbort, { once: true });
      try {
        await pipeline(src, fs.createWriteStream(tmp));
      } finally {
        ctrl.signal.removeEventListener('abort', stopOnAbort);
      }
      clearTimeout(idle);
      const st = await fs.promises.stat(tmp);
      if (st.size === 0) throw err('err.emptyFile');
      if (opts.size != null && st.size !== opts.size) throw err('err.sizeMismatch', { expected: opts.size, got: st.size });
      if (opts.sha1 && (await sha1File(tmp)) !== String(opts.sha1).toLowerCase()) throw err('err.sha1Mismatch');
      if (opts.validate) await opts.validate(tmp);
      await fs.promises.rename(tmp, dest);
      if (alt) noteAltWorked(kind, mainErr);
      return true;
    } catch (e) {
      clearTimeout(idle);
      if (isTimeout(e) || isTimeout(e && e.cause)) {
        lastErr = err('err.stalled', { sec: IDLE_TIMEOUT / 1000 }, e);
        if (!alt) mainErr = e;
        alt = !alt;
      } else if (isNetworkError(e)) {
        netErrs[kind] = e;
        if (!alt) mainErr = e;
        lastErr = netErrs.chromium || e; // причина попадёт в err.download
        alt = !alt;
      } else lastErr = e;
      await fs.promises.rm(tmp, { force: true }).catch(() => {});
      if (e.fatal || (e.status && !retryableStatus(e.status))) break;
      if (i < attempts - 1) await sleep(retryDelay(i, retryAfter));
    }
  }
  const e = err('err.download', { url: String(url), reason: networkErrorDetails(lastErr) }, lastErr);
  if (isNetworkError(lastErr) || isTimeout(lastErr)) {
    logNet('download', url, lastErr);
    const hint = netHint(lastErr);
    if (hint) e.message += '\n' + hint;
  }
  throw e;
}

async function pool(items, limit, worker) {
  let i = 0;
  let firstErr = null;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (i < items.length && !firstErr) {
      const idx = i++;
      try {
        await worker(items[idx], idx);
      } catch (e) {
        firstErr = e;
      }
    }
  });
  await Promise.all(runners);
  if (firstErr) throw firstErr;
}

function osInfo() {
  return {
    name: process.platform === 'win32' ? 'windows' : process.platform === 'darwin' ? 'osx' : 'linux',
    arch: process.arch === 'arm64' ? 'arm64' : process.arch === 'ia32' ? 'x86' : 'x86_64',
  };
}

async function exists(p) {
  try {
    await fs.promises.access(p);
    return true;
  } catch {
    return false;
  }
}

async function readJson(p, fallback) {
  try {
    return JSON.parse(await fs.promises.readFile(p, 'utf8'));
  } catch {
    return fallback;
  }
}

async function writeJson(p, data) {
  await fs.promises.mkdir(path.dirname(p), { recursive: true });
  // атомарная запись: сначала во временный файл, потом переименование. Прямая запись при
  // принудительном завершении (установщик делает taskkill) оставляла бы файл обрезанным,
  // и настройки/аккаунты «пропадали» после обновления
  const tmp = `${p}.tmp`;
  try {
    await fs.promises.writeFile(tmp, JSON.stringify(data, null, 2));
    await fs.promises.rename(tmp, p);
  } catch {
    await fs.promises.writeFile(p, JSON.stringify(data, null, 2)).catch(() => {});
  }
}

/** Сравнение версий вида 1.20.1 / 47.2.0 */
function cmpVer(a, b) {
  const pa = String(a).split(/[.\-_]/).map((x) => parseInt(x, 10));
  const pb = String(b).split(/[.\-_]/).map((x) => parseInt(x, 10));
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = Number.isNaN(pa[i]) ? 0 : pa[i] || 0;
    const y = Number.isNaN(pb[i]) ? 0 : pb[i] || 0;
    if (x !== y) return x - y;
  }
  return 0;
}

function mcMinor(id) {
  const m = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(id || '');
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +(m[3] || 0) };
}

module.exports = {
  uiError,
  UA, sleep, msg, err, isTimeout, isNetworkError, retryableStatus, retryDelay, parseRetryAfter, networkError, netHint, logNet, chromiumNet, rawFetch, pickTransport, useNodeTransport, setTransport, transportState, hostOf, hostAllowed, REQUEST_TIMEOUT, fetchRetry, fetchJson, fetchText, sha1File, fileOk, download, pool, networkErrorDetails,
  osInfo, exists, readJson, writeJson, cmpVer, mcMinor, os,
};
