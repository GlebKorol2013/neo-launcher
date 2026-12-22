'use strict';
/*
 * Импорт из других лаунчеров: официальный Minecraft Launcher, TLauncher, CurseForge, Modrinth App,
 * Prism Launcher / PolyMC / MultiMC и JustLauncher (+ любая папка вручную).
 *
 * scan()  — находит лаунчеры и их установки: версия, загрузчик, сколько модов / миров / паков, размер.
 * run()   — создаёт установку Neo с тем же загрузчиком и КОПИРУЕТ папку игры (исходник не трогается).
 * Ещё: скины из официального лаунчера и память / аргументы Java.
 *
 * Пути из интерфейса не принимаются: интерфейс присылает только ключи найденных установок.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const Meta = require('./instmeta.cjs');

const MC_RE = /^\d+\.\d+(\.\d+)?$|^\d{2}w\d{2}[a-z]$|^\d+\.\d+(\.\d+)?-(pre|rc)\d+$|^2\d\.\d+(\.\d+)?(-snapshot-\d+)?$/i;
const isMc = (v) => typeof v === 'string' && MC_RE.test(v.trim());
const SAFE_VER = /^[\w.+\-]{1,80}$/;

/* что НЕ копируем из папки игры: файлы лаунчеров, общие файлы игры, кэши и логи */
const SKIP_TOP = new Set([
  'versions', 'libraries', 'assets', 'runtime', 'jre', 'java', 'logs', 'crash-reports', 'natives', 'bin', 'cache', '.cache',
  'webcache', 'webcache2', '.fabric', '.mixin.out', '.quilt', 'debug', '.tlauncher', 'tlauncher', 'temp', 'tmp',
  'launcher_accounts.json', 'launcher_accounts_microsoft_store.json', 'launcher_profiles.json', 'launcher_custom_skins.json',
  'launcher_settings.json', 'launcher_ui_state.json', 'launcher_log.txt', 'launcher_product_state.json', 'launcher_gamer_pics.json',
  'launcher_entitlements.json', 'launcher_skins.json', 'launcher_cef_log.txt', 'treatment_tags.json',
  'tlauncherprofiles.json', 'tlauncher_profiles.json', 'minecraftinstance.json', 'profile.json', 'instance.cfg', 'mmc-pack.json',
  '.curseclient', 'usernamecache.json', 'usercache.json', '.ds_store', 'thumbs.db', 'desktop.ini',
]);
const skipFile = (name) => /^launcher_msa_credentials.*\.(json|bin)$/i.test(name) || /^hs_err_pid\d+\.log$/i.test(name) || /\.log$/i.test(name) || /^\.?tlauncher/i.test(name);

/* категории для галочек «что переносить» */
const CATS = ['mods', 'worlds', 'resourcepacks', 'shaders', 'screenshots', 'other'];
function catOf(top) {
  const t = top.toLowerCase();
  if (t === 'mods' || t === 'coremods') return 'mods';
  if (t === 'saves') return 'worlds';
  if (t === 'resourcepacks' || t === 'texturepacks') return 'resourcepacks';
  if (t === 'shaderpacks') return 'shaders';
  if (t === 'screenshots') return 'screenshots';
  return 'other';
}

/* ---------- где лежат лаунчеры ---------- */
const HOME = os.homedir();
const WIN = process.platform === 'win32';
const MAC = process.platform === 'darwin';
const APPDATA = process.env.APPDATA || (MAC ? path.join(HOME, 'Library', 'Application Support') : path.join(HOME, '.local', 'share'));
const appDir = (name) => path.join(APPDATA, name);

function locations() {
  const official = WIN ? appDir('.minecraft') : MAC ? path.join(APPDATA, 'minecraft') : path.join(HOME, '.minecraft');
  return {
    official: [official],
    tlauncher: WIN ? [appDir('.tlauncher')] : MAC ? [path.join(APPDATA, 'tlauncher'), path.join(HOME, '.tlauncher')] : [path.join(HOME, '.tlauncher')],
    curseforge: [path.join(HOME, 'curseforge', 'minecraft', 'Instances'), path.join(HOME, 'Documents', 'curseforge', 'minecraft', 'Instances')],
    modrinth: [appDir('ModrinthApp'), appDir('com.modrinth.theseus'), path.join(HOME, '.var', 'app', 'com.modrinth.ModrinthApp', 'data', 'ModrinthApp')],
    prism: [appDir('PrismLauncher'), appDir('PolyMC'), appDir('multimc'), appDir('MultiMC'), path.join(HOME, '.var', 'app', 'org.prismlauncher.PrismLauncher', 'data', 'PrismLauncher')],
    justlauncher: [appDir('.justlauncher'), path.join(HOME, '.justlauncher'), path.join(HOME, '.local', 'share', '.justlauncher')],
  };
}
const SOURCE_NAMES = { official: 'Minecraft Launcher', tlauncher: 'TLauncher', curseforge: 'CurseForge', modrinth: 'Modrinth App', prism: 'Prism Launcher / MultiMC', justlauncher: 'JustLauncher', folder: '' };

/* ---------- мелочи ---------- */
const isDir = async (p) => !!(await fs.promises.stat(p).catch(() => null))?.isDirectory();
const isFile = async (p) => !!(await fs.promises.stat(p).catch(() => null))?.isFile();
const readJson = async (p) => {
  try {
    const t = await fs.promises.readFile(p, 'utf8');
    return JSON.parse(t.replace(/^\uFEFF/, ''));
  } catch {
    return null;
  }
};
const ls = async (p) => (await fs.promises.readdir(p, { withFileTypes: true }).catch(() => []));
const keyOf = (source, dir, extra = '') => crypto.createHash('sha1').update(`${source}|${path.resolve(dir)}|${extra}`).digest('hex').slice(0, 16);
const cleanName = (s, fb) => String(s || fb || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, 48) || String(fb || 'Minecraft').slice(0, 48);

