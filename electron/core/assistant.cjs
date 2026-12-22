'use strict';
/*
 * ИИ-помощник: запросы к нейросети и данные лаунчера для неё.
 *
 * Нейросеть:
 *   - по умолчанию — сервер Neo Launcher на Cloudflare Workers (папка worker/ в репозитории).
 *     Ключа в лаунчере нет: сервер сам обращается к Workers AI. Адрес встраивается при сборке
 *     (NEO_AI_URL → electron/build-info.json), для проверки его можно задать переменной окружения NEO_AI_URL;
 *   - или свой ключ пользователя: любой API, совместимый с OpenAI (/chat/completions).
 *
 * Сам «агент» (вызовы инструментов) работает в интерфейсе; здесь — один запрос к нейросети,
 * журнал консоли игры, файлы логов и сведения о лаунчере. Перед отправкой из логов убираются
 * токены, адреса почты и имя пользователя в путях.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const P = require('./paths.cjs');
const zlib = require('zlib');
const U = require('./util.cjs');
const store = require('./store.cjs');

/** Адрес сервера по умолчанию (если сборка без NEO_AI_URL) */
const DEFAULT_SERVER = 'https://neo-launcher-ai.glebkorol.workers.dev';
let buildUrl = '';
try {
  buildUrl = String(require('../build-info.json').aiUrl || '');
} catch {
  /* запуск из исходников */
}

const MAX_LOG_CHARS = 14000;
const LOG_LINES = 3000;

/* ---------- журнал консоли игры (то же, что видно в «Консоли») ---------- */
const consoleLog = [];
let lastGame = { versionId: '', state: 'idle', code: null, hint: '', at: 0, localDiagnosis: null };

function pushLog(line) {
  consoleLog.push(String(line == null ? '' : line));
  if (consoleLog.length > LOG_LINES) consoleLog.splice(0, consoleLog.length - LOG_LINES);
}
/** что уже нашёл локальный разбор вылета (crashfix) — помощник продолжает с этого места */
function diag(fix) {
  if (!fix || !fix.key) return null;
  return {
    cause: String(fix.key).replace(/^crash\.fix\./, ''),
    details: fix.vars || {},
    offeredFixes: (fix.fixes || []).map((f) => ({ kind: f.kind, ...(f.names ? { mods: f.names } : {}), ...(f.mb ? { mb: f.mb } : {}) })),
  };
}
function noteState(p) {
  if (!p) return;
  if (p.state === 'preparing') consoleLog.length = 0; // как и «Консоль»: новый запуск — новый журнал
  if (p.state === 'preparing' || p.state === 'running') lastGame = { ...lastGame, versionId: p.versionId || lastGame.versionId, state: p.state, code: null, hint: '', at: Date.now(), localDiagnosis: null };
  else if (p.state === 'crashed' || p.state === 'idle') lastGame = { ...lastGame, versionId: p.versionId || lastGame.versionId, state: p.state, code: p.code ?? null, hint: p.hint || '', at: Date.now(), localDiagnosis: diag(p.fix) };
}

/* ---------- очистка личных данных ---------- */
const home = os.homedir();
const user = (() => {
  try {
    return os.userInfo().username || '';
  } catch {
    return '';
  }
})();
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** ⟦key|vars⟧ из главного процесса → читаемый текст (ключ и параметры), нейросети этого достаточно */
const plainMsg = (s) => s.replace(/⟦([\w.]+)(?:\|(\{.*?\}))?⟧/g, (_m, k, v) => (v ? `${k} ${v}` : k));

function sanitize(text) {
  let s = plainMsg(String(text || ''));
  s = s.replace(/(--accessToken|--uuid|--xuid|--clientId)\s+\S+/gi, '$1 ***');
  s = s.replace(/("?(?:access_?token|refresh_?token|session|authorization|x-api-key|api_?key)"?\s*[:=]\s*"?)[^\s",}]+/gi, '$1***');
  s = s.replace(/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, '***');
  s = s.replace(/\bBearer\s+[\w.~+/-]+=*/gi, 'Bearer ***');
  s = s.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '***@***');
  if (home && home.length > 3) s = s.replace(new RegExp(esc(home), 'gi'), '~');
  if (user && user.length > 1) {
    s = s.replace(new RegExp(`([\\\\/](?:Users|home)[\\\\/])${esc(user)}(?=[\\\\/]|\\b)`, 'gi'), '$1<user>');
    s = s.replace(new RegExp(`\\b(Setting user|user(?:name)?[:=]\\s*)${esc(user)}\\b`, 'gi'), '$1<user>');
  }
  return s;
}

