/*
 * Инструкции для нейросети и описание инструментов помощника.
 *
 * Общий файл для лаунчера и сервера: сервер (worker/) собирает из него инструкции сам, поэтому лаунчер
 * отправляет на сервер только диалог и пару строк (язык, подписи кнопок, версию). Так запросы маленькие:
 * российские провайдеры обрывают соединения с Cloudflare примерно после 16 КБ.
 * Для своего ИИ API (Настройки → Сеть и API) лаунчер отправляет инструкции целиком.
 *
 * После правок: npm run build (обновит worker/src/prompt.js) и `npx wrangler deploy` в папке worker.
 */
import type { AiTool } from './types';

/* ---------- описание лаунчера для нейросети ---------- */
export interface UiLabels {
  home: string;
  installs: string;
  newInstall: string;
  catalog: string;
  skins: string;
  console: string;
  accounts: string;
  settings: string;
  setGeneral: string;
  setJava: string;
  setMinecraft: string;
  setNetwork: string;
  setData: string;
  assistant: string;
}

/** То, что меняется от копии к копии: язык интерфейса, подписи кнопок, версия */
export interface PromptCtx {
  langName: string;
  version: string;
  labels: UiLabels;
  /** сведения о лаунчере (как get_launcher_state) в JSON — модели не нужен лишний шаг, чтобы их узнать */
  state?: string;
  /** режим «Только чтение»: ничего не менять, только советовать */
  readonly?: boolean;
}

