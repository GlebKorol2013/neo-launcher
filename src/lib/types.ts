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

export type CatalogPart = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'optifine' | 'quilt';

export interface Catalog {
  vanilla: { latest: { release?: string; snapshot?: string }; versions: VanillaVersion[] };
  fabric: { games: { version: string; stable: boolean }[]; loaders: { version: string; stable: boolean }[] };
  forge: ForgeEntry[];
  neoforge: NeoEntry[];
  optifine: OptiEntry[];
  /** нет в старом кэше каталога */
  quilt?: { games: { version: string; stable: boolean }[]; loaders: { version: string; stable: boolean }[] };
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
  /** своё название (с пробелами, кириллицей); id папки — латиницей */
  title?: string;
  /** иконка: neo:creeper, block:fabric, sprite:chest или file:<имя> из библиотеки */
  icon?: string;
}

/** Запрос загрузчика для своей установки */
export type CustomLoader = Omit<InstallRequest, 'key' | 'mc'> & { kind: 'fabric' | 'quilt' | 'forge' | 'neoforge' };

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
  /** фоновый режим: крестик сворачивает в трей */
  bg: boolean;
  shareServer: boolean;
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
  /** «Бета-тестирование»: null — не выбрано (бета-копия получает беты, обычная — только релизы) */
  betaUpdates: boolean | null;
  /** версия, запущенная в прошлый раз (для окна «Что нового») */
  lastVersion: string;
  /** коммит сборки, запущенной в прошлый раз (пересборка с тем же номером версии) */
  lastBuild: string;
  /** как открывать окно лаунчера */
  windowStart: WindowStart;
  /** меню добавления установки: classic — как раньше (каталог версий), new — окно «Новая установка» */
  installMenu: InstallMenu;
  /** ключ модератора ленты (секрет FEED_ADMIN_KEY на сервере) */
  feedAdminKey: string;
  /** свой ключ CurseForge API (необязательно: в релизах ключ встроен) */
  cfApiKey: string;
  /** ИИ-помощник: сервер Neo Launcher или свой API, совместимый с OpenAI */
  aiMode: 'neo' | 'custom';
  aiUrl: string;
  aiKey: string;
  aiModel: string;
}
export type InstallMenu = 'classic' | 'new';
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
  /** разбор вылета с кнопками исправления */
  fix?: CrashAnalysis | null;
}
export type CrashFix =
  | { kind: 'installMods'; ids: string[]; names: string[]; replace?: string[] }
  | { kind: 'disableMods'; files: string[]; names: string[]; dup?: boolean }
  | { kind: 'ram'; mb: number }
  | { kind: 'javaAuto' }
  | { kind: 'relogin' }
  | { kind: 'openMods' };
