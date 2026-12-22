'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const Java = require('./java.cjs');
const Auth = require('./auth.cjs');
const store = require('./store.cjs');
const skins = require('./skins.cjs');
const CrashFix = require('./crashfix.cjs');

const LAUNCHER_VERSION = require('../../package.json').version;
let current = null;

const substitute = (str, vars) => String(str).replace(/\$\{([^}]+)\}/g, (m, k) => (k in vars ? vars[k] : m));

function expandArgs(list, vars, features) {
  const out = [];
  for (const a of list || []) {
    if (typeof a === 'string') out.push(substitute(a, vars));
    else if (V.rulesAllow(a.rules, features)) {
      const val = Array.isArray(a.value) ? a.value : [a.value];
      for (const s of val) out.push(substitute(s, vars));
    }
  }
  return out;
}

function dedupeCp(args) {
  const out = [];
  let seen = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '-cp' || args[i] === '-classpath') {
      if (seen) {
        i++;
        continue;
      }
      seen = true;
    }
    out.push(args[i]);
  }
  return out;
}

/**
 * BootstrapLauncher (Forge 1.17–1.20.x, NeoForge) превращает каждый jar из classpath в модуль, кроме файлов,
 * чьи имена начинаются с элементов -DignoreList. Профиль указывает там «${version_name}.jar», рассчитывая,
 * что игровой jar лежит в versions/<forge-id>/<forge-id>.jar (так делает официальный лаунчер). У нас игровой
 * jar наследуется от ванильной версии (versions/1.20.1/1.20.1.jar), поэтому без поправки он становился
 * автоматическим модулем «_1._20._1» и конфликтовал с модулем «minecraft», который FML собирает из
 * пропатченного клиента:
 *   ResolutionException: Module minecraft contains package net.minecraft.util.profiling.jfr.event,
 *   module _1._20._1 exports package ... to minecraft
 * Добавляем фактическое имя игрового jar в ignoreList — ровно как в официальном лаунчере.
 */
function fixIgnoreList(jvm, jarName) {
  return jvm.map((a) => {
    if (!a.startsWith('-DignoreList=')) return a;
    const items = a.slice('-DignoreList='.length).split(',').filter(Boolean);
    if (!items.includes(jarName)) items.push(jarName);
    return '-DignoreList=' + items.join(',');
  });
}