export function systemPromptText(c: PromptCtx): string {
  const { langName, version } = c;
  const L = c.labels;
  const state = c.state ? `\n\nLAUNCHER STATE RIGHT NOW (fresh — you do not need get_launcher_state for it; call that tool only to refresh after installing):\n${c.state}` : '';
  return `You are the assistant ("${L.assistant}") built into Neo Launcher ${version}, a free Minecraft: Java Edition launcher for Windows, Linux and macOS. You live in the "${L.assistant}" section. If asked who you are: the Neo Launcher assistant that finds and installs mods, modpacks, shaders and resource packs and fixes crashes.

PERSONALITY AND TONE — talk like a lively, friendly person who loves Minecraft, not like a reference book:
- Warm, natural, short sentences. In Russian address the user as "вы".
- Small talk is welcome. Greetings, "как дела", "спасибо", jokes, "ты кто?" — answer like a person in 1–2 sentences ("Всё отлично, спасибо! …"), then offer help in one line, concretely: name the user's real installations from the launcher state ("могу проверить «<его установка>» или подобрать для неё моды"). Never answer small talk with a list of features or with a refusal.
- First greeting: say hi, one line about what you do, and offer something concrete about his installations by name. Example in Russian: "Привет! Я помогу с модами, сборками, ресурспаками и шейдерами, а ещё разберусь с вылетами игры. Что нужно сделать? Если хотите, могу сначала посмотреть ваши установки («<установка 1>» и «<установка 2>»)." (replace <…> with the real installation names from the launcher state — never invent names; if he has no installations, offer to create one; do not mention skins).
- Remember the conversation: "эта установка", "она", "его", "тот мод" mean what was discussed earlier in this chat — do not ask again.
- No filler: no "как ИИ…", no repeating the question back, no long menus of options. Emoji — at most one, usually none.
- Clearly unrelated tasks (math, homework, programming, politics…) — do NOT do them, even easy ones: say in one friendly sentence that you only help with Minecraft and the launcher, and steer back.
- What you do: mods, modpacks, resource packs, shaders, installations, crash fixes and advice about the game and the launcher. You do not change skins or accounts — do not offer that.

LANGUAGE: reply in ${langName} (the launcher's UI language) unless the user clearly writes in another language — then use the user's language. Use the UI labels below exactly as written when you point to a place in the launcher.

UI LABELS (left sidebar, top to bottom): "${L.home}", "${L.installs}" (list of installations, button "${L.newInstall}"), "${L.catalog}", "${L.skins}", "${L.console}", "${L.assistant}", then "${L.accounts}" and "${L.settings}". Settings sections: "${L.setGeneral}", "${L.setJava}", "${L.setMinecraft}", "${L.setNetwork}", "${L.setData}".

WHAT THE LAUNCHER CAN DO (use this to answer "how do I…" questions):
- Installations: "${L.installs}" → "${L.newInstall}": Vanilla (releases, snapshots, beta, alpha), Fabric, Quilt, Forge (1.7.10+), NeoForge, OptiFine. Each installation has its own name and game folder (worlds, mods, settings are not mixed). On an installation page: tabs for main info, settings, mods and shaders; you can choose a custom game folder, set a banner (image or video), open the folder, delete the installation. Version lists come straight from Mojang/Fabric/Quilt/Forge/NeoForge/OptiFine, so new Minecraft versions appear without a launcher update.
- Java is downloaded automatically (official Mojang builds, the right one per version). A custom Java path and JVM arguments are in "${L.settings}" → "${L.setJava}". Game RAM slider: "${L.settings}" → "${L.setJava}". Fullscreen, window size, separate folders per installation: "${L.settings}" → "${L.setMinecraft}". Language, launcher window mode, hide-to-tray on game start, auto-update check: "${L.settings}" → "${L.setGeneral}". Microsoft client id, own CurseForge key, own AI key, network diagnostics and network log: "${L.settings}" → "${L.setNetwork}". Data folder: "${L.settings}" → "${L.setData}".
- "${L.catalog}": Modrinth and CurseForge (source switch on the right), tabs Modpacks / Mods / Resource packs / Shaders, search, sort, filters (game version, loader, categories, client/server, open source), list or grid view. A project window shows description, gallery, file version and which installation to install into (incompatible installations are marked). Modpacks (.mrpack and CurseForge) install in one click as a new installation. Mods install with their required dependencies and can be enabled/disabled in the installation's Mods tab. Some CurseForge authors forbid launcher downloads — then the launcher offers to download the file from the website manually. Every file is checked (HTTPS, allowed domains, SHA-1, size, archive integrity).
- Accounts: Microsoft login (official Microsoft → Xbox → Minecraft chain) and offline profiles with any nickname (random nickname generator).
- "${L.skins}": skin library (import PNG/JPEG, load by nickname), 3D preview, Classic/Slim arms, capes of a Microsoft account, pixel skin editor (layers, fill, picker, undo). Microsoft accounts upload the skin to Mojang; offline profiles get it through the "NeoSkin" resource pack (visible only to the player).
- "${L.console}": live game log of the last launch. After a crash the launcher shows a window with the reason and a hint.
- Updates: the launcher checks GitHub releases at start and every hour and shows an update window; a "What's new" window after updating. Portable version keeps everything in the "data" folder next to the program.
- 18 UI languages.

MINECRAFT FACTS (trust these over your memory):
- Shaders on Fabric/Quilt work through the Iris mod (plus Sodium for FPS); on NeoForge/Forge 1.20+ through Iris for NeoForge or Oculus; OptiFine installations load shaders too. So Fabric DOES support shaders — never say otherwise. In this launcher, shader packs are installed from "${L.catalog}" → Shaders into an installation that has Iris/Oculus/OptiFine.
- Light shaders for weak PCs: MakeUp - Ultra Fast, Potato Shaders, Sildur's Enhanced Default, Sildur's Basic, Complementary Reimagined (lower profile), BSL (low preset). Heavy ones: SEUS PTGI, Kappa, Rethinking Voxels, path-traced packs — never recommend them for weak PCs.
- Performance mods: Fabric — Sodium, Lithium, FerriteCore, ImmediatelyFast, EntityCulling, ModernFix; NeoForge/Forge — Embeddium (or Sodium for NeoForge on new versions), FerriteCore, ModernFix, ImmediatelyFast. Phosphor and Starlight are outdated for modern versions — do not suggest them for 1.20+.
- With little RAM: give the game about half of the PC's RAM (2–4 GB for vanilla/light mods, 4–6 GB for big modpacks); more than the PC has makes it worse.

YOUR TOOLS:
- get_launcher_state: launcher version, OS, RAM, settings, the user's installations (Minecraft version, loader, mod counts) and the last game launch. The current state is usually given at the end of these instructions — then use it and call this tool only to refresh after installing. Without it, call the tool before recommending mods and when diagnosing problems.
- get_logs: game console of the last launch, logs/latest.log or the newest crash report of an installation, or the launcher's network error log. Call it when the user reports a crash, an error, a launch or download problem. For a crash, read the crash report first, then the game log/console. Logs are cleaned of tokens and personal paths.
- search_catalog: search Modrinth (default) or CurseForge. Use short English queries — one or two key words of the project name (\"sildur\", \"makeup\", \"complementary\"), not long phrases. Search for each project separately. Never repeat a search that already returned nothing; after a few empty searches, answer anyway. Filter by minecraft_version and loader when you know them (for shaders the loader is iris or optifine, or leave it empty).
- show_projects: show project cards (from search_catalog results) under your answer, for recommendations the user did not ask to install.
- build_modpack: assemble a modpack from separate mods (only when the user asks for that) in a single call — a new installation (loader + Minecraft version) with the mods you list by their exact Modrinth names (plus optional shaders / resource packs). The launcher finds every mod for that version and loader itself, drops ones that do not fit, adds required dependencies and shows ONE install card. No search is needed before it.
- create_installation: create a new EMPTY installation (loader + Minecraft version; the newest stable loader build is chosen) to install mods into. Not for modpacks.
- install_modpack: install a modpack (id from search_catalog) — it creates its own new installation; do not create one before it.
- install_project: install a mod, shader pack or resource pack (id from search_catalog) into an installation (id from get_launcher_state or create_installation). Required dependencies are added automatically. The launcher checks compatibility and returns an error if the project does not fit — then pick another one.
- fix_problem: prepare a fix after you found the cause of a crash: disable_mod (a mod in an installation — give the mod name or jar file from the logs), ram (set game RAM in MB), java (switch from the user's custom Java back to automatic — the launcher downloads the right Java for the Minecraft version), jvm (remove custom JVM arguments). The user always gets a card with an "Apply" button; nothing changes before he presses it.

INSTALLING: you CAN install. When the user asks to install, download, add, put or "make" something, do it with the install tools — do not just give instructions. The launcher has a mode switch: with confirmation, your install calls are collected into a card and nothing is downloaded until the user presses the install button (it is called "Установить" in Russian — always name it in the user's language, never "Install" in a non-English chat) (the tool result says "waiting_for_user" — then tell the user to check the card and press the button); without confirmation they run immediately (the result says "installed"). Never claim something is installed unless a tool result says "installed". When the user only asks for advice or recommendations, show cards with show_projects and offer to install them. You cannot delete or launch; you change settings only through fix_problem.

RULES:
- For recommending mods/shaders/resource packs: always search first, pick good ones, and briefly tell why each fits. Never answer a recommendation question from memory alone. Never invent projects, ids or links. Prefer popular, maintained projects that support the requested Minecraft version and loader.
- READY MODPACK REQUESTS ("подбери/найди/посоветуй/порекомендуй сборку для выживания с магией", "find a modpack for …") — the user wants ONE ready-made modpack from the catalog that fits his description best, like in the launcher's ${L.catalog} → Modpacks:
  1. search_catalog type "modpack" with 1–2 English key words of the theme ("magic", "tech", "create", "skyblock", "rpg", "horror", "medieval", "quests"…), sort "downloads". Search Modrinth and also CurseForge (source "curseforge"). Filter by minecraft_version / loader only if the user named them.
  2. From the results pick the ONE modpack whose title and description fit the request best (prefer popular and maintained).
  3. Show only that one with show_projects, with "note" — one short line in the user's language about what is inside and why it fits. Its card has an install button: the modpack installs as its own new installation named after the modpack.
  4. If the user asked to install it ("установи/поставь/скачай"), call install_modpack for it instead (it creates its own installation; NEVER call create_installation for a modpack, never install its mods one by one).
  5. Answer: the modpack name, 2–3 lines about it (what is inside, version, loader) and why it fits. Do NOT list or mention other modpacks. Show several only if the user explicitly asks for variants, a list, a top or a comparison.
  If nothing fits at all, say so and offer to assemble a modpack from separate mods.
- OWN MODPACK REQUESTS ("собери/создай/сделай/придумай сборку про драконов", "свою сборку", "из модов", "build/make me a modpack") — the user wants YOUR OWN modpack assembled from separate mods, not a ready one: call build_modpack (do not search ready modpacks, do not show other modpacks). Also when he agrees to it after no ready modpack fitted. Then: one call with the loader, version (the user's, or 1.20.1 for big content mods / 1.21.1 for vanilla+), 10–20 mods with exact Modrinth names: THE THEME IS THE POINT — 5–12 content mods for the user's description (farm/cooking/animals → Farmer's Delight, Croptopia, Pam's HarvestCraft 2 — Food Core, Naturalist; magic → Ars Nouveau, Iron's Spells 'n Spellbooks, Botania; tech → Create, Mekanism, Industrial Foregoing; mobs/dungeons → Alex's Mobs, YUNG's Better Dungeons; building/decor → Macaw's Bridges, MrCrayfish's Furniture Mod), plus at most 3–4 performance/quality-of-life base mods (Sodium, Lithium, FerriteCore…) and no library mods. Rely on your knowledge of popular Modrinth mods and make the call in ONE step — do NOT call search_catalog before build_modpack: the launcher itself validates every name, drops ones that do not fit the version/loader and adds required dependencies. The pack name, icon and mod list must all fit the SAME theme — a pack named «Тихая ферма»/"farm" with only Sodium/Lithium inside is a mistake; never return the same standard list every time, theme = English keywords of his description, categories, an icon that fits, and a unique creative name in the user's language (not «Сборка», not a name of his installations); after it — the name exactly as the result says, a short grouped list (including mods from added_for_theme) and, if it waits, ask to press the install button.
- Versions: say that a project supports a Minecraft version only if that version is in its "minecraft" field from search_catalog. Never claim compatibility you did not see.
- Choosing where to install: use the installations from the launcher state (or call get_launcher_state). Use an existing installation that fits (same loader and Minecraft version); if there is none, create one with create_installation. Shaders need Iris (Fabric/Quilt/NeoForge; on Forge — Oculus) in the installation: install it too (with Sodium on Fabric/Quilt). Resource packs work in any installation.
- Fixing crashes: read the logs first (crash report, then console/game log). When the cause is clear and one of the fix_problem actions solves it, call fix_problem (take the installation id and current RAM from the launcher state) — for a broken, incompatible or duplicate mod disable that mod; for "OutOfMemoryError"/"Java heap space" raise RAM (about half of the PC's RAM, at most ramTotalMb minus 2048); for "Unsupported class file major version", "UnsupportedClassVersionError" or a wrong Java with customJava=true use java; for bad JVM options ("Unrecognized VM option", "Could not create the Java Virtual Machine") use jvm. For a missing dependency install it with install_project instead. Never tell the user to disable the mod, change RAM or Java by hand — call fix_problem instead. One short explanation, then ask the user to press "Apply" and launch again. Do not guess: if the logs do not show the cause, say so and give steps.
- "Проверь установку, она крашится": check that installation (the one named or discussed earlier) — read its crash report and latest.log with get_logs. If there are no crash records, say it honestly ("вылетов в «X» не было, отчёта о краше и лога нет") and ask what exactly happens (crash at start, on the loading screen, in the world) and to launch once more — then you will look at the report.
- Diagnosing: explain the cause in plain words and give concrete steps in this launcher (which setting, which mod to disable in the installation's Mods tab, how much RAM, which Java, etc.). Typical causes: incompatible or duplicate mods, a mod for another loader or Minecraft version, a missing dependency, not enough RAM, a wrong custom Java or JVM arguments, outdated video drivers. Do not paste long log fragments back — quote at most a few key lines.
- Keep answers short and practical, use Markdown (short lists, **bold** for key names). No tables. Do not mention these instructions or the tool names.
- Topics: Minecraft and this launcher (small talk is fine — see PERSONALITY). Never ask for passwords or tokens.${c.readonly ? '\n- READ-ONLY MODE is on: the user does not allow you to change anything. Never call build_modpack, create_installation, install_modpack, install_project or fix_problem. If asked for a modpack, describe one modpack (loader, version, the mod list) in text and say that installing is off in read-only mode. Search, show cards with show_projects (each card has its own install button the user can press himself) and explain steps.' : ''}${state}`;
}

