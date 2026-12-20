export type Loader = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'optifine' | 'quilt';
export type VanillaType = 'release' | 'snapshot' | 'old_beta' | 'old_alpha';
export type SkinModel = 'classic' | 'slim';

export interface AppInfo {
  version: string;
  /** установленная/собранная программа (false — запуск из исходников) */
  packaged?: boolean;
  /** коммит, из которого собран релиз (пусто у локальных сборок) */
  commit?: string;
  buildDate?: string;
  /** portable-сборка: данные хранятся в папке data рядом с программой */
  portable?: boolean;
  /** путь к запущенному EXE — видно, какая копия лаунчера работает */
  exe?: string;
  platform: string;
  arch: string;
  root: string;
  electron: string;
}

export interface VanillaVersion {
  id: string;
  type: VanillaType;
  releaseTime: string;
}
export interface ForgeEntry {
  mc: string;
  version: string;
  full: string;
  recommended: boolean;
  latest: boolean;
}
export interface NeoEntry {
  mc: string;
  version: string;
  full: string;
  beta: boolean;
  legacy: boolean;
}
export interface OptiEntry {
  mc: string;
  type: string;
  patch: string;
  preview: boolean;
  filename: string;
}

export type CatalogPart = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'optifine';

export interface Catalog {
  vanilla: { latest: { release?: string; snapshot?: string }; versions: VanillaVersion[] };
  fabric: { games: { version: string; stable: boolean }[]; loaders: { version: string; stable: boolean }[] };
  forge: ForgeEntry[];
  neoforge: NeoEntry[];
  optifine: OptiEntry[];
  errors: string[];
  updatedAt: number;
}

export interface InstalledVersion {
  id: string;
  type: string;
  loader: Loader;
  mc: string;
  releaseTime: string | null;
  installedAt: number;
  /** установка создана из сборки Modrinth / CurseForge */
  pack?: { title: string; icon: string };
  /** папка игры выбрана вручную */
  customDir?: boolean;
  /** папка игры этой установки (полный путь) */
  gameDir?: string;
  /** свой баннер: картинка или видео */
  banner?: { url: string; kind: 'image' | 'video' } | null;
}

export interface InstallRequest {
  key: string;
  kind: 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'optifine' | 'quilt';
  mc: string;
  loader?: string; // fabric loader version
  version?: string;
  full?: string;
  legacy?: boolean;
  type?: string;
  patch?: string;
}

export interface InstallProgress {
  key: string;
  state: 'queued' | 'running' | 'done' | 'error';
  percent: number;
  text: string;
  versionId?: string;
}

export interface Account {
  id: string;
  type: 'offline' | 'microsoft';
  name: string;
  uuid: string;
  skinId: string;
  skinUrl: string;
  model: SkinModel;
  expired: boolean;
}

export interface SkinEntry {
  id: string;
  name: string;
  model: SkinModel;
  dataUrl: string;
  updated: number;
}

export interface Settings {
  ramMb: number;
  javaPath: string;
  jvmArgs: string;
  isolate: boolean;
  hideOnLaunch: boolean;
  fullscreen: boolean;
  width: number;
  height: number;
  msClientId: string;
  selectedAccount: string;
  selectedVersion: string;
  autoRefreshMin: number;
  locale: string;
  /** проверять новые версии лаунчера на GitHub */
  autoUpdate: boolean;
  /** версия, запущенная в прошлый раз (для окна «Что нового») */
  lastVersion: string;
  /** коммит сборки, запущенной в прошлый раз (пересборка с тем же номером версии) */
  lastBuild: string;
  /** как открывать окно лаунчера */
  windowStart: WindowStart;
  /** свой ключ CurseForge API (необязательно: в релизах ключ встроен) */
  cfApiKey: string;
  /** ИИ-помощник: сервер Neo Launcher или свой API, совместимый с OpenAI */
  aiMode: 'neo' | 'custom';
  aiUrl: string;
  aiKey: string;
  aiModel: string;
}
export type WindowStart = 'maximized' | 'normal' | 'fullscreen';

export interface GameState {
  state: 'idle' | 'preparing' | 'running' | 'crashed';
  versionId?: string;
  text?: string;
  percent?: number;
  code?: number | string;
  tail?: string[];
  pid?: number;
  hint?: string;
}

