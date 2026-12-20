'use strict';
/*
 * Обновление лаунчера из релизов GitHub.
 *
 * check()   — список релизов новее текущей версии (с описанием изменений) и файл для этой копии;
 * install() — скачивает файл и ставит обновление тем способом, которым установлена копия:
 *   win-setup  установщик NSIS в тихом режиме (/S --updated --force-run), лаунчер запустится сам;
 *   win-zip    portable-ZIP: после выхода лаунчера скрипт PowerShell распаковывает архив поверх папки (data не трогается);
 *   appimage   новый AppImage заменяет старый файл, перезапуск;
 *   linux-tar  portable tar.gz: скрипт распаковывает архив поверх папки после выхода;
 *   deb        pkexec apt-get install ./файл.deb (окно пароля), перезапуск;
 *   mac-dmg    после выхода скрипт монтирует dmg и заменяет Neo Launcher.app.
 * Копии, которые обновить нельзя (запуск из исходников, одиночный portable-EXE), получают ссылку на релиз.
 *
 * Для проверки (только при запуске из исходников): NEO_UPDATE_FROM=1.4.0 — притвориться старой версией;
 * NEO_UPDATE_KIND=appimage — способ установки; NEO_UPDATE_COMMIT=<sha> — притвориться сборкой из этого коммита.
 *
 * Тег версии можно отправить заново (тот же номер, новый код). Своя сборка знает свой коммит
 * (electron/build-info.json). Если тег на GitHub указывает на другой коммит, а файл для этой копии
 * выложен уже после этого коммита (то есть собран из него), — это обновление. Лишних файлов в релизе нет.
 */
const { app, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn, execFile } = require('child_process');
const U = require('./util.cjs');

const REPO = 'GlebKorol2013/neo-launcher';
const API = `https://api.github.com/repos/${REPO}`;
const PAGE = `https://github.com/${REPO}/releases`;
const HOSTS = ['github.com', 'githubusercontent.com'];
// переменные для проверки работают только при запуске из исходников, установленная копия их не видит
const testEnv = (name) => (app.isPackaged ? '' : process.env[name] || '');

let last = null; // результат последней проверки

