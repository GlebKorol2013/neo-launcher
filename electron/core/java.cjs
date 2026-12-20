'use strict';
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const P = require('./paths.cjs');
const U = require('./util.cjs');

const ALL = 'https://launchermeta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';

/** Ключи рантаймов Mojang. x64 — на Apple Silicon взять Java x64 (Rosetta) для версий без arm64-natives. */
function platformKeys(x64 = false) {
  if (process.platform === 'win32') {
    if (process.arch === 'arm64') return ['windows-arm64', 'windows-x64'];
    if (process.arch === 'ia32') return ['windows-x86'];
    return ['windows-x64'];
  }
  if (process.platform === 'darwin') return process.arch === 'arm64' && !x64 ? ['mac-os-arm64', 'mac-os'] : ['mac-os'];
  return process.arch === 'ia32' ? ['linux-i386'] : ['linux'];
}

function javaBin(dir) {
  if (process.platform === 'win32') return path.join(dir, 'bin', 'java.exe');
  if (process.platform === 'darwin') return path.join(dir, 'jre.bundle', 'Contents', 'Home', 'bin', 'java');
  return path.join(dir, 'bin', 'java');
}

async function managed(component, progress = () => {}, opts = {}) {
  const keys = platformKeys(!!opts.x64);
  let all;
  try {
    all = await U.fetchJson(ALL);
  } catch (e) {
    // офлайн: пробуем уже скачанное
    for (const k of keys) {
      const bin = javaBin(path.join(P.runtime(), component, k, component));
      if (await U.exists(bin)) return bin;
    }
    throw e;
  }
  let key = null;
  let entry = null;
  for (const k of keys) {
    const e = all[k]?.[component]?.[0];
    if (e) {
      key = k;
      entry = e;
      break;
    }
  }
  if (!entry) throw U.err('err.java.unavailable', { component });
  const dest = path.join(P.runtime(), component, key, component);
  const bin = javaBin(dest);
  const marker = path.join(dest, '.neo-ok');
  const stamp = entry.manifest.sha1;
  try {
    if ((await fs.promises.readFile(marker, 'utf8')) === stamp && (await U.exists(bin))) return bin;
  } catch {
    /* скачиваем */
  }
  progress(0, U.msg('p.javaDownload', { component }));
  const manifest = await U.fetchJson(entry.manifest.url);
  const files = Object.entries(manifest.files);
  for (const [rel, f] of files) {
    if (f.type === 'directory') await fs.promises.mkdir(path.join(dest, rel), { recursive: true });
  }
  const list = files.filter(([, f]) => f.type === 'file');
  let done = 0;
  await U.pool(list, 16, async ([rel, f]) => {
    const raw = f.downloads.raw;
    const target = path.join(dest, rel);
    await U.download(raw.url, target, { sha1: raw.sha1, size: raw.size });
    if (process.platform !== 'win32' && (f.executable || rel.includes('/bin/') || rel.startsWith('bin/'))) {
      await fs.promises.chmod(target, 0o755).catch(() => {});
    }
    done++;
    if (done % 10 === 0 || done === list.length) progress(done / list.length, `Java ${done}/${list.length}`);
  });
  if (process.platform !== 'win32') {
    for (const [rel, f] of files) {
      if (f.type !== 'link') continue;
      const lp = path.join(dest, rel);
      await fs.promises.mkdir(path.dirname(lp), { recursive: true });
      await fs.promises.rm(lp, { force: true }).catch(() => {});
      await fs.promises.symlink(f.target, lp).catch(() => {});
    }
  }
  await fs.promises.writeFile(marker, stamp);
  return bin;
}

function probe(bin) {
  return new Promise((resolve) => {
    execFile(bin, ['-version'], { timeout: 8000, windowsHide: true }, (err, so, se) => {
      if (err) return resolve(null);
      const text = String(se || so);
      const m = /version "(\d+)(?:\.(\d+))?/.exec(text);
      if (!m) return resolve({ bin, major: null, text: text.split('\n')[0] });
      const major = m[1] === '1' ? parseInt(m[2], 10) : parseInt(m[1], 10);
      resolve({ bin, major, text: text.split('\n')[0] });
    });
  });
}

async function system() {
  const cands = [];
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  if (process.env.JAVA_HOME) cands.push(path.join(process.env.JAVA_HOME, 'bin', exe));
  cands.push('java');
  for (const c of cands) {
    const r = await probe(c);
    if (r) return r;
  }
  return null;
}

/** Минимальная версия Java для профиля (по данным Mojang; для очень старых версий — 8) */
function requiredMajor(javaVersion) {
  return javaVersion?.majorVersion || 8;
}

/**
 * Совместима ли Java с версией. Старые модовые загрузчики (LaunchWrapper — Forge ≤ 1.12.2, LiteLoader,
 * OptiFine; ModLauncher 1.13–1.16.5) не работают на Java 9+ / 17+, а новым версиям нужна Java не ниже указанной.
 */
function compatible(major, javaVersion, mainClass) {
  if (!major) return true; // версию не удалось определить — доверяем пользователю
  const req = requiredMajor(javaVersion);
  if (major < req) return false;
  if (req <= 8 && /launchwrapper|cpw\.mods\.modlauncher\.Launcher/i.test(mainClass || '') && major > 8) return false;
  return true;
}

/** Выбор Java для запуска */
async function select(settings, javaVersion, progress, opts = {}) {
  const log = opts.log || (() => {});
  const component = javaVersion?.component || 'jre-legacy';
  if (settings.javaPath) {
    if (!(await U.exists(settings.javaPath))) throw U.err('err.java.pathMissing', { path: settings.javaPath });
    const info = await probe(settings.javaPath);
    if (!info) throw U.err('err.java.notRunnable', { path: settings.javaPath });
    if (compatible(info.major, javaVersion, opts.mainClass)) return settings.javaPath;
    log(U.msg('log.javaIncompatible', { major: info.major, need: requiredMajor(javaVersion), component }));
  }
  try {
    return await managed(component, progress, { x64: !!opts.x64 });
  } catch (e) {
    const sys = await system();
    if (sys && compatible(sys.major, javaVersion, opts.mainClass)) return sys.bin;
    throw U.err('err.java.failed', { need: requiredMajor(javaVersion), reason: e.message }, e);
  }
}

module.exports = { managed, system, select, probe, compatible, requiredMajor };