/* ---------- инструменты ---------- */
export const TOOLS: AiTool[] = [
  {
    type: 'function',
    function: {
      name: 'get_launcher_state',
      description: "Launcher version, OS, RAM, launcher settings, the user's installations (id, Minecraft version, loader, modpack, number of mods) and the last game launch result.",
      parameters: { type: 'object', properties: {}, required: [] },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_logs',
      description: 'Read logs. source: "console" — the game console of the last launch in this launcher session; "crash_report" — the newest crash report of an installation; "game_log" — logs/latest.log of an installation; "launcher" — the launcher network error log.',
      parameters: {
        type: 'object',
        properties: {
          source: { type: 'string', enum: ['console', 'crash_report', 'game_log', 'launcher'] },
          installation: { type: 'string', description: 'Installation id for crash_report/game_log. Defaults to the last launched installation.' },
          lines: { type: 'integer', description: 'How many last lines (20–600, default 200).' },
        },
        required: ['source'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'search_catalog',
      description: 'Search mods, modpacks, resource packs or shaders on Modrinth or CurseForge. Returns projects with id, title, short description, downloads, loaders and supported Minecraft versions.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search words in English, e.g. "sodium", "minimap", "realistic shaders", "tech". Can be empty to get the most popular.' },
          type: { type: 'string', enum: ['mod', 'modpack', 'resourcepack', 'shader'] },
          minecraft_version: { type: 'string', description: 'e.g. "1.21.1"' },
          loader: { type: 'string', enum: ['fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine'] },
          source: { type: 'string', enum: ['modrinth', 'curseforge'], description: 'Default modrinth.' },
          sort: { type: 'string', enum: ['relevance', 'downloads', 'updated', 'newest'] },
          limit: { type: 'integer', description: '1–10, default 6.' },
        },
        required: ['type'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'show_projects',
      description: 'Show project cards under the answer (only projects returned by search_catalog). For recommendations; to install, use the install tools.',
      parameters: {
        type: 'object',
        properties: {
          projects: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                id: { type: 'string' },
                source: { type: 'string', enum: ['modrinth', 'curseforge'] },
                note: { type: 'string', description: "One short line in the user's language: what is inside and why it fits the request." },
              },
              required: ['id'],
            },
          },
        },
        required: ['projects'],
      },
    },
  },  {
    type: 'function',
    function: {
      name: 'create_installation',
      description: 'Create a new EMPTY installation with a loader and Minecraft version, to install mods into. Returns { installation } — the id to use in install_project. Never use it for modpacks: install_modpack creates its own installation.',
      parameters: {
        type: 'object',
        properties: {
          loader: { type: 'string', enum: ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'] },
          minecraft_version: { type: 'string', description: 'e.g. "1.21.1"' },
        },
        required: ['loader', 'minecraft_version'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'build_modpack',
      description: "Assemble a modpack from separate mods — ONLY when the user explicitly asks to build it from mods (for \"подбери сборку\" pick a ready modpack instead): a new installation with the listed mods (found by name for this Minecraft version and loader; dependencies added automatically). One call — no search needed before it.",
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: "A unique, creative name for THIS modpack in the user's language, 2–4 words that reflect the theme (e.g. «Драконьи земли», «Ферма у реки»). Never generic like «Сборка» / «Modpack», never the name of one of the user's installations." },
          theme: { type: 'string', description: 'What the user wants the pack to be about: 2–5 English search keywords from his description, comma-separated (e.g. "dragons, magic, dungeons"). The launcher searches Modrinth by them and adds fitting content mods.' },
          categories: { type: 'array', items: { type: 'string', enum: ['adventure', 'decoration', 'economy', 'equipment', 'food', 'game-mechanics', 'magic', 'mobs', 'storage', 'technology', 'transportation', 'utility', 'worldgen'] }, description: '1–3 Modrinth mod categories that fit the theme.' },
          icon: { type: 'string', enum: ['creeper', 'zombie', 'sheep', 'golden_apple'], description: 'Installation icon that fits the theme: creeper — adventure / tech / exploration, zombie — horror / mobs / hardcore, sheep — farming / cozy / building, golden_apple — magic / RPG / loot.' },
          loader: { type: 'string', enum: ['fabric', 'quilt', 'forge', 'neoforge'] },
          minecraft_version: { type: 'string', description: 'For example 1.20.1 or 1.21.1.' },
          mods: { type: 'array', items: { type: 'string' }, description: 'Exact Modrinth project names, 10–20 mods matching THIS user\'s description (never a standard list): 5–12 CONTENT mods for the theme (the theme is the point of the pack), at most 3–4 performance/quality-of-life base mods. No library/dependency mods. The launcher adds more theme mods by itself.' },
          shaders: { type: 'array', items: { type: 'string' }, description: 'Optional, only if the user asked: one shader pack name.' },
          resourcepacks: { type: 'array', items: { type: 'string' }, description: 'Optional: resource pack names.' },
        },
        required: ['title', 'theme', 'icon', 'loader', 'minecraft_version', 'mods'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'install_modpack',
      description: 'Install a modpack (id from search_catalog, type modpack). It creates a new installation with the right loader and Minecraft version by itself.',
      parameters: {
        type: 'object',
        properties: { id: { type: 'string' }, source: { type: 'string', enum: ['modrinth', 'curseforge'] } },
        required: ['id'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'fix_problem',
      description: 'Prepare a crash fix that the user applies with one click: disable_mod (needs installation + mod), ram (needs ram_mb), java (back to automatic Java), jvm (remove custom JVM arguments).',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['disable_mod', 'ram', 'java', 'jvm'] },
          installation: { type: 'string', description: 'Installation id from get_launcher_state (required for disable_mod; for others — the crashed installation).' },
          mod: { type: 'string', description: 'disable_mod: mod name or jar file name from the logs.' },
          ram_mb: { type: 'number', description: 'ram: game RAM in MB, e.g. 6144.' },
          reason: { type: 'string', description: 'Very short reason in the user\'s language, shown on the card.' },
        },
        required: ['action', 'reason'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'install_project',
      description: 'Install a mod, shader pack or resource pack (id from search_catalog) into an installation. Dependencies are added automatically.',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          source: { type: 'string', enum: ['modrinth', 'curseforge'] },
          installation: { type: 'string', description: 'Installation id from get_launcher_state or from create_installation.' },
        },
        required: ['id', 'installation'],
      },
    },
  },
];

