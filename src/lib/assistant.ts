/*
 * Помощник: ИИ в интерфейсе лаунчера.
 *
 * Нейросеть получает описание лаунчера и инструменты: сведения о лаунчере и установках, логи,
 * поиск по каталогу (Modrinth/CurseForge), карточки проектов и установку (assistant-actions.ts):
 * новая установка, сборка, мод / шейдер / ресурспак в установку — сразу или после «Установить»
 * на карточке (режим «С подтверждением»).
 * Запрос к нейросети идёт через главный процесс (api.assistant.chat): сервер Neo Launcher или свой ключ.
 */
import { api } from './api';
import { LOCALES, type Lang } from './i18n';
import type { AiMessage, AiPhase, AiQuota, AiToolCall, CatalogHit, CatalogSource, ContentType } from './types';
import { actionTool, type ActionEnv, type AiAction } from './assistant-actions';
import { TOOLS, systemPromptText, toolsFor, guardCalls, packCards, isPackRequest, isOwnPackRequest, pseudoCalls, WANTS_LIST, ONE_SHOWN, type PromptCtx, type UiLabels } from './assistant-prompt';

export { TOOLS, systemPromptText, type PromptCtx, type UiLabels };

export interface ChatStep {
  kind: 'search' | 'logs' | 'state' | 'show';
  /** что искали / какие логи */
  detail?: string;
  /** ничего не нашлось / нет логов */
  empty?: boolean;
  /** сколько нашлось / показано */
  n?: number;
}

export interface ChatItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  /** пользователь приложил логи консоли */
  logs?: boolean;
  steps?: ChatStep[];
  cards?: CatalogHit[];
  /** установка из чата: план (с подтверждением) или уже выполненные действия */
  actions?: AiAction[];
  error?: string;
  pending?: boolean;
  /** что помощник делает сейчас (пока pending) */
  phase?: AiPhase;
  /** когда задан вопрос (для «Помощник · 12:34») */
  at?: number;
  /** версия / загрузчик, о которых спрашивали — для отметки на карточках */
  want?: Want;
}

// сборка «под ключ» — это поиск нескольких модов, новая установка и установка модов: шагов больше
const MAX_ROUNDS = 8;
const MAX_CALLS = 10;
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
  actions: AiAction[];
  env?: ActionEnv;
  /** версия и загрузчик из последнего поиска — для отметки «подходит / не подходит» на карточках */
  want?: Want;
  /** последние сообщения пользователя (тема своей сборки) */
  user?: string;
}
export interface Want {
  mc?: string;
  loader?: string;
}
function noteWant(ctx: ToolCtx, args: Args) {
  const mc = str(args.minecraft_version);
  const loader = str(args.loader).toLowerCase();
  if (mc || loader) ctx.want = { mc: mc || undefined, loader: ['fabric', 'forge', 'neoforge', 'quilt'].includes(loader) ? loader : undefined };
}

