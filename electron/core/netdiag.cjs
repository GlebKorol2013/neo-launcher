'use strict';
/*
 * Сеть в установленной версии (Windows) и диагностика.
 *
 * 1. Права папки установки. Chromium запускает сетевой и другие служебные процессы в песочнице
 *    (AppContainer / LPAC). Им нужно право чтения папки программы для групп
 *    ALL APPLICATION PACKAGES (S-1-15-2-1) и ALL RESTRICTED APPLICATION PACKAGES (S-1-15-2-2).
 *    Program Files даёт их по умолчанию, а установка «только для меня» в %LOCALAPPDATA%\Programs
 *    — нет (там ещё и бывают «осиротевшие» ACE других программ). Тогда сетевой процесс Chromium
 *    не работает, и все запросы лаунчера падают, хотя тот же EXE из папки release работает.
 *    Установщик (build/installer.nsh) выдаёт эти права; здесь — та же правка для уже
 *    установленных копий: один раз на версию, до запуска служебных процессов.
 *    Это не ослабляет защиту: песочница остаётся включённой, ей лишь разрешено читать файлы программы.
 * 2. Диагностика: проверка ключевых серверов через оба транспорта, прокси, права папки, сбои
 *    сетевого процесса и хвост журнала сетевых ошибок — чтобы причину было видно сразу.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile, execFileSync } = require('child_process');
const P = require('./paths.cjs');
const U = require('./util.cjs');

const isWin = process.platform === 'win32';
const SID_ALL_PACKAGES = 'S-1-15-2-1';
const SID_RESTRICTED_PACKAGES = 'S-1-15-2-2';

function installDir() {
  return path.dirname(process.execPath);
}

function isPortable() {
  return !!process.env.PORTABLE_EXECUTABLE_DIR;
}

function isPackaged() {
  try {
    return !!require('electron').app.isPackaged;
  } catch {
    return false;
  }
}

/** Выдать песочнице Chromium право чтения папки программы (только Windows, установленная копия) */
function repairInstallAcl(version, { force = false } = {}) {
  if (!isWin || !isPackaged() || isPortable()) return { skipped: true };
  const dir = installDir();
  // Program Files уже даёт песочнице нужные права, а без администратора icacls там всё равно не сработает
  const pf = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.ProgramW6432].filter(Boolean).map((d) => d.toLowerCase().replace(/\\+$/, '') + '\\');
  if (pf.some((d) => dir.toLowerCase().startsWith(d))) return { skipped: true, programFiles: true };
  const marker = path.join(P.root(), 'logs', 'install-acl.json');
  const key = `${version}|${dir}`;
  try {
    const m = JSON.parse(fs.readFileSync(marker, 'utf8'));
    // успешная правка запоминается до следующей версии/папки; неудачная повторяется при каждом запуске
    if (!force && m.key === key && m.ok) return { skipped: true, cached: true };
  } catch {
    /* ещё не делали */
  }
  let ok = false;
  let error = '';
  try {
    execFileSync('icacls', [dir, '/grant', `*${SID_ALL_PACKAGES}:(OI)(CI)(RX)`, `*${SID_RESTRICTED_PACKAGES}:(OI)(CI)(RX)`, '/C', '/Q'], { windowsHide: true, timeout: 15000, stdio: 'pipe' });
    ok = true;
  } catch (e) {
    // Program Files без прав администратора — там эти права уже есть по умолчанию
    error = String((e.stderr && e.stderr.toString()) || e.message || e).trim().slice(0, 300);
  }
  try {
    fs.mkdirSync(path.dirname(marker), { recursive: true });
    fs.writeFileSync(marker, JSON.stringify({ key, ok, error, at: new Date().toISOString() }, null, 2));
  } catch {
    /* не критично */
  }
  return { ok, error };
}

/** Прочитать SDDL папки и проверить права для песочницы */
function checkInstallAcl() {
  return new Promise((resolve) => {
    if (!isWin) return resolve({ checked: false });
    const dir = installDir();
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', '(Get-Acl -LiteralPath $env:NEO_ACL_DIR).Sddl'],
      { windowsHide: true, timeout: 20000, env: { ...process.env, NEO_ACL_DIR: dir } },
      (e, stdout) => {
        const sddl = String(stdout || '').trim();
        if (e || !sddl) return resolve({ checked: false, dir, error: e ? String(e.message || e).slice(0, 200) : 'empty' });
        const allow = (sid) => new RegExp(`\\(A;[^)]*;;;${sid}\\)`, 'i').test(sddl);
        const ac = allow('AC') || allow(SID_ALL_PACKAGES);
        const rac = allow(SID_RESTRICTED_PACKAGES);
        const stray = (sddl.match(/S-1-15-3-[0-9-]+/g) || []).length;
        resolve({ checked: true, dir, ac, rac, stray, ok: ac && rac });
      }
    );
  });
}