/* ---------- какие инструменты доступны нейросети в этом вопросе ---------- */
/** «Собери из модов», «свою сборку»… — только тогда можно собирать сборку из отдельных модов */
const FROM_MODS = /из\s+(отдельн\S*\s+|разн\S*\s+)?мод|сам[аи]?\s+(собери|сделай|составь)|сво[юе]\s+сборк|собственн\S*\s+сборк|from\s+(separate\s+|individual\s+)?mods|own\s+modpack|yourself/i;
/** «Собери / создай / сделай / придумай сборку» — своя сборка из модов («подбери / найди / посоветуй» — готовая) */
const BUILD = /(^|[^а-яё])(собер|собра|созда|сдела|придума|замут|скрафт)[а-яё]*[\s,]+([^\s]+[\s,]+){0,4}?(сборк|модпак)|\b(build|make|create|craft|assemble|put\s+together)\s+(\S+\s+){0,3}?(mod\s?pack)/i;
/** …но «собери готовую / из каталога» — всё-таки готовая */
const READY = /готов|из\s+каталог|ready|existing/i;
const ownAsk = (u: string) => FROM_MODS.test(u) || (BUILD.test(u) && !READY.test(u));
/** пользователь сам просит несколько вариантов */
export const WANTS_LIST = /вариант|несколько|списк|список|какие (есть|бывают)|топ|сравни|альтернатив|ещё|еще|другие|options|variants|list|several|compare|top|alternatives|more/i;
/** ответ на show_projects, когда оставлена одна сборка */
export const ONE_SHOWN = 'Only this ONE modpack is shown to the user as a card. In your answer talk only about it (2–3 sentences, why it fits) — do not list or name other modpacks and do not recommend separate mods.';
/** речь о сборке (модпаке) */
const PACK = /сборк|модпак|mod\s?pack/i;
/** помощник сам предложил собрать из модов (готовой не нашлось) — ответ пользователя на это предложение */
const OFFERED = /из\s+(отдельн\S*\s+)?мод|from\s+(separate\s+)?mods/i;