/** Версия из тега: 2.1.0, 2.1.0-beta.1 (бета — «предварительная» версия, pre-release) */
const parseVer = (tag) => {
  const m = /(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/.exec(tag || '');
  return m ? `${+m[1]}.${+m[2]}.${+m[3]}${m[4] ? '-' + m[4] : ''}` : null;
};
const isPre = (v) => String(v || '').includes('-');

/** Сравнение по semver: 2.1.0-beta.1 < 2.1.0-beta.2 < 2.1.0 < 2.1.1 */
function cmpSem(a, b) {
  const [ca, pa = ''] = String(a).split(/-(.*)/s);
  const [cb, pb = ''] = String(b).split(/-(.*)/s);
  const c = U.cmpVer(ca, cb);
  if (c) return c;
  if (!pa || !pb) return pa ? -1 : pb ? 1 : 0; // релиз новее любой беты того же номера
  const xa = pa.split('.');
  const xb = pb.split('.');
  for (let i = 0; i < Math.max(xa.length, xb.length); i++) {
    if (xa[i] === undefined) return -1;
    if (xb[i] === undefined) return 1;
    const na = /^\d+$/.test(xa[i]);
    const nb = /^\d+$/.test(xb[i]);
    if (na && nb && +xa[i] !== +xb[i]) return +xa[i] - +xb[i];
    if (na !== nb) return na ? -1 : 1;
    if (!na && xa[i] !== xb[i]) return xa[i] < xb[i] ? -1 : 1;
  }
  return 0;
}

/** Папка Neo Launcher.app (macOS) */
function macBundle() {
  const m = /^(.+?\.app)\//.exec(process.execPath);
  return m ? m[1] : null;
}

/** Как установлена эта копия */
function installKind(portable) {
  if (testEnv('NEO_UPDATE_KIND')) return testEnv('NEO_UPDATE_KIND');
  if (!app.isPackaged) return 'manual';
  if (process.platform === 'win32') {
    if (process.env.PORTABLE_EXECUTABLE_DIR) return 'manual'; // одиночный portable-EXE
    return portable ? 'win-zip' : 'win-setup';
  }
  if (process.platform === 'linux') {
    if (process.env.APPIMAGE) return 'appimage';
    if (portable) return 'linux-tar';
    if (process.execPath.startsWith('/opt/')) return 'deb';
    return 'manual';
  }
  if (process.platform === 'darwin') return macBundle() ? 'mac-dmg' : 'manual';
  return 'manual';
}

/** Имя файла релиза для способа установки (шаблоны artifactName из electron-builder.yml) */
function assetPattern(kind) {
  const a = process.arch;
  switch (kind) {
    case 'win-setup': return { re: /Setup.*\.exe$/i, name: (v) => `Neo.Launcher.Setup.${v}.exe` };
    case 'win-zip': return { re: /-win-x64-portable\.zip$/i, name: (v) => `Neo-Launcher-${v}-win-x64-portable.zip` };
    case 'appimage': { const x = a === 'arm64' ? 'arm64' : 'x86_64'; return { re: new RegExp(`-linux-${x}\\.AppImage$`, 'i'), name: (v) => `Neo-Launcher-${v}-linux-${x}.AppImage` }; }
    case 'linux-tar': return { re: /-linux-x64-portable\.tar\.gz$/i, name: (v) => `Neo-Launcher-${v}-linux-x64-portable.tar.gz` };
    case 'deb': { const x = a === 'arm64' ? 'arm64' : 'amd64'; return { re: new RegExp(`-linux-${x}\\.deb$`, 'i'), name: (v) => `Neo-Launcher-${v}-linux-${x}.deb` }; }
    case 'mac-dmg': { const x = a === 'arm64' ? 'arm64' : 'x64'; return { re: new RegExp(`-mac-${x}\\.dmg$`, 'i'), name: (v) => `Neo-Launcher-${v}-mac-${x}.dmg` }; }
    default: return null;
  }
}

/** Раздел «## X.Y.Z» из CHANGELOG.md */
function changelogSection(md, version) {
  const lines = String(md || '').split(/\r?\n/);
  const out = [];
  let on = false;
  for (const l of lines) {
    const h = /^##\s+v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/.exec(l);
    if (h) {
      if (on) break;
      on = h[1] === version;
      continue;
    }
    if (on) out.push(l);
  }
  return out.join('\n').trim();
}

/** Релизы с GitHub: через API, а если лимит API исчерпан — по перенаправлению /releases/latest */
async function fetchReleases() {
  try {
    const list = await U.fetchJson(`${API}/releases?per_page=30`, { headers: { Accept: 'application/vnd.github+json' }, timeout: 20000 });
    return list
      .filter((r) => !r.draft)
      .map((r) => ({
        version: parseVer(r.tag_name),
        pre: !!r.prerelease || isPre(parseVer(r.tag_name)),
        tag: r.tag_name,
        date: r.published_at || '',
        notes: String(r.body || '').trim(),
        url: r.html_url,
        assets: (r.assets || []).map((x) => ({ name: x.name, size: x.size || 0, updated: x.updated_at || '', url: x.browser_download_url, sha256: /^sha256:([0-9a-f]{64})$/i.exec(x.digest || '')?.[1] || '' })),
      }))
      .filter((r) => r.version);
  } catch (e) {
    const res = await U.fetchRetry(`${PAGE}/latest`, { timeout: 20000 }, 2);
    res.body?.cancel().catch(() => {});
    const tag = decodeURIComponent((/\/releases\/tag\/([^/?#]+)/.exec(res.url) || [])[1] || '');
    const version = parseVer(tag);
    if (!version) throw e;
    return [{ version, pre: isPre(version), tag, date: '', notes: '', url: `${PAGE}/tag/${encodeURIComponent(tag)}`, assets: null }];
  }
}

function pickAsset(rel, kind) {
  const pat = assetPattern(kind);
  if (!pat || !rel) return null;
  if (rel.assets) return rel.assets.find((x) => pat.re.test(x.name)) || null;
  const name = pat.name(rel.version);
  return { name, size: 0, url: `${PAGE}/download/${encodeURIComponent(rel.tag)}/${name}`, sha256: '' };
}

/**
 * Релиз с тем же номером версии, но собранный из другого коммита (тег отправлен заново).
 * Пока GitHub собирает новый код, в релизе лежат старые файлы — их не предлагаем:
 * файл для этой копии должен быть выложен позже коммита, на который указывает тег.
 */
async function rebuiltRelease(all, version, commit, kind) {
  if (!commit) return null; // локальная сборка: свой коммит неизвестен
  const rel = all.find((r) => r.version === version);
  const asset = pickAsset(rel, kind);
  if (!rel || !rel.assets || !asset || !asset.updated) return null;
  try {
    const c = await U.fetchJson(`${API}/commits/${encodeURIComponent(rel.tag)}`, { headers: { Accept: 'application/vnd.github+json' }, timeout: 15000 });
    const sha = String((c && c.sha) || '').toLowerCase();
    const when = Date.parse((c && c.commit && c.commit.committer && c.commit.committer.date) || '');
    if (!/^[0-9a-f]{40}$/.test(sha) || sha === commit.toLowerCase() || !when) return null;
    if (Date.parse(asset.updated) > when) return { rel, commit: sha };
  } catch {
    /* нет сети или лимит API — считаем, что пересборки нет */
  }
  return null;
}

/**
 * Проверка обновлений. current — версия этой копии, commit — коммит её сборки.
 * beta — настройка «Бета-тестирование»: true — предлагать и бета-версии (самую новую из всех),
 * false — только стабильные; null/undefined — как у самой копии (бета получает беты, обычная — релизы).
 */
async function check({ current, commit, portable, beta }) {
  const from = testEnv('NEO_UPDATE_FROM') || current;
  const self = testEnv('NEO_UPDATE_COMMIT') || commit || '';
  const kind = installKind(portable);
  const wantBeta = typeof beta === 'boolean' ? beta : isPre(from);
  const all = (await fetchReleases()).filter((r) => !r.pre || wantBeta).sort((a, b) => cmpSem(b.version, a.version));
  let newer = all.filter((r) => cmpSem(r.version, from) > 0);
  let rebuild = '';
  if (!newer.length) {
    const same = kind === 'manual' ? null : await rebuiltRelease(all, from, self, kind);
    if (same) {
      newer = [same.rel];
      rebuild = same.commit;
    }
  }
  const latest = newer[0] || null;
  // у свежего релиза описание могут ещё не написать — берём раздел из CHANGELOG.md этого тега
  if (latest && !latest.notes) {
    try {
      latest.notes = changelogSection(await U.fetchText(`https://raw.githubusercontent.com/${REPO}/${encodeURIComponent(latest.tag)}/CHANGELOG.md`, { timeout: 15000 }), latest.version);
    } catch {
      /* без описания */
    }
  }
  const asset = pickAsset(latest, kind);
  last = {
    current: from,
    latest: latest ? latest.version : all[0] ? all[0].version : from,
    available: !!latest,
    // тот же номер версии, новая сборка: коммиты этой копии и релиза
    rebuild: !!rebuild,
    currentCommit: self,
    latestCommit: rebuild,
    kind,
    auto: !!(latest && asset && kind !== 'manual'),
    asset: asset ? { name: asset.name, size: asset.size } : null,
    page: latest ? latest.url : PAGE,
    beta: wantBeta,
    latestPre: !!(latest && latest.pre),
    releases: newer.slice(0, 10).map((r) => ({ version: r.version, date: r.date, notes: r.notes, url: r.url })),
    _asset: asset,
  };
  const { _asset, ...pub } = last;
  return pub;
}

/** Описание изменений версий (from, to] — для окна «Что нового» после обновления; same — только версия to */
async function notes({ from, to, same }) {
  const all = (await fetchReleases()).filter((r) => !r.pre || isPre(to));
  return all
    .filter((r) => (same ? r.version === to : cmpSem(r.version, from) > 0 && cmpSem(r.version, to) <= 0))
    .sort((a, b) => cmpSem(b.version, a.version))
    .slice(0, 10)
    .map((r) => ({ version: r.version, date: r.date, notes: r.notes, url: r.url }));
}

const sha256File = (p) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(p).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });

const run = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    execFile(cmd, args, { windowsHide: true, maxBuffer: 4 * 1024 * 1024, ...opts }, (error, stdout, stderr) =>
      resolve({ code: error ? (typeof error.code === 'number' ? error.code : -1) : 0, out: String(stdout || '') + String(stderr || ''), error })
    );
  });

async function writable(dir) {
  try {
    await fs.promises.access(dir, fs.constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** Отдельный процесс, который переживёт выход лаунчера */
function detached(cmd, args) {
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
}

function quitSoon() {
  setTimeout(() => app.exit(0), 400);
}

/** Скачивание и установка. onProgress({ stage: 'download' | 'install', percent }) */
async function install(onProgress) {
  if (!last || !last.available) throw U.err('upd.nothing');
  if (!last.auto) {
    await shell.openExternal(last.page);
    return { action: 'opened' };
  }
  const asset = last._asset;
  const kind = last.kind;
  const dir = path.join(app.getPath('temp'), 'neo-launcher-update');
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, asset.name);

  let lastPct = -1;
  await U.download(asset.url, file, {
    force: true,
    size: asset.size || undefined,
    allowedHosts: HOSTS,
    attempts: 3,
    onProgress: (done, total) => {
      const pct = total ? Math.floor((done / total) * 100) : 0;
      if (pct !== lastPct) {
        lastPct = pct;
        onProgress({ stage: 'download', percent: pct });
      }
    },
  });
  if (asset.sha256 && (await sha256File(file)) !== asset.sha256.toLowerCase()) {
    await fs.promises.rm(file, { force: true });
    throw U.err('err.sha1Mismatch');
  }
  onProgress({ stage: 'install', percent: 100 });
  const pid = String(process.pid);
  const exe = process.execPath;

  if (kind === 'win-setup') {
    // Start-Process показывает окно UAC; если пользователь отказался — остаёмся в лаунчере
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const r = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `try { Start-Process -FilePath ${q(file)} -ArgumentList '/S','--updated','--force-run' -ErrorAction Stop; exit 0 } catch { exit 1 }`]);
    if (r.code !== 0) throw U.err('upd.cancelled');
    quitSoon();
    return { action: 'restart' };
  }

  if (kind === 'win-zip') {
    const appDir = path.dirname(exe);
    if (!(await writable(appDir))) throw U.err('upd.noWrite', { dir: appDir });
    const ps1 = path.join(dir, 'update.ps1');
    const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
    const script = [
      `$ErrorActionPreference = 'Continue'`,
      `Wait-Process -Id ${pid} -Timeout 60 -ErrorAction SilentlyContinue`,
      `Start-Sleep -Milliseconds 700`,
      `$x = ${q(path.join(dir, 'x'))}`,
      `New-Item -ItemType Directory -Force -Path $x | Out-Null`,
      `tar.exe -xf ${q(file)} -C $x`,
      `if ($LASTEXITCODE -ne 0) { Expand-Archive -LiteralPath ${q(file)} -DestinationPath $x -Force }`,
      `$src = Join-Path $x 'Neo-Launcher'`,
      `if (-not (Test-Path -LiteralPath $src)) { $src = $x }`,
      `robocopy $src ${q(appDir)} /E /IS /XD data /R:20 /W:1 /NFL /NDL /NJH /NJS /NP | Out-Null`,
      `Start-Process -FilePath ${q(exe)}`,
      `Start-Sleep -Seconds 2`,
      `Remove-Item -LiteralPath ${q(dir)} -Recurse -Force -ErrorAction SilentlyContinue`,
    ].join('\r\n');
    await fs.promises.writeFile(ps1, '\ufeff' + script, 'utf8'); // BOM: PowerShell 5 читает кириллицу в путях
    detached('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden', '-File', ps1]);
    quitSoon();
    return { action: 'restart' };
  }

  if (kind === 'appimage') {
    const target = process.env.APPIMAGE;
    if (!target) throw U.err('upd.nothing');
    if (!(await writable(path.dirname(target)))) throw U.err('upd.noWrite', { dir: path.dirname(target) });
    const tmp = target + '.update';
    await fs.promises.copyFile(file, tmp);
    await fs.promises.chmod(tmp, 0o755);
    await fs.promises.rename(tmp, target); // запущенный файл остаётся в памяти, на диске уже новый
    await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
    app.relaunch({ execPath: target, args: [] });
    quitSoon();
    return { action: 'restart' };
  }

  if (kind === 'linux-tar' || kind === 'mac-dmg') {
    const sh = path.join(dir, 'update.sh');
    let script;
    let args;
    if (kind === 'linux-tar') {
      const appDir = path.dirname(exe);
      if (!(await writable(appDir))) throw U.err('upd.noWrite', { dir: appDir });
      // $1 pid, $2 архив, $3 папка программы, $4 программа, $5 временная папка
      script = `#!/bin/sh
while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
mkdir -p "$5/x" && tar -xzf "$2" -C "$5/x" || exit 1
SRC="$5/x/Neo-Launcher"; [ -d "$SRC" ] || SRC="$5/x"
cp -a "$SRC/." "$3/"
rm -rf "$5"
nohup "$4" >/dev/null 2>&1 &
`;
      args = [pid, file, appDir, exe, dir];
    } else {
      const bundle = macBundle();
      if (!bundle || !(await writable(path.dirname(bundle)))) {
        // нет прав на папку программ — открываем образ, пользователь перетащит сам
        await shell.openPath(file);
        return { action: 'dmg' };
      }
      // $1 pid, $2 dmg, $3 Neo Launcher.app, $5 временная папка
      script = `#!/bin/sh
while kill -0 "$1" 2>/dev/null; do sleep 0.3; done
MNT="$5/mnt"; mkdir -p "$MNT"
if ! hdiutil attach -nobrowse -readonly -noautoopen -mountpoint "$MNT" "$2"; then open "$2"; exit 1; fi
SRC=$(ls -d "$MNT"/*.app | head -n 1)
rm -rf "$3.old"
if mv "$3" "$3.old" && ditto "$SRC" "$3"; then rm -rf "$3.old"; else rm -rf "$3"; mv "$3.old" "$3"; fi
hdiutil detach "$MNT" -quiet || hdiutil detach "$MNT" -force -quiet
xattr -cr "$3" 2>/dev/null
open "$3"
rm -rf "$5"
`;
      args = [pid, file, bundle, exe, dir];
    }
    await fs.promises.writeFile(sh, script, { mode: 0o755 });
    detached('/bin/sh', [sh, ...args]);
    quitSoon();
    return { action: 'restart' };
  }

  if (kind === 'deb') {
    // pkexec показывает системное окно пароля; без него (WSL, сервер) — даём команду для терминала
    const manual = () => {
      shell.showItemInFolder(file);
      return U.err('upd.debManual', { cmd: `sudo apt install "${file}"` });
    };
    const aptGet = fs.existsSync('/usr/bin/apt-get');
    const r = await run('pkexec', aptGet ? ['/usr/bin/apt-get', 'install', '-y', '--allow-downgrades', file] : ['/usr/bin/dpkg', '-i', file], { timeout: 15 * 60 * 1000 });
    if (r.code !== 0) throw manual();
    app.relaunch();
    quitSoon();
    return { action: 'restart' };
  }

  throw U.err('upd.nothing');
}

module.exports = { check, install, notes, installKind, changelogSection, cmpSem, parseVer };
