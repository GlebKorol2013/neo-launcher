/*
 * Neo Launcher — сервер ИИ-помощника (Cloudflare Workers + Workers AI).
 *
 * Лаунчер шлёт сюда диалог в формате OpenAI Chat Completions (messages + tools),
 * сервер передаёт его нейросети Workers AI и возвращает один ответ: { message: { role, content, tool_calls? } }.
 * Ключей в лаунчере нет — доступ к нейросети есть только у этого сервера (привязка AI).
 *
 * Ограничения, чтобы бесплатный лимит Cloudflare (10 000 нейронов в сутки) не съел один человек:
 *   - не больше RATE_PER_MIN запросов в минуту с одной копии лаунчера (привязка LIMITER, без настройки);
 *   - не больше DAILY_PER_CLIENT вопросов в сутки с одной копии и DAILY_PER_IP с одного IP (если подключено хранилище LIMITS — KV);
 *   - размер диалога и ответа ограничен.
 */

import { TOOLS, systemPromptText } from './prompt.js';

const MODELS = ['@cf/zai-org/glm-4.7-flash', '@cf/ibm-granite/granite-4.0-h-micro'];
const MAX_BODY = 200_000; // байт
const MAX_MESSAGES = 60;
const MAX_TOOLS = 12;
const MAX_TOKENS = 1200;

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Neo-Client, X-Neo-Turn, X-Neo-Body',
  'Access-Control-Max-Age': '86400',
};

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS } });
const fail = (status, error, message) => json({ error, message }, status);

const num = (v, d) => {
  const n = parseInt(v, 10);
  return Number.isFinite(n) && n > 0 ? n : d;
};

/** Сообщения в виде, который понимают модели Workers AI */
function cleanMessages(list) {
  const out = [];
  for (const m of list.slice(-MAX_MESSAGES)) {
    if (!m || typeof m !== 'object') continue;
    const role = m.role;
    if (role === 'system' || role === 'user') out.push({ role, content: String(m.content ?? '') });
    else if (role === 'assistant') {
      const a = { role, content: m.content == null ? '' : String(m.content) };
      if (Array.isArray(m.tool_calls) && m.tool_calls.length)
        a.tool_calls = m.tool_calls.slice(0, 8).map((c) => ({
          id: String(c.id || ''),
          type: 'function',
          function: { name: String(c.function?.name || ''), arguments: typeof c.function?.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function?.arguments ?? {}) },
        }));
      out.push(a);
    } else if (role === 'tool') out.push({ role, tool_call_id: String(m.tool_call_id || ''), content: String(m.content ?? '') });
  }
  // первым должно быть системное сообщение или вопрос пользователя
  while (out.length && out[0].role !== 'system' && out[0].role !== 'user') out.shift();
  return out;
}

/**
 * Вызовы инструментов и их результаты → обычный текст.
 * Если инструментов в запросе нет, а в истории они есть, модели часто сбиваются — так понимает любая.
 */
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