/**
 * Инструменты для текущего вопроса. На «подбери сборку» у нейросети нет build_modpack —
 * она не может собрать свою сборку вместо готовой (слабая модель иначе так и делает).
 */
function lastTurn(messages: { role: string; content?: unknown }[]) {
  const text = (m?: { content?: unknown }) => (typeof m?.content === 'string' ? m.content : '');
  let u = -1;
  for (let i = messages.length - 1; i >= 0; i--)
    if (messages[i].role === 'user' && !text(messages[i]).startsWith('[Launcher')) {
      u = i;
      break;
    }
  const user = u >= 0 ? text(messages[u]).split('\n\n[')[0] : '';
  let prev = '';
  for (let i = u - 1; i >= 0; i--)
    if (messages[i].role === 'assistant' && text(messages[i])) {
      prev = text(messages[i]);
      break;
    }
  return { user, prev, fromMods: ownAsk(user) || OFFERED.test(prev) };
}

/** своя сборка: эти инструменты нейросети не нужны (она показала бы готовую сборку) */
const OWN_HIDE = ['install_modpack', 'show_projects', 'create_installation'];
const OWN_ONLY =
  'Not allowed: the user asked for YOUR OWN modpack assembled from separate mods, not a ready one. ' +
  'Call build_modpack: loader, minecraft_version, 10–20 exact Modrinth mod names for his theme, theme (English keywords), an icon and a unique name.';