/** Повышенные права (запуск от имени администратора) */
function isElevated() {
  return new Promise((resolve) => {
    if (!isWin) return resolve(typeof process.getuid === 'function' ? process.getuid() === 0 : false);
    execFile('whoami', ['/groups'], { windowsHide: true, timeout: 10000 }, (e, out) => resolve(!e && /S-1-16-12288|S-1-16-16384/.test(String(out))));
  });
}

/* сбои служебных процессов (сетевой процесс Chromium и др.) */
const gone = [];
function noteChildGone(details) {
  if (!details) return;
  gone.push({ at: new Date().toISOString(), type: details.type, name: details.name || details.serviceName || '', reason: details.reason, exitCode: details.exitCode });
  if (gone.length > 20) gone.shift();
  if (/network/i.test(`${details.name} ${details.serviceName}`)) {
    U.logNet('network-service', details.reason, new Error(`Network service gone: ${details.reason} (exit ${details.exitCode})`));
    // сетевой процесс Chromium упал — дальше работаем через встроенный fetch
    if (details.reason !== 'clean-exit') U.useNodeTransport(`network service ${details.reason} (exit ${details.exitCode})`);
  }
}

/**
 * Быстрая проверка при запуске: основной транспорт — встроенный fetch (быстрый).
 * Если он не достаёт до серверов, а Chromium достаёт (например, интернет только через
 * системный прокси), сразу переключаемся на Chromium, чтобы запросы не ждали таймаутов.
 */
async function checkTransport() {
  if (!U.chromiumNet()) return;
  const url = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
  const quick = async (kind) => {
    try {
      const res = await U.rawFetch(url, { method: 'HEAD', signal: AbortSignal.timeout(10000), headers: { 'User-Agent': U.UA } }, kind);
      res.body?.cancel().catch(() => {});
      return { ok: true };
    } catch (e) {
      return { ok: false, e };
    }
  };
  const [c, n] = await Promise.all([quick('chromium'), quick('node')]);
  if (!n.ok && c.ok) U.setTransport('chromium', 'startup check: node ' + (U.isTimeout(n.e) ? 'timeout' : U.networkErrorDetails(n.e)));
  else if (n.ok) U.setTransport('node', 'startup check: chromium ' + (c.ok ? 'ok' : U.isTimeout(c.e) ? 'timeout' : U.networkErrorDetails(c.e)));
}

