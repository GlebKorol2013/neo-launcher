/*
 * Neo Launcher — сервер ИИ-помощника (Cloudflare Workers + Workers AI).
 *
 * Протокол v3 (2.1.0-beta.2): лаунчер шлёт сжатый диалог, сервер сам ведёт «шаги» помощника —
 * зовёт нейросеть, сам ищет в каталоге (Modrinth, CurseForge — если задан ключ), сам показывает
 * карточки и отдаёт сведения о лаунчере, которые прислал лаунчер. К лаунчеру запрос возвращается,
 * только когда нужен его компьютер: логи, установка, исправления. Так на один вопрос уходит 1–3 запроса
 * вместо 5–8: в России каждый запрос к Cloudflare — это долго.
 * Ответ: { message, add?, results?, hits?, cards?, steps?, quota?, model } — сжатый gzip (заголовок X-Neo-Body).
 *
 * Ограничения, чтобы бесплатный лимит Cloudflare (10 000 нейронов в сутки) не съел один человек:
 *   - не больше 40 запросов в минуту с одной копии лаунчера (привязка LIMITER);
 *   - не больше DAILY_PER_CLIENT вопросов в сутки с одной копии и DAILY_PER_IP с одного IP.
 *     Счётчики лежат в Durable Object «Quota» (SQLite, есть в бесплатном тарифе, настраивать не нужно).
 *     Вопрос считается один раз (заголовок X-Neo-Turn), повторы и шаги не считаются; если нейросеть
 *     не ответила совсем, вопрос возвращается.
 */

import { feedRoute, tgRoute } from './feed.js';
export { Feed } from './feed.js';
import { TOOLS, systemPromptText, toolsFor, guardCalls, packCards, pseudoCalls, ONE_SHOWN } from './prompt.js';

const MODELS = ['@cf/zai-org/glm-4.7-flash', '@cf/ibm-granite/granite-4.0-h-micro'];
const MAX_BODY = 200_000; // байт
const MAX_MESSAGES = 60;
const MAX_TOOLS = 12;
const MAX_TOKENS = 1200;
const SERVER_ROUNDS = 6; // шагов нейросети за один запрос лаунчера
const MAX_CALLS = 10;
const MAX_SUBREQ = 40; // бесплатный тариф: 50 подзапросов на запрос
const UA = 'NeoLauncher-AI/2.1 (github.com/GlebKorol2013/neo-launcher)';

/* Сервер нужен только лаунчеру (запросы идут из Electron, не из браузера), поэтому CORS не разрешаем:
   чужой сайт не сможет из браузера посетителя тратить лимит помощника или писать в ленту. */
const CORS = { 'X-Content-Type-Options': 'nosniff' };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
const fail = (status, error, message) => json({ error, message }, status);

/** Ответ сжатым (лаунчер 2.1.0-beta.2+): меньше байт — меньше шансов упереться в обрыв соединения */
async function packed(data) {
  const raw = new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(raw).arrayBuffer();
  return new Response(buf, { status: 200, headers: { 'Content-Type': 'application/octet-stream', 'X-Neo-Body': 'gzip', 'Cache-Control': 'no-store', ...CORS } });
}

/** байты → base64 (последняя строка потока — сжатый ответ) */
function b64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

const num = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};
const short = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const str = (v) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));

/* ---------- суточный лимит: Durable Object на SQLite ---------- */
const utcDay = () => new Date().toISOString().slice(0, 10); // сброс в 00:00 UTC = 03:00 по Москве

