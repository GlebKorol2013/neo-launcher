/*
 * ИИ-помощник: «агент» в интерфейсе лаунчера.
 *
 * Нейросеть получает описание лаунчера и четыре инструмента: сведения о лаунчере и установках,
 * логи, поиск по каталогу (Modrinth/CurseForge) и показ карточек проектов. Ставить что-либо сама
 * она не может — карточки открываются в «Каталоге», а ставит пользователь.
 * Запрос к нейросети идёт через главный процесс (api.assistant.chat): сервер Neo Launcher или свой ключ.
 */
import { api } from './api';
import { LOCALES, type Lang } from './i18n';
import type { AiMessage, AiToolCall, CatalogHit, CatalogSource, ContentType } from './types';
import { TOOLS, systemPromptText, type PromptCtx, type UiLabels } from './assistant-prompt';

export { TOOLS, systemPromptText, type PromptCtx, type UiLabels };

export interface ChatStep {
  kind: 'search' | 'logs' | 'state' | 'show';
  /** что искали / какие логи */
  detail?: string;
  /** ничего не нашлось / нет логов */
  empty?: boolean;
}

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** пользователь приложил логи консоли */
  logs?: boolean;
  steps?: ChatStep[];
  cards?: CatalogHit[];
  error?: string;
  pending?: boolean;
}

const MAX_ROUNDS = 6;
const MAX_CARDS = 10;

/* ---------- инструкции и инструменты (общие с сервером) ---------- */
export function promptCtx(lang: Lang, labels: UiLabels, version: string): PromptCtx {
  return { langName: LOCALES.find(([id]) => id === lang)?.[1] || 'English', labels, version };
}
export const systemPrompt = (lang: Lang, labels: UiLabels, version: string) => systemPromptText(promptCtx(lang, labels, version));

/* ---------- найденные проекты (для карточек) ---------- */
const known = new Map<string, CatalogHit>();
const keyOf = (source: string | undefined, id: string) => `${source || 'modrinth'}:${id}`;
function remember(h: CatalogHit) {
  known.set(keyOf(h.source, h.id), h);
  if (h.slug) known.set(keyOf(h.source, h.slug), h);
}
function find(id: string, source?: string): CatalogHit | undefined {
  const s = String(id || '').trim();
  if (source) return known.get(keyOf(source, s));
  return known.get(keyOf('modrinth', s)) || known.get(keyOf('curseforge', s));
}

const TYPES: ContentType[] = ['mod', 'modpack', 'resourcepack', 'shader'];
const short = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
function versionsShort(list: string[]) {
  const rel = list.filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v));
  if (!rel.length) return list.slice(-3).join(', ');
  const cmp = (a: string, b: string) => {
    const x = a.split('.').map(Number);
    const y = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
    return 0;
  };
  const s = [...rel].sort(cmp);
  return s.length > 6 ? `${s[0]} … ${s.slice(-4).join(', ')}` : s.join(', ');
}

type Args = Record<string, unknown>;
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));

interface ToolCtx {
  steps: ChatStep[];
  cards: CatalogHit[];
  searched: CatalogHit[];
  /** уже выполненные поиски — модель иногда повторяет один и тот же запрос по кругу */
  queries?: Set<string>;
  empty?: number;
}