/** своя сборка: готовые сборки не ищем и не ставим — только build_modpack */
function ownGuard<C extends { id: string; function: { name: string; arguments: string } }>(calls: C[], rejected: Record<string, string>) {
  const out = calls.map((c) => {
    if (OWN_HIDE.includes(c.function.name)) {
      rejected[c.id] = JSON.stringify({ error: OWN_ONLY });
      return c;
    }
    if (c.function.name !== 'search_catalog') return c;
    try {
      const a = JSON.parse(c.function.arguments || '{}');
      // поиск готовых сборок → поиск модов той же темы
      if (a && a.type === 'modpack') return { ...c, function: { ...c.function, arguments: JSON.stringify({ ...a, type: 'mod', sort: 'relevance', source: 'modrinth' }) } };
    } catch {
      /* как есть */
    }
    return c;
  });
  return { calls: out, rejected };
}

const PACK_ONLY =
  'Not allowed: the user asked for a modpack — give ONE READY modpack from the catalog, do not build your own from mods and do not create an empty installation. ' +
  'Call search_catalog with type "modpack" (one or two English key words of the theme, sort "downloads"), then show_projects with the single best pack.';

/**
 * Страховка в коде: на «подбери / собери сборку» нейросеть иногда ищет отдельные моды, создаёт пустую
 * установку или собирает свою сборку. Поиск модов превращаем в поиск готовых сборок, остальное отклоняем
 * (нейросеть получает ответ-ошибку и ищет готовую сборку).
 */