/** Ответ модели → { role, content, tool_calls? } (разные модели отвечают в разном виде) */
function normalize(out) {
  const msg = out?.choices?.[0]?.message;
  if (msg) {
    return {
      role: 'assistant',
      content: typeof msg.content === 'string' ? msg.content : '',
      tool_calls: Array.isArray(msg.tool_calls) && msg.tool_calls.length ? msg.tool_calls : undefined,
    };
  }
  // старый формат Workers AI: { response, tool_calls: [{ name, arguments }] }
  const calls = Array.isArray(out?.tool_calls)
    ? out.tool_calls.map((c, i) => ({
        id: c.id || `call_${Date.now()}_${i}`,
        type: 'function',
        function: { name: c.name || c.function?.name, arguments: typeof c.arguments === 'string' ? c.arguments : JSON.stringify(c.arguments ?? c.function?.arguments ?? {}) },
      }))
    : [];
  return { role: 'assistant', content: typeof out?.response === 'string' ? out.response : '', tool_calls: calls.length ? calls : undefined };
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

/** ctx от лаунчера: язык, подписи кнопок, версия — только короткие строки */
const LABEL_KEYS = ['home', 'installs', 'newInstall', 'catalog', 'skins', 'console', 'accounts', 'settings', 'setGeneral', 'setJava', 'setMinecraft', 'setNetwork', 'setData', 'assistant'];
function cleanCtx(c) {
  if (!c || typeof c !== 'object') return null;
  const s = (v, n) => String(v ?? '').replace(/[\r\n`]/g, ' ').trim().slice(0, n);
  const labels = {};
  for (const k of LABEL_KEYS) labels[k] = s(c.labels?.[k], 60) || k;
  return { langName: s(c.langName, 40) || 'English', version: s(c.version, 30), labels };
}

const isQuota = (e) => /3036|daily free allocation|neurons|exceeded|capacity|429/i.test(String(e?.message || e));

/** Счётчики вопросов за сутки (UTC — сброс в 03:00 по Москве). keys: [{ key, limit }] */
async function countDaily(env, keys) {
  if (!env.LIMITS) return true;
  const day = new Date().toISOString().slice(0, 10);
  const vals = await Promise.all(keys.map((k) => env.LIMITS.get(`${day}:${k.key}`)));
  if (vals.some((v, i) => num(v, 0) >= keys[i].limit)) return false;
  await Promise.all(keys.map((k, i) => env.LIMITS.put(`${day}:${k.key}`, String(num(vals[i], 0) + 1), { expirationTtl: 60 * 60 * 26 })));
  return true;
}

async function chat(request, env) {
  const client = request.headers.get('X-Neo-Client') || '';
  if (!/^[0-9a-f-]{36}$/i.test(client)) return fail(403, 'client', 'Only Neo Launcher can use this server.');
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';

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
  let list = Array.isArray(body.messages) ? body.messages : [];
  // v2: лаунчер не присылает инструкции — собираем их здесь (запрос от лаунчера получается в разы меньше)
  const ctx = cleanCtx(body.ctx);
  if (ctx) list = [{ role: 'system', content: systemPromptText(ctx) }, ...list.filter((m) => m && m.role !== 'system')];
  const messages = cleanMessages(list);
  if (!messages.some((m) => m.role === 'user')) return fail(400, 'no_messages', 'No messages.');
  const tools =
    body.tools === 'neo'
      ? TOOLS
      : Array.isArray(body.tools)
        ? body.tools.filter((t) => t && t.type === 'function' && t.function?.name).slice(0, MAX_TOOLS)
        : [];

  // в суточный лимит засчитываются только новые вопросы, а не шаги с инструментами
  const last = messages[messages.length - 1];
  if (last.role === 'user') {
    const perClient = num(env.DAILY_PER_CLIENT, 20);
    // с одного IP могут сидеть несколько игроков (семья, общежитие) — лимит на IP выше
    const perIp = num(env.DAILY_PER_IP, perClient * 3);
    if (!(await countDaily(env, [{ key: `c:${client}`, limit: perClient }, { key: `ip:${ip}`, limit: perIp }]))) return fail(429, 'limit', 'The daily limit of questions is reached. Try again tomorrow.');
  }

  // попытки: основная модель, она же ещё раз (с историей вызовов текстом), затем запасная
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
      const out = await env.AI.run(model, input);
      const message = normalize(out);
      if (!message.content && !message.tool_calls) throw new Error('empty answer');
      return json({ message, model });
    } catch (e) {
      lastErr = e;
      errors.push(`${model.split('/').pop()}: ${String(e?.message || e).slice(0, 140)}`);
      if (isQuota(e)) break; // лимит общий для всех моделей
    }
  }
  if (isQuota(lastErr)) return fail(429, 'limit', 'The assistant is out of its daily free quota. Try again tomorrow.');
  return fail(502, 'ai', errors.join(' | ').slice(0, 400) || 'AI error');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    if (url.pathname === '/' || url.pathname === '/health') return json({ ok: true, name: 'neo-launcher-ai', kv: !!env.LIMITS });
    if (url.pathname === '/v1/chat' && request.method === 'POST') {
      try {
        return await chat(request, env);
      } catch (e) {
        return fail(500, 'server', String(e?.message || e).slice(0, 300));
      }
    }
    return fail(404, 'not_found', 'Not found.');
  },
};