const tail = (text, max = MAX_LOG_CHARS) => (text.length > max ? '…\n' + text.slice(text.length - max) : text);

/* ---------- файлы логов ---------- */
async function gameDirFor(versionId) {
  const V = require('./vanilla.cjs');
  const conf = await store.getConfig();
  return V.gameDirOf(versionId, conf);
}

async function readTail(file, maxBytes = 256 * 1024) {
  const st = await fs.promises.stat(file);
  const fh = await fs.promises.open(file, 'r');
  try {
    const len = Math.min(st.size, maxBytes);
    const buf = Buffer.alloc(len);
    await fh.read(buf, 0, len, st.size - len);
    return { text: buf.toString('utf8'), size: st.size, mtime: st.mtimeMs };
  } finally {
    await fh.close();
  }
}

async function newestFile(dir, re) {
  let best = null;
  for (const name of await fs.promises.readdir(dir).catch(() => [])) {
    if (!re.test(name)) continue;
    const st = await fs.promises.stat(path.join(dir, name)).catch(() => null);
    if (st && st.isFile() && (!best || st.mtimeMs > best.mtime)) best = { file: path.join(dir, name), name, mtime: st.mtimeMs };
  }
  return best;
}

/**
 * Логи для помощника. source:
 *   console — консоль игры в лаунчере (последний запуск);
 *   game_log — logs/latest.log установки;
 *   crash_report — последний краш-репорт установки;
 *   launcher — журнал сетевых ошибок лаунчера.
 */
async function logs({ source, versionId, lines } = {}) {
  const n = Math.max(20, Math.min(600, parseInt(lines, 10) || 200));
  let id = String(versionId || lastGame.versionId || '');
  if (!id && source !== 'console' && source !== 'launcher') {
    // игру ещё не запускали: одна установка — берём её, иначе подскажем список
    const V = require('./vanilla.cjs');
    const list = await V.listInstalled(await store.getConfig()).catch(() => []);
    if (list.length === 1) id = list[0].id;
    else if (list.length > 1) return { source, installation: null, text: '', note: `The game has not been started in this session. Ask the user which installation, or call again with one of: ${list.slice(0, 20).map((v) => v.id).join(', ')}` };
  }
  const meta = { source, installation: id || null, lastGame: { ...lastGame, at: lastGame.at ? new Date(lastGame.at).toISOString() : null } };
  if (source === 'console' || !source) {
    if (!consoleLog.length) return { ...meta, source: 'console', text: '', note: 'The game console is empty: the game has not been started since the launcher opened.' };
    return { ...meta, source: 'console', text: tail(sanitize(consoleLog.slice(-n).join('\n'))) };
  }
  if (source === 'launcher') {
    const f = path.join(P.root(), 'logs', 'network.log');
    try {
      const r = await readTail(f, 64 * 1024);
      return { ...meta, source, text: tail(sanitize(r.text.split(/\r?\n/).slice(-n).join('\n'))), modified: new Date(r.mtime).toISOString() };
    } catch {
      return { ...meta, source, text: '', note: 'The launcher network log is empty: no network errors were recorded.' };
    }
  }
  if (!id) return { ...meta, text: '', note: 'No installation given and the game has not been started yet. Ask which installation to check (see get_launcher_state).' };
  const V = require('./vanilla.cjs');
  if (!(await V.listInstalled(await store.getConfig())).some((v) => v.id === id)) return { ...meta, text: '', note: `Installation "${id}" not found. Use get_launcher_state to list installations.` };
  const dir = await gameDirFor(id);
  if (source === 'game_log') {
    try {
      const r = await readTail(path.join(dir, 'logs', 'latest.log'));
      return { ...meta, source, text: tail(sanitize(r.text.split(/\r?\n/).slice(-n).join('\n'))), modified: new Date(r.mtime).toISOString() };
    } catch {
      return { ...meta, source, text: '', note: `This installation has no logs/latest.log yet (the game was never started or did not get far enough).` };
    }
  }
  if (source === 'crash_report') {
    const best = await newestFile(path.join(dir, 'crash-reports'), /\.txt$/i);
    if (!best) return { ...meta, source, text: '', note: 'This installation has no crash reports.' };
    const r = await readTail(best.file, 512 * 1024);
    return { ...meta, source, file: best.name, modified: new Date(r.mtime).toISOString(), text: tail(sanitize(r.text), 16000) };
  }
  return { ...meta, text: '', note: `Unknown log source "${source}".` };
}