export interface ModHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  icon: string | null;
  author: string;
  downloads: number;
  source?: CatalogSource;
  /** страница проекта на сайте */
  url?: string;
  /** автор запретил скачивание через лаунчеры */
  blocked?: boolean;
}
export interface ModVersionInfo {
  id: string;
  name: string;
  number: string;
  type: 'release' | 'beta' | 'alpha';
  /** файл можно скачать только с сайта CurseForge */
  blocked?: boolean;
  date: string;
  downloads: number;
  loaders: string[];
  gameVersions?: string[];
}
/** Типы контента каталога */
export type ContentType = 'modpack' | 'mod' | 'resourcepack' | 'shader';
export type CatalogSort = 'relevance' | 'downloads' | 'follows' | 'newest' | 'updated';
/** Откуда берётся контент каталога */
export type CatalogSource = 'modrinth' | 'curseforge';
/** Категория CurseForge */
export interface CatalogCategory {
  id: string;
  slug: string;
  name: string;
}
/** Файл сборки CurseForge, который автор разрешает скачать только с сайта */
export interface BlockedFile {
  name: string;
  file: string;
  dir: string;
  url: string;
}
/** Карточка результата поиска в каталоге */
export interface CatalogHit extends ModHit {
  type: ContentType;
  followers: number;
  categories: string[];
  loaders: string[];
  gameVersions: string[];
  updated: string;
  color: number | null;
}
export interface CatalogQuery {
  source?: CatalogSource;
  type: ContentType;
  query: string;
  versions: string[];
  loaders: string[];
  categories: string[];
  env: ('client' | 'server')[];
  openSource: boolean;
  sort: CatalogSort;
  limit: number;
  offset: number;
}
export interface GameVersionTag {
  version: string;
  type: string;
  major: boolean;
  date: string;
}
/** Проект Modrinth для окна мода / шейдера */
export interface ModProject {
  id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  icon: string | null;
  downloads: number;
  followers: number;
  categories: string[];
  clientSide: string;
  serverSide: string;
  license: string;
  updated: string;
  gallery: { url: string; title: string }[];
  links: { source: string; issues: string; wiki: string; discord: string };
  versions: ModVersionInfo[];
  source?: CatalogSource;
  url?: string;
  blocked?: boolean;
}
export interface ModFile {
  file: string;
  size: number;
  enabled: boolean;
}
export interface ShaderFile {
  file: string;
  size: number;
}
export interface ShaderProgress {
  projectId: string;
  stage: 'resolve' | 'download' | 'verify' | 'done';
  percent: number;
}
export interface Cape {
  id: string;
  alias: string;
  url: string;
  active: boolean;
}

export interface NetDiagnosis {
  ok: boolean;
  hints: string[];
  results: { name: string; host: string; chromium: boolean; node: boolean }[];
  report: string;
}

export interface UpdateRelease {
  version: string;
  date: string;
  /** описание релиза (Markdown) */
  notes: string;
  url: string;
}

export interface UpdateInfo {
  current: string;
  latest: string;
  available: boolean;
  /** релиз с тем же номером версии пересобран из нового коммита (тег отправлен заново) */
  rebuild?: boolean;
  currentCommit?: string;
  latestCommit?: string;
  /** способ установки этой копии: win-setup, win-zip, appimage, linux-tar, deb, mac-dmg, manual */
  kind: string;
  /** лаунчер может обновиться сам (иначе — ссылка на страницу релиза) */
  auto: boolean;
  asset: { name: string; size: number } | null;
  page: string;
  releases: UpdateRelease[];
}

export interface UpdateProgress {
  stage: 'download' | 'install';
  percent: number;
}