export class Quota {
  constructor(state) {
    this.sql = state.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS used (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, k))');
    this.sql.exec('CREATE TABLE IF NOT EXISTS turns (t TEXT PRIMARY KEY, day TEXT NOT NULL, keys TEXT NOT NULL)');
  }
  count(day, k) {
    const row = this.sql.exec('SELECT n FROM used WHERE day = ? AND k = ?', day, k).toArray()[0];
    return row ? Number(row.n) || 0 : 0;
  }
  /** keys: [{ key, limit }] — первый ключ — копия лаунчера (по нему считается «осталось») */
  take({ day, keys, turn }) {
    if (turn && this.sql.exec('SELECT t FROM turns WHERE t = ?', turn).toArray().length) return { ok: true, repeat: true, used: this.count(day, keys[0].key) };
    const used = keys.map((k) => this.count(day, k.key));
    if (used.some((u, i) => u >= keys[i].limit)) return { ok: false, used: used[0] };
    for (const k of keys) this.sql.exec('INSERT INTO used (day, k, n) VALUES (?, ?, 1) ON CONFLICT (day, k) DO UPDATE SET n = n + 1', day, k.key);
    if (turn) this.sql.exec('INSERT OR IGNORE INTO turns (t, day, keys) VALUES (?, ?, ?)', turn, day, JSON.stringify(keys.map((k) => k.key)));
    if (Math.random() < 0.05) {
      this.sql.exec('DELETE FROM used WHERE day < ?', day);
      this.sql.exec('DELETE FROM turns WHERE day < ?', day);
    }
    return { ok: true, used: used[0] + 1 };
  }
  /** нейросеть не ответила — вопрос не засчитывается */
  refund({ day, keys, turn }) {
    for (const k of keys) this.sql.exec('UPDATE used SET n = MAX(0, n - 1) WHERE day = ? AND k = ?', day, k.key);
    if (turn) this.sql.exec('DELETE FROM turns WHERE t = ?', turn);
    return { ok: true };
  }
  peek({ day, key }) {
    return { used: this.count(day, key) };
  }
  async fetch(request) {
    const b = await request.json();
    const op = b && b.op;
    if (op === 'take') return Response.json(this.take(b));
    if (op === 'refund') return Response.json(this.refund(b));
    if (op === 'peek') return Response.json(this.peek(b));
    return Response.json({ error: 'bad op' }, { status: 400 });
  }
}

async function quotaCall(env, body) {
  if (!env.QUOTA) return null;
  const stub = env.QUOTA.get(env.QUOTA.idFromName('neo-quota-v1'));
  const r = await stub.fetch('https://quota/', { method: 'POST', body: JSON.stringify({ day: utcDay(), ...body }) });
  return r.json();
}

/** Сколько вопросов осталось на сегодня (без Durable Object — неизвестно: null) */
async function quotaOf(env, client) {
  const limit = num(env.DAILY_PER_CLIENT, 20);
  const r = await quotaCall(env, { op: 'peek', key: `c:${client}` }).catch(() => null);
  if (!r || !Number.isFinite(r.used)) return { limit, remaining: null };
  return { limit, remaining: Math.max(0, limit - r.used) };
}

/* ---------- сообщения ---------- */
function cleanMessages(list) {
  const out = [];
  for (const m of list.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role;
    if (role === 'system' || role === 'user') out.push({ role, content: String(m.content ?? '') });
    else if (role === 'assistant') {
      const a = { role, content: m.content == null ? '' : String(m.content) };
      if (Array.isArray(m.tool_calls) && m.tool_calls.length)
        a.tool_calls = m.tool_calls.slice(0, MAX_CALLS).map((c) => ({
          id: String(c.id || ''),
          type: 'function',
          function: { name: String(c.function?.name || ''), arguments: typeof c.function?.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function?.arguments ?? {}) },
        }));
      out.push(a);
    } else if (role === 'tool') out.push({ role, tool_call_id: String(m.tool_call_id || ''), content: String(m.content ?? '') });
  }
  while (out.length && out[0].role !== 'system' && out[0].role !== 'user') out.shift();
  return out;
}

/** Вызовы инструментов и их результаты → обычный текст (для шага без инструментов и для запасной модели) */
function flattenTools(list) {
  return list.map((m) => {
    if (m.role === 'assistant' && m.tool_calls) {
      const calls = m.tool_calls.map((c) => `${c.function.name}(${c.function.arguments})`).join(', ');
      return { role: 'assistant', content: [m.content, `[I called the launcher tools: ${calls}]`].filter(Boolean).join('\n') };
    }
    if (m.role === 'tool') return { role: 'user', content: `[Launcher tool result — not written by the user]\n${m.content.slice(0, 6000)}` };
    return m;
  });
}
const hasToolParts = (list) => list.some((m) => m.role === 'tool' || (m.role === 'assistant' && m.tool_calls));

const FINAL_NOTE = { role: 'user', content: '[Launcher note — not written by the user] Do not call tools any more. Write the final answer to my last question now, using the results above.' };