/* ---------- сведения о лаунчере ---------- */
async function context({ version, portable }) {
  const V = require('./vanilla.cjs');
  const conf = await store.getConfig();
  const list = await V.listInstalled(conf).catch(() => []);
  const installs = [];
  for (const v of list.slice(0, 40)) {
    let mods = null;
    if (v.loader && v.loader !== 'vanilla') {
      try {
        const dir = path.join(await V.gameDirOf(v.id, conf), 'mods');
        const files = await fs.promises.readdir(dir);
        mods = { enabled: files.filter((f) => /\.jar$/i.test(f)).length, disabled: files.filter((f) => /\.jar\.disabled$/i.test(f)).length };
      } catch {
        mods = { enabled: 0, disabled: 0 };
      }
    }
    installs.push({ id: v.id, name: v.title || undefined, minecraft: v.mc, loader: v.loader, modpack: v.pack ? v.pack.title : undefined, customGameDir: !!v.customDir || undefined, mods: mods || undefined });
  }
  return {
    launcher: { version, portable: !!portable, os: `${process.platform} ${os.release()}`, arch: process.arch, cpu: (os.cpus()[0] || {}).model || '', cores: os.cpus().length, ramTotalMb: Math.round(os.totalmem() / 1048576), ramFreeMb: Math.round(os.freemem() / 1048576) },
    settings: { gameRamMb: conf.ramMb, customJava: !!conf.javaPath, jvmArgs: conf.jvmArgs ? sanitize(conf.jvmArgs) : '', fullscreen: !!conf.fullscreen, hideOnLaunch: !!conf.hideOnLaunch, autoUpdate: conf.autoUpdate !== false, locale: conf.locale },
    installations: installs,
    lastGame: { ...lastGame, at: lastGame.at ? new Date(lastGame.at).toISOString() : null },
    console: { lines: consoleLog.length },
  };
}

/* ---------- запрос к нейросети ---------- */
const active = new Map(); // id запроса → AbortController

function serverUrl() {
  return String(process.env.NEO_AI_URL || buildUrl || DEFAULT_SERVER || '').trim().replace(/\/+$/, '');
}

async function clientId() {
  const conf = await store.getConfig();
  if (/^[0-9a-f-]{36}$/.test(conf.aiClientId || '')) return conf.aiClientId;
  const id = crypto.randomUUID();
  await store.setConfig({ aiClientId: id });
  return id;
}

/** Доступен ли помощник и через что он работает */
async function status() {
  const conf = await store.getConfig();
  const custom = conf.aiMode === 'custom';
  return { mode: custom ? 'custom' : 'neo', ready: custom ? !!String(conf.aiUrl || '').trim() : !!serverUrl(), server: !!serverUrl() };
}