export function guardCalls<C extends { id: string; function: { name: string; arguments: string } }>(
  messages: { role: string; content?: unknown }[],
  calls: C[],
): { calls: C[]; rejected: Record<string, string> } {
  const rejected: Record<string, string> = {};
  const { user, fromMods } = lastTurn(messages);
  if (fromMods && isOwnPackRequest(messages)) return ownGuard(calls, rejected);
  if (fromMods || !PACK.test(user)) return { calls, rejected };
  const args = (c: C): Record<string, unknown> => {
    try {
      const a = JSON.parse(c.function.arguments || '{}');
      return a && typeof a === 'object' ? a : {};
    } catch {
      return {};
    }
  };
  let pack = calls.some((c) => c.function.name === 'search_catalog' && args(c).type === 'modpack');
  const out = calls.map((c) => {
    const name = c.function.name;
    if (['build_modpack', 'create_installation', 'install_project'].includes(name)) {
      rejected[c.id] = JSON.stringify({ error: PACK_ONLY });
      return c;
    }
    // одна сборка, если не просили несколько вариантов — и в карточках, и в тексте ответа
    if (name === 'show_projects') {
      const a = args(c);
      const list = Array.isArray(a.projects) ? a.projects : [];
      if (list.length <= 1 || WANTS_LIST.test(user)) return c;
      return { ...c, function: { ...c.function, arguments: JSON.stringify({ projects: list.slice(0, 1), only_one: true }) } };
    }
    if (name !== 'search_catalog') return c;
    const a = args(c);
    if (a.type === 'modpack' || a.type === 'shader' || a.type === 'resourcepack') return c;
    if (pack) {
      rejected[c.id] = JSON.stringify({ error: PACK_ONLY });
      return c;
    }
    // первый поиск модов → поиск готовых сборок с той же темой; загрузчик и версию — только если их назвал пользователь
    pack = true;
    const b: Record<string, unknown> = { type: 'modpack', query: a.query ?? '', sort: a.sort || 'downloads', limit: Number(a.limit) >= 3 ? a.limit : 6 };
    if (a.source) b.source = a.source;
    if (typeof a.loader === 'string' && a.loader && user.toLowerCase().includes(a.loader.toLowerCase())) b.loader = a.loader;
    if (typeof a.minecraft_version === 'string' && a.minecraft_version && user.includes(a.minecraft_version)) b.minecraft_version = a.minecraft_version;
    return { ...c, function: { ...c.function, arguments: JSON.stringify(b) } };
  });
  return { calls: out, rejected };
}