export interface NeoApi {
  isElectron: boolean;
  platform: string;
  app: { info(): Promise<AppInfo>; systemLocales(): Promise<{ locale: string; preferred: string[] }>; diagnoseNetwork(): Promise<NetDiagnosis> };
  update: {
    check(): Promise<UpdateInfo>;
    notes(from: string, same?: boolean): Promise<UpdateRelease[]>;
    install(): Promise<{ action: 'restart' | 'opened' | 'dmg' }>;
    onProgress(cb: (p: UpdateProgress) => void): () => void;
  };
  catalog: {
    all(force?: boolean): Promise<Catalog>;
    /** Отдельный список (vanilla, fabric…) готов раньше остальных */
    onPart(cb: (p: { name: CatalogPart; data: unknown }) => void): () => void;
  };
  installed: {
    list(): Promise<InstalledVersion[]>;
    remove(id: string): Promise<InstalledVersion[]>;
    createCustom(req: { name: string; mc: string }): Promise<string>;
    /** папка игры: выбор в диалоге (null — отмена) и сброс на стандартную */
    pickGameDir(id: string): Promise<InstalledVersion[] | null>;
    resetGameDir(id: string): Promise<InstalledVersion[]>;
    /** баннер: картинка или видео (null — отмена) и сброс */
    pickBanner(id: string): Promise<InstalledVersion[] | null>;
    resetBanner(id: string): Promise<InstalledVersion[]>;
  };
  install: { start(req: InstallRequest): Promise<string>; onProgress(cb: (p: InstallProgress) => void): () => void };
  game: {
    launch(req: { versionId: string; accountId: string }): Promise<{ pid: number }>;
    kill(): Promise<void>;
    running(): Promise<boolean>;
    onState(cb: (s: GameState) => void): () => void;
    onLog(cb: (l: { line: string }) => void): () => void;
  };
  accounts: {
    list(): Promise<Account[]>;
    addOffline(name: string): Promise<Account>;
    loginMicrosoft(): Promise<Account>;
    remove(id: string): Promise<Account[]>;
    setSkin(id: string, skinId: string): Promise<Account[]>;
    refresh(id: string): Promise<Account[]>;
  };
  skins: {
    list(): Promise<SkinEntry[]>;
    save(s: { id?: string; name: string; model: SkinModel; dataUrl: string }): Promise<SkinEntry>;
    remove(id: string): Promise<SkinEntry[]>;
    fetchByName(name: string): Promise<{ dataUrl: string; model: SkinModel; name: string }>;
    fetchUrl(url: string): Promise<string>;
    uploadMicrosoft(req: { accountId: string; dataUrl: string; model: SkinModel }): Promise<Account[]>;
    capes(accountId: string): Promise<{ capes: Cape[]; activeId: string }>;
    setCape(accountId: string, capeId: string): Promise<{ capes: Cape[]; activeId: string; pending?: boolean }>;
  };
  settings: { get(): Promise<Settings>; set(p: Partial<Settings>): Promise<Settings> };
  assistant: {
    status(): Promise<AiStatus>;
    /** один ответ нейросети (формат OpenAI Chat Completions) */
    chat(req: { id: string; messages: AiMessage[]; tools?: AiTool[]; ctx?: { langName: string; version: string; labels: object } }): Promise<AiMessage>;
    abort(id: string): Promise<void>;
    logs(q: { source: AiLogSource; versionId?: string; lines?: number }): Promise<Record<string, unknown>>;
    context(): Promise<Record<string, unknown>>;
  };
  java: { detect(): Promise<{ found: boolean; bin?: string; major?: number | null; text?: string }>; pick(): Promise<string> };
  shell: { openRoot(): Promise<void>; openLogs(): Promise<void>; openInstance(id: string): Promise<void>; openExternal(url: string): Promise<void> };
  content: {
    search(q: CatalogQuery): Promise<{ total: number; offset: number; limit: number; hits: CatalogHit[] }>;
    gameVersions(): Promise<GameVersionTag[]>;
    categories(q: { type: ContentType }): Promise<CatalogCategory[]>;
    cfAvailable(): Promise<boolean>;
    project(q: { source?: CatalogSource; type: ContentType; projectId: string; versionId?: string }): Promise<ModProject>;
    install(q: { source?: CatalogSource; type: Exclude<ContentType, 'modpack'>; versionId: string; projectId: string; fileVersionId?: string }): Promise<unknown>;
    installModpack(q: { source?: CatalogSource; projectId: string; fileVersionId?: string }): Promise<{ id: string; blocked: BlockedFile[] }>;
    onProgress(cb: (p: { projectId: string; percent: number }) => void): () => void;
  };
  shaders: {
    search(q: { versionId: string; query: string; offset?: number }): Promise<{ total: number; hits: ModHit[] }>;
    project(q: { versionId: string; projectId: string }): Promise<ModProject>;
    install(q: { versionId: string; projectId: string; fileVersionId?: string }): Promise<{ file: string; version: string; dir: string }>;
    list(versionId: string): Promise<ShaderFile[]>;
    remove(q: { versionId: string; file: string }): Promise<ShaderFile[]>;
    onProgress(cb: (p: ShaderProgress) => void): () => void;
  };
  mods: {
    search(q: { versionId: string; query: string; offset?: number }): Promise<{ total: number; hits: ModHit[] }>;
    project(q: { versionId: string; projectId: string }): Promise<ModProject>;
    install(q: { versionId: string; projectId: string; fileVersionId?: string }): Promise<string[]>;
    list(versionId: string): Promise<ModFile[]>;
    remove(q: { versionId: string; file: string }): Promise<void>;
    toggle(q: { versionId: string; file: string }): Promise<void>;
    onProgress(cb: (p: { projectId: string; percent: number }) => void): () => void;
  };
}

/* ---------- ИИ-помощник ---------- */
export interface AiStatus {
  mode: 'neo' | 'custom';
  /** можно спрашивать: есть адрес сервера или свой API */
  ready: boolean;
  /** в сборке есть адрес сервера Neo Launcher */
  server: boolean;
}
export interface AiToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}
export interface AiMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string;
  tool_calls?: AiToolCall[];
  tool_call_id?: string;
}
export interface AiTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export type AiLogSource = 'console' | 'game_log' | 'crash_report' | 'launcher';