async function post(url, headers, body, signal, gzip = false, onLive = null) {
  const init = gzip
    ? { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', 'X-Neo-Body': 'gzip', 'User-Agent': U.UA, ...headers }, body: zlib.gzipSync(Buffer.from(JSON.stringify(body)), { level: 9 }), signal }
    : { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': U.UA, ...headers }, body: JSON.stringify(body), signal };
  let res;
  try {
    res = await U.rawFetch(url, init);
  } catch (e) {
    if (signal.aborted) throw U.err('ai.aborted');
    if (!U.isNetworkError(e) && !U.isTimeout(e)) throw e;
    try {
      res = await U.rawFetch(url, init, 'node'); // другой транспорт
    } catch (e2) {
      if (signal.aborted) throw U.err('ai.aborted');
      if (U.isTimeout(e2)) throw U.err('err.timeout', { sec: 120, url: String(url) });
      throw U.networkError(url, e2);
    }
  }
  let data = null;
  let text = '';
  let status = res.status;
  const kind = (res.headers.get('x-neo-body') || '').toLowerCase();
  if (kind === 'stream' && res.body) {
    // поток: строка на шаг («Ищу…», «Нашёл 6») — сразу в окно помощника; последняя строка — весь ответ (сжатый)
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    let end = null;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          let o;
          try {
            o = JSON.parse(line);
          } catch {
            continue;
          }
          if (o && o.end) end = o.end;
          else if (o && onLive) {
            try {
              onLive(o);
            } catch {
              /* окно закрыто */
            }
          }
        }
      }
    } catch (e) {
      if (signal.aborted) throw U.err('ai.aborted');
      if (!end) throw U.err('ai.busy', { reason: `stream: ${String((e && e.message) || e).slice(0, 120)}` });
    }
    // соединение оборвалось до ответа — как сбой нейросети (лаунчер повторит, вопрос второй раз не засчитывается)
    if (!end) throw U.err('ai.busy', { reason: 'stream cut' });
    status = Number(end.status) || 500;
    try {
      text = end.gz ? zlib.gunzipSync(Buffer.from(String(end.gz), 'base64')).toString('utf8') : String(end.json || '');
    } catch {
      text = '';
    }
  } else if (kind === 'gzip') {
    // сервер 2.1.0-beta.2+ отвечает сжатым (меньше байт — меньше шансов упереться в обрыв соединения)
    try {
      text = zlib.gunzipSync(Buffer.from(await res.arrayBuffer())).toString('utf8');
    } catch {
      text = '';
    }
  } else text = await res.text().catch(() => '');
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status, ok: status >= 200 && status < 300, data, text };
}

/**
 * Длинный чат: старые сообщения отбрасываются целыми вопросами, чтобы запрос оставался небольшим
 * (провайдеры в России обрывают соединения с Cloudflare примерно после 16 КБ; после сжатия ~4 раза).
 */
const MAX_HISTORY = 28000; // символов JSON до сжатия
function fitHistory(list) {
  let out = list;
  while (JSON.stringify(out).length > MAX_HISTORY) {
    const next = out.findIndex((m, i) => i > 0 && m.role === 'user' && !String(m.content || '').startsWith('['));
    if (next <= 0) break; // остался один вопрос — дальше не режем
    out = out.slice(next);
  }
  return out;
}

const errText = (d, t) => {
  // у нашего сервера error — короткий код («ai»), а подробности — в message
  const e = d && (typeof d.error === 'string' && typeof d.message === 'string' ? d.message : d.error || d.message);
  const s = typeof e === 'string' ? e : e && (e.message || e.code) ? String(e.message || e.code) : String(t || '').slice(0, 200);
  return s.replace(/\s+/g, ' ').trim();
};

/**
 * Один ответ нейросети в формате OpenAI: { role, content, tool_calls? }.
 * messages и tools — тоже в формате OpenAI Chat Completions.
 */
