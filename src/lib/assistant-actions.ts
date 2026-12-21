/*
 * Установка из чата помощника: новая установка (загрузчик + версия), сборка как новая установка,
 * мод / шейдер / ресурспак в установку.
 *
 * Режим «С подтверждением»: инструменты только составляют план — в чате появляется карточка с кнопкой
 * «Установить», без нажатия ничего не скачивается. «Без подтверждения»: всё ставится сразу.
 * Новая установка из плана ещё не существует, поэтому у неё временный id «new:1», «new:2»… —
 * моды, которые нейросеть ставит «в new:1», попадут в неё после создания.
 *
 * Исправления после краша (fix_problem): отключить мод, изменить память игры, вернуть автоматический
 * выбор Java, сбросить аргументы JVM. Они меняют настройки пользователя, поэтому ВСЕГДА идут через
 * карточку с кнопкой «Применить» — в любом режиме.
 */
import { packTheme, pickPackIcon, sample, themeJunk, uniquePackName } from './assistant-pack';
import { api } from './api';
import type { Catalog, CatalogHit, CatalogSource, ContentType, CustomLoader, InstallRequest, InstalledVersion, Settings } from './types';

export type ActionKind = 'create' | 'pack' | 'content' | 'fix';
export type FixType = 'disable_mod' | 'ram' | 'java' | 'jvm';
export type ActionState = 'planned' | 'running' | 'done' | 'error' | 'cancelled';
export type CreateLoader = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';

/** карточка проекта в действии — только то, что нужно для показа и установки */
export interface ActionProject {
  id: string;
  source: CatalogSource;
  type: ContentType;
  title: string;
  icon: string;
}

/** исправление: что меняем и что было (для показа «было → стало») */
export interface ActionFix {
  type: FixType;
  /** установка, где отключается мод / которую предложить запустить после исправления */
  installation?: string;
  file?: string;
  ramMb?: number;
  fromRam?: number;
  jvmArgs?: string;
  /** коротко, почему (от нейросети, на языке пользователя) */
  reason?: string;
}

export interface AiAction {
  /** у новых установок — «new:N» (на него ссылаются моды из того же плана) */
  id: string;
  kind: ActionKind;
  title: string;
  project?: ActionProject;
  req?: Omit<InstallRequest, 'key'>;
  /** куда ставить мод / шейдер / ресурспак: id установки или «new:N» */
  target?: string;
  targetTitle?: string;
  state: ActionState;
  error?: string;
  /** id созданной установки */
  result?: string;
  /** файлы сборки, которые автор запретил скачивать лаунчерам */
  blocked?: number;
  fix?: ActionFix;
  /** своя сборка (build_modpack): её название — у новой установки и у модов этой сборки */
  bundle?: string;
  /** своя установка с названием и иконкой (а не голый загрузчик) */
  custom?: { name: string; icon: string };
}

export interface ActionEnv {
  /** «С подтверждением» */
  confirm: boolean;
  /** «Только чтение»: помощник ничего не меняет, только советует (кнопки на карточках работают) */
  readonly?: boolean;
  catalog: Catalog | null;
  installed: () => InstalledVersion[];
  refresh: () => Promise<void>;
  /** план или состояние действий изменились */
  onChange: (actions: AiAction[]) => void;
  /** для исправлений: текущие настройки и их сохранение */
  settings?: () => Settings;
  saveSettings?: (patch: Partial<Settings>) => Promise<void> | void;
}

export const LOADER_TITLE: Record<string, string> = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', optifine: 'OptiFine' };
const CREATE_LOADERS: CreateLoader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
/** ошибки приходят с ключами перевода ⟦…⟧ — нейросети отдаём без скобок */
const forModel = (e?: string) => String(e || '').replace(/⟦|⟧/g, '');
const uid = () => Math.random().toString(36).slice(2, 10);
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : v == null ? '' : String(v));

export const toProject = (h: CatalogHit): ActionProject => ({ id: h.id, source: h.source || 'modrinth', type: h.type, title: h.title, icon: h.icon || '' });

/* ---------- новая установка: подбор сборки загрузчика по каталогу версий ---------- */
function recentMc(catalog: Catalog, loader: CreateLoader): string[] {
  const rel = new Set(catalog.vanilla.versions.filter((v) => v.type === 'release').map((v) => v.id));
  let list: string[] = [];
  if (loader === 'vanilla') list = [...rel];
  else if (loader === 'fabric') list = catalog.fabric.games.filter((g) => g.stable).map((g) => g.version);
  else if (loader === 'quilt') list = (catalog.quilt?.games || []).filter((g) => g.stable).map((g) => g.version);
  else list = [...new Set(catalog[loader].map((f) => f.mc))].filter((v) => rel.has(v));
  return list.slice(0, 8);
}