const TARGETS = [
  ['Modrinth API', 'https://api.modrinth.com/v2/tag/loader'],
  ['Modrinth CDN', 'https://cdn.modrinth.com/data/AANobbMI/icon.png'],
  ['Minecraft Services', 'https://api.minecraftservices.com/publickeys'],
  ['Minecraft textures', 'https://textures.minecraft.net/texture/1a4af718455d4aab528e7a61f86fa25e6a369d1768dcb13f7df319a713eb810b'],
  ['Mojang session', 'https://sessionserver.mojang.com/session/minecraft/profile/069a79f444e94726a5befca90e38aaf5'],
  ['Mojang meta', 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json'],
  ['Microsoft login', 'https://login.live.com/'],
];

async function probe(url, useFallback) {
  const t0 = Date.now();
  try {
    const res = await U.rawFetch(url, { signal: AbortSignal.timeout(12000), headers: { 'User-Agent': U.UA } }, useFallback ? 'node' : 'chromium');
    res.body?.cancel().catch(() => {});
    return { ok: res.status < 500, status: res.status, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, ms: Date.now() - t0, error: U.isTimeout(e) ? 'timeout 12 s' : U.networkErrorDetails(e) };
  }
}

function tailLog(lines = 25) {
  try {
    const t = fs.readFileSync(path.join(P.root(), 'logs', 'network.log'), 'utf8').trim().split('\n');
    return t.slice(-lines);
  } catch {
    return [];
  }
}

async function diagnose(appVersion) {
  const { session, app } = require('electron');
  const chromiumAvailable = !!U.chromiumNet();
  let acl = await checkInstallAcl();
  let aclFixed = false;
  if (acl.checked && !acl.ok && isPackaged() && !isPortable()) {
    // пробуем исправить сразу; сетевой процесс подхватит права после перезапуска лаунчера
    if (repairInstallAcl(appVersion, { force: true }).ok) {
      acl = await checkInstallAcl();
      aclFixed = acl.ok;
    }
  }
  const [elevated, results, proxy] = await Promise.all([
    isElevated(),
    Promise.all(TARGETS.map(async ([name, url]) => ({ name, host: U.hostOf(url), chromium: chromiumAvailable ? await probe(url, false) : { ok: false, error: 'unavailable' }, node: await probe(url, true) }))),
    session && session.defaultSession ? session.defaultSession.resolveProxy('https://api.modrinth.com/').catch((e) => 'error: ' + e.message) : Promise.resolve('n/a'),
  ]);
  let aclMarker = null;
  try {
    aclMarker = JSON.parse(fs.readFileSync(path.join(P.root(), 'logs', 'install-acl.json'), 'utf8'));
  } catch {
    /* нет */
  }

  const hints = [];
  const chromiumFails = results.filter((r) => !r.chromium.ok);
  const nodeFails = results.filter((r) => !r.node.ok);
  const bothFail = results.filter((r) => !r.chromium.ok && !r.node.ok);
  const netGone = gone.filter((g) => /network/i.test(g.name));
  if (aclFixed) hints.push(U.msg('net.diag.aclFixed'));
  else if (acl.checked && !acl.ok && isPackaged() && !isPortable()) hints.push(U.msg('net.diag.aclBad', { dir: acl.dir }));
  if (netGone.length) hints.push(U.msg('net.diag.netCrash', { count: netGone.length }));
  if (bothFail.length === results.length) {
    hints.push(U.msg('net.diag.allFail', { exe: process.execPath }));
    const h = U.netHint(new Error(results[0].chromium.error || results[0].node.error || ''));
    if (h) hints.push(h);
  } else if (chromiumFails.length === results.length) {
    hints.push(U.msg('net.diag.chromiumFail'));
  } else if (bothFail.length) {
    hints.push(U.msg('net.diag.someFail', { hosts: bothFail.map((r) => r.host).join(', ') }));
  }
  if (!hints.length) hints.push(U.msg('net.diag.allOk'));

  const fmt = (r) => (r.ok ? `OK ${r.status} ${r.ms}ms` : `FAIL ${r.status ? 'HTTP ' + r.status + ' ' : ''}${r.error || ''} (${r.ms}ms)`);
  const report = [
    `Neo Launcher ${appVersion} · Electron ${process.versions.electron} · Chromium ${process.versions.chrome} · Node ${process.versions.node}`,
    `OS: ${os.type()} ${os.release()} ${process.arch} · locale ${app ? app.getLocale() : '?'}`,
    `exe: ${process.execPath}`,
    `packaged: ${isPackaged()} · portable: ${isPortable()} · elevated: ${elevated}`,
    `data: ${P.root()}`,
    `install ACL: ${acl.checked ? `AC=${acl.ac} RAC=${acl.rac} strayPackageSIDs=${acl.stray}${aclFixed ? ' (fixed now, restart required)' : ''}` : 'not checked' + (acl.error ? ' (' + acl.error + ')' : '')}`,
    `install ACL repair: ${aclMarker ? `${aclMarker.ok ? 'ok' : 'failed'} ${aclMarker.at}${aclMarker.error ? ' ' + aclMarker.error : ''}` : 'not needed / not run'}`,
    `transport: ${(() => { const t = U.transportState(); return !t.chromium ? 'node (no chromium)' : `${t.prefer} (${t.reason}${t.since ? ', since ' + t.since : ''})`; })()}`,
    `network sandbox: ${process.platform === 'win32' ? 'disabled by launcher' : 'n/a'}`,
    `proxy (Chromium): ${proxy}`,
    `env proxy: ${['HTTPS_PROXY', 'HTTP_PROXY', 'ALL_PROXY', 'NO_PROXY'].filter((k) => process.env[k] || process.env[k.toLowerCase()]).map((k) => `${k}=${process.env[k] || process.env[k.toLowerCase()]}`).join(' ') || '-'}`,
    `child processes gone: ${gone.length ? gone.map((g) => `${g.at} ${g.type}/${g.name} ${g.reason} ${g.exitCode}`).join('; ') : '-'}`,
    '',
    ...results.map((r) => `${r.name.padEnd(19)} chromium: ${fmt(r.chromium)} | node: ${fmt(r.node)}`),
    '',
    'network.log (tail):',
    ...(tailLog().length ? tailLog() : ['-']),
  ].join('\n');

  return {
    ok: chromiumFails.length === 0 || nodeFails.length === 0,
    hints,
    results: results.map((r) => ({ name: r.name, host: r.host, chromium: r.chromium.ok, node: r.node.ok })),
    report,
  };
}

module.exports = { repairInstallAcl, checkInstallAcl, noteChildGone, checkTransport, diagnose, installDir };