async function runTool(name: string, args: Args, ctx: ToolCtx): Promise<unknown> {
  if (name === 'get_launcher_state') {
    ctx.steps.push({ kind: 'state' });
    return api.assistant.context();
  }
  if (name === 'get_logs') {
    const source = (['console', 'crash_report', 'game_log', 'launcher'].includes(str(args.source)) ? str(args.source) : 'console') as 'console';
    const r = await api.assistant.logs({ source, versionId: str(args.installation) || undefined, lines: Number(args.lines) || undefined });
    ctx.steps.push({ kind: 'logs', detail: source, empty: !r.text });
    return r;
  }
  if (name === 'search_catalog') {
    const type = (TYPES.includes(str(args.type) as ContentType) ? str(args.type) : 'mod') as ContentType;
    const source: CatalogSource = str(args.source) === 'curseforge' ? 'curseforge' : 'modrinth';
    const mc = str(args.minecraft_version);
    let loader = str(args.loader).toLowerCase();
    if (type === 'resourcepack' || (type === 'shader' && source === 'curseforge')) loader = '';
    if (type !== 'shader' && (loader === 'iris' || loader === 'optifine')) loader = '';
    const limit = Math.max(1, Math.min(10, Number(args.limit) || 6));
    const sort = (['relevance', 'downloads', 'updated', 'newest'].includes(str(args.sort)) ? str(args.sort) : 'relevance') as 'relevance';
    const query = short(str(args.query), 80);
    const qkey = [source, type, query.toLowerCase(), mc, loader].join('|');
    ctx.queries ??= new Set();
    if (ctx.queries.has(qkey))
      return { total: 0, projects: [], note: 'You already ran exactly this search. Do not repeat it — try different words, or answer now with what you know.' };
    ctx.queries.add(qkey);
    const r = await api.content.search({ source, type, query, versions: mc ? [mc] : [], loaders: loader ? [loader] : [], categories: [], env: [], openSource: false, sort, limit, offset: 0 });
    const hits = r.hits.slice(0, limit);
    hits.forEach((h) => {
      remember({ ...h, source: h.source || source });
      ctx.searched.push({ ...h, source: h.source || source });
    });
    ctx.steps.push({ kind: 'search', detail: [query || type, mc, loader].filter(Boolean).join(' · '), empty: !hits.length });
    if (!hits.length) {
      ctx.empty = (ctx.empty || 0) + 1;
      return {
        total: 0,
        projects: [],
        note:
          (ctx.empty >= 3
            ? 'Several searches found nothing. Stop searching and answer now: you may name projects from your own knowledge without cards. '
            : 'Nothing found. Try a shorter query (one or two key words of the project name, without the author or words like "shaders"/"mod"), an empty query with sort "downloads", or the other source. ') +
          'Some old projects (for example SEUS or Sildur\'s shaders) are not on Modrinth/CurseForge — mention them by name, say they are downloaded from the author\'s site.',
      };
    }
    return {
      total: r.total,
      projects: hits.map((h) => ({
        id: h.id,
        source: h.source || source,
        title: h.title,
        author: h.author,
        description: short(h.description || '', 160),
        downloads: h.downloads,
        loaders: h.loaders.filter((l) => !['minecraft', 'datapack'].includes(l)),
        minecraft: versionsShort(h.gameVersions || []),
        updated: h.updated ? String(h.updated).slice(0, 10) : undefined,
        launcher_download_blocked: h.blocked || undefined,
      })),
    };
  }
  if (name === 'show_projects') {
    const list = Array.isArray(args.projects) ? (args.projects as Args[]) : [];
    const shown: string[] = [];
    const missing: string[] = [];
    for (const p of list) {
      const h = find(str(p.id), str(p.source) || undefined) || find(str(p.id));
      if (!h) {
        missing.push(str(p.id));
        continue;
      }
      if (!ctx.cards.some((c) => c.id === h.id && c.source === h.source) && ctx.cards.length < MAX_CARDS) ctx.cards.push(h);
      shown.push(h.title);
    }
    if (shown.length) ctx.steps.push({ kind: 'show' });
    return { shown, ...(missing.length ? { unknown_ids: missing, note: 'Only ids returned by search_catalog can be shown.' } : {}) };
  }
  return { error: `Unknown tool ${name}` };
}

/* ---------- разбор ответа ---------- */
function parseArgs(raw: string): Args {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' ? (v as Args) : {};
  } catch {
    return {};
  }
}

/** Некоторые модели пишут вызов инструмента текстом: <tool_call>{"name":…,"arguments":…}</tool_call> */
function textToolCalls(content: string): { calls: AiToolCall[]; rest: string } {
  const calls: AiToolCall[] = [];
  const rest = content.replace(/<tool_call>\s*([\s\S]*?)\s*<\/tool_call>/g, (_m, body: string) => {
    try {
      const j = JSON.parse(body);
      if (j && j.name) calls.push({ id: `txt_${Date.now()}_${calls.length}`, type: 'function', function: { name: String(j.name), arguments: typeof j.arguments === 'string' ? j.arguments : JSON.stringify(j.arguments || j.parameters || {}) } });
    } catch {
      /* не вызов */
    }
    return '';
  });
  return { calls, rest };
}