export function resolveCreate(catalog: Catalog | null, loader: CreateLoader, mc: string): Omit<InstallRequest, 'key'> | string {
  if (!catalog) return 'The version list is not loaded yet. Ask the user to open the installations section and try again.';
  const nope = () => `Minecraft ${mc} is not available for ${LOADER_TITLE[loader]}. Recent available versions: ${recentMc(catalog, loader).join(', ')}.`;
  if (loader === 'vanilla') return catalog.vanilla.versions.some((v) => v.id === mc) ? { kind: 'vanilla', mc } : nope();
  if (loader === 'fabric' || loader === 'quilt') {
    const part = loader === 'fabric' ? catalog.fabric : catalog.quilt;
    if (!part || !part.games.some((g) => g.version === mc)) return nope();
    const l = part.loaders.find((x) => x.stable) || part.loaders[0];
    if (!l) return 'The loader list is not loaded yet.';
    return { kind: loader, mc, loader: l.version };
  }
  if (loader === 'forge') {
    const list = catalog.forge.filter((f) => f.mc === mc);
    const f = list.find((x) => x.recommended) || list.find((x) => x.latest) || list[0];
    return f ? { kind: 'forge', mc, version: f.version, full: f.full } : nope();
  }
  const list = catalog.neoforge.filter((f) => f.mc === mc);
  const f = list.find((x) => !x.beta) || list[0];
  return f ? { kind: 'neoforge', mc, version: f.version, full: f.full, legacy: f.legacy } : nope();
}

const reqTitle = (r: Omit<InstallRequest, 'key'>) => `${LOADER_TITLE[r.kind]} ${r.mc}`;

/* ---------- куда ставить: существующая установка или новая из плана ---------- */
interface Target {
  id: string;
  title: string;
  loader: string;
  mc: string;
  planned: boolean;
}
function findTarget(id: string, env: ActionEnv, actions: AiAction[]): Target | null {
  const plan = actions.find((a) => a.kind !== 'content' && (a.id === id || a.result === id));
  if (plan) {
    if (plan.kind === 'create' && plan.req) return { id: plan.result || plan.id, title: plan.title, loader: plan.req.kind, mc: plan.req.mc, planned: !plan.result };
    if (plan.kind === 'pack' && plan.result) {
      const v = env.installed().find((x) => x.id === plan.result);
      if (v) return { id: v.id, title: v.title || v.pack?.title || v.id, loader: v.loader, mc: v.mc, planned: false };
    }
  }
  const v = env.installed().find((x) => x.id === id);
  return v ? { id: v.id, title: v.title || v.pack?.title || v.id, loader: v.loader, mc: v.mc, planned: false } : null;
}

/** Подходит ли проект установке (как в окне проекта каталога). Возвращает причину отказа */
function incompatible(h: CatalogHit, t: Target): string | null {
  const okMc = !h.gameVersions.length || h.gameVersions.includes(t.mc);
  if (!okMc) return `"${h.title}" does not support Minecraft ${t.mc} (supports ${h.gameVersions.slice(-4).join(', ')}).`;
  if (h.type === 'mod' && !h.loaders.includes(t.loader)) {
    // Quilt запускает большинство модов Fabric
    if (!(t.loader === 'quilt' && h.loaders.includes('fabric'))) return `"${h.title}" is for ${h.loaders.filter((l) => LOADER_TITLE[l]).join('/') || 'another loader'}, the installation uses ${LOADER_TITLE[t.loader] || t.loader}.`;
  }
  if (h.type === 'shader' && t.loader === 'vanilla') return 'Shaders need a Fabric/Quilt/NeoForge/Forge installation with Iris or Oculus (or OptiFine). Vanilla cannot load shaders.';
  return null;
}

/** Есть ли в установке (или в плане для неё) мод для шейдеров */
async function hasShaderMod(t: Target, actions: AiAction[]): Promise<boolean> {
  if (t.loader === 'optifine') return true;
  const re = /iris|oculus|optifine/i;
  if (actions.some((a) => a.kind === 'content' && a.target === t.id && a.state !== 'cancelled' && a.project && re.test(a.project.title))) return true;
  if (t.planned) return false;
  try {
    return (await api.mods.list(t.id)).some((m) => re.test(m.file));
  } catch {
    return true; // не смогли проверить — не мешаем
  }
}