async function chat({ id, messages, tools, ctx, turn }, onLive = null) {
  if (!Array.isArray(messages) || !messages.length) throw U.err('ai.failed', { reason: 'empty request' });
  const conf = await store.getConfig();
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, 120000);
  const key = String(id || Date.now());
  active.set(key, ctrl);
  try {
    if (conf.aiMode === 'custom') {
      const base = String(conf.aiUrl || '').trim().replace(/\/+$/, '');
      if (!/^https?:\/\//i.test(base)) throw U.err('ai.noCustom');
      const url = /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
      const headers = conf.aiKey ? { Authorization: `Bearer ${String(conf.aiKey).trim()}` } : {};
      const body = { model: String(conf.aiModel || '').trim() || undefined, messages, tools: tools && tools.length ? tools : undefined, temperature: 0.4, max_tokens: 1500 };
      const r = await post(url, headers, body, ctrl.signal);
      if (r.status === 401 || r.status === 403) throw U.err('ai.badKey');
      if (r.status === 429) throw U.err('ai.rate');
      if (!r.ok) throw U.err('ai.failed', { reason: `HTTP ${r.status}: ${errText(r.data, r.text)}` });
      const msg = r.data && r.data.choices && r.data.choices[0] && r.data.choices[0].message;
      if (!msg) throw U.err('ai.failed', { reason: 'no answer' });
      return { role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls && msg.tool_calls.length ? msg.tool_calls : undefined };
    }
    const base = serverUrl();
    if (!base) throw U.err('ai.noServer');
    // инструкции и описание инструментов сервер собирает сам — отправляем только диалог и ctx, сжатым
    const body = ctx && typeof ctx === 'object'
      ? { v: 3, ctx, messages: fitHistory(messages.filter((m) => m && m.role !== 'system')), tools: tools && tools.length ? 'neo' : undefined }
      : { messages, tools };
    const headers = { 'X-Neo-Client': await clientId() };
    // один вопрос — один X-Neo-Turn: сервер засчитывает вопрос в лимит один раз, шаги и повторы не считаются
    if (/^[\w-]{8,64}$/.test(String(turn || ''))) headers['X-Neo-Turn'] = String(turn);
    // шаги — по ходу работы (сервер 2.1.0-beta.2+; старый просто ответит целиком)
    if (body.v === 3) headers['X-Neo-Stream'] = '1';
    const r = await post(`${base}/v1/chat`, headers, body, ctrl.signal, true, onLive ? (o) => onLive({ id: key, ...o }) : null);
    const code = r.data && r.data.error;
    if (r.status === 429) throw U.err(code === 'limit' ? 'ai.limit' : 'ai.rate');
    if (r.status >= 500 && (code === 'ai' || code === 'server' || !code)) throw U.err('ai.busy', { reason: `HTTP ${r.status}${code ? ': ' + errText(r.data, r.text) : ''}` });
    if (!r.ok) throw U.err('ai.failed', { reason: `HTTP ${r.status}${code ? ': ' + errText(r.data, r.text) : ''}` });
    const msg = r.data && r.data.message;
    if (!msg) throw U.err('ai.failed', { reason: 'no answer' });
    const q = r.data.quota;
    const quota = q && Number.isFinite(q.limit) ? { limit: q.limit, remaining: Number.isFinite(q.remaining) ? q.remaining : null } : undefined;
    const d = r.data;
    // шаги, которые сервер сделал сам (поиск, карточки): продолжение диалога, найденные проекты, результаты вызовов
    const extra = {};
    if (Array.isArray(d.add) && d.add.length) extra.add = d.add.slice(0, 40);
    if (d.results && typeof d.results === 'object') extra.results = d.results;
    if (Array.isArray(d.hits) && d.hits.length) extra.hits = d.hits.slice(0, 80);
    if (Array.isArray(d.cards) && d.cards.length) extra.cards = d.cards.slice(0, 10).map(String);
    if (d.notes && typeof d.notes === 'object') extra.notes = d.notes;
    if (Array.isArray(d.steps) && d.steps.length) extra.steps = d.steps.slice(0, 30);
    return { role: 'assistant', content: msg.content || '', tool_calls: msg.tool_calls && msg.tool_calls.length ? msg.tool_calls : undefined, quota, ...extra };
  } catch (e) {
    if (timedOut) throw U.err('err.timeout', { sec: 120, url: 'AI' });
    if (ctrl.signal.aborted && e.i18nKey !== 'ai.aborted') throw U.err('ai.aborted');
    throw e;
  } finally {
    clearTimeout(timer);
    active.delete(key);
  }
}

/** Сколько вопросов осталось на сегодня (сервер Neo Launcher). null — неизвестно / свой ИИ */
async function quota() {
  const conf = await store.getConfig();
  const base = serverUrl();
  if (conf.aiMode === 'custom' || !base) return null;
  try {
    const res = await U.rawFetch(`${base}/v1/quota`, { headers: { 'X-Neo-Client': await clientId(), 'User-Agent': U.UA }, signal: AbortSignal.timeout(15000) });
    const d = await res.json().catch(() => null);
    return res.ok && d && Number.isFinite(d.limit) ? { limit: d.limit, remaining: Number.isFinite(d.remaining) ? d.remaining : null } : null;
  } catch {
    return null;
  }
}

function abort(id) {
  const c = active.get(String(id));
  if (c) c.abort();
}

module.exports = { chat, abort, quota, status, logs, context, pushLog, noteState, sanitize, serverUrl, clientId, post };