/** INI вида key=value (instance.cfg, prismlauncher.cfg, tlauncher .properties) */
function parseIni(text) {
  const o = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = /^\s*([^#;=\[][^=]*?)\s*=\s*(.*)$/.exec(line);
    if (m) o[m[1].trim()] = m[2].trim().replace(/\\:/g, ':').replace(/\\\\/g, '\\');
  }
  return o;
}
const readIni = async (p) => parseIni(await fs.promises.readFile(p, 'utf8').catch(() => ''));

/** «-Xmx4G» / «4096» → МБ */
function memMb(v) {
  if (v === undefined || v === null || v === '') return 0;
  if (typeof v === 'number') return v > 0 && v < 65536 * 1024 ? Math.round(v) : 0;
  const m = /-Xmx(\d+)([kKmMgG]?)/.exec(String(v)) || /^(\d+)([mMgG]?)$/.exec(String(v).trim());
  if (!m) return 0;
  const n = parseInt(m[1], 10);
  const u = (m[2] || 'm').toLowerCase();
  return u === 'g' ? n * 1024 : u === 'k' ? Math.round(n / 1024) : n;
}
const cleanJvm = (s) => String(s || '').split(/\s+/).filter((a) => a && !/^-Xm[xs]/i.test(a)).join(' ').slice(0, 1000);

/* ---------- загрузчик ---------- */
/** Нормализованный загрузчик: { kind, version } (version — номер самого загрузчика, может быть пустым) */
function loader(kind, version) {
  kind = String(kind || '').toLowerCase().replace(/[\s_-]/g, '');
  const k = kind.includes('neoforge') || kind === 'neo' ? 'neoforge' : kind.includes('quilt') ? 'quilt' : kind.includes('fabric') ? 'fabric' : kind.includes('forge') ? 'forge' : kind.includes('optifine') ? 'optifine' : null;
  if (!k) return null;
  return { kind: k, version: String(version || '').trim() };
}

/** Загрузчик по JSON версии (официальный лаунчер / TLauncher): inheritsFrom + библиотеки */
function loaderFromVersionJson(j) {
  const libs = Array.isArray(j?.libraries) ? j.libraries.map((l) => String(l?.name || '')) : [];
  const find = (re) => {
    for (const n of libs) {
      const m = re.exec(n);
      if (m) return m[1];
    }
    return null;
  };
  let v;
  if ((v = find(/^net\.fabricmc:fabric-loader:([^:]+)/))) return loader('fabric', v);
  if ((v = find(/^org\.quiltmc:quilt-loader:([^:]+)/))) return loader('quilt', v);
  if ((v = find(/^net\.neoforged:neoforge:([^:]+)/))) return loader('neoforge', v.replace(/:.*$/, ''));
  const args = [...(j?.arguments?.game || []), ...(String(j?.minecraftArguments || '').split(' '))].map(String);
  const at = (flag) => {
    const i = args.indexOf(flag);
    return i >= 0 ? args[i + 1] : '';
  };
  if (at('--fml.neoForgeVersion')) return loader('neoforge', at('--fml.neoForgeVersion'));
  if (at('--fml.forgeVersion')) return loader('forge', at('--fml.forgeVersion'));
  if ((v = find(/^net\.minecraftforge:forge:([^:]+)/))) {
    const parts = v.split('-');
    return loader('forge', parts.length >= 2 ? parts[1] : v);
  }
  if ((v = find(/^net\.minecraftforge:fmlloader:([^:]+)/))) return loader('forge', v.split('-')[1] || '');
  if ((v = find(/^optifine:OptiFine:([^:]+)/))) return loader('optifine', v);
  return null;
}

/** Версия Minecraft из JSON версии */
function mcFromVersionJson(j, dirName) {
  for (const c of [j?.inheritsFrom, j?.clientVersion, j?.assets && /^\d/.test(j.assets) && !/^\d+$/.test(j.assets) ? j.assets : null, j?.id]) if (isMc(c)) return c.trim();
  const m = /(\d+\.\d+(?:\.\d+)?)/.exec(String(dirName || j?.id || ''));
  return m && isMc(m[1]) ? m[1] : '';
}

/* ---------- папка игры: счёт модов, миров, размера ---------- */
const statCache = new Map();
async function dirStats(dir) {
  if (statCache.has(dir)) return statCache.get(dir);
  const st = { mods: 0, worlds: 0, resourcepacks: 0, shaders: 0, size: 0, files: 0, bytes: Object.fromEntries(CATS.map((c) => [c, 0])) };
  const job = (async () => {
    const tops = await ls(dir);
    for (const d of tops) {
      const low = d.name.toLowerCase();
      if (SKIP_TOP.has(low) || (d.isFile() && skipFile(d.name))) continue;
      const cat = catOf(d.name);
      const full = path.join(dir, d.name);
      if (d.isDirectory()) {
        const inner = await ls(full);
        if (low === 'mods') st.mods += inner.filter((x) => x.isFile() && /\.(jar|zip|litemod)(\.disabled)?$/i.test(x.name)).length;
        if (low === 'saves') for (const w of inner) if (w.isDirectory() && (await isFile(path.join(full, w.name, 'level.dat')))) st.worlds++;
        if (low === 'resourcepacks' || low === 'texturepacks') st.resourcepacks += inner.filter((x) => x.isDirectory() || /\.zip$/i.test(x.name)).length;
        if (low === 'shaderpacks') st.shaders += inner.filter((x) => x.isDirectory() || /\.zip$/i.test(x.name)).length;
        const b = await treeSize(full, 200000 - st.files);
        st.bytes[cat] += b.bytes;
        st.size += b.bytes;
        st.files += b.files;
      } else if (d.isFile()) {
        const s = await fs.promises.stat(full).catch(() => null);
        if (s) {
          st.bytes[cat] += s.size;
          st.size += s.size;
          st.files++;
        }
      }
    }
    return st;
  })();
  statCache.set(dir, job);
  return job;
}
async function treeSize(dir, budget) {
  let bytes = 0;
  let files = 0;
  const stack = [dir];
  while (stack.length && files < budget) {
    const cur = stack.pop();
    for (const d of await ls(cur)) {
      const p = path.join(cur, d.name);
      if (d.isDirectory()) stack.push(p);
      else if (d.isFile()) {
        const s = await fs.promises.stat(p).catch(() => null);
        if (s) bytes += s.size;
        files++;
      }
    }
  }
  return { bytes, files };
}

/* ---------- поиск установок по лаунчерам ---------- */
async function item(source, o) {
  const st = await dirStats(o.dir);
  return {
    key: keyOf(source, o.dir, o.extra || ''),
    source,
    name: cleanName(o.name, path.basename(o.dir)),
    mc: isMc(o.mc) ? o.mc.trim() : '',
    loader: o.loader && o.loader.kind ? { kind: o.loader.kind, version: SAFE_VER.test(o.loader.version || '') ? o.loader.version : '' } : null,
    dir: o.dir,
    shared: !!o.shared,
    icon: o.icon || '',
    ramMb: memMb(o.ram) || 0,
    jvmArgs: cleanJvm(o.jvm),
    counts: { mods: st.mods, worlds: st.worlds, resourcepacks: st.resourcepacks, shaders: st.shaders },
    size: st.size,
    bytes: st.bytes,
  };
}

/** Prism Launcher / PolyMC / MultiMC: instances/<имя>/{instance.cfg, mmc-pack.json, .minecraft} */
async function prismInstance(instDir, iconsDir) {
  if (!(await isFile(path.join(instDir, 'instance.cfg')))) return null;
  const cfg = await readIni(path.join(instDir, 'instance.cfg'));
  const pack = await readJson(path.join(instDir, 'mmc-pack.json'));
  let mc = cfg.IntendedVersion || '';
  let ld = null;
  for (const c of pack?.components || []) {
    const uid = String(c.uid || '');
    const v = String(c.version || c.cachedVersion || '');
    if (uid === 'net.minecraft') mc = v;
    else if (uid === 'net.fabricmc.fabric-loader') ld = loader('fabric', v);
    else if (uid === 'org.quiltmc.quilt-loader') ld = loader('quilt', v);
    else if (uid === 'net.minecraftforge') ld = loader('forge', v);
    else if (uid === 'net.neoforged') ld = loader('neoforge', v);
  }
  let game = path.join(instDir, '.minecraft');
  if (!(await isDir(game))) game = (await isDir(path.join(instDir, 'minecraft'))) ? path.join(instDir, 'minecraft') : game;
  let icon = '';
  const key = cfg.iconKey && cfg.iconKey !== 'default' ? cfg.iconKey : '';
  if (key && iconsDir) for (const ext of ['.png', '.jpg', '.jpeg', '.gif', '.webp']) if (await isFile(path.join(iconsDir, key + ext))) { icon = path.join(iconsDir, key + ext); break; }
  if (!icon) for (const n of ['icon.png', '.minecraft/icon.png']) if (await isFile(path.join(instDir, n))) { icon = path.join(instDir, n); break; }
  const override = cfg.OverrideMemory === 'true';
  return { dir: game, name: cfg.name, mc, loader: ld, icon, ram: override ? cfg.MaxMemAlloc : '', jvm: cfg.OverrideJavaArgs === 'true' ? cfg.JvmArgs : '' };
}

async function scanPrism(root) {
  const cfgFile = ['prismlauncher.cfg', 'polymc.cfg', 'multimc.cfg'].map((f) => path.join(root, f));
  let cfg = {};
  for (const f of cfgFile) if (await isFile(f)) { cfg = await readIni(f); break; }
  const rel = (v, d) => (v ? (path.isAbsolute(v) ? v : path.join(root, v)) : path.join(root, d));
  const instRoot = rel(cfg.InstanceDir, 'instances');
  const iconsDir = rel(cfg.IconsDir, 'icons');
  const out = [];
  for (const d of await ls(instRoot)) {
    if (!d.isDirectory() || d.name.startsWith('.') || d.name.startsWith('_')) continue;
    const o = await prismInstance(path.join(instRoot, d.name), iconsDir).catch(() => null);
    if (o) out.push(o);
  }
  return { items: out, settings: cfg.MaxMemAlloc || cfg.JvmArgs ? { ram: cfg.MaxMemAlloc, jvm: cfg.JvmArgs } : null };
}

/** CurseForge: Instances/<имя>/minecraftinstance.json */
async function cfInstance(instDir) {
  const j = await readJson(path.join(instDir, 'minecraftinstance.json'));
  if (!j) return null;
  const mc = j.gameVersion || j.baseModLoader?.minecraftVersion || '';
  let ld = null;
  const bl = j.baseModLoader;
  if (bl && bl.name) {
    const name = String(bl.name);
    const kind = name.split('-')[0];
    let ver = bl.forgeVersion || name.slice(kind.length + 1);
    // fabric-0.15.7-1.20.1 / quilt-0.23.1-1.20.1 → номер загрузчика без версии игры
    if ((kind === 'fabric' || kind === 'quilt') && mc && ver.endsWith('-' + mc)) ver = ver.slice(0, -(mc.length + 1));
    if (kind === 'neoforge' && mc && ver.startsWith(mc + '-')) ver = ver.slice(mc.length + 1);
    ld = loader(kind, ver);
  }
  let icon = '';
  for (const c of [j.profileImagePath, path.join(instDir, 'profileImage.png'), path.join(instDir, 'icon.png')]) if (c && (await isFile(c))) { icon = c; break; }
  return { dir: instDir, name: j.name, mc, loader: ld, icon, ram: j.allocatedMemory || '', jvm: j.javaArgsOverride || '' };
}
async function scanCurseForge(root) {
  const out = [];
  for (const d of await ls(root)) {
    if (!d.isDirectory()) continue;
    const o = await cfInstance(path.join(root, d.name)).catch(() => null);
    if (o) out.push(o);
  }
  return { items: out };
}

/** Modrinth App: app.db (SQLite) + profiles/<папка>; старый Theseus — profiles/<папка>/profile.json */
async function scanModrinth(root) {
  const out = [];
  let profilesDir = path.join(root, 'profiles');
  let settings = null;
  const db = path.join(root, 'app.db');
  if (await isFile(db)) {
    // база может быть открыта самим Modrinth App — читаем копию (вместе с журналом WAL)
    const tmp = path.join(P.tmp(), `mr-${Date.now().toString(36)}`);
    await fs.promises.mkdir(tmp, { recursive: true });
    try {
      for (const f of ['app.db', 'app.db-wal', 'app.db-shm']) await fs.promises.copyFile(path.join(root, f), path.join(tmp, f)).catch(() => {});
      const { DatabaseSync } = require('node:sqlite');
      const d = new DatabaseSync(path.join(tmp, 'app.db'), { readOnly: false });
      try {
        try {
          const s = d.prepare('SELECT * FROM settings LIMIT 1').get() || {};
          if (s.custom_dir) profilesDir = path.join(String(s.custom_dir), 'profiles');
          const ram = s.max_memory || s.memory_maximum || s.mc_memory_max;
          const jvm = s.extra_launch_args || s.custom_java_args;
          if (ram || jvm) settings = { ram: Number(ram) || '', jvm: tryArgs(jvm) };
        } catch {
          /* другая схема настроек */
        }
        for (const r of d.prepare('SELECT * FROM profiles').all()) {
          const dir = path.join(profilesDir, String(r.path || ''));
          if (!r.path || !(await isDir(dir))) continue;
          let ver = String(r.mod_loader_version || '');
          const mc = String(r.game_version || '');
          if (ver.startsWith(mc + '-')) ver = ver.slice(mc.length + 1);
          const kind = String(r.mod_loader || 'vanilla');
          out.push({ dir, name: r.name, mc, loader: kind === 'vanilla' ? null : loader(kind, ver), icon: r.icon_path && (await isFile(String(r.icon_path))) ? String(r.icon_path) : '', ram: r.override_mc_memory_max || '', jvm: tryArgs(r.override_extra_launch_args) });
        }
      } finally {
        d.close();
      }
    } catch (e) {
      console.warn('import: modrinth db:', e.message);
    } finally {
      await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }
  if (!out.length) {
    for (const d of await ls(profilesDir)) {
      if (!d.isDirectory()) continue;
      const dir = path.join(profilesDir, d.name);
      const j = await readJson(path.join(dir, 'profile.json'));
      if (!j) continue;
      const m = j.metadata || j;
      const ver = typeof m.loader_version === 'object' ? m.loader_version?.id : m.loader_version;
      const mc = String(m.game_version || '');
      out.push({ dir, name: m.name, mc, loader: m.loader && m.loader !== 'vanilla' ? loader(m.loader, String(ver || '').replace(mc + '-', '')) : null, icon: m.icon && (await isFile(m.icon)) ? m.icon : '', ram: j.memory?.maximum || '', jvm: '' });
    }
  }
  return { items: out, settings };
}
function tryArgs(v) {
  if (!v) return '';
  try {
    const a = JSON.parse(v);
    return Array.isArray(a) ? a.join(' ') : String(v);
  } catch {
    return String(v);
  }
}

/** Официальный лаунчер: launcher_profiles.json */
async function scanOfficial(root) {
  const lp = await readJson(path.join(root, 'launcher_profiles.json'));
  const out = [];
  let settings = null;
  const latest = await latestRelease().catch(() => '');
  for (const [id, p] of Object.entries(lp?.profiles || {})) {
    if (!p || typeof p !== 'object') continue;
    let ver = String(p.lastVersionId || '');
    if (p.type === 'latest-snapshot' || ver === 'latest-snapshot') continue;
    if (ver === 'latest-release' || p.type === 'latest-release') ver = latest;
    if (!ver) continue;
    const vj = await readJson(path.join(root, 'versions', ver, ver + '.json'));
    const mc = vj ? mcFromVersionJson(vj, ver) : isMc(ver) ? ver : '';
    const ld = vj ? loaderFromVersionJson(vj) : null;
    const dir = p.gameDir && path.isAbsolute(p.gameDir) ? p.gameDir : root;
    if (!(await isDir(dir))) continue;
    const name = p.name || (p.type === 'latest-release' ? `Minecraft ${mc}` : ver);
    out.push({ dir, extra: id, name, mc, loader: ld, icon: '', ram: p.javaArgs || '', jvm: p.javaArgs || '', shared: dir === root, iconData: typeof p.icon === 'string' && p.icon.startsWith('data:image/') ? p.icon : '' });
    if (!settings && p.javaArgs) settings = { ram: p.javaArgs, jvm: p.javaArgs };
  }
  return { items: out, settings };
}

/** TLauncher: свои версии в versions/ его папки игры (сборки TLauncher держат моды в versions/<имя>) */
async function scanTLauncher(tlRoot) {
  const props = {};
  for (const d of await ls(tlRoot)) if (d.isFile() && /\.properties$/i.test(d.name)) Object.assign(props, await readIni(path.join(tlRoot, d.name)));
  const gameRoot = props['minecraft.gamedir'] && path.isAbsolute(props['minecraft.gamedir']) ? props['minecraft.gamedir'] : locations().official[0];
  const out = [];
  for (const d of await ls(path.join(gameRoot, 'versions'))) {
    if (!d.isDirectory()) continue;
    const vdir = path.join(gameRoot, 'versions', d.name);
    const vj = await readJson(path.join(vdir, d.name + '.json'));
    if (!vj) continue;
    const mc = mcFromVersionJson(vj, d.name);
    if (!mc) continue;
    const ld = loaderFromVersionJson(vj);
    // у сборок TLauncher своя папка игры внутри versions/<имя>
    const own = (await isDir(path.join(vdir, 'mods'))) || (await isDir(path.join(vdir, 'saves'))) || (await isFile(path.join(vdir, 'options.txt')));
    // чистую ваниль без своей папки не предлагаем — её проще поставить заново
    if (!own && !ld) continue;
    out.push({ dir: own ? vdir : gameRoot, extra: d.name, name: d.name, mc, loader: ld, icon: '', ram: '', jvm: '', shared: !own });
  }
  const ram = props['minecraft.memory'] || props['minecraft.xmx'] || '';
  const jvm = props['minecraft.javaargs'] || '';
  return { items: out, settings: ram || jvm ? { ram, jvm } : null, gameRoot };
}

/* ---------- любая папка: JustLauncher, ручной выбор ---------- */
const GAME_MARKS = ['mods', 'saves', 'options.txt', 'config', 'resourcepacks', 'shaderpacks'];
async function looksLikeGame(dir) {
  let n = 0;
  for (const m of GAME_MARKS) if (await fs.promises.stat(path.join(dir, m)).catch(() => null)) n++;
  return n >= 1 && ((await isDir(path.join(dir, 'mods'))) || (await isDir(path.join(dir, 'saves'))) || (await isFile(path.join(dir, 'options.txt'))) || n >= 2);
}

/** Ищем в любом JSON поля с версией игры и загрузчиком */
function sniffJson(j) {
  const res = { mc: '', kind: '', ver: '', name: '' };
  const walk = (o, depth, keyPath) => {
    if (!o || typeof o !== 'object' || depth > 4) return;
    for (const [k, v] of Object.entries(o)) {
      const kl = k.toLowerCase();
      if (typeof v === 'string') {
        if (!res.mc && isMc(v) && /(game|minecraft|mc)[_-]?version|^version$|^mc$|^minecraft$|^gameversion$|^intendedversion$|^vanilla/.test(kl)) res.mc = v;
        if (!res.kind && /loader|modloader|loadertype|^type$|^kind$/.test(kl)) {
          const l = loader(v);
          if (l && l.kind !== 'optifine') {
            res.kind = l.kind;
            const mm = /(?:fabric|quilt|neoforge|forge)[-_ ]?([\d][\w.+-]*)/i.exec(v);
            if (mm && !res.ver) res.ver = mm[1];
          }
        }
        if (!res.ver && /loader[_-]?version|loaderversion|forgeversion|fabricversion|neoforgeversion|quiltversion/.test(kl) && SAFE_VER.test(v)) res.ver = v;
        if (!res.name && /^(name|title|displayname|instancename)$/.test(kl) && depth <= 1) res.name = v;
      } else if (typeof v === 'object') walk(v, depth + 1, keyPath + '.' + kl);
    }
  };
  walk(j, 0, '');
  return res;
}

async function sniffDir(dir) {
  // известные форматы
  const parent = path.dirname(dir);
  if (await isFile(path.join(dir, 'instance.cfg'))) return prismInstance(dir, path.join(parent, '..', 'icons'));
  if (path.basename(dir) === '.minecraft' || path.basename(dir) === 'minecraft') {
    if (await isFile(path.join(parent, 'instance.cfg'))) return prismInstance(parent, path.join(parent, '..', '..', 'icons'));
  }
  if (await isFile(path.join(dir, 'minecraftinstance.json'))) return cfInstance(dir);
  const res = { dir, name: path.basename(dir), mc: '', loader: null, icon: '', ram: '', jvm: '' };
  // JSON рядом с папкой игры
  const cands = [];
  for (const base of [dir, parent]) {
    for (const d of await ls(base)) {
      if (!d.isFile() || !/\.json$/i.test(d.name) || /^(usercache|usernamecache|launcher_|servers|knownpacks)/i.test(d.name)) continue;
      const st = await fs.promises.stat(path.join(base, d.name)).catch(() => null);
      if (st && st.size < 256 * 1024) cands.push(path.join(base, d.name));
    }
    if (base === parent && cands.length) break;
  }
  for (const f of cands) {
    const j = await readJson(f);
    if (!j || typeof j !== 'object') continue;
    if (Array.isArray(j.libraries)) {
      res.mc = res.mc || mcFromVersionJson(j, path.basename(f, '.json'));
      res.loader = res.loader || loaderFromVersionJson(j);
      continue;
    }
    const s = sniffJson(j);
    if (!res.mc && s.mc) res.mc = s.mc;
    if (!res.loader && s.kind) res.loader = loader(s.kind, s.ver);
    if (s.name && res.name === path.basename(dir) && !/^\.?minecraft$/i.test(s.name)) res.name = s.name;
    if (!res.ram) res.ram = j.memory?.maximum || j.maxMemory || j.ram || j.memory || '';
  }
  // по модам: что за загрузчик и под какую версию игры
  if (!res.loader || !res.mc) {
    const m = await sniffMods(path.join(dir, 'mods'));
    if (!res.loader && m.kind) res.loader = loader(m.kind, '');
    if (!res.mc && m.mc) res.mc = m.mc;
  }
  for (const n of ['icon.png', 'instance.png', 'logo.png']) if (await isFile(path.join(dir, n))) { res.icon = path.join(dir, n); break; }
  if (/^\.?minecraft$/i.test(res.name)) res.name = path.basename(parent);
  return res;
}

/** Смотрим до 12 модов: fabric.mod.json / quilt.mod.json / mods.toml / neoforge.mods.toml */
async function sniffMods(modsDir) {
  const out = { kind: '', mc: '' };
  let AdmZip;
  try {
    AdmZip = require('adm-zip');
  } catch {
    return out;
  }
  const jars = (await ls(modsDir)).filter((d) => d.isFile() && /\.jar$/i.test(d.name)).slice(0, 12);
  const votes = {};
  const mcs = {};
  for (const j of jars) {
    try {
      const z = new AdmZip(path.join(modsDir, j.name));
      const q = z.getEntry('quilt.mod.json');
      const f = z.getEntry('fabric.mod.json');
      const nf = z.getEntry('META-INF/neoforge.mods.toml');
      const mf = z.getEntry('META-INF/mods.toml');
      if (q) votes.quilt = (votes.quilt || 0) + 1;
      if (f) {
        votes.fabric = (votes.fabric || 0) + 1;
        try {
          const fj = JSON.parse(f.getData().toString('utf8'));
          const dep = fj?.depends?.minecraft;
          const s = Array.isArray(dep) ? dep[0] : dep;
          const m = /^[~=^>]*\s*(\d+\.\d+(?:\.\d+)?)/.exec(String(s || ''));
          if (m && isMc(m[1])) mcs[m[1]] = (mcs[m[1]] || 0) + 1;
        } catch {
          /* битый json */
        }
      }
      const toml = nf || mf;
      if (toml) {
        votes[nf ? 'neoforge' : 'forge'] = (votes[nf ? 'neoforge' : 'forge'] || 0) + 1;
        const t = toml.getData().toString('utf8');
        const m = /modId\s*=\s*"minecraft"[\s\S]{0,300}?versionRange\s*=\s*"\[(\d+\.\d+(?:\.\d+)?)/.exec(t);
        if (m && isMc(m[1])) mcs[m[1]] = (mcs[m[1]] || 0) + 1;
      }
    } catch {
      /* не jar */
    }
  }
  const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
  out.kind = votes.quilt ? 'quilt' : top(votes);
  out.mc = top(mcs);
  return out;
}

/** Папки игр внутри корня (глубина до 3), для JustLauncher и ручного выбора */
async function findGameDirs(root, depth = 3) {
  const out = [];
  const skip = new Set(['versions', 'libraries', 'assets', 'runtime', 'java', 'jre', 'cache', 'logs', 'icons', 'skins', 'backups', 'node_modules', 'saves', 'mods', 'config', 'resourcepacks', 'shaderpacks', 'screenshots']);
  const walk = async (dir, d) => {
    if (out.length >= 200) return;
    if (await looksLikeGame(dir)) {
      out.push(dir);
      return;
    }
    if (d <= 0) return;
    for (const e of await ls(dir)) if (e.isDirectory() && !skip.has(e.name.toLowerCase())) await walk(path.join(dir, e.name), d - 1);
  };
  await walk(root, depth);
  return out;
}
async function scanGeneric(root) {
  const items = [];
  for (const dir of await findGameDirs(root)) {
    const o = await sniffDir(dir).catch(() => null);
    if (o) items.push(o);
  }
  return { items };
}

const pngKey = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 16);

/** Скины из официального лаунчера (launcher_custom_skins.json) */
async function officialSkins(root) {
  const out = [];
  for (const f of ['launcher_custom_skins.json', 'launcher_skins.json']) {
    const j = await readJson(path.join(root, f));
    const list = j?.customSkins ? Object.values(j.customSkins) : Array.isArray(j) ? j : [];
    for (const s of list) {
      const data = String(s?.skinImage || '');
      if (!/^data:image\/png;base64,/.test(data) || data.length > 200000) continue;
      const buf = Buffer.from(data.slice(data.indexOf(',') + 1), 'base64');
      // только настоящие скины Minecraft: PNG 64×64 или 64×32
      if (buf.length < 24 || buf.readUInt32BE(12) !== 0x49484452 || buf.readUInt32BE(16) !== 64 || ![64, 32].includes(buf.readUInt32BE(20))) continue;
      out.push({ key: pngKey(buf), name: cleanName(s.name, 'Skin').slice(0, 32), model: s.slim ? 'slim' : 'classic', dataUrl: data });
    }
  }
  return out;
}

let latestCache = '';
async function latestRelease() {
  if (latestCache) return latestCache;
  const m = await U.fetchJson('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json', { timeout: 10000 });
  latestCache = m?.latest?.release || '';
  return latestCache;
}

/* ---------- общий скан ---------- */
let last = { items: new Map(), skins: new Map(), iconData: new Map() };

async function collect(source, root, res, acc) {
  const keys = [];
  for (const o of res.items || []) {
    try {
      const it = await item(source, o);
      keys.push(it.key);
      if (o.iconData) acc.iconData.set(it.key, o.iconData);
      // одна и та же папка + версия + загрузчик из двух лаунчеров (официальный и TLauncher) — показываем один раз
      const dup = [...acc.items.values()].find((x) => x.dir === it.dir && x.mc === it.mc && (x.loader?.kind || '') === (it.loader?.kind || '') && (x.loader?.version || '') === (it.loader?.version || ''));
      if (!dup) acc.items.set(it.key, it);
      else keys[keys.length - 1] = dup.key;
    } catch {
      /* пропускаем битую установку */
    }
  }
  return keys;
}

async function scan() {
  statCache.clear();
  const acc = { items: new Map(), skins: new Map(), iconData: new Map() };
  const sources = [];
  const settings = [];
  const loc = locations();
  const run = async (id, roots, fn) => {
    for (const root of roots) {
      if (!(await isDir(root))) continue;
      try {
        const res = await fn(root);
        const before = acc.items.size;
        await collect(id, root, res, acc);
        if (res.settings) {
          const ram = memMb(res.settings.ram);
          const jvm = cleanJvm(res.settings.jvm);
          if (ram || jvm) settings.push({ source: id, ramMb: ram, jvmArgs: jvm });
        }
        sources.push({ id, name: SOURCE_NAMES[id], root, found: true, count: acc.items.size - before });
        return;
      } catch (e) {
        sources.push({ id, name: SOURCE_NAMES[id], root, found: true, count: 0, error: String(e.message || e).slice(0, 200) });
        return;
      }
    }
    sources.push({ id, name: SOURCE_NAMES[id], root: roots[0], found: false, count: 0 });
  };
  await run('prism', loc.prism, scanPrism);
  await run('curseforge', loc.curseforge, scanCurseForge);
  await run('modrinth', loc.modrinth, scanModrinth);
  await run('justlauncher', loc.justlauncher, scanGeneric);
  await run('official', loc.official, scanOfficial);
  await run('tlauncher', loc.tlauncher, scanTLauncher);
  for (const root of loc.official) if (await isDir(root)) for (const s of await officialSkins(root)) acc.skins.set(s.key, s);
  last = acc;
  return view(sources, settings);
}

function view(sources, settings) {
  return {
    sources,
    items: [...last.items.values()].map(({ dir, icon, ...rest }) => ({ ...rest, path: dir, hasIcon: !!icon || last.iconData.has(rest.key) })),
    skins: [...last.skins.values()].map(({ dataUrl, ...rest }) => ({ ...rest, dataUrl })),
    settings,
  };
}

/** Папка, выбранная вручную: лаунчер целиком, папка установок или одна установка */
async function scanFolder(dir) {
  dir = path.resolve(String(dir || ''));
  if (!(await isDir(dir))) throw U.err('imp.e.noFolder');
  statCache.clear();
  let res;
  let source = 'folder';
  const instDirs = (await ls(path.join(dir, 'instances'))).filter((d) => d.isDirectory()).slice(0, 40);
  const prismLike = (await Promise.all(instDirs.map((d) => isFile(path.join(dir, 'instances', d.name, 'instance.cfg'))))).some(Boolean);
  if ((await isFile(path.join(dir, 'prismlauncher.cfg'))) || (await isFile(path.join(dir, 'multimc.cfg'))) || (await isFile(path.join(dir, 'polymc.cfg'))) || prismLike) {
    res = await scanPrism(dir);
    source = 'prism';
  } else if (await isFile(path.join(dir, 'launcher_profiles.json'))) {
    res = await scanOfficial(dir);
    source = 'official';
  } else if (await isFile(path.join(dir, 'app.db'))) {
    res = await scanModrinth(dir);
    source = 'modrinth';
  } else if ((await ls(dir)).some((d) => d.isDirectory()) && (await Promise.all((await ls(dir)).filter((d) => d.isDirectory()).slice(0, 40).map((d) => isFile(path.join(dir, d.name, 'minecraftinstance.json'))))).some(Boolean)) {
    res = await scanCurseForge(dir);
    source = 'curseforge';
  } else {
    res = await scanGeneric(dir);
  }
  const keys = new Set(await collect(source, dir, res, last));
  const all = view([], []);
  const items = all.items.filter((x) => keys.has(x.key));
  return { items, found: items.length };
}

/* ---------- импорт одной установки ---------- */
const sub = (progress, a, b) => (f, t) => progress(a + (b - a) * Math.min(1, Math.max(0, f)), t);

/** Загрузчик → запрос установки Neo (номер подбирается по каталогу, если не известен или не найден) */
async function resolveLoader(mc, ld) {
  if (!ld || !ld.kind || ld.kind === 'optifine' || ld.kind === 'vanilla') return null;
  const Cat = require('./catalog.cjs');
  const v = ld.version || '';
  if (ld.kind === 'fabric' || ld.kind === 'quilt') {
    if (v && SAFE_VER.test(v)) return { kind: ld.kind, loader: v };
    const c = await (ld.kind === 'fabric' ? Cat.fabric() : Cat.quilt());
    const pick = (c.loaders || []).find((x) => x.stable) || (c.loaders || [])[0];
    if (!pick) throw U.err('imp.e.loader', { kind: ld.kind });
    return { kind: ld.kind, loader: pick.version };
  }
  if (ld.kind === 'forge') {
    const list = await Cat.forge().catch(() => []);
    const forMc = list.filter((x) => x.mc === mc);
    const hit = (v && forMc.find((x) => x.version === v || x.full === v || x.full === `${mc}-${v}`)) || (!v && (forMc.find((x) => x.recommended) || forMc.find((x) => x.latest) || forMc[0]));
    if (hit) return { kind: 'forge', version: hit.version, full: hit.full };
    if (v && SAFE_VER.test(v)) return { kind: 'forge', version: v, full: `${mc}-${v}` };
    throw U.err('imp.e.loader', { kind: 'Forge' });
  }
  if (ld.kind === 'neoforge') {
    const list = await Cat.neoforge().catch(() => []);
    const forMc = list.filter((x) => x.mc === mc);
    const hit = (v && forMc.find((x) => x.version === v || x.full === v)) || (!v && (forMc.find((x) => !x.beta) || forMc[0]));
    if (hit) return { kind: 'neoforge', version: hit.version, full: hit.full, ...(hit.legacy ? { legacy: true } : {}) };
    if (v && SAFE_VER.test(v)) return mc === '1.20.1' ? { kind: 'neoforge', version: v, full: `1.20.1-${v}`, legacy: true } : { kind: 'neoforge', version: v, full: v };
    throw U.err('imp.e.loader', { kind: 'NeoForge' });
  }
  return null;
}

/** Копирование папки игры (без файлов лаунчера и кэшей), прогресс — по байтам */
async function copyGame(src, dst, cats, progress, budgetBytes, raw) {
  const files = [];
  const walk = async (dir, rel, top) => {
    for (const d of await ls(dir)) {
      if (d.isSymbolicLink()) continue;
      const low = d.name.toLowerCase();
      if (!rel && !raw) {
        if (SKIP_TOP.has(low) || (d.isFile() && skipFile(d.name))) continue;
        if (!cats.includes(catOf(d.name))) continue;
      }
      if (d.name === 'session.lock') continue;
      const r = rel ? path.join(rel, d.name) : d.name;
      if (d.isDirectory()) await walk(path.join(dir, d.name), r, top || d.name);
      else if (d.isFile()) files.push(r);
    }
  };
  await walk(src, '', '');
  let total = 0;
  const sizes = [];
  for (const f of files) {
    const s = await fs.promises.stat(path.join(src, f)).catch(() => null);
    sizes.push(s ? s.size : 0);
    total += s ? s.size : 0;
  }
  // хватит ли места
  try {
    const sf = await fs.promises.statfs(P.root());
    const free = Number(sf.bavail) * Number(sf.bsize);
    if (free && total + (budgetBytes || 0) > free) throw U.err('imp.e.space', { need: (total / 1073741824).toFixed(1), free: (free / 1073741824).toFixed(1) });
  } catch (e) {
    if (e && /imp\.e\.space/.test(e.message)) throw e;
  }
  let done = 0;
  let failed = 0;
  const made = new Set();
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    const to = path.join(dst, f);
    const dir = path.dirname(to);
    try {
      if (!made.has(dir)) {
        await fs.promises.mkdir(dir, { recursive: true });
        made.add(dir);
      }
      await fs.promises.copyFile(path.join(src, f), to);
    } catch {
      failed++;
    }
    done += sizes[i];
    if (i % 20 === 0 || i === files.length - 1) progress(total ? done / total : (i + 1) / files.length, U.msg('imp.p.copy', { done: i + 1, total: files.length }));
  }
  return { files: files.length, failed, bytes: total };
}