/* ---------- выполнение ---------- */
export async function runAction(a: AiAction, actions: AiAction[], env: ActionEnv): Promise<void> {
  const set = (p: Partial<AiAction>) => {
    Object.assign(a, p);
    env.onChange([...actions]);
  };
  set({ state: 'running', error: undefined });
  try {
    if (a.kind === 'create' && a.req && a.custom) {
      const { kind, mc, ...rest } = a.req;
      const loader = kind === 'vanilla' || kind === 'optifine' ? null : ({ ...rest, kind } as CustomLoader);
      const id = await api.installed.createCustom({ name: a.custom.name, mc, loader, icon: a.custom.icon, dedupe: true, key: `ai-${uid()}` });
      await env.refresh();
      const v = env.installed().find((x) => x.id === id);
      set({ state: 'done', result: id, title: v?.title || a.title });
    } else if (a.kind === 'create' && a.req) {
      const id = await api.install.start({ key: `ai:${uid()}`, ...a.req });
      await env.refresh();
      set({ state: 'done', result: id });
    } else if (a.kind === 'pack' && a.project) {
      const r = await api.content.installModpack({ source: a.project.source, projectId: a.project.id });
      await env.refresh();
      set({ state: 'done', result: r.id, blocked: r.blocked?.length || undefined });
    } else if (a.kind === 'fix' && a.fix) {
      await applyFix(a.fix, env);
      set({ state: 'done' });
    } else if (a.kind === 'content' && a.project && a.target) {
      let target = a.target;
      if (target.startsWith('new:')) {
        const base = actions.find((x) => x.id === target);
        if (!base?.result) throw new Error('⟦ai.act.noBase⟧');
        target = base.result;
      }
      await api.content.install({ source: a.project.source, type: a.project.type as Exclude<ContentType, 'modpack'>, versionId: target, projectId: a.project.id });
      set({ state: 'done' });
    }
  } catch (e) {
    set({ state: 'error', error: e instanceof Error ? e.message : String(e) });
  }
}

/** «Установить» на карточке: всё по порядку (сначала установки, потом моды в них) */
export async function runPlan(actions: AiAction[], env: ActionEnv): Promise<void> {
  const order: ActionKind[] = ['fix', 'create', 'pack', 'content'];
  for (const kind of order) for (const a of actions) if (a.kind === kind && (a.state === 'planned' || a.state === 'error')) await runAction(a, actions, env);
}

/* ---------- исправления ---------- */
export const RAM_MIN = 1024;
export const RAM_MAX = 16384;
const clampRam = (n: number) => Math.max(RAM_MIN, Math.min(RAM_MAX, Math.round(n / 512) * 512));
const modKey = (f: string) => f.replace(/\.disabled$/i, '').replace(/\.jar$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '');

async function applyFix(f: ActionFix, env: ActionEnv): Promise<void> {
  if (f.type === 'disable_mod') {
    if (!f.installation || !f.file) throw new Error('⟦err.badFileName⟧');
    const list = await api.mods.list(f.installation);
    const cur = list.find((m) => m.file === f.file || m.file === f.file + '.disabled');
    if (!cur) throw new Error('⟦ai.fix.modGone⟧');
    if (cur.enabled) await api.mods.toggle({ versionId: f.installation, file: cur.file });
    return;
  }
  if (!env.saveSettings) throw new Error('⟦ai.fix.noSettings⟧');
  if (f.type === 'ram' && f.ramMb) await env.saveSettings({ ramMb: clampRam(f.ramMb) });
  else if (f.type === 'java') await env.saveSettings({ javaPath: '' });
  else if (f.type === 'jvm') await env.saveSettings({ jvmArgs: '' });
}

/** мод по имени/файлу: точное совпадение, иначе по «ключу» без версий и знаков */
function matchMod<T extends { file: string }>(files: T[], q: string): T[] {
  const exact = files.find((m) => m.file === q || m.file === q + '.disabled' || m.file === q + '.jar');
  if (exact) return [exact];
  const k = modKey(q);
  if (k.length < 3) return [];
  const starts = files.filter((m) => modKey(m.file).startsWith(k));
  return starts.length ? starts : files.filter((m) => modKey(m.file).includes(k));
}