const cleanText = (s) =>
  String(s || '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^[\s\S]*?<\/think>/, '')
    .trim();

/** Ответ модели → { role, content, tool_calls? } (разные модели отвечают в разном виде) */
function normalize(out) {
  const msg = out?.choices?.[0]?.message;
  let m;
  if (msg) {
    m = { role: 'assistant', content: typeof msg.content === 'string' ? msg.content : '', tool_calls: Array.isArray(msg.tool_calls) && msg.tool_calls.length ? msg.tool_calls : undefined };
  } else {
    // старый формат Workers AI: { response, tool_calls: [{ name, arguments }] }
    const calls = Array.isArray(out?.tool_calls)
      ? out.tool_calls.map((c, i) => ({
          id: c.id || `call_${Date.now()}_${i}`,
          type: 'function',
          function: { name: c.name || c.function?.name, arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? c.function?.arguments ?? {}) },
        }))
      : [];
    m = { role: 'assistant', content: typeof out?.response === 'string' ? out.response : '', tool_calls: calls.length ? calls : undefined };
  }
  // некоторые модели пишут вызов текстом: <tool_call>{"name":…,"arguments":…}</tool_call>
  if (!m.tool_calls && m.content.includes('<tool_call>')) {
    const calls = [];
    m.content = m.content.replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (_x, body) => {
      try {
        const j = JSON.parse(body);
        if (j && j.name) calls.push({ id: `txt_${Date.now()}_${calls.length}`, type: 'function', function: { name: String(j.name), arguments: typeof j.arguments === 'string' ? j.arguments : JSON.stringify(j.arguments || j.parameters || {}) } });
      } catch {
        /* не вызов */
      }
      return '';
    });
    if (calls.length) m.tool_calls = calls;
  }
  // «[I called the launcher tools: search_catalog({…})]» текстом — это вызов, а не ответ
  {
    const p = pseudoCalls(m.content);
    m.content = p.rest;
    if (!m.tool_calls && p.calls.length) m.tool_calls = p.calls;
  }
  m.content = cleanText(m.content);
  m.tool_calls = m.tool_calls?.map((c, i) => ({ id: String(c.id || `call_${Date.now()}_${i}`), type: 'function', function: { name: String(c.function?.name || ''), arguments: typeof c.function?.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function?.arguments ?? {}) } }));
  if (!m.tool_calls?.length) delete m.tool_calls;
  return m;
}

/** Тело запроса: обычный JSON или сжатый gzip (заголовок X-Neo-Body: gzip) */
async function readBody(request) {
  const tooBig = () => Object.assign(new Error('The conversation is too long. Start a new chat.'), { status: 413, code: 'too_big' });
  if ((request.headers.get('X-Neo-Body') || '').toLowerCase() !== 'gzip') {
    const t = await request.text();
    if (t.length > MAX_BODY) throw tooBig();
    return t;
  }
  const buf = await request.arrayBuffer();
  if (buf.byteLength > MAX_BODY) throw tooBig();
  let t;
  try {
    t = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
  } catch {
    throw Object.assign(new Error('Bad gzip body.'), { status: 400, code: 'bad_body' });
  }
  if (t.length > MAX_BODY) throw tooBig();
  return t;
}