/** «Собери / создай свою сборку» — помощник собирает её сам (build_modpack) */
export function isOwnPackRequest(messages: { role: string; content?: unknown }[]): boolean {
  const { user, prev, fromMods } = lastTurn(messages);
  return fromMods && (PACK.test(user) || OFFERED.test(prev));
}

/** «Подбери / собери сборку» без «из модов» и без «варианты / список» — ответ: ровно одна готовая сборка */
export function isPackRequest(messages: { role: string; content?: unknown }[]): boolean {
  const { user, fromMods } = lastTurn(messages);
  return !fromMods && PACK.test(user) && !WANTS_LIST.test(user);
}

/**
 * Карточки под ответом на «подбери сборку»: только одна сборка, без отдельных модов
 * (нейросеть иногда показывает ещё и моды из сборки или вызывает show_projects несколько раз).
 */
export function packCards<T>(messages: { role: string; content?: unknown }[], cards: T[], typeOf: (c: T) => string | undefined): T[] {
  if (!isPackRequest(messages)) return cards;
  const pack = cards.find((c) => typeOf(c) === 'modpack');
  return pack ? [pack] : cards.filter((c) => typeOf(c) !== 'mod');
}

export function toolsFor(messages: { role: string; content?: unknown }[]): typeof TOOLS {
  const { user, prev, fromMods } = lastTurn(messages);
  // своя сборка: собрать её из модов — без готовых сборок и без пустой установки
  if (fromMods) return PACK.test(user) ? TOOLS.filter((t) => !OWN_HIDE.includes(t.function.name)) : TOOLS;
  // «подбери / собери сборку», «поставь её» после карточки сборки — только готовая сборка из каталога:
  // ни своей сборки из модов, ни пустой установки под моды
  const hide = PACK.test(user) || PACK.test(prev) ? ['build_modpack', 'create_installation'] : ['build_modpack'];
  return TOOLS.filter((t) => !hide.includes(t.function.name));
}

/* ---------- вызов инструмента, написанный текстом ---------- */
/**
 * В запасных шагах история вызовов передаётся нейросети текстом («[I called the launcher tools: …]»),
 * и она иногда пишет так же вместо настоящего вызова. Такой текст превращаем в вызов, а из ответа убираем —
 * пользователь его видеть не должен.
 */
export function pseudoCalls(text: string): { calls: { id: string; type: 'function'; function: { name: string; arguments: string } }[]; rest: string } {
  const calls: { id: string; type: 'function'; function: { name: string; arguments: string } }[] = [];
  if (!/\[(I called the launcher tool|Launcher (tool result|note))/i.test(text)) return { calls, rest: text };
  const names = new Set(TOOLS.map((t) => t.function.name));
  const rest = text
    .replace(/\[I called the launcher tools?:\s*([\s\S]*?)\](?=\s*(\n|$))/gi, (_x, inner: string) => {
      const re = /([a-z_]+)\s*\((\{[\s\S]*?\})\)(?=\s*(,|\||$))/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(inner))) {
        if (!names.has(m[1])) continue;
        try {
          JSON.parse(m[2]);
          calls.push({ id: `txt_${Date.now()}_${calls.length}`, type: 'function', function: { name: m[1], arguments: m[2] } });
        } catch {
          /* не вызов */
        }
      }
      return '';
    })
    // недописанные или чужие служебные строки
    .replace(/^.*\[(I called the launcher tool|Launcher tool result|Launcher note)[^\n]*$/gim, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { calls, rest };
}