async function fixTool(args: Record<string, unknown>, ctx: ActionCtx, env: ActionEnv): Promise<unknown> {
  const type = str(args.action).toLowerCase() as FixType;
  const reason = str(args.reason).slice(0, 160) || undefined;
  const inst = str(args.installation);
  const known = inst ? env.installed().find((v) => v.id === inst) : undefined;
  if (inst && !known) return { error: `Installation "${inst}" not found. Use an id from get_launcher_state.` };
  const s = env.settings?.();
  const add = (a: AiAction) => {
    // исправления всегда ждут «Применить», даже в режиме «Без подтверждения»
    ctx.actions.push(a);
    env.onChange([...ctx.actions]);
    return { status: 'waiting_for_user', note: 'NOT applied yet — added to the fix card under your answer. Nothing changes until the user presses "Apply". Tell him what you prepared and why, ask him to press "Apply" on the card and then launch the game again.' };
  };
  const same = (pred: (f: ActionFix) => boolean) => ctx.actions.some((a) => a.kind === 'fix' && a.fix && a.state !== 'cancelled' && pred(a.fix));

  if (type === 'disable_mod') {
    if (!known) return { error: 'installation is required for disable_mod: the installation id from get_launcher_state.' };
    const q = str(args.mod);
    if (!q) return { error: 'mod is required: the mod file name or mod name from the logs.' };
    const files = await api.mods.list(known.id).catch(() => []);
    if (!files.length) return { error: `Installation "${known.id}" has no mods.` };
    const found = matchMod(files, q);
    const names = (l: typeof files) => l.slice(0, 60).map((m) => m.file);
    if (!found.length) return { error: `No mod matching "${q}" in "${known.id}".`, installed_mods: names(files) };
    if (found.length > 1) return { error: `Several mods match "${q}" — call again with the exact file name.`, candidates: names(found) };
    const m = found[0];
    if (!m.enabled) return { status: 'already_disabled', file: m.file };
    if (same((f) => f.type === 'disable_mod' && f.installation === known.id && f.file === m.file)) return { status: 'already_added' };
    return add({ id: uid(), kind: 'fix', title: m.file.replace(/\.jar$/i, ''), target: known.id, targetTitle: known.pack?.title || known.id, state: 'planned', fix: { type, installation: known.id, file: m.file, reason } });
  }
  if (type === 'ram') {
    const want = Number(args.ram_mb);
    if (!Number.isFinite(want) || want <= 0) return { error: 'ram_mb is required, e.g. 4096.' };
    const mb = clampRam(want);
    if (s && s.ramMb === mb) return { status: 'not_needed', note: `Game RAM is already ${mb} MB.` };
    if (same((f) => f.type === 'ram')) return { status: 'already_added' };
    return add({ id: uid(), kind: 'fix', title: 'RAM', state: 'planned', fix: { type, ramMb: mb, fromRam: s?.ramMb, installation: known?.id, reason } });
  }
  if (type === 'java') {
    if (s && !s.javaPath) return { status: 'not_needed', note: 'Java is already chosen automatically — the launcher downloads the right Java for each Minecraft version itself.' };
    if (same((f) => f.type === 'java')) return { status: 'already_added' };
    return add({ id: uid(), kind: 'fix', title: 'Java', state: 'planned', fix: { type, installation: known?.id, reason } });
  }
  if (type === 'jvm') {
    if (s && !s.jvmArgs) return { status: 'not_needed', note: 'There are no custom JVM arguments.' };
    if (same((f) => f.type === 'jvm')) return { status: 'already_added' };
    return add({ id: uid(), kind: 'fix', title: 'JVM', state: 'planned', fix: { type, jvmArgs: s?.jvmArgs, installation: known?.id, reason } });
  }
  return { error: 'action must be one of disable_mod, ram, java, jvm.' };
}

/* ---------- инструменты нейросети ---------- */
export interface ActionCtx {
  actions: AiAction[];
  env?: ActionEnv;
  find: (id: string, source?: string) => CatalogHit | undefined;
  /** запомнить найденный проект (для карточек и следующих вызовов) */
  remember?: (h: CatalogHit) => void;
  /** что написал пользователь (последние сообщения) — тема своей сборки */
  user?: string;
}

const planned = (a: AiAction) => ({
  status: 'waiting_for_user',
  note: `NOT done yet — only added to the install card shown right under your answer in this chat${a.kind === 'create' ? `; use installation "${a.id}" for install_project` : ''}. Nothing is created or downloaded until the user presses "Install" on that card. In your answer say what you prepared (not "I created/installed") and ask him to press "Install" on the card below.`,
});