const cleanText = (s: string) =>
  s
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/^[\s\S]*?<\/think>/, '')
    .trim();

/** Названия найденных проектов, которые встречаются в ответе — если модель забыла show_projects */
function cardsFromText(text: string, searched: CatalogHit[]): CatalogHit[] {
  const low = text.toLowerCase();
  const out: CatalogHit[] = [];
  for (const h of searched) {
    const title = h.title.toLowerCase();
    if (title.length < 3 || !low.includes(title)) continue;
    if (!out.some((c) => c.id === h.id && c.source === h.source)) out.push(h);
    if (out.length >= MAX_CARDS) break;
  }
  return out;
}

/**
 * Модель посоветовала проекты по памяти, не поискав их: находим карточки сами по названиям из ответа
 * («**MakeUp - Ultra Fast** — …», «1. Sodium — …»). Карточка берётся, только если название совпало.
 */
async function cardsByNames(text: string, question: string, aborted: () => boolean): Promise<CatalogHit[]> {
  const names: string[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(?:[-*•]|\d+[.)])\s+(?:\*\*)?([^*—–:\n]{2,48}?)(?:\*\*)?\s*(?:[—–:]|\(|$)/.exec(line);
    if (m) {
      const n = m[1].replace(/\s*\(.*$/, '').trim();
      if (/[a-z]/i.test(n) && !/[а-яё]/i.test(n) && !names.includes(n)) names.push(n);
    }
    if (names.length >= 6) break;
  }
  if (!names.length) return [];
  const shader = /шейдер|shader/i.test(question + ' ' + text.slice(0, 300));
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const out: CatalogHit[] = [];
  for (const name of names) {
    if (aborted()) break;
    try {
      const r = await api.content.search({ source: 'modrinth', type: shader ? 'shader' : 'mod', query: name, versions: [], loaders: [], categories: [], env: [], openSource: false, sort: 'relevance', limit: 3, offset: 0 });
      const want = norm(name);
      const words = name.toLowerCase().split(/[^a-z0-9']+/).filter((w) => w.length >= 3);
      const h = r.hits.find((x) => {
        const t = norm(x.title);
        const low = x.title.toLowerCase();
        if (want.length < 4) return false;
        return t === want || t.startsWith(want) || want.startsWith(t) || (words.length >= 2 && words.every((w) => low.includes(w)));
      });
      if (h && !out.some((c) => c.id === h.id)) {
        remember({ ...h, source: h.source || 'modrinth' });
        out.push({ ...h, source: h.source || 'modrinth' });
      }
    } catch {
      /* без карточки */
    }
  }
  return out.slice(0, MAX_CARDS);
}

/** Результаты инструментов из прошлых вопросов заменяются коротким текстом — меньше токенов */
function compact(history: AiMessage[]): AiMessage[] {
  let lastUser = -1;
  history.forEach((m, i) => m.role === 'user' && (lastUser = i));
  return history.map((m, i) => (i < lastUser && m.role === 'tool' && m.content.length > 400 ? { ...m, content: m.content.slice(0, 300) + '… [older result trimmed]' } : m));
}

/**
 * Диалог без инструментов: вызовы и их результаты превращаются в обычный текст.
 * Нужен для последнего шага (ответ без новых поисков) и как запасной вариант, если нейросеть
 * не справилась с историей вызовов — так её понимает любая модель.
 */
function flatten(history: AiMessage[]): AiMessage[] {
  const out: AiMessage[] = [];
  for (const m of history) {
    if (m.role === 'assistant' && m.tool_calls?.length) {
      const calls = m.tool_calls.map((c) => `${c.function.name}(${c.function.arguments || ''})`).join(', ');
      out.push({ role: 'assistant', content: [m.content, `[I called the launcher tools: ${calls}]`].filter(Boolean).join('\n') });
    } else if (m.role === 'tool') {
      out.push({ role: 'user', content: `[Launcher tool result — not written by the user]\n${m.content.slice(0, 6000)}` });
    } else out.push({ role: m.role, content: m.content });
  }
  return out;
}

const FINAL_NOTE: AiMessage = {
  role: 'user',
  content: '[Launcher note — not written by the user] Do not call tools any more. Write the final answer to my last question now, using the results above.',
};

const isBusy = (e: unknown) => e instanceof Error && /ai\.busy|ai\.failed/.test(e.message);

/* ---------- один вопрос пользователя ---------- */
export interface AskResult {
  text: string;
  steps: ChatStep[];
  cards: CatalogHit[];
  /** диалог для следующих вопросов (без системного сообщения) */
  history: AiMessage[];
}

export async function ask(opts: {
  id: string;
  system: string;
  /** для сервера Neo Launcher: он соберёт инструкции сам (запрос меньше) */
  ctx?: PromptCtx;
  history: AiMessage[];
  user: string;
  onStep: (steps: ChatStep[]) => void;
  aborted: () => boolean;
}): Promise<AskResult> {
  const history: AiMessage[] = [...opts.history, { role: 'user', content: opts.user }];
  const ctx: ToolCtx = { steps: [], cards: [], searched: [] };
  let text = '';
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const last = round === MAX_ROUNDS - 1;
    const sys: AiMessage = { role: 'system', content: opts.system };
    const usedTools = history.some((m) => m.role === 'tool');
    let msg: AiMessage;
    try {
      // на последнем шаге — без инструментов, история вызовов текстом
      msg = await api.assistant.chat({ id: opts.id, ctx: opts.ctx, messages: last ? [sys, ...flatten(compact(history)), FINAL_NOTE] : [sys, ...compact(history)], tools: last ? undefined : TOOLS });
    } catch (e) {
      if (opts.aborted() || !isBusy(e)) throw e;
      // нейросеть сбилась — ещё одна попытка; если уже были поиски, просим ответить по их результатам
      await new Promise((r) => setTimeout(r, 1200));
      if (opts.aborted()) throw new Error('aborted');
      msg = await api.assistant.chat({
        id: opts.id,
        ctx: opts.ctx,
        messages: usedTools ? [sys, ...flatten(compact(history)), FINAL_NOTE] : [sys, ...compact(history)],
        tools: usedTools ? undefined : TOOLS,
      });
      if (usedTools) {
        if (opts.aborted()) throw new Error('aborted');
        const content = cleanText(msg.content || '');
        text = content;
        history.push({ role: 'assistant', content });
        break;
      }
    }
    if (opts.aborted()) throw new Error('aborted');
    let calls = msg.tool_calls || [];
    let content = msg.content || '';
    if (!calls.length && content.includes('<tool_call>')) {
      const p = textToolCalls(content);
      calls = p.calls;
      content = p.rest;
    }
    content = cleanText(content);
    if (!calls.length || last) {
      text = content;
      history.push({ role: 'assistant', content });
      break;
    }
    history.push({ role: 'assistant', content, tool_calls: calls });
    for (const c of calls.slice(0, 8)) {
      let result: unknown;
      try {
        result = await runTool(c.function.name, parseArgs(c.function.arguments), ctx);
      } catch (e) {
        result = { error: e instanceof Error ? e.message.replace(/⟦|⟧/g, '') : String(e) };
      }
      if (opts.aborted()) throw new Error('aborted');
      history.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result).slice(0, 18000) });
    }
    opts.onStep([...ctx.steps]);
  }
  let cards = ctx.cards.length ? ctx.cards : cardsFromText(text, ctx.searched);
  if (!cards.length && text) cards = await cardsByNames(text, opts.user, opts.aborted);
  return { text, steps: ctx.steps, cards, history };
}

/* ---------- вопрос из другого раздела (окно вылета) ---------- */
let pending: { text: string; logs: boolean } | null = null;
const listeners = new Set<() => void>();
export function askAssistant(text: string, logs: boolean) {
  pending = { text, logs };
  listeners.forEach((f) => f());
}
export function takePending() {
  const p = pending;
  pending = null;
  return p;
}
export function onPending(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}