/** Понятное объяснение типичных причин падения по последним строкам лога */
function diagnose(lines) {
  const text = lines.join('\n');
  const rules = [
    [/ResolutionException|export package .* to module|contains package .* exports package/i, 'crash.modules'],
    [/UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime/i, 'crash.javaTooOld'],
    [/Could not reserve enough space|Invalid maximum heap size|Invalid initial heap size|OutOfMemoryError|There is insufficient memory/i, 'crash.memory'],
    [/Could not find or load main class|ClassNotFoundException: (net\.minecraft\.launchwrapper|cpw\.mods|net\.fabricmc)|NoClassDefFoundError: (cpw|net\/minecraft\/launchwrapper)/i, 'crash.files'],
    [/UnsatisfiedLinkError|no lwjgl|Failed to locate library: lwjgl/i, 'crash.natives'],
    [/Pixel format not accelerated|GLFW error 65542|WGL: The driver does not appear to support OpenGL|Couldn't set pixel format/i, 'crash.gpu'],
    [/Missing or unsupported mandatory dependencies|requires .* or above|Incompatible mods found|ModResolutionException|DuplicateModsFoundException|Found duplicate mods/i, 'crash.modDeps'],
    [/MixinApplyError|Mixin apply.* failed|MixinTransformerError/i, 'crash.mixin'],
    [/Invalid session|Failed to login: Invalid|Bad login|401 Unauthorized/i, 'crash.session'],
  ];
  for (const [re, key] of rules) if (re.test(text)) return key;
  return null;
}

function isRunning() {
  return !!current;
}

function kill() {
  if (current && current.child) {
    try {
      current.child.kill();
    } catch {
      /* ignore */
    }
  }
}

/** адрес сервера для «Присоединиться»: host[:port], без пробелов и схем */
const JOIN_RE = /^(?=.{1,260}$)[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*(?::(\d{1,5}))?$/i;
function checkJoin(join) {
  if (!join) return '';
  const s = String(join).trim().toLowerCase();
  const m = JOIN_RE.exec(s);
  if (!m || (m[1] && !(Number(m[1]) >= 1 && Number(m[1]) <= 65535))) throw U.err('err.join.bad');
  return s;
}
/** локальные адреса друзьям бесполезны (и раскрывают сеть) */
const isPrivateHost = (h) => /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/i.test(h) || !h.includes('.');
/** «Connecting to host, port» (ванильный лог) и домен e4mc (кооператив без своего сервера) */
function serverFromLine(line) {
  // хост: «Domain assigned: x.de.e4mc.link» / «Local game hosted on domain [x.de.e4mc.link]» (не broker./eu. из служебных строк)
  const e4 = /(?:Domain assigned:\s*|hosted on domain \[)((?:[a-z0-9-]+\.){2,}e4mc\.link)\b/i.exec(line);
  if (e4) return { address: e4[1].toLowerCase(), coop: true };
  const m = /Connecting to ([a-z0-9.-]+), (\d{1,5})\b/i.exec(line);
  if (m && !isPrivateHost(m[1])) return { address: m[2] === '25565' ? m[1].toLowerCase() : `${m[1].toLowerCase()}:${m[2]}`, coop: /\.e4mc\.link$/i.test(m[1]) };
  if (/Starting integrated minecraft server|Saving and pausing game|Stopping server/i.test(line) && !/e4mc/i.test(line)) return { address: '', coop: false };
  return null;
}

async function launch({ versionId, accountId, join }, emit) {
  if (current) throw U.err('err.launch.already');
  join = checkJoin(join);
  const startedAt = Date.now();
  current = { child: null, versionId };
  const state = (s, extra = {}) => emit('game:state', { state: s, versionId, ...extra });
  try {
    const conf = await store.getConfig();
    state('preparing', { text: U.msg('p.auth.check'), percent: 0 });
    const acc = await Auth.ensureFresh(accountId, (t) => state('preparing', { text: t, percent: 1 }));

    let v;
    try {
      v = await V.resolveVersion(versionId);
    } catch (e) {
      throw U.err('err.launch.versionMissing', { id: versionId, reason: e.message }, e);
    }
    state('preparing', { text: U.msg('p.checkFiles'), percent: 2 });
    await V.ensureFiles(versionId, (f, t) => state('preparing', { text: t || U.msg('p.checkFiles'), percent: 2 + Math.round(f * 83) }));

    state('preparing', { text: U.msg('p.java'), percent: 88 });
    // Apple Silicon: у версий без natives-macos-arm64 (всё до 1.19) нативные библиотеки только x64 —
    // такие версии запускаем на Java x64 через Rosetta, как официальный лаунчер
    const rosetta = process.platform === 'darwin' && process.arch === 'arm64' && !(v.libraries || []).some((l) => /natives-macos-arm64/.test(l.name || ''));
    if (rosetta) emit('game:log', { line: '[Neo] macOS arm64: Java x64 (Rosetta 2)' });
    const java = await Java.select(conf, v.javaVersion, (f, t) => state('preparing', { text: t, percent: 88 + Math.round(f * 6) }), {
      x64: rosetta,
      mainClass: v.mainClass,
      log: (line) => emit('game:log', { line: '[Neo] ' + line }),
    });

    state('preparing', { text: U.msg('p.natives'), percent: 95 });
    const nativesDir = await V.extractNatives(versionId, v);

    const baseMc = v._chain[v._chain.length - 1];
    const gameDir = await V.gameDirOf(versionId, conf);
    await fs.promises.mkdir(gameDir, { recursive: true });

    // скин для оффлайн-профиля
    try {
      if (acc.type === 'offline' && acc.skinId) {
        const png = await skins.getPng(acc.skinId);
        if (png) await skins.applyPack(gameDir, baseMc, png);
      } else {
        await skins.removePack(gameDir, baseMc);
      }
    } catch (e) {
      emit('game:log', { line: '[Neo] ' + U.msg('log.skinFailed', { reason: e.message }) });
    }

    // classpath
    const libs = V.collectLibs(v, {}).filter((l) => l.classpath);
    const cp = [];
    const seenCp = new Set();
    const missing = [];
    const addCp = (file) => {
      const key = path.resolve(file).toLowerCase();
      if (seenCp.has(key)) return;
      seenCp.add(key);
      cp.push(file);
    };
    for (const l of libs) {
      const f = V.libFile(l);
      if (!(await U.exists(f))) missing.push(l.name);
      addCp(f);
    }
    if (missing.length) throw U.err('err.launch.libsMissing', { list: missing.slice(0, 5).join(', '), count: missing.length });
    const jar = path.join(P.versions(), v._jarId, v._jarId + '.jar');
    if (!(await U.exists(jar))) throw U.err('err.launch.jarMissing', { id: v._jarId });
    addCp(jar);
    const classpath = cp.join(path.delimiter);

    // ассеты
    let gameAssets = P.assets();
    if (v.assetIndex) {
      const idx = await U.readJson(path.join(P.assets(), 'indexes', v.assetIndex.id + '.json'), {});
      if (idx.virtual) gameAssets = path.join(P.assets(), 'virtual', 'legacy');
      if (idx.map_to_resources) gameAssets = path.join(gameDir, 'resources');
      if (idx.map_to_resources) {
        for (const [name, o] of Object.entries(idx.objects || {})) {
          const dest = path.join(gameAssets, ...name.split('/'));
          if (await U.exists(dest)) continue;
          await fs.promises.mkdir(path.dirname(dest), { recursive: true });
          await fs.promises.copyFile(path.join(P.assets(), 'objects', o.hash.slice(0, 2), o.hash), dest);
        }
      }
    }

    const isMs = acc.type === 'microsoft';
    const w = parseInt(conf.width, 10) || 0;
    const h = parseInt(conf.height, 10) || 0;
    const vars = {
      auth_player_name: acc.name,
      version_name: v.id,
      game_directory: gameDir,
      assets_root: P.assets(),
      assets_index_name: v.assetIndex?.id || v.assets || 'legacy',
      auth_uuid: acc.uuid,
      auth_access_token: isMs ? acc.mcToken : '0',
      auth_session: isMs ? 'token:' + acc.mcToken + ':' + acc.uuid : '0',
      clientid: '',
      auth_xuid: '',
      user_type: isMs ? 'msa' : 'legacy',
      version_type: v.type || 'release',
      user_properties: '{}',
      launcher_name: 'NeoLauncher',
      launcher_version: LAUNCHER_VERSION,
      natives_directory: nativesDir,
      library_directory: P.libraries(),
      classpath_separator: path.delimiter,
      classpath,
      game_assets: gameAssets,
      resolution_width: String(w || 854),
      resolution_height: String(h || 480),
    };
    // «Присоединиться к другу»: 1.20+ — Quick Play, раньше — --server/--port
    const quickPlay = !!join && JSON.stringify((v.arguments && v.arguments.game) || []).includes('quickPlayMultiplayer');
    if (quickPlay) vars.quickPlayMultiplayer = join;
    const features = { has_custom_resolution: !!(w && h), is_quick_play_multiplayer: quickPlay };

    let jvm;
    let game;
    if (v.arguments) {
      jvm = expandArgs(v.arguments.jvm, vars, features);
      game = expandArgs(v.arguments.game, vars, features);
    } else {
      jvm = [];
      game = String(v.minecraftArguments || '').split(/\s+/).filter(Boolean).map((s) => substitute(s, vars));
      if (w && h) game.push('--width', String(w), '--height', String(h));
    }
    jvm = fixIgnoreList(jvm, path.basename(jar));
    // macOS: окно LWJGL должно создаваться в главном потоке (в новых JSON это правило есть, в старых — нет)
    if (process.platform === 'darwin' && !jvm.includes('-XstartOnFirstThread')) jvm.unshift('-XstartOnFirstThread');
    if (!jvm.some((a) => a.startsWith('-Djava.library.path'))) jvm.unshift('-Djava.library.path=' + nativesDir);
    if (!jvm.includes('-cp') && !jvm.includes('-classpath')) jvm.push('-cp', classpath);
    jvm = dedupeCp(jvm);
    if (!jvm.some((a) => a.startsWith('-Dminecraft.launcher.brand'))) jvm.push('-Dminecraft.launcher.brand=NeoLauncher', '-Dminecraft.launcher.version=' + LAUNCHER_VERSION);
    if (v.logging?.client?.argument && v.logging.client.file) {
      jvm.push(v.logging.client.argument.replace('${path}', path.join(P.assets(), 'log_configs', v.logging.client.file.id)));
    }
    if (v.neoExtraGameArgs) game.push(...v.neoExtraGameArgs);
    if (join && !quickPlay) {
      const [host, port] = join.split(':');
      game.push('--server', host, '--port', port || '25565');
    }
    if (join) emit('game:log', { line: '[Neo] ' + U.msg('log.joining', { address: join }) });
    if (conf.fullscreen) game.push('--fullscreen');

    const userJvm = String(conf.jvmArgs || '').split(/\s+/).filter(Boolean);
    const args = [`-Xmx${conf.ramMb}M`, `-Xms${Math.min(512, conf.ramMb)}M`, ...userJvm, ...jvm, v.mainClass, ...game];

    const shown = args.map((a) => (isMs && acc.mcToken && a.includes(acc.mcToken) ? a.replace(acc.mcToken, '***') : a));
    emit('game:log', { line: `[Neo] Java: ${java}` });
    emit('game:log', { line: '[Neo] ' + U.msg(isMs ? 'log.launchMs' : 'log.launchOffline', { id: versionId, name: acc.name }) });
    emit('game:log', { line: '[Neo] ' + shown.slice(0, 6).join(' ') + ' …' });

    const child = spawn(java, args, { cwd: gameDir, windowsHide: true });
    current.child = child;
    const tail = [];
    // для разбора вылета — больше строк: причина часто выше трассировки стека
    const big = [];
    let lastServer = null;
    const out = (line) => {
      tail.push(line);
      if (tail.length > 60) tail.shift();
      big.push(line.length > 2000 ? line.slice(0, 2000) : line);
      if (big.length > 800) big.shift();
      const srv = serverFromLine(line);
      if (srv && srv.address !== (lastServer && lastServer.address)) {
        lastServer = srv;
        emit('game:server', { versionId, ...srv });
      }
      emit('game:log', { line });
    };
    // Minecraft пишет лог в XML (log4j) — превращаем в обычные строки
    let xmlBuf = null;
    const flushXml = () => {
      const text = xmlBuf.join('\n');
      xmlBuf = null;
      const level = (/level="(\w+)"/.exec(text) || [])[1] || 'INFO';
      const logger = (/logger="([^"]*)"/.exec(text) || [])[1] || '';
      const cdata = [...text.matchAll(/<!\[CDATA\[([\s\S]*?)\]\]>/g)].map((m) => m[1]);
      const head = `[${level}]${logger ? ' [' + logger + ']' : ''} ${cdata[0] || ''}`;
      for (const l of head.split('\n')) out(l);
      if (cdata[1]) for (const l of cdata[1].split('\n')) out(l);
    };
    const feed = (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        if (!line) continue;
        if (xmlBuf) {
          xmlBuf.push(line);
          if (line.includes('</log4j:Event>')) flushXml();
          continue;
        }
        if (/^\s*<log4j:Event\b/.test(line)) {
          xmlBuf = [line];
          if (line.includes('</log4j:Event>')) flushXml();
          continue;
        }
        out(line);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', (e) => {
      current = null;
      state('crashed', { text: U.msg('err.launch.javaSpawn', { reason: e.message }), code: -1, tail: [] });
    });
    child.on('close', (code, signal) => {
      if (xmlBuf) flushXml();
      current = null;
      emit('game:log', { line: '[Neo] ' + U.msg('log.exited', { code: code === null ? String(signal || 'null') : code }) });
      if (code === 0 || (code === null && !signal) || signal === 'SIGTERM') state('idle', { code });
      else {
        const text = U.msg('err.launch.crashed', { code: code === null ? String(signal) : code });
        const hint = diagnose(big);
        // разбор с кнопками исправления (моды из jar, отчёт о сбое); не успел за 4 с — показываем без него
        Promise.race([CrashFix.analyze({ versionId, lines: big, since: startedAt, accountType: acc.type }).catch(() => null), new Promise((r) => setTimeout(() => r(null), 4000))]).then((fix) => {
          state('crashed', { code, text, hint: fix && fix.key ? '' : hint ? U.msg(hint) : '', tail: tail.slice(-25), fix: fix && fix.key ? fix : null });
        });
      }
    });
    state('running', { text: U.msg('p.running'), pid: child.pid });
    return { pid: child.pid };
  } catch (e) {
    current = null;
    state('crashed', { text: e.message, code: -1, tail: [] });
    throw e;
  }
}

module.exports = { launch, kill, isRunning, fixIgnoreList, diagnose, serverFromLine, checkJoin };