export async function actionTool(name: string, args: Record<string, unknown>, ctx: ActionCtx): Promise<unknown> {
  const env = ctx.env;
  if (!env) return { error: 'Installing from the chat is not available here. Show cards with show_projects instead.' };
  if (env.readonly)
    return { status: 'read_only', note: 'Read-only mode: the user does not allow the assistant to change anything. Do not call build_modpack, create_installation, install_modpack, install_project or fix_problem. Show the projects with show_projects (each card has its own install button the user can press) and explain the steps.' };
  const push = async (a: AiAction) => {
    ctx.actions.push(a);
    env.onChange([...ctx.actions]);
    if (env.confirm) return null;
    await runAction(a, ctx.actions, env);
    return a;
  };

  if (name === 'fix_problem') return fixTool(args, ctx, env);
  if (name === 'build_modpack') return buildPack(args, ctx, env, push);

  if (name === 'create_installation') {
    const loader = str(args.loader).toLowerCase() as CreateLoader;
    const mc = str(args.minecraft_version);
    if (!CREATE_LOADERS.includes(loader)) return { error: `loader must be one of ${CREATE_LOADERS.join(', ')}` };
    if (!mc) return { error: 'minecraft_version is required' };
    const same = env.installed().find((v) => v.loader === loader && v.mc === mc && !v.pack);
    if (same) return { installation: same.id, status: 'already_exists', note: 'The user already has this installation — install into it instead of creating a new one.' };
    const dup = ctx.actions.find((a) => a.kind === 'create' && a.req?.kind === loader && a.req.mc === mc && a.state !== 'cancelled');
    if (dup) return { installation: dup.result || dup.id, status: dup.result ? 'installed' : 'waiting_for_user' };
    const req = resolveCreate(env.catalog, loader, mc);
    if (typeof req === 'string') return { error: req };
    const n = ctx.actions.filter((a) => a.kind === 'create').length + 1;
    const a: AiAction = { id: `new:${n}`, kind: 'create', title: reqTitle(req), req, state: 'planned' };
    const done = await push(a);
    if (!done) return { installation: a.id, ...planned(a) };
    return done.state === 'done' ? { installation: done.result, status: 'installed' } : { status: 'failed', error: forModel(done.error) };
  }

  if (name === 'install_modpack' || name === 'install_project') {
    const h = ctx.find(str(args.id), str(args.source) || undefined) || ctx.find(str(args.id));
    if (!h) return { error: `Unknown project id "${str(args.id)}". Use an id returned by search_catalog.` };
    if (name === 'install_modpack' || h.type === 'modpack') {
      if (h.type !== 'modpack') return { error: `"${h.title}" is not a modpack — use install_project.` };
      if (ctx.actions.some((a) => a.kind === 'pack' && a.project?.id === h.id && a.state !== 'cancelled')) return { status: 'already_added' };
      // слабая модель иногда сначала создаёт пустую установку — сборке она не нужна, убираем её из плана
      for (const c of ctx.actions)
        if (c.kind === 'create' && c.state === 'planned' && !ctx.actions.some((x) => x.kind === 'content' && x.target === c.id && x.state !== 'cancelled')) c.state = 'cancelled';
      const a: AiAction = { id: uid(), kind: 'pack', title: h.title, project: toProject(h), state: 'planned' };
      const done = await push(a);
      if (!done) return planned(a);
      return done.state === 'done' ? { installation: done.result, status: 'installed', ...(done.blocked ? { note: `${done.blocked} files must be downloaded manually from CurseForge (the author forbids launchers).` } : {}) } : { status: 'failed', error: forModel(done.error) };
    }
    const tid = str(args.installation);
    if (!tid) return { error: 'installation is required: an installation id from get_launcher_state, or the id returned by create_installation.' };
    const t = findTarget(tid, env, ctx.actions);
    if (!t) return { error: `Installation "${tid}" not found. Use get_launcher_state, or create one with create_installation.` };
    const bad = incompatible(h, t);
    if (bad) return { error: bad + ' Pick another version/project or another installation.' };
    if (ctx.actions.some((a) => a.kind === 'content' && a.project?.id === h.id && a.target === t.id && a.state !== 'cancelled')) return { status: 'already_added' };
    const needIris = h.type === 'shader' && !(await hasShaderMod(t, ctx.actions));
    const a: AiAction = { id: uid(), kind: 'content', title: h.title, project: toProject(h), target: t.id, targetTitle: t.title, state: 'planned' };
    const done = await push(a);
    const extra = needIris ? { warning: `The installation has no Iris/Oculus — shaders will not work without it. Install Iris${t.loader === 'forge' ? ' (Oculus for Forge)' : ''} into "${t.id}" too.` } : {};
    if (!done) return { ...planned(a), ...extra };
    return done.state === 'done' ? { status: 'installed', note: 'Required dependencies were installed automatically.', ...extra } : { status: 'failed', error: forModel(done.error) };
  }
  return { error: `Unknown tool ${name}` };
}