/**
 * Импорт установки по ключу из последнего scan().
 * over — правки из окна: { name, mc, loader: {kind, version} | null }; cats — что копировать.
 */
async function importOne(key, over, cats, progress, conf) {
  const it = last.items.get(String(key || ''));
  if (!it) throw U.err('imp.e.gone');
  cats = (Array.isArray(cats) ? cats : CATS).filter((c) => CATS.includes(c));
  const InstCreate = require('./instcreate.cjs');
  const name = cleanName(over?.name || it.name, it.name);
  const mc = isMc(over?.mc) ? over.mc.trim() : it.mc;
  if (!mc) throw U.err('imp.e.noMc', { name });
  const ldIn = over && 'loader' in over ? (over.loader && over.loader.kind && over.loader.kind !== 'vanilla' ? loader(over.loader.kind, over.loader.kind === it.loader?.kind && !over.loader.version ? it.loader.version : over.loader.version) : null) : it.loader;
  progress(0.01, U.msg('imp.p.loader'));
  let req = await resolveLoader(mc, ldIn);
  // иконка: своя из исходного лаунчера → в библиотеку иконок
  let icon = '';
  try {
    let src = it.icon;
    const data = last.iconData.get(it.key);
    if (!src && data) {
      const m = /^data:image\/(png|jpeg|gif|webp);base64,(.+)$/.exec(data);
      if (m) {
        src = path.join(P.tmp(), `imp-icon-${it.key}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`);
        await fs.promises.mkdir(P.tmp(), { recursive: true });
        await fs.promises.writeFile(src, Buffer.from(m[2], 'base64'));
      }
    }
    if (src) icon = 'file:' + (await Meta.addIcon(src));
  } catch {
    icon = '';
  }
  const stats = await dirStats(it.dir).catch(() => null);
  const need = stats ? cats.reduce((s, c) => s + (stats.bytes[c] || 0), 0) : 0;
  // заранее проверяем место (установка загрузчика тоже займёт ~300 МБ)
  try {
    const sf = await fs.promises.statfs(P.root());
    const free = Number(sf.bavail) * Number(sf.bsize);
    if (free && need + 300 * 1048576 > free) throw U.err('imp.e.space', { need: (need / 1073741824).toFixed(1), free: (free / 1073741824).toFixed(1) });
  } catch (e) {
    if (e && /imp\.e\.space/.test(e.message)) throw e;
  }
  const id = await InstCreate.create({ name, mc, loader: req, icon: icon || undefined, dedupe: true }, sub(progress, 0.03, 0.55), conf);
  // своя папка игры у каждой импортированной установки (как у установок с загрузчиком)
  const vfile = path.join(P.versions(), id, id + '.json');
  const vj = await readJson(vfile);
  if (vj && !vj.neoIsolated) {
    vj.neoIsolated = true;
    await U.writeJson(vfile, vj);
  }
  const meta = await Meta.get(id);
  const dst = meta.gameDir || path.join(P.instances(), id);
  await fs.promises.mkdir(dst, { recursive: true });
  const r = await copyGame(it.dir, dst, cats, sub(progress, 0.56, 1), 0);
  await Meta.patch(id, { imported: it.source });
  if (it.loader?.kind === 'optifine') await Meta.patch(id, { importNote: 'optifine' });
  return { id, failed: r.failed, files: r.files };
}