/** ctx от лаунчера: язык, подписи кнопок, версия, сведения о лаунчере — только ограниченные строки */
const LABEL_KEYS = ['home', 'installs', 'newInstall', 'catalog', 'skins', 'console', 'accounts', 'settings', 'setGeneral', 'setJava', 'setMinecraft', 'setNetwork', 'setData', 'assistant'];
function cleanCtx(c) {
  if (!c || typeof c !== 'object') return null;
  const s = (v, n) => String(v ?? '').replace(/[\r\n`]/g, ' ').trim().slice(0, n);
  const labels = {};
  for (const k of LABEL_KEYS) labels[k] = s(c.labels?.[k], 60) || k;
  let state;
  if (c.state && typeof c.state === 'object') {
    const t = JSON.stringify(c.state);
    if (t.length <= 8000) state = t;
  }
  return { langName: s(c.langName, 40) || 'English', version: s(c.version, 30), labels, state, readonly: c.readonly === true };
}

const isQuota = (e) => /3036|daily free allocation|neurons|exceeded|capacity|429/i.test(String(e?.message || e));

/* ---------- каталог на сервере: Modrinth и CurseForge ---------- */
const TYPES = ['mod', 'modpack', 'resourcepack', 'shader'];
const MR_LOADERS = { modpack: ['fabric', 'forge', 'neoforge', 'quilt'], mod: ['fabric', 'forge', 'neoforge', 'quilt'], shader: ['iris', 'optifine', 'canvas', 'vanilla'], resourcepack: [] };
const ALL_LOADERS = ['babric', 'legacy-fabric', 'ornithe', 'nilloader', 'java-agent', 'bta-babric', 'risugami', 'fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine', 'canvas', 'vanilla', 'minecraft', 'liteloader', 'rift', 'modloader', 'datapack', 'bukkit', 'paper', 'spigot', 'purpur', 'folia', 'velocity', 'bungeecord', 'waterfall', 'sponge'];
const isRelease = (v) => /^\d+\.\d+(\.\d+)?$/.test(v);
const isMcVersion = (v) => isRelease(v) || /^\d{2}w\d{2}[a-z]$/.test(v);

async function getJson(url, headers, s) {
  if (s.sub >= MAX_SUBREQ) throw new Error('too many requests in one question');
  s.sub++;
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json', ...headers }, signal: AbortSignal.timeout(15000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

async function mrSearch({ type, query, mc, loader, sort, limit }, s) {
  const facets = [[`project_type:${type}`]];
  if (mc) facets.push([`versions:${mc}`]);
  if (loader && (MR_LOADERS[type] || []).includes(loader)) facets.push([`categories:${loader}`]);
  const url = `https://api.modrinth.com/v2/search?query=${encodeURIComponent(query)}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=${limit}&offset=0&index=${sort}`;
  const j = await getJson(url, {}, s);
  return {
    total: j.total_hits || 0,
    hits: (j.hits || []).map((h) => {
      const cats = h.display_categories || h.categories || [];
      return {
        id: h.project_id,
        slug: h.slug,
        type: h.project_type || type,
        source: 'modrinth',
        title: h.title || '',
        description: short(h.description || '', 300),
        icon: h.icon_url || null,
        author: h.author || '',
        downloads: h.downloads || 0,
        followers: h.follows || 0,
        categories: cats.filter((c) => !ALL_LOADERS.includes(c)).slice(0, 8),
        loaders: (h.categories || []).filter((c) => ALL_LOADERS.includes(c)),
        gameVersions: (Array.isArray(h.versions) ? h.versions : []).filter(isRelease),
        updated: h.date_modified || '',
        color: typeof h.color === 'number' ? h.color : null,
      };
    }),
  };
}

const CF_CLASS = { mod: 6, modpack: 4471, resourcepack: 12, shader: 6552 };
const CF_TYPE = { 6: 'mod', 4471: 'modpack', 12: 'resourcepack', 6552: 'shader' };
const CF_LOADER_ID = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
const CF_LOADER_NAME = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };
const CF_VERSION_LOADERS = { forge: 'forge', fabric: 'fabric', quilt: 'quilt', neoforge: 'neoforge', iris: 'iris', optifine: 'optifine' };
const CF_SORT = { relevance: 2, downloads: 6, newest: 11, updated: 3 };

async function cfSearch({ type, query, mc, loader, sort, limit }, s, key) {
  const p = new URLSearchParams({ gameId: '432', classId: String(CF_CLASS[type]), sortField: String(CF_SORT[sort] || 2), sortOrder: 'desc', index: '0', pageSize: String(limit) });
  if (query) p.set('searchFilter', query);
  if (mc) p.set('gameVersion', mc);
  if (loader && CF_LOADER_ID[loader]) p.set('modLoaderType', String(CF_LOADER_ID[loader]));
  const j = await getJson(`https://api.curseforge.com/v1/mods/search?${p}`, { 'x-api-key': key }, s);
  return {
    total: Math.min((j.pagination && j.pagination.totalCount) || 0, 10000),
    hits: (j.data || []).map((m) => {
      const idx = Array.isArray(m.latestFilesIndexes) ? m.latestFilesIndexes : [];
      const files = Array.isArray(m.latestFiles) ? m.latestFiles : [];
      const loaders = new Set(idx.map((x) => CF_LOADER_NAME[x.modLoader]).filter(Boolean));
      for (const f of files) for (const g of f.gameVersions || []) if (CF_VERSION_LOADERS[String(g).toLowerCase()]) loaders.add(CF_VERSION_LOADERS[String(g).toLowerCase()]);
      const t = CF_TYPE[m.classId] || type;
      if (t === 'shader' && !loaders.size) ['iris', 'optifine'].forEach((l) => loaders.add(l));
      const versions = new Set(idx.map((x) => x.gameVersion).filter(isMcVersion));
      for (const f of files) for (const g of f.gameVersions || []) if (isMcVersion(g)) versions.add(g);
      return {
        id: String(m.id),
        slug: m.slug || String(m.id),
        type: t,
        source: 'curseforge',
        title: m.name || '',
        description: short(m.summary || '', 300),
        icon: (m.logo && (m.logo.thumbnailUrl || m.logo.url)) || null,
        author: (m.authors && m.authors[0] && m.authors[0].name) || '',
        downloads: Math.round(m.downloadCount || 0),
        followers: m.thumbsUpCount || 0,
        categories: (m.categories || []).filter((c) => c.parentCategoryId === m.classId || c.classId === m.classId).map((c) => `cf:${c.slug}|${c.name}`).slice(0, 8),
        loaders: [...loaders],
        gameVersions: [...versions].filter(isRelease),
        updated: m.dateModified || '',
        color: null,
        url: (m.links && m.links.websiteUrl) || undefined,
        blocked: m.allowModDistribution === false || undefined,
      };
    }),
  };
}

function versionsShort(list) {
  const rel = list.filter(isRelease);
  if (!rel.length) return list.slice(-3).join(', ');
  const cmp = (a, b) => {
    const x = a.split('.').map(Number);
    const y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
  };
  const sorted = [...rel].sort(cmp);
  return sorted.length > 6 ? `${sorted[0]} … ${sorted.slice(-4).join(', ')}` : sorted.join(', ');
}

/* ---------- инструменты, которые выполняет сервер ---------- */
const parseArgs = (raw) => {
  try {
    const v = JSON.parse(raw || '{}');
    return v && typeof v === 'object' ? v : {};
  } catch {
    return {};
  }
};

/** Может ли сервер выполнить вызов сам (иначе — лаунчер) */
function serverCan(call, s) {
  const name = call.function.name;
  const a = parseArgs(call.function.arguments);
  if (name === 'get_launcher_state') return !!s.state;
  if (name === 'search_catalog') return str(a.source) !== 'curseforge' || !!s.cfKey;
  if (name === 'show_projects') {
    const list = Array.isArray(a.projects) ? a.projects : [];
    return list.length > 0 && list.every((p) => s.find(str(p?.id), str(p?.source) || undefined));
  }
  return false;
}

async function serverTool(call, s) {
  const name = call.function.name;
  const args = parseArgs(call.function.arguments);
  if (name === 'get_launcher_state') {
    s.step({ kind: 'state' });
    return s.state;
  }
  if (name === 'search_catalog') {
    const type = TYPES.includes(str(args.type)) ? str(args.type) : 'mod';
    const source = str(args.source) === 'curseforge' ? 'curseforge' : 'modrinth';
    const mc = str(args.minecraft_version).slice(0, 20);
    let loader = str(args.loader).toLowerCase();
    if (type === 'resourcepack' || (type === 'shader' && source === 'curseforge')) loader = '';
    if (type !== 'shader' && (loader === 'iris' || loader === 'optifine')) loader = '';
    const limit = Math.max(1, Math.min(10, Number(args.limit) || 6));
    const sort = ['relevance', 'downloads', 'updated', 'newest'].includes(str(args.sort)) ? str(args.sort) : 'relevance';
    const query = short(str(args.query), 80);
    const qkey = [source, type, query.toLowerCase(), mc, loader].join('|');
    if (s.queries.has(qkey)) return JSON.stringify({ total: 0, projects: [], note: 'You already ran exactly this search. Do not repeat it — try different words, or answer now with what you know.' });
    s.queries.add(qkey);
    let r;
    try {
      r = source === 'curseforge' ? await cfSearch({ type, query, mc, loader, sort, limit }, s, s.cfKey) : await mrSearch({ type, query, mc, loader, sort, limit }, s);
    } catch (e) {
      s.step({ kind: 'search', detail: [query || type, mc, loader].filter(Boolean).join(' · '), empty: true });
      return JSON.stringify({ error: `Search failed: ${String(e?.message || e).slice(0, 120)}. Try the other source or answer with what you know.` });
    }
    const hits = r.hits.slice(0, limit);
    for (const h of hits) s.remember(h);
    s.step({ kind: 'search', detail: [query || type, mc, loader].filter(Boolean).join(' · '), empty: !hits.length, ...(hits.length ? { n: hits.length } : {}) });
    if (!hits.length) {
      s.empty++;
      return JSON.stringify({
        total: 0,
        projects: [],
        note:
          (s.empty >= 3
            ? 'Several searches found nothing. Stop searching and answer now: you may name projects from your own knowledge without cards. '
            : 'Nothing found. Try a shorter query (one or two key words of the project name, without the author or words like "shaders"/"mod"), an empty query with sort "downloads", or the other source. ') +
          "Some old projects (for example SEUS or Sildur's shaders) are not on Modrinth/CurseForge — mention them by name, say they are downloaded from the author's site.",
      });
    }
    return JSON.stringify({
      total: r.total,
      projects: hits.map((h) => ({
        id: h.id,
        source: h.source,
        title: h.title,
        author: h.author,
        description: short(h.description || '', 160),
        downloads: h.downloads,
        loaders: h.loaders.filter((l) => !['minecraft', 'datapack'].includes(l)),
        minecraft: versionsShort(h.gameVersions || []),
        updated: h.updated ? String(h.updated).slice(0, 10) : undefined,
        launcher_download_blocked: h.blocked || undefined,
      })),
    });
  }
  if (name === 'show_projects') {
    const shown = [];
    for (const p of Array.isArray(args.projects) ? args.projects : []) {
      const h = s.find(str(p?.id), str(p?.source) || undefined);
      if (!h) continue;
      const key = `${h.source}:${h.id}`;
      if (!s.cards.includes(key) && s.cards.length < 10) s.cards.push(key);
      const note = str(p?.note).slice(0, 220);
      if (note) s.notes[key] = note;
      shown.push(h.title);
    }
    if (shown.length) s.step({ kind: 'show', n: shown.length });
    return JSON.stringify({ shown, ...(args.only_one ? { note: ONE_SHOWN } : {}) });
  }
  return JSON.stringify({ error: `Unknown tool ${name}` });
}

/* ---------- нейросеть ---------- */
/** Один ответ нейросети: основная модель, она же ещё раз (история вызовов текстом), затем запасная */
async function runAI(env, messages, tools, s) {
  const primary = env.MODEL || MODELS[0];
  const backup = MODELS.find((m) => m !== primary);
  const plain = tools.length ? messages : flattenTools(messages);
  const attempts = [
    { model: primary, msgs: plain, tools },
    { model: primary, msgs: hasToolParts(messages) ? flattenTools(messages) : plain, tools: hasToolParts(messages) ? [] : tools },
    { model: backup, msgs: tools.length ? messages : plain, tools },
  ];
  const errors = [];
  let lastErr;
  for (const { model, msgs, tools: tl } of attempts) {
    const input = { messages: msgs, temperature: 0.4 };
    if (tl.length) input.tools = tl;
    if (model.includes('glm')) {
      input.max_completion_tokens = MAX_TOKENS;
      input.chat_template_kwargs = { enable_thinking: false }; // без «размышлений» — быстрее и дешевле
    } else input.max_tokens = MAX_TOKENS;
    try {
      s.sub++;
      const message = normalize(await env.AI.run(model, input));
      if (!message.content && !message.tool_calls) throw new Error('empty answer');
      s.model = model;
      return message;
    } catch (e) {
      lastErr = e;
      errors.push(`${model.split('/').pop()}: ${String(e?.message || e).slice(0, 140)}`);
      if (isQuota(e)) break; // лимит общий для всех моделей
    }
  }
  throw Object.assign(new Error(errors.join(' | ').slice(0, 400) || 'AI error'), { quota: isQuota(lastErr) });
}

/* ---------- один запрос лаунчера ---------- */
async function chat(request, env, ec) {
  const client = request.headers.get('X-Neo-Client') || '';
  if (!/^[0-9a-f-]{36}$/i.test(client)) return fail(403, 'client', 'Only Neo Launcher can use this server.');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const turnRaw = request.headers.get('X-Neo-Turn') || '';
  const turn = /^[\w-]{8,64}$/.test(turnRaw) ? `${client}:${turnRaw}` : '';

  if (env.LIMITER) {
    const { success } = await env.LIMITER.limit({ key: client });
    if (!success) return fail(429, 'rate', 'Too many requests, wait a minute.');
  }

  let raw;
  try {
    raw = await readBody(request);
  } catch (e) {
    return fail(e.status || 400, e.code || 'bad_body', e.message || 'Bad request body.');
  }
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return fail(400, 'bad_json', 'Bad JSON.');
  }
  const v3 = Number(body.v) >= 3;
  const gz = (request.headers.get('X-Neo-Body') || '').toLowerCase() === 'gzip';
  const reply = (data) => (v3 && gz ? packed(data) : json(data));

  let list = Array.isArray(body.messages) ? body.messages : [];
  // v2+: лаунчер не присылает инструкции — собираем их здесь (запрос от лаунчера в разы меньше)
  const ctx = cleanCtx(body.ctx);
  if (ctx) list = [{ role: 'system', content: systemPromptText(ctx) }, ...list.filter((m) => m && m.role !== 'system')];
  const messages = cleanMessages(list);
  if (!messages.some((m) => m.role === 'user')) return fail(400, 'no_messages', 'No messages.');
  const tools =
    body.tools === 'neo'
      ? toolsFor(messages)
      : Array.isArray(body.tools)
        ? body.tools.filter((t) => t && t.type === 'function' && t.function?.name).slice(0, MAX_TOOLS)
        : [];

  // суточный лимит: вопрос засчитывается один раз — по X-Neo-Turn, у старых лаунчеров — по последнему сообщению
  const last = messages[messages.length - 1];
  const perClient = num(env.DAILY_PER_CLIENT, 20);
  const perIp = num(env.DAILY_PER_IP, perClient * 3); // с одного IP могут сидеть несколько игроков
  const keys = [{ key: `c:${client}`, limit: perClient }, { key: `ip:${ip}`, limit: perIp }];
  let taken = null;
  if (turn || last.role === 'user') {
    taken = await quotaCall(env, { op: 'take', keys, turn }).catch(() => null);
    if (taken && !taken.ok) return fail(429, 'limit', 'The daily limit of questions is reached. Try again tomorrow.');
  }
  const quota = taken && Number.isFinite(taken.used) ? { limit: perClient, remaining: Math.max(0, perClient - taken.used) } : undefined;
  const refund = async () => {
    if (taken && taken.ok && !taken.repeat) await quotaCall(env, { op: 'refund', keys, turn }).catch(() => null);
  };

  // старые лаунчеры (v2): один шаг нейросети, инструменты выполняет лаунчер
  if (!v3) {
    try {
      const st = { sub: 0, model: '' };
      const message = await runAI(env, messages, tools, st);
      return json(quota ? { message, model: st.model, quota } : { message, model: st.model });
    } catch (e) {
      await refund();
      if (e.quota) return fail(429, 'limit', 'The assistant is out of its daily free quota. Try again tomorrow.');
      return fail(502, 'ai', e.message);
    }
  }

  // v3: шаги на сервере
  const known = new Map();
  const s = {
    sub: 0,
    empty: 0,
    queries: new Set(),
    steps: [],
    /** шаг сделан — сразу показать в лаунчере (поток) */
    live: null,
    step(x) {
      this.steps.push(x);
      this.live?.({ step: x });
    },
    cards: [],
    notes: {},
    hits: [],
    model: '',
    state: ctx && ctx.state ? ctx.state : null,
    cfKey: env.CURSEFORGE_API_KEY || '',
    remember(h) {
      const k = `${h.source}:${h.id}`;
      if (!known.has(k)) this.hits.push(h);
      known.set(k, h);
      if (h.slug) known.set(`${h.source}:${h.slug}`, h);
    },
    find(id, source) {
      if (!id) return undefined;
      return source ? known.get(`${source}:${id}`) : known.get(`modrinth:${id}`) || known.get(`curseforge:${id}`);
    },
  };
  const convo = [...messages];
  const add = [];
  const out = (message, extra = {}) => {
    // «подбери сборку» — одна карточка сборки, без отдельных модов
    s.cards = packCards(messages, s.cards, (k) => s.find(k.slice(k.indexOf(':') + 1), k.slice(0, k.indexOf(':')))?.type);
    return reply({
      message,
      model: s.model,
      ...(add.length ? { add } : {}),
      ...(s.hits.length ? { hits: s.hits } : {}),
      ...(s.cards.length ? { cards: s.cards } : {}),
      ...(Object.keys(s.notes).length ? { notes: s.notes } : {}),
      ...(s.steps.length ? { steps: s.steps } : {}),
      ...(quota ? { quota } : {}),
      ...extra,
    });
  };

  const loop = async () => {
  for (let round = 0; round < SERVER_ROUNDS; round++) {
    const final = round === SERVER_ROUNDS - 1 || s.sub >= MAX_SUBREQ - 4;
    let msg;
    s.live?.({ phase: 'think' });
    try {
      msg = await runAI(env, final ? [...flattenTools(convo), FINAL_NOTE] : convo, final ? [] : tools, s);
    } catch (e) {
      if (round === 0) await refund();
      if (e.quota) return fail(429, 'limit', 'The assistant is out of its daily free quota. Try again tomorrow.');
      // уже есть найденное — пусть лаунчер попросит ответ по нему (его запасной путь)
      return fail(502, 'ai', e.message);
    }
    const guard = guardCalls(messages, (msg.tool_calls || []).slice(0, MAX_CALLS));
    const calls = guard.calls;
    if (!calls.length || final) return out({ role: 'assistant', content: msg.content });
    msg.tool_calls = calls;
    const results = { ...guard.rejected };
    // поиски одного шага — одновременно; карточки (show_projects) — после них
    const run = calls.filter((c) => !(c.id in results) && serverCan(c, s));
    if (run.some((c) => c.function.name === 'search_catalog')) s.live?.({ phase: 'search' });
    const done = await Promise.all(run.filter((c) => c.function.name !== 'show_projects').map((c) => serverTool(c, s)));
    run.filter((c) => c.function.name !== 'show_projects').forEach((c, i) => (results[c.id] = done[i]));
    for (const c of run) if (c.function.name === 'show_projects') results[c.id] = await serverTool(c, s);
    // на сервере нет ключа CurseForge: если Modrinth в этом шаге уже что-то нашёл — не отдаём шаг лаунчеру
    // ради поиска в CurseForge (лишний круг лаунчер → сервер → нейросеть)
    if (!s.cfKey && calls.some((c) => c.function.name === 'search_catalog' && c.id in results && results[c.id].includes('"projects":[{')))
      for (const c of calls)
        if (!(c.id in results) && c.function.name === 'search_catalog' && str(parseArgs(c.function.arguments).source) === 'curseforge')
          results[c.id] = JSON.stringify({ total: 0, projects: [], note: 'CurseForge is not available on this step — use the Modrinth results.' });
    const allServer = calls.every((c) => c.id in results);
    if (!allServer) return out(msg, Object.keys(results).length ? { results } : {});
    // всё выполнено здесь — следующий шаг сразу, без лаунчера
    const step = [msg, ...calls.map((c) => ({ role: 'tool', tool_call_id: c.id, content: results[c.id].slice(0, 18000) }))];
    convo.push(...step);
    add.push(...step);
  }
  return out({ role: 'assistant', content: '' });
  };

  // X-Neo-Stream: шаги («Ищу…», «Нашёл 6») приходят в лаунчер сразу, по строке; последняя строка — весь ответ (сжатый)
  if (request.headers.get('X-Neo-Stream') !== '1') return loop();
  const ts = new TransformStream();
  const w = ts.writable.getWriter();
  const enc = new TextEncoder();
  let chain = Promise.resolve();
  const send = (o) => (chain = chain.then(() => w.write(enc.encode(JSON.stringify(o) + '\n'))).catch(() => {}));
  s.live = send;
  const job = (async () => {
    let res;
    try {
      res = await loop();
    } catch (e) {
      res = fail(500, 'server', String(e?.message || e).slice(0, 300));
    }
    const bytes = new Uint8Array(await res.arrayBuffer());
    const gzRes = res.headers.get('X-Neo-Body') === 'gzip';
    await send({ end: { status: res.status, ...(gzRes ? { gz: b64(bytes) } : { json: new TextDecoder().decode(bytes) }) } });
    await w.close().catch(() => {});
  })();
  ec?.waitUntil?.(job);
  return new Response(ts.readable, {
    status: 200,
    headers: { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Neo-Body': 'stream', ...CORS },
  });
}

export default {
  async fetch(request, env, ec) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 405, headers: CORS });
    if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, name: 'neo-launcher-ai', v: 3, quota: !!env.QUOTA, curseforge: !!env.CURSEFORGE_API_KEY, feed: !!env.FEED, tg: !!env.TG_BOT_TOKEN });
    if (url.pathname === '/v1/quota' && request.method === 'GET') {
      const client = request.headers.get('X-Neo-Client') || '';
      if (!/^[0-9a-f-]{36}$/i.test(client)) return fail(403, 'client', 'Only Neo Launcher can use this server.');
      return json(await quotaOf(env, client));
    }
    if (url.pathname === '/v1/tg/hook') {
      try {
        return await tgRoute(request, env);
      } catch (e) {
        console.error(e);
        return new Response('ok');
      }
    }
    if (url.pathname === '/v1/feed' || url.pathname === '/v1/feed/img') {
      try {
        return await feedRoute(request, env, url, CORS, ec);
      } catch (e) {
        console.error(e);
        return fail(500, 'server', 'Server error, try again later.');
      }
    }
    if (url.pathname === '/v1/chat' && request.method === 'POST') {
      try {
        return await chat(request, env, ec);
      } catch (e) {
        console.error(e);
        return fail(500, 'server', 'Server error, try again later.');
      }
    }
    if (url.pathname === '/v1/cdn' && request.method === 'GET') {
      // Зеркало файлов Modrinth: у части провайдеров (особенно в России) cdn.modrinth.com недоступен.
      // Только разрешённые домены Modrinth, трафик стримится насквозь, ничего не хранится и не кэшируется:
      // лаунчер всё равно сверяет SHA-1 файла, поэтому подменить что-то через зеркало невозможно.
      const u = url.searchParams.get('u') || '';
      let t;
      try {
        t = new URL(u);
      } catch {
        return fail(400, 'bad_url', 'Bad url.');
      }
      const OK = ['api.modrinth.com', 'cdn.modrinth.com', 'cdn2.modrinth.com'];
      if (t.protocol !== 'https:' || !OK.includes(t.hostname)) return fail(403, 'forbidden', 'Host not allowed.');
      try {
        const r = await fetch(t, { headers: { 'User-Agent': UA, Accept: '*/*' }, redirect: 'follow' });
        const h = { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'public, max-age=86400', ...CORS };
        return new Response(r.body, { status: r.status, headers: h });
      } catch {
        return fail(502, 'mirror', 'Upstream failed.');
      }
    }
    return fail(404, 'not_found', 'Not found.');
  },
};