/* ---------- кнопка «Установить» на карточке ---------- */
/** Подходит ли карточка запрошенной версии / загрузчику: true / false / null (не знаем) */
export function fitsWant(h: CatalogHit, want?: { mc?: string; loader?: string }): boolean | null {
  if (!want || (!want.mc && !want.loader)) return null;
  if (want.mc && h.gameVersions.length && !h.gameVersions.includes(want.mc)) return false;
  if (want.loader && h.type === 'mod' && h.loaders.length && !h.loaders.includes(want.loader) && !(want.loader === 'quilt' && h.loaders.includes('fabric'))) return false;
  return true;
}

/** Куда поставить проект с карточки: подходящая установка (сначала — запрошенной версии, потом — последняя запущенная) */
export function cardTarget(h: CatalogHit, env: ActionEnv, want?: { mc?: string; loader?: string }): { id: string; title: string } | null {
  const list = env
    .installed()
    .map((v) => ({ v, t: { id: v.id, title: v.title || v.pack?.title || v.id, loader: v.loader, mc: v.mc, planned: false } as Target }))
    .filter(({ t }) => !incompatible(h, t));
  if (!list.length) return null;
  const score = ({ v }: { v: InstalledVersion }) => (want?.mc && v.mc === want.mc ? 4 : 0) + (want?.loader && v.loader === want.loader ? 2 : 0) + (v.pack ? 0 : 1);
  list.sort((a, b) => score(b) - score(a) || (b.v.installedAt || 0) - (a.v.installedAt || 0));
  return { id: list[0].t.id, title: list[0].t.title };
}

/** Пользователь нажал «Установить» на карточке: действие сразу выполняется (нажатие — и есть подтверждение) */
export async function installCard(h: CatalogHit, actions: AiAction[], env: ActionEnv, want?: { mc?: string; loader?: string }): Promise<string | null> {
  const run = { ...env, confirm: false, readonly: false };
  const ctx: ActionCtx = { actions, env: run, find: () => h };
  if (h.type === 'modpack') {
    const r = (await actionTool('install_modpack', { id: h.id, source: h.source }, ctx)) as { error?: string };
    return r?.error || null;
  }
  const t = cardTarget(h, env, want);
  if (!t) return 'ai.card.noTarget';
  const r = (await actionTool('install_project', { id: h.id, source: h.source, installation: t.id }, ctx)) as { error?: string };
  return r?.error || null;
}

/* ---------- своя сборка по описанию: одна установка + моды (build_modpack) ---------- */
const norm = (v: string) => v.toLowerCase().replace(/[^a-z0-9а-яё]+/gi, '');
const words = (v: string) => v.toLowerCase().split(/[^a-z0-9а-яё]+/i).filter((w) => w.length >= 3 && !['mod', 'the', 'for', 'and', 'fabric', 'forge', 'neoforge', 'quilt'].includes(w));

/** Похоже ли название найденного проекта на то, что просила нейросеть */
function sameProject(q: string, h: CatalogHit): number {
  const a = norm(q);
  const t = norm(h.title);
  const sl = norm(h.slug || '');
  if (!a) return 0;
  if (a === t || a === sl) return 3;
  if (t.startsWith(a) || a.startsWith(t) || sl.startsWith(a)) return 2;
  const w = words(q);
  if (w.length && w.every((x) => h.title.toLowerCase().includes(x) || (h.slug || '').includes(x))) return 1;
  return 0;
}

/** Найти проект по названию (или id из поиска) для нужной версии и загрузчика */
async function resolveName(q: string, type: Exclude<ContentType, 'modpack'>, mc: string, loader: string, ctx: ActionCtx): Promise<CatalogHit | null> {
  const known = ctx.find(q);
  if (known && known.type === type) return known;
  const loaders = type === 'mod' ? [loader === 'quilt' ? 'fabric' : loader] : type === 'shader' ? [] : [];
  let hits: CatalogHit[] = [];
  try {
    const r = await api.content.search({ source: 'modrinth', type, query: q.slice(0, 60), versions: [mc], loaders, categories: [], env: [], openSource: false, sort: 'relevance', limit: 6, offset: 0 });
    hits = r.hits.map((h) => ({ ...h, source: h.source || 'modrinth' }));
  } catch {
    return null;
  }
  let best: CatalogHit | null = null;
  let score = 0;
  for (const h of hits) {
    const sc = sameProject(q, h);
    if (sc > score) {
      score = sc;
      best = h;
    }
  }
  if (best) ctx.remember?.(best);
  return best;
}