/* ---------- отдельные миры → в существующую установку ---------- */
const savesOf = (key) => {
  const it = last.items.get(String(key || ''));
  if (!it) throw U.err('imp.e.gone');
  return path.join(it.dir, 'saves');
};

async function listWorlds(key) {
  const saves = savesOf(key);
  const out = [];
  for (const d of await ls(saves)) {
    if (!d.isDirectory() || d.isSymbolicLink()) continue;
    if (!(await isFile(path.join(saves, d.name, 'level.dat')))) continue;
    const st = await fs.promises.stat(path.join(saves, d.name)).catch(() => null);
    out.push({ name: d.name, size: (await treeSize(path.join(saves, d.name), 20000)).bytes, modified: st ? st.mtimeMs : 0 });
  }
  return out.sort((a, b) => b.modified - a.modified);
}

/** Копирует выбранные миры в saves/ папки игры другой установки (имена совпали — «Мир (2)») */
async function importWorlds(key, names, gameDir, progress) {
  const saves = savesOf(key);
  const have = new Set((await listWorlds(key)).map((w) => w.name));
  const pick = (Array.isArray(names) ? names : []).map(String).filter((n) => have.has(n) && !/[\\/]/.test(n) && n !== '.' && n !== '..');
  if (!pick.length) throw U.err('imp.e.noWorlds');
  const dstSaves = path.join(gameDir, 'saves');
  await fs.promises.mkdir(dstSaves, { recursive: true });
  let failed = 0;
  const done = [];
  for (let i = 0; i < pick.length; i++) {
    let dst = pick[i];
    for (let n = 2; fs.existsSync(path.join(dstSaves, dst)); n++) dst = `${pick[i]} (${n})`;
    const r = await copyGame(path.join(saves, pick[i]), path.join(dstSaves, dst), CATS, (f, t) => progress((i + f) / pick.length, t), 0, true);
    failed += r.failed;
    done.push(dst);
  }
  return { worlds: done, failed };
}

/* ---------- скины и настройки ---------- */
async function importSkins(keys) {
  const Skins = require('./skins.cjs');
  const have = new Set();
  for (const s of await Skins.list().catch(() => [])) {
    try {
      const png = await Skins.getPng(s.id);
      if (png) have.add(pngKey(png));
    } catch {
      /* пропуск */
    }
  }
  let n = 0;
  for (const k of Array.isArray(keys) ? keys : []) {
    const s = last.skins.get(String(k));
    if (!s || have.has(s.key)) continue;
    try {
      await Skins.save({ name: s.name, model: s.model, dataUrl: s.dataUrl });
      have.add(s.key);
      n++;
    } catch {
      /* не скин Minecraft (неверный размер) — пропускаем */
    }
  }
  return n;
}

module.exports = { scan, scanFolder, importOne, importSkins, listWorlds, importWorlds, CATS, _t: { parseIni, memMb, loaderFromVersionJson, mcFromVersionJson, sniffJson, resolveLoader, cfInstance, prismInstance, scanPrism, scanCurseForge, scanModrinth, scanOfficial, scanTLauncher, scanGeneric, copyGame, locations } };