export interface CrashAnalysis {
  key: string;
  vars: Record<string, string | number>;
  fixes: CrashFix[];
}
export interface PackIssue {
  kind: 'missing' | 'duplicate' | 'wrongLoader';
  id?: string;
  by?: string[];
  name?: string;
  files?: string[];
  names?: string[];
  loader?: string;
}
export interface PackCheck {
  mods: number;
  issues: PackIssue[];
  fixes: CrashFix[];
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
  /** строка помощника на карточке: почему проект подходит (на языке пользователя) */
  note?: string;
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
/** мод установки после проверки обновлений; без projectId — не с Modrinth */
export interface ModUpdate extends ModFile {
  projectId?: string;
  title?: string;
  icon?: string;
  current?: string;
  latest?: string;
  latestId?: string;
}
export interface PatchNote {
  id: string;
  version: string;
  type: 'release' | 'snapshot';
  title: string;
  date: string;
  image: string;
  text: string;
  content: string;
}
export interface NewsItem {
  id: string;
  title: string;
  date: string;
  image: string;
  text: string;
  link: string;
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
  /** «Бета-тестирование» включено (с учётом выбора по умолчанию) */
  beta?: boolean;
  /** предлагаемая версия — бета */
  latestPre?: boolean;
}

export interface UpdateProgress {
  stage: 'download' | 'install';
  percent: number;
}

/* ---------- импорт из других лаунчеров ---------- */
export type ImportSource = 'official' | 'tlauncher' | 'curseforge' | 'modrinth' | 'prism' | 'justlauncher' | 'folder';
export type ImportCat = 'mods' | 'worlds' | 'resourcepacks' | 'shaders' | 'screenshots' | 'other';
export interface ImportItem {
  key: string;
  source: ImportSource;
  name: string;
  /** версия Minecraft; '' — не удалось определить (выбирается в окне) */
  mc: string;
  loader: { kind: Loader; version: string } | null;
  path: string;
  /** общая папка игры с другими версиями (официальный лаунчер / TLauncher) */
  shared: boolean;
  hasIcon: boolean;
  ramMb: number;
  jvmArgs: string;
  counts: { mods: number; worlds: number; resourcepacks: number; shaders: number };
  size: number;
  bytes: Record<ImportCat, number>;
}
export interface ImportScan {
  sources: { id: ImportSource; name: string; root: string; found: boolean; count: number; error?: string }[];
  items: ImportItem[];
  skins: { key: string; name: string; model: SkinModel; dataUrl: string }[];
  settings: { source: ImportSource; ramMb: number; jvmArgs: string }[];
}
export interface ImportRunReq {
  key: string;
  over?: { name?: string; mc?: string; loader?: { kind: Loader; version?: string } | null };
  cats: ImportCat[];
  label: string;
}

export interface NeoApi {
  isElectron: boolean;
  platform: string;
  app: { info(): Promise<AppInfo>; systemLocales(): Promise<{ locale: string; preferred: string[] }>; diagnoseNetwork(): Promise<NetDiagnosis>; uiError(e: { where: string; message: string; stack?: string }): Promise<boolean>; notify(title: string, body: string): Promise<'ok' | 'skipped' | 'error'> };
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
    /** своя установка: название (любое), версия, загрузчик, иконка; dedupe — занятое название получает « 2» */
    createCustom(req: { name: string; mc: string; loader?: CustomLoader | null; icon?: string; dedupe?: boolean; key?: string }): Promise<string>;
    setIcon(id: string, icon: string): Promise<InstalledVersion[]>;
    setTitle(id: string, title: string): Promise<InstalledVersion[]>;
    /** папка игры: выбор в диалоге (null — отмена) и сброс на стандартную */
    pickGameDir(id: string): Promise<InstalledVersion[] | null>;
    resetGameDir(id: string): Promise<InstalledVersion[]>;
    /** баннер: картинка или видео (null — отмена) и сброс */
    pickBanner(id: string): Promise<InstalledVersion[] | null>;
    resetBanner(id: string): Promise<InstalledVersion[]>;
  };
  install: { start(req: InstallRequest): Promise<string>; onProgress(cb: (p: InstallProgress) => void): () => void };
  /** библиотека своих иконок установок (файлы; адрес — neo-media://icon/<имя>) */
  icons: { list(): Promise<string[]>; add(): Promise<string | null>; remove(name: string): Promise<string[]> };
  /** импорт установок, скинов и настроек из других лаунчеров (файлы копируются) */
  importer: {
    scan(): Promise<ImportScan>;
    pickFolder(): Promise<{ items: ImportItem[]; found: number } | null>;
    run(req: ImportRunReq): Promise<{ id: string; failed: number; files: number }>;
    skins(keys: string[]): Promise<number>;
    worlds(key: string): Promise<{ name: string; size: number; modified: number }[]>;
    copyWorlds(req: { key: string; names: string[]; target: string }): Promise<{ worlds: string[]; failed: number }>;
  };
  game: {
    launch(req: { versionId: string; accountId: string; join?: string }): Promise<{ pid: number }>;
    /** применить исправление после вылета / по проверке сборки */
    fix(q: { versionId: string; fix: CrashFix }): Promise<{ ok: boolean; done?: number; installed?: string[]; failed?: string[] }>;
    onFixProgress(cb: (p: { versionId: string; percent: number }) => void): () => void;
    kill(): Promise<void>;
    running(): Promise<boolean>;
    onState(cb: (s: GameState) => void): () => void;
    onLog(cb: (l: { line: string }) => void): () => void;
  };
  accounts: {
    list(): Promise<Account[]>;
    addOffline(name: string): Promise<Account>;
    /** переименовать оффлайн-профиль (игровой UUID пересчитается) */
    rename(id: string, name: string): Promise<Account>;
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
    chat(req: { id: string; messages: AiMessage[]; tools?: AiTool[]; ctx?: { langName: string; version: string; labels: object; state?: unknown }; turn?: string }): Promise<AiMessage>;
    abort(id: string): Promise<void>;
    /** шаги по ходу ответа сервера: { id, step } или { id, phase } */
    onLive(cb: (ev: AiLive) => void): () => void;
    /** вопросы на сегодня (сервер Neo Launcher); remaining: null — сервер не считает (нет KV) */
    quota(): Promise<AiQuota | null>;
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
  feed: {
    call<T = Record<string, unknown>>(body: { op: string; [k: string]: unknown }): Promise<T>;
    image(q: { id: string; parts: number }): Promise<string>;
    upload(q: { dataUrl: string; w: number; h: number }): Promise<{ upload: string; size: number }>;
    /** прогресс загрузки картинки кусками: готово / всего */
    onUploadProgress(cb: (p: { done: number; total: number }) => void): () => void;
    remember(q: { id: string; dataUrl: string }): Promise<boolean>;
    link(accountId: string): Promise<{ me: FeedUser | null; admin: boolean }>;
    /** Telegram: 'link' — привязать к своему профилю (уведомления), 'restore' — перенести профиль на этот ПК */
    tgStart(mode: 'link' | 'restore'): Promise<{ code?: string; bot?: string; deep?: string; url?: string; error?: TgError }>;
    tgPoll(code: string): Promise<{ wait?: boolean; linked?: boolean; tg?: FeedTg | null; moved?: boolean; me?: FeedUser | null; error?: TgError }>;
    tgLogout(): Promise<{ ok: boolean }>;
    tgOpen(url: string): Promise<void>;
  };
  friends: {
    /** отметиться «в сети» сейчас (после создания профиля, принятия заявки) */
    ping(): Promise<void>;
    onCounts(cb: (c: { incoming: number; online: number; chat?: number; ring?: boolean }) => void): () => void;
  };
  /** чат с другом (вкладка «Друзья») */
  chat: {
    get(q: { user: string; before?: number }): Promise<ChatData>;
    send(q: { user: string; text?: string; kind?: 'img' | 'voice' | 'audio'; mid?: string; name?: string; dur?: number }): Promise<{ msg: ChatMsg }>;
    /** картинка/аудио кусками: kind 'img' требует w/h; возвращает id загрузки */
    uploadMedia(q: { dataUrl: string; kind: 'img' | 'voice' | 'audio'; name?: string; w?: number; h?: number; dur?: number }): Promise<{ upload: string; size: number }>;
    media(q: { id: string; parts: number }): Promise<string>;
    typing(q: { user: string }): Promise<{ ok: true }>;
    /** служебное сообщение звонка (WebRTC) */
    signal(q: { user: string; body: string }): Promise<{ msg: ChatMsg }>;
    del(q: { user: string; id: number }): Promise<{ ok: true }>;
  };
  /** «Поделиться сборкой» */
  share: {
    export(versionId: string): Promise<SharePreview>;
    onProgress(cb: (p: { percent: number }) => void): () => void;
    preview(pack: SharedPack): Promise<SharePreview>;
    install(pack: SharedPack): Promise<{ id: string; skipped: number }>;
    saveFile(pack: SharedPack): Promise<{ file: string; n: number } | null>;
    /** выбрать .mrpack с диска: превью (путь остаётся в главном процессе) */
    pickFile(): Promise<(SharePreview & { name: string; overrides?: number }) | null>;
    installFile(): Promise<{ id: string; skipped: number }>;
  };
  news: {
    list(force?: boolean): Promise<{ patch: PatchNote[]; news: NewsItem[]; updatedAt: number; offline?: boolean }>;
    patchNotes(contentPath: string): Promise<{ body: string; title: string }>;
  };
  mods: {
    search(q: { versionId: string; query: string; offset?: number }): Promise<{ total: number; hits: ModHit[] }>;
    project(q: { versionId: string; projectId: string }): Promise<ModProject>;
    install(q: { versionId: string; projectId: string; fileVersionId?: string }): Promise<string[]>;
    list(versionId: string): Promise<ModFile[]>;
    remove(q: { versionId: string; file: string }): Promise<void>;
    toggle(q: { versionId: string; file: string }): Promise<void>;
    /** обновления модов установки (Modrinth, по SHA-1 файлов) */
    checkUpdates(versionId: string): Promise<ModUpdate[]>;
    update(q: { versionId: string; items: ModUpdate[] }): Promise<{ done: { from: string; to: string }[]; failed: { file: string; error: string }[] }>;
    onUpdateProgress(cb: (p: { versionId: string; percent: number }) => void): () => void;
    onProgress(cb: (p: { projectId: string; percent: number }) => void): () => void;
    /** проверка сборки: недостающие зависимости, дубли, моды не для этого загрузчика */
    check(versionId: string): Promise<PackCheck>;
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
  /** только в ответе сервера Neo Launcher на новый вопрос */
  quota?: AiQuota;
  /* ответ сервера 2.1.0-beta.2+ (шаги на сервере): */
  /** шаги, сделанные сервером (вызовы и их результаты) — продолжение диалога перед этим сообщением */
  add?: AiMessage[];
  /** результаты вызовов из tool_calls, которые сервер уже выполнил: id вызова → результат */
  results?: Record<string, string>;
  /** проекты, найденные сервером */
  hits?: CatalogHit[];
  /** карточки под ответом: «source:id» */
  cards?: string[];
  /** строки помощника к карточкам: «source:id» → текст */
  notes?: Record<string, string>;
  steps?: { kind: 'search' | 'logs' | 'state' | 'show'; detail?: string; empty?: boolean; n?: number }[];
}
/** что помощник делает прямо сейчас (поток с сервера) */
export type AiPhase = 'think' | 'search';
export interface AiLive {
  id: string;
  step?: { kind: 'search' | 'logs' | 'state' | 'show'; detail?: string; empty?: boolean; n?: number };
  phase?: AiPhase;
}

export interface AiQuota {
  limit: number;
  remaining: number | null;
}
export interface AiTool {
  type: 'function';
  function: { name: string; description: string; parameters: Record<string, unknown> };
}
export type AiLogSource = 'console' | 'game_log' | 'crash_report' | 'launcher';

/* ---------- лента ---------- */
export interface FeedUser {
  id: string;
  name: string;
  head: string;
  official: boolean;
  followers?: number;
  following?: number;
  posts?: number;
  followed?: boolean;
  /** своя аватарка (картинка ленты); нет — голова скина */
  av?: { id: string; parts: number };
  /** привязанный аккаунт Minecraft (только в своём профиле) */
  mc?: { id: string; name: string } | null;
  /** страница профиля */
  created?: number;
  bio?: string;
  banner?: { id: string; w: number; h: number; parts: number };
  banned?: boolean;
  likes?: number;
  popular?: { id: number; title: string; likes: number; views: number }[];
  pinned?: FeedPost;
  /** значки, которые выдаёт владелец */
  badges?: FeedBadge[];
  /** действующие наказания (видят модераторы) */
  sanctions?: { ban: FeedSanction | null; mute: FeedSanction | null };
}
export type FeedBadge = 'moderator' | 'tester';
/** until — до какого времени (мс); 9e15 и больше — навсегда */
export interface FeedSanction {
  until: number;
  reason: string;
}
export interface FeedNotice {
  id: number;
  ts: number;
  kind: 'deleted_post' | 'deleted_article' | 'ban' | 'mute' | 'unban' | 'unmute' | 'badge';
  text: string;
  reason: string;
  until: number;
}
export interface FeedMe {
  me: FeedUser | null;
  /** владелец: все права */
  admin: boolean;
  /** модератор (или владелец): временные баны и запреты */
  mod?: boolean;
  ban?: FeedSanction | null;
  mute?: FeedSanction | null;
  notices?: FeedNotice[];
  /** привязанный Telegram (уведомления и перенос профиля) */
  tg?: FeedTg | null;
  /** этот профиль перенесён на этот ПК через Telegram */
  restored?: boolean;
}
export interface FeedTg {
  name: string;
  friends: boolean;
  comments: boolean;
}
export type TgError = 'no_tg' | 'no_mc' | 'no_profile' | 'expired' | 'tg_taken' | 'no_link' | 'same_pc' | 'limit';
export interface Friend extends FeedUser {
  /** сколько непрочитанных сообщений чата от него */
  unread?: number;
  /** он сейчас звонит (есть свежий offer) */
  ring?: boolean;
  online?: boolean;
  seen?: number;
  since?: number;
  ts?: number;
  playing?: { inst: string; mc: string; loader?: string; join?: string; coop?: boolean };
}
export interface FriendsData {
  friends: Friend[];
  incoming: Friend[];
  outgoing: Friend[];
  /** сборки, которыми поделились друзья */
  packs?: (PackCard & { id: number; ts: number; from: FeedUser })[];
}
/** сообщение в чате с другом */
export interface ChatMsg {
  id: number;
  ts: number;
  mine: boolean;
  kind: 'text' | 'img' | 'voice' | 'audio' | 'del' | 'signal';
  text?: string;
  /** id медиа (картинка или аудио) */
  mid?: string;
  name?: string;
  w?: number;
  h?: number;
  /** длительность аудио в секундах */
  dur?: number;
  parts?: number;
  /** тело служебного сообщения звонка (JSON) */
  body?: string;
  /** реакции на сообщение: какое эмодзи и чьё (в диалоге 1:1 достаточно «моё/не моё») */
  reacts?: { e: string; mine: boolean }[];
}
export interface ChatData {
  user: FeedUser;
  msgs: ChatMsg[];
  total: number;
  typing: boolean;
}
/** список файлов сборки: путь (mods/…, resourcepacks/…, shaderpacks/…) + SHA-1 */
export interface SharedPack {
  name: string;
  mc: string;
  loader: 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge';
  lv: string;
  files: { p: string; h: string }[];
}
export interface SharePreview {
  pack: SharedPack;
  items: { p: string; title: string; icon: string }[];
  /** файлов нет на Modrinth — их не передать */
  missing: string[];
}
/** краткая карточка сборки по коду (в посте, от друга) */
export interface PackCard {
  code: string;
  name: string;
  mc: string;
  loader: string;
  n: number;
}
export interface FeedPost {
  id: number;
  author: FeedUser;
  ts: number;
  title: string;
  text: string;
  more?: boolean;
  tags: string[];
  article: boolean;
  /** минут чтения (у статей) */
  read?: number;
  img?: { id: string; w: number; h: number; parts: number };
  /** прикреплённая сборка */
  pack?: PackCard;
  likes: number;
  comments: number;
  views: number;
  liked: boolean;
  mine: boolean;
  hidden?: boolean;
}
export interface FeedComment {
  id: number;
  author: FeedUser;
  ts: number;
  text: string;
  mine: boolean;
}