async function pool<T, R>(list: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(list.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, list.length) }, async () => {
      while (i < list.length) {
        const k = i++;
        out[k] = await fn(list[k]);
      }
    })
  );
  return out;
}

const PACK_LOADERS: CreateLoader[] = ['fabric', 'quilt', 'forge', 'neoforge'];

/** Моды по теме сборки: поиск на Modrinth по словам темы и по категориям, по несколько случайных из лучших */
async function themeMods(theme: { queries: string[]; cats: string[] }, mc: string, loader: string, ctx: ActionCtx): Promise<CatalogHit[]> {
  const loaders = [loader === 'quilt' ? 'fabric' : loader];
  const run = async (query: string, categories: string[], sort: 'relevance' | 'downloads', k: number) => {
    try {
      const r = await api.content.search({ source: 'modrinth', type: 'mod', query, versions: [mc], loaders, categories, env: [], openSource: false, sort, limit: 20, offset: 0 });
      const hits = r.hits.map((h) => ({ ...h, source: h.source || 'modrinth' })).filter((h) => !themeJunk(h, sort === 'relevance' ? 15000 : 0));
      return sample(hits, k, 8);
    } catch {
      return [];
    }
  };
  // категории (самые популярные моды раздела) — только когда слов темы мало: иначе в «драконов» попадают чужие крупные моды
  const cats = theme.queries.length >= 2 ? [] : theme.cats;
  const lists = await Promise.all([...theme.queries.map((q) => run(q, [], 'relevance', 3)), ...cats.map((c) => run('', [c], 'downloads', 3))]);
  const out: CatalogHit[] = [];
  const ids = new Set<string>();
  // по одному из каждого поиска по кругу — чтобы были представлены все части темы
  for (let i = 0; i < 3; i++)
    for (const l of lists) {
      const h = l[i];
      if (!h || ids.has(h.id) || out.length >= 10) continue;
      ids.add(h.id);
      out.push(h);
      ctx.remember?.(h);
    }
  return out;
}
const strList = (v: unknown, max: number) => (Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []).map((x) => str(x)).filter(Boolean).slice(0, max);