const ACTION_TOOLS = ['build_modpack', 'create_installation', 'install_modpack', 'install_project', 'fix_problem'];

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
    noteWant(ctx, args);
    const r = await api.content.search({ source, type, query, versions: mc ? [mc] : [], loaders: loader ? [loader] : [], categories: [], env: [], openSource: false, sort, limit, offset: 0 });
    const hits = r.hits.slice(0, limit);
    hits.forEach((h) => {
      remember({ ...h, source: h.source || source });
      ctx.searched.push({ ...h, source: h.source || source });
    });
    ctx.steps.push({ kind: 'search', detail: [query || type, mc, loader].filter(Boolean).join(' · '), empty: !hits.length, ...(hits.length ? { n: hits.length } : {}) });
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
  if (ACTION_TOOLS.includes(name)) return actionTool(name, args, { actions: ctx.actions, env: ctx.env, find, remember, user: ctx.user });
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
      const note = str(p.note).slice(0, 220);
      if (!ctx.cards.some((c) => c.id === h.id && c.source === h.source) && ctx.cards.length < MAX_CARDS) ctx.cards.push(note ? { ...h, note } : h);
      shown.push(h.title);
    }
    if (shown.length) ctx.steps.push({ kind: 'show', n: shown.length });
    return { shown, ...(args.only_one ? { note: ONE_SHOWN } : {}), ...(missing.length ? { unknown_ids: missing, note: 'Only ids returned by search_catalog can be shown.' } : {}) };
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
  pseudoCalls(
    s
      .replace(/<think>[\s\S]*?<\/think>/g, '')
      .replace(/^[\s\S]*?<\/think>/, '')
      .trim(),
  ).rest;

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
  // на «подбери сборку» названия из ответа — это сборки (а моды внутри неё карточками не нужны)
  const pack = !shader && isPackRequest([{ role: 'user', content: question }]);
  const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const out: CatalogHit[] = [];
  // все названия ищутся одновременно, порядок карточек — как в ответе
  const found = await Promise.all(
    names.map((name) =>
      aborted() ? Promise.resolve(null) : api.content.search({ source: 'modrinth', type: shader ? 'shader' : pack ? 'modpack' : 'mod', query: name, versions: [], loaders: [], categories: [], env: [], openSource: false, sort: 'relevance', limit: 3, offset: 0 }).catch(() => null),
    ),
  );
  for (const [i, name] of names.entries()) {
    if (aborted()) break;
    try {
      const r = found[i];
      if (!r) continue;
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

/**
 * Сервер 2.1.0-beta.2+ сам делает шаги (поиск в каталоге, карточки, сведения о лаунчере):
 * переносим их в диалог и в карточки. true — сервер что-то сделал.
 */
function takeServer(msg: AiMessage, history: AiMessage[], ctx: ToolCtx): boolean {
  let any = false;
  for (const h of msg.hits || []) {
    if (!h || !h.id || !h.title) continue;
    const hit: CatalogHit = { ...h, source: h.source || 'modrinth', loaders: h.loaders || [], gameVersions: h.gameVersions || [], categories: h.categories || [] };
    remember(hit);
    ctx.searched.push(hit);
  }
  for (const m of msg.add || []) {
    if (!m || !m.role) continue;
    for (const c of m.tool_calls || []) if (c.function?.name === 'search_catalog') noteWant(ctx, parseArgs(c.function.arguments));
    history.push(m.role === 'tool' ? { role: 'tool', tool_call_id: m.tool_call_id, content: String(m.content || '').slice(0, 18000) } : { role: m.role, content: String(m.content || ''), ...(m.tool_calls?.length ? { tool_calls: m.tool_calls } : {}) });
    any = true;
  }
  for (const s of msg.steps || []) {
    ctx.steps.push({ kind: s.kind, detail: s.detail, empty: s.empty, ...(s.n ? { n: s.n } : {}) });
    any = true;
  }
  for (const key of msg.cards || []) {
    const i = key.indexOf(':');
    const h = i > 0 ? find(key.slice(i + 1), key.slice(0, i)) : undefined;
    const note = msg.notes?.[key];
    if (h && !ctx.cards.some((c) => c.id === h.id && c.source === h.source) && ctx.cards.length < MAX_CARDS) ctx.cards.push(note ? { ...h, note: String(note).slice(0, 220) } : h);
  }
  return any;
}

/** «Подбери сборку» — одна сборка, как в JustLauncher. Несколько — только если просили варианты / список / сравнение */
export function oneModpack(cards: CatalogHit[], user: string): CatalogHit[] {
  // «подбери сборку» — одна сборка и никаких отдельных модов
  cards = packCards([{ role: 'user', content: user }], cards, (c) => c.type);
  const packs = cards.filter((c) => c.type === 'modpack');
  if (packs.length <= 1 || WANTS_LIST.test(user.split('\n\n[')[0])) return cards;
  return cards.filter((c) => c.type !== 'modpack' || c === packs[0]);
}

const isBusy = (e: unknown) => e instanceof Error && /ai\.busy|ai\.failed/.test(e.message);

/* ---------- один вопрос пользователя ---------- */
export interface AskResult {
  text: string;
  steps: ChatStep[];
  cards: CatalogHit[];
  actions: AiAction[];
  /** сколько вопросов осталось на сегодня (если сервер сообщил) */
  quota?: AiQuota;
  /** диалог для следующих вопросов (без системного сообщения) */
  history: AiMessage[];
  want?: Want;
}

type AskOpts = Parameters<typeof askInner>[0];

/** Шаги по ходу ответа: сервер присылает их строками, пока работает (поток), лаунчер — свои */
interface Live {
  steps: ChatStep[];
  phase?: AiPhase;
  /** показать: сделанные шаги + пришедшие сейчас */
  emit?: () => void;
}

export async function ask(opts: AskOpts): Promise<AskResult> {
  const live: Live = { steps: [], phase: 'think' };
  const off = api.assistant.onLive?.((ev) => {
    if (ev.id !== opts.id || opts.aborted()) return;
    if (ev.step) live.steps.push({ kind: ev.step.kind, detail: ev.step.detail, empty: ev.step.empty, n: ev.step.n });
    if (ev.phase) live.phase = ev.phase;
    live.emit?.();
  });
  try {
    return await askInner(opts, live);
  } finally {
    off?.();
  }
}

async function askInner(opts: {
  id: string;
  system: string;
  /** для сервера Neo Launcher: он соберёт инструкции сам (запрос меньше) */
  ctx?: PromptCtx;
  history: AiMessage[];
  user: string;
  onStep: (steps: ChatStep[], phase?: AiPhase) => void;
  aborted: () => boolean;
  /** установка из чата (нет — инструменты установки отвечают «недоступно») */
  env?: ActionEnv;
}, live: Live = { steps: [] }): Promise<AskResult> {
  const history: AiMessage[] = [...opts.history, { role: 'user', content: opts.user }];
  const prevUser = [...opts.history].reverse().find((m) => m.role === 'user' && typeof m.content === 'string' && !m.content.startsWith('[Launcher'));
  const userText = [typeof prevUser?.content === 'string' ? prevUser.content : '', opts.user].map((x) => x.split('\n\n[')[0]).join('\n').slice(-1200);
  const ctx: ToolCtx = { steps: [], cards: [], searched: [], actions: [], env: opts.env, user: userText };
  live.emit = () => opts.onStep([...ctx.steps, ...live.steps], live.phase);
  const phase = (p: AiPhase) => {
    live.phase = p;
    live.emit?.();
  };
  let text = '';
  let quota: AiQuota | undefined;
  const own = isOwnPackRequest(history);
  let autoBuilt = false;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const last = round === MAX_ROUNDS - 1;
    const sys: AiMessage = { role: 'system', content: opts.system };
    const usedTools = history.some((m) => m.role === 'tool');
    let msg: AiMessage;
    phase('think');
    try {
      // на последнем шаге — без инструментов, история вызовов текстом
      msg = await api.assistant.chat({ id: opts.id, turn: opts.id, ctx: opts.ctx, messages: last ? [sys, ...flatten(compact(history)), FINAL_NOTE] : [sys, ...compact(history)], tools: last ? undefined : toolsFor(history) });
    } catch (e) {
      if (opts.aborted() || !isBusy(e)) throw e;
      // нейросеть сбилась — ещё одна попытка; если уже были поиски, просим ответить по их результатам
      await new Promise((r) => setTimeout(r, 1200));
      if (opts.aborted()) throw new Error('aborted');
      live.steps = [];
      msg = await api.assistant.chat({
        id: opts.id,
        turn: opts.id,
        ctx: opts.ctx,
        messages: usedTools ? [sys, ...flatten(compact(history)), FINAL_NOTE] : [sys, ...compact(history)],
        tools: usedTools ? undefined : toolsFor(history),
      });
      if (msg.quota) quota = msg.quota;
      // вместо ответа нейросеть написала вызов текстом — выполняем его как обычный шаг (ниже), а не показываем
      const pc = pseudoCalls(msg.content || '');
      if (usedTools && !msg.tool_calls?.length && pc.calls.length && !last) msg = { ...msg, content: pc.rest, tool_calls: pc.calls };
      if (usedTools && !msg.tool_calls?.length) {
        if (opts.aborted()) throw new Error('aborted');
        const content = cleanText(msg.content || '');
        text = content;
        history.push({ role: 'assistant', content });
        break;
      }
    }
    if (opts.aborted()) throw new Error('aborted');
    // шаги из потока пришли и в ответе целиком — берём из ответа
    live.steps = [];
    if (msg.quota) quota = msg.quota;
    const server = takeServer(msg, history, ctx);
    if (server) opts.onStep([...ctx.steps]);
    let calls = msg.tool_calls || [];
    let content = msg.content || '';
    if (!calls.length && content.includes('<tool_call>')) {
      const p = textToolCalls(content);
      calls = p.calls;
      content = p.rest;
    }
    // вызов, написанный текстом «[I called the launcher tools: …]» — выполняем как настоящий
    if (!calls.length && !last) {
      const p = pseudoCalls(content);
      if (p.calls.length) {
        calls = p.calls;
        content = p.rest;
      }
    }
    content = cleanText(content);
    // «подбери сборку» — только готовая сборка (страховка, если нейросеть ищет моды или собирает свою)
    const guard = guardCalls(history, calls);
    calls = guard.calls;
    // «собери свою сборку», а нейросеть ответила словами — собираем сами (тема — из слов пользователя)
    if (!calls.length && !last && !autoBuilt && own && opts.env && !opts.env.readonly && !ctx.actions.some((a) => a.bundle)) {
      autoBuilt = true;
      calls = [{ id: `auto_build_${round}`, type: 'function', function: { name: 'build_modpack', arguments: JSON.stringify(autoPackArgs(userText)) } }];
      content = '';
    }
    if (!calls.length || last) {
      text = content;
      history.push({ role: 'assistant', content });
      break;
    }
    history.push({ role: 'assistant', content, tool_calls: calls });
    // поиски одного шага — одновременно (установки и остальное — по очереди, ниже)
    const searches = new Map<string, Promise<unknown>>();
    for (const c of calls.slice(0, MAX_CALLS))
      if (c.function.name === 'search_catalog' && !guard.rejected[c.id] && !(msg.results && typeof msg.results[c.id] === 'string'))
        searches.set(
          c.id,
          runTool(c.function.name, parseArgs(c.function.arguments), ctx).catch((e) => ({ error: e instanceof Error ? e.message.replace(/⟦|⟧/g, '') : String(e) })),
        );
    if (searches.size) phase('search');
    for (const c of calls.slice(0, MAX_CALLS)) {
      if (guard.rejected[c.id]) {
        history.push({ role: 'tool', tool_call_id: c.id, content: guard.rejected[c.id] });
        continue;
      }
      // сервер уже выполнил этот вызов (поиск, карточки)
      if (msg.results && typeof msg.results[c.id] === 'string') {
        history.push({ role: 'tool', tool_call_id: c.id, content: msg.results[c.id].slice(0, 18000) });
        continue;
      }
      let result: unknown;
      try {
        result = await (searches.get(c.id) ?? runTool(c.function.name, parseArgs(c.function.arguments), ctx));
      } catch (e) {
        result = { error: e instanceof Error ? e.message.replace(/⟦|⟧/g, '') : String(e) };
      }
      if (opts.aborted()) throw new Error('aborted');
      history.push({ role: 'tool', tool_call_id: c.id, content: JSON.stringify(result).slice(0, 18000) });
    }
    opts.onStep([...ctx.steps], live.phase);
  }
  // карточки дублировали бы карточку установки
  const installing = new Set(ctx.actions.map((a) => a.project?.id).filter(Boolean));
  // есть план установки (своя сборка, моды) — показываем только его, без лишних карточек
  const installs = ctx.actions.some((a) => a.kind !== 'fix');
  let cards = installs ? [] : ctx.cards.length ? ctx.cards : ctx.actions.length ? [] : cardsFromText(text, ctx.searched);
  if (!cards.length && !ctx.actions.length && text) cards = await cardsByNames(text, opts.user, opts.aborted);
  cards = cards.filter((c) => !installing.has(c.id));
  cards = oneModpack(cards, opts.user);
  return { text, steps: ctx.steps, cards, actions: ctx.actions, quota, history, want: ctx.want };
}

/* ---------- своя сборка без нейросети: загрузчик и версия из слов пользователя, тему лаунчер подберёт сам ---------- */
const BASE_MODS: Record<string, string[]> = {
  fabric: ['Sodium', 'Lithium', 'FerriteCore', 'Mod Menu', 'Jade', 'AppleSkin', 'Mouse Tweaks', 'EMI'],
  quilt: ['Sodium', 'Lithium', 'FerriteCore', 'Mod Menu', 'Jade', 'AppleSkin', 'Mouse Tweaks', 'EMI'],
  forge: ['Embeddium', 'FerriteCore', 'ModernFix', 'Just Enough Items (JEI)', 'Jade', 'AppleSkin', 'Mouse Tweaks', 'Clumps'],
  neoforge: ['Sodium', 'FerriteCore', 'ModernFix', 'Just Enough Items (JEI)', 'Jade', 'AppleSkin', 'Mouse Tweaks', 'Clumps'],
};
export function autoPackArgs(user: string): Record<string, unknown> {
  const u = user.toLowerCase();
  const loader = /neo\s?forge|неофорж/.test(u) ? 'neoforge' : /forge|форж/.test(u) ? 'forge' : /quilt|квилт/.test(u) ? 'quilt' : 'fabric';
  const mc = u.match(/\b(1\.\d{1,2}(?:\.\d{1,2})?|2\d\.\d{1,2}(?:\.\d{1,2})?)\b/)?.[1] || '1.20.1';
  return { loader, minecraft_version: mc, mods: BASE_MODS[loader], theme: '' };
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