async function buildPack(args: Record<string, unknown>, ctx: ActionCtx, env: ActionEnv, push: (a: AiAction) => Promise<AiAction | null>): Promise<unknown> {
  const loader = str(args.loader).toLowerCase() as CreateLoader;
  const mc = str(args.minecraft_version);
  if (!PACK_LOADERS.includes(loader)) return { error: `loader must be one of ${PACK_LOADERS.join(', ')}` };
  if (!mc) return { error: 'minecraft_version is required' };
  // одна сборка на ответ
  const prev = ctx.actions.find((a) => a.kind === 'create' && a.bundle && a.state !== 'cancelled');
  if (prev) return { status: 'already_added', installation: prev.result || prev.id, note: `The modpack "${prev.bundle}" is already prepared in this answer. Build only one modpack — do not add another.` };
  const req = resolveCreate(env.catalog, loader, mc);
  if (typeof req === 'string') return { error: req };
  const mods = [...new Set(strList(args.mods, 30))];
  // тема из описания пользователя: лаунчер сам добавит подходящие моды (каждый раз немного разные)
  const theme = packTheme(ctx.user || '', str(args.theme) || strList(args.keywords, 6).join(', '), strList(args.categories, 4));
  if (mods.length < 2 && !theme.queries.length && !theme.cats.length) return { error: 'Too few mods — a modpack needs 12–25 mods in "mods" (exact Modrinth project names): a performance base, the content for the theme and quality-of-life mods. Also pass "theme" (English keywords of what the pack is about). Call build_modpack again.' };
  const title = uniquePackName(str(args.title), ctx.user || '', env.installed());
  const icon = pickPackIcon(str(args.icon), theme.icon, env.installed());
  const shaders = strList(args.shaders, 2);
  const rps = strList(args.resourcepacks, 2);
  // шейдерам нужен Iris (на Forge — Oculus), Iris на Fabric/Quilt — с Sodium
  if (shaders.length) {
    const has = (re: RegExp) => mods.some((m) => re.test(m));
    if (loader === 'forge') {
      if (!has(/oculus/i)) mods.push('Oculus');
      if (!has(/embeddium|rubidium/i)) mods.push('Embeddium');
    } else {
      if (!has(/iris/i)) mods.push('Iris Shaders');
      if (loader !== 'neoforge' && !has(/sodium/i)) mods.push('Sodium');
    }
  }

  const n = ctx.actions.filter((a) => a.kind === 'create').length + 1;
  const base: AiAction = { id: `new:${n}`, kind: 'create', title, req, state: 'planned', bundle: title, custom: { name: title, icon: `neo:${icon}` } };
  const target: Target = { id: base.id, title, loader, mc, planned: true };
  const items = [...mods.map((q) => ({ q, type: 'mod' as const })), ...shaders.map((q) => ({ q, type: 'shader' as const })), ...rps.map((q) => ({ q, type: 'resourcepack' as const }))];
  const [found, themed] = await Promise.all([pool(items, 5, async (it) => ({ ...it, h: await resolveName(it.q, it.type, mc, loader, ctx) })), themeMods(theme, mc, loader, ctx)]);

  const added: string[] = [];
  const notFound: string[] = [];
  const skipped: { name: string; reason: string }[] = [];
  const seen = new Set<string>();
  const content: AiAction[] = [];
  for (const f of found) {
    if (!f.h) {
      notFound.push(f.q);
      continue;
    }
    const key = `${f.h.source}:${f.h.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const bad = incompatible(f.h, target);
    if (bad) {
      skipped.push({ name: f.h.title, reason: bad });
      continue;
    }
    content.push({ id: uid(), kind: 'content', title: f.h.title, project: toProject(f.h), target: base.id, targetTitle: title, state: 'planned', bundle: title });
    added.push(f.h.title);
  }
  // моды по теме: случайные из самых подходящих, без повторов и библиотек
  const themeAdded: string[] = [];
  for (const h of themed) {
    if (content.length >= 30) break;
    const key = `${h.source}:${h.id}`;
    if (seen.has(key) || incompatible(h, target)) continue;
    seen.add(key);
    content.push({ id: uid(), kind: 'content', title: h.title, project: toProject(h), target: base.id, targetTitle: title, state: 'planned', bundle: title });
    added.push(h.title);
    themeAdded.push(h.title);
  }
  // мало модов (нет темы или по теме почти ничего нет) — добиваем популярным контентом, чтобы в сборке было 12+ модов
  if (content.length >= 2 && content.length < 12) {
    const fill = await themeMods({ queries: [], cats: sample(['adventure', 'worldgen', 'mobs', 'decoration', 'food', 'utility', 'equipment', 'storage'], 4, 8) }, mc, loader, ctx);
    for (const h of fill) {
      if (content.length >= 14) break;
      const key = `${h.source}:${h.id}`;
      if (seen.has(key) || incompatible(h, target)) continue;
      seen.add(key);
      content.push({ id: uid(), kind: 'content', title: h.title, project: toProject(h), target: base.id, targetTitle: title, state: 'planned', bundle: title });
      added.push(h.title);
      themeAdded.push(h.title);
    }
  }
  if (added.length < 2) return { error: `Almost nothing was found for Minecraft ${mc} + ${LOADER_TITLE[loader]} (not found: ${notFound.join(', ') || '—'}). Pick another Minecraft version where these mods exist (often 1.20.1), or use other mod names.` };

  // всё одной карточкой: установка, потом моды
  ctx.actions.push(base, ...content);
  env.onChange([...ctx.actions]);
  const extra = { modpack: title, name_note: `The installation is named exactly "${title}" — use this name in your answer.`, icon, minecraft: mc, loader, mods_added: added, ...(themeAdded.length ? { added_for_theme: themeAdded } : {}), ...(notFound.length ? { not_found: notFound } : {}), ...(skipped.length ? { skipped } : {}) };
  if (env.confirm) return { installation: base.id, ...planned(base), ...extra, note: 'NOT done yet — one install card with the new installation and all these mods is shown under your answer. Nothing is downloaded until the user presses "Install". Required dependencies are added automatically. In your answer: the modpack name, one line about it, a short grouped list of what is inside, and ask to press "Install" on the card. Do not suggest other modpacks.' };
  void push; // без подтверждения — сразу всё по порядку
  await runPlan(ctx.actions, env);
  const failed = content.filter((a) => a.state === 'error').map((a) => a.title);
  if (base.state !== 'done') return { status: 'failed', error: forModel(base.error), ...extra };
  return { status: 'installed', installation: base.result, ...extra, ...(failed.length ? { failed } : {}), note: 'The new installation with these mods is ready. Required dependencies were installed automatically. Do not suggest other modpacks.' };
}
