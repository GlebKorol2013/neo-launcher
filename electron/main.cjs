'use strict';
const { app, BrowserWindow, ipcMain, shell, dialog, Menu, Tray, nativeImage, protocol, net, screen, Notification } = require('electron');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const path = require('path');
const fs = require('fs');

const P = require('./core/paths.cjs');
const U = require('./core/util.cjs');
const catalog = require('./core/catalog.cjs');
const V = require('./core/vanilla.cjs');
const Loaders = require('./core/loaders.cjs');
const Java = require('./core/java.cjs');
const Game = require('./core/game.cjs');
const Auth = require('./core/auth.cjs');
const store = require('./core/store.cjs');
const skins = require('./core/skins.cjs');
const mods = require('./core/mods.cjs');
const content = require('./core/content.cjs');
const MT = require('./core/i18n-main.cjs');
const NetDiag = require('./core/netdiag.cjs');
const Updater = require('./core/updater.cjs');
const CF = require('./core/curseforge.cjs');
const Meta = require('./core/instmeta.cjs');
const InstCreate = require('./core/instcreate.cjs');
const Importer = require('./core/importer.cjs');
const Assistant = require('./core/assistant.cjs');
const News = require('./core/news.cjs');
const Feed = require('./core/feed.cjs');
const CrashFix = require('./core/crashfix.cjs');
const Share = require('./core/packshare.cjs');

// Версия и отпечаток — только из файлов самой запущенной программы (app.asar), никакие другие
// папки на компьютере (распакованный проект, новый Setup) на них не влияют.
// Номер версии меняют только в package.json; commit записывает сборка в GitHub Actions.
const APP_VERSION = app.getVersion();
const BUILD = (() => {
  try {
    const b = require('./build-info.json');
    if (b && b.version === APP_VERSION) return { commit: String(b.commit || ''), date: String(b.date || '') };
  } catch {
    /* локальный запуск без сборки */
  }
  return { commit: '', date: '' };
})();
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const isMac = process.platform === 'darwin';

/*
 * Portable-режим: рядом с программой лежит portable.txt (он есть только в portable-архиве) —
 * все данные (версии, Java, аккаунты, скины, миры и профиль Chromium) хранятся в папке data рядом с ней.
 * Папку лаунчера можно переносить куда угодно, в том числе на флешку.
 */
function portableRoot() {
  if (!app.isPackaged || isMac) return null;
  const base = process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(process.execPath);
  if (!fs.existsSync(path.join(base, 'portable.txt'))) return null;
  const dir = path.join(base, 'data');
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.accessSync(dir, fs.constants.W_OK);
    return dir;
  } catch {
    return null; // папка только для чтения — работаем как обычная установка
  }
}
function isInstalledWin() {
  try {
    return fs.readdirSync(path.dirname(process.execPath)).some((f) => /^Uninstall .+\.exe$/i.test(f));
  } catch {
    return true; // не смогли прочитать папку — ведём себя как раньше
  }
}
const PORTABLE = process.env.NEO_HOME ? null : portableRoot();
if (PORTABLE) app.setPath('userData', path.join(PORTABLE, 'electron'));
// Запуск из исходников (START.bat / npm run app) — отдельный профиль Chromium и своя блокировка
// одного экземпляра: проект с другой версией не перехватывает окно установленного лаунчера.
else if (!app.isPackaged) app.setPath('userData', path.join(app.getPath('appData'), 'Neo Launcher (source)'));
// Windows: собранная, но не установленная копия (release\win-unpacked, одиночный portable-EXE) — тоже отдельно.
// Установленную копию узнаём по деинсталлятору NSIS рядом с программой.
else if (process.platform === 'win32' && !process.env.NEO_HOME && !isInstalledWin())
  app.setPath('userData', path.join(app.getPath('appData'), 'Neo Launcher (copy)'));

// Готовая сборка не запускается с отладочным портом: через него любая программа на ПК
// могла бы управлять окном лаунчера (читать токены, ключи, запускать код)
if (app.isPackaged && ['remote-debugging-port', 'remote-debugging-pipe', 'inspect', 'inspect-brk'].some((s) => app.commandLine.hasSwitch(s))) {
  app.exit(1);
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

/* Защита всех окон: без <webview>, без новых окон, без переходов на чужие страницы, без лишних разрешений */
const ALLOWED_PERMISSIONS = new Set(['clipboard-sanitized-write', 'fullscreen', 'media']);
app.on('web-contents-created', (_e, wc) => {
  wc.on('will-attach-webview', (ev) => ev.preventDefault());
  wc.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  wc.session.setPermissionRequestHandler((_wc, permission, cb) => cb(ALLOWED_PERMISSIONS.has(permission)));
  wc.session.setPermissionCheckHandler((_wc, permission) => ALLOWED_PERMISSIONS.has(permission));
});

P.init(process.env.NEO_HOME || PORTABLE || path.join(app.getPath('appData'), '.neolauncher'));

// Установленная копия Windows: песочнице Chromium нужно право чтения папки программы,
// иначе сетевой процесс не работает (см. core/netdiag.cjs). Выполняется до запуска служебных процессов.
if (gotLock) NetDiag.repairInstallAcl(APP_VERSION);
// Песочница сетевого процесса Chromium (LPAC) в установленной копии ломает сеть, если у папки
// программы нет нужных прав. Отключаем её (так работали версии Electron до 41); посторонние
// сайты лаунчер не открывает, кроме окна входа Microsoft.
if (process.platform === 'win32') {
  const prev = app.commandLine.getSwitchValue('disable-features');
  app.commandLine.appendSwitch('disable-features', [prev, 'NetworkServiceSandbox'].filter(Boolean).join(','));
}
// 3D-превью скинов: если видеокарта Chromium недоступна (WSL, виртуалки, старые драйверы),
// WebGL работает через программный SwiftShader. С Chromium 137+ этот запасной путь включается только флагом.
// Лаунчер показывает лишь свой интерфейс, так что флаг безопасен.
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
// neo-media://banner/<файл> — свои баннеры установок (картинки и видео из папки banners).
// stream: видео можно перематывать и зацикливать.
protocol.registerSchemesAsPrivileged([{ scheme: 'neo-media', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } }]);
app.on('child-process-gone', (_e, details) => NetDiag.noteChildGone(details));

let win = null;
let tray = null;
/** фоновый режим: крестик сворачивает окно в трей, приложение продолжает работать */
let bgMode = true;
/** активные процессы (установки, загрузки, помощник, игра): по ним крестик решает — в трей или настоящий выход */
const busyOps = new Map();
const busyAcquire = (id) => busyOps.set(id, (busyOps.get(id) || 0) + 1);
const busyRelease = (id) => {
  const n = (busyOps.get(id) || 0) - 1;
  if (n > 0) busyOps.set(id, n);
  else busyOps.delete(id);
};
const busyRun = (id, fn) => {
  busyAcquire(id);
  return Promise.resolve()
    .then(fn)
    .finally(() => busyRelease(id));
};
/** настоящий выход (трей → «Выйти», Cmd+Q): окно закрывается по-настоящему */
let quitting = false;
let cachedLocale = 'auto';
let startConf = {}; // настройки на момент запуска: как открыть окно

/* ---------- друзья: «в сети» и во что играю ----------
   Отмечаемся раз в 10 минут, пока лаунчер открыт, и сразу — когда игра запустилась или закрылась.
   При выходе из лаунчера — «не в сети» (друзья видят это сразу, а не через 12 минут).
   Раньше было раз в 3 минуты: это был главный расход бесплатных запросов сервера. */
const presence = { status: null, server: null, timer: null, busy: false, again: false, profile: false, offSent: false };
async function sendPresence() {
  clearTimeout(presence.timer);
  // идёт отправка — отправим ещё раз сразу после неё, чтобы не потерять изменение
  if (presence.busy) return void (presence.again = true);
  presence.busy = true;
  presence.again = false;
  let wait = 10 * 60000;
  try {
    let status = presence.status;
    // адрес сервера / мира e4mc — только если пользователь не выключил «Показывать друзьям, где я играю»
    if (status && presence.server && presence.server.address && (await store.getConfig()).shareServer !== false)
      status = { ...status, join: presence.server.address, ...(presence.server.coop ? { coop: true } : {}) };
    const r = await Feed.call({ op: 'presence', status });
    presence.profile = !r.noProfile;
    // профиля в Ленте ещё нет — спрашиваем редко (окно попросит сразу после создания профиля)
    if (r.noProfile) wait = 30 * 60000;
    emit('friends:counts', { incoming: Number(r.incoming) || 0, online: Number(r.online) || 0, chat: Number(r.chat) || 0 });
  } catch {
    wait = 5 * 60000;
  } finally {
    presence.busy = false;
    if (presence.again) wait = 0;
  }
  presence.timer = setTimeout(sendPresence, wait);
}

const emit = (channel, payload) => {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
};

/* непрочитанные чата — чаще, чем presence (раз в 30 с, когда окно видно), чтобы бейдж «Друзья» был свежим */
setInterval(() => {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  Feed.call({ op: 'friends' })
    .then((r) => {
      if (!r || !Array.isArray(r.friends)) return;
      emit('friends:counts', {
        chat: r.friends.reduce((s, f) => s + (Number(f.unread) || 0), 0),
        ring: r.friends.some((f) => !!f.ring),
      });
    })
    .catch(() => {});
}, 30000).unref?.();

/** Сохранённые размер и место обычного окна, если они всё ещё на одном из экранов */
function savedBounds() {
  const b = startConf.windowBounds;
  if (!b || !(b.width >= 1000) || !(b.height >= 640)) return null;
  const visible = screen.getAllDisplays().some((d) => {
    const a = d.workArea;
    return b.x + 100 > a.x && b.x < a.x + a.width - 100 && b.y >= a.y - 10 && b.y < a.y + a.height - 60;
  });
  return visible ? { x: Math.round(b.x), y: Math.round(b.y), width: Math.round(b.width), height: Math.round(b.height) } : { width: Math.round(b.width), height: Math.round(b.height) };
}

/** Запоминаем размер обычного окна (не развёрнутого и не на весь экран) */
function trackBounds(w) {
  let timer = null;
  const save = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!w || w.isDestroyed() || w.isMaximized() || w.isFullScreen() || w.isMinimized()) return;
      store.setConfig({ windowBounds: w.getNormalBounds() }).catch(() => {});
    }, 600);
  };
  w.on('resize', save);
  w.on('move', save);
}

function createWindow() {
  const mode = startConf.windowStart || 'maximized';
  const bounds = mode === 'normal' ? savedBounds() : null;
  const opts = {
    width: 1220,
    height: 760,
    ...(bounds || {}),
    minWidth: 1000,
    minHeight: 640,
    show: false,
    title: 'Neo Launcher',
    backgroundColor: '#1a1c1e',
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // скрытое окно работает на полную скорость: помощник в фоне не должен тупить таймеры
      backgroundThrottling: false,
    },
  };
  if (fs.existsSync(ICON)) opts.icon = ICON;
  if (isMac) opts.trafficLightPosition = { x: 14, y: 11 };
  else opts.titleBarOverlay = { color: '#161719', symbolColor: '#cbd5e1', height: 36 };
  win = new BrowserWindow(opts);
  if (!isMac) Menu.setApplicationMenu(null);

  const index = path.join(__dirname, '..', 'dist', 'index.html');
  if (fs.existsSync(index)) {
    win.loadFile(index);
  } else {
    const lang = MT.resolve(cachedLocale, app.getLocale());
    win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<html lang="${lang}" dir="${MT.isRtl(lang) ? 'rtl' : 'ltr'}"><body style="background:#1a1c1e;color:#e2e8f0;font-family:sans-serif;padding:40px"><h2>${MT.t(lang, 'notBuiltTitle')}</h2><p>${MT.t(lang, 'notBuiltText')}</p></body></html>`));
  }
  win.once('ready-to-show', () => {
    // по умолчанию окно развёрнуто на весь рабочий стол (не полноэкранный режим)
    if (mode === 'fullscreen') win.setFullScreen(true);
    else if (mode === 'maximized') win.maximize();
    win.show();
    // без оконного менеджера maximize() ничего не делает — тогда просто занимаем рабочую область
    if (mode === 'maximized')
      setTimeout(() => {
        if (win && !win.isDestroyed() && !win.isMaximized() && !win.isFullScreen()) win.setBounds(screen.getDisplayMatching(win.getBounds()).workArea);
      }, 400);
  });
  trackBounds(win);
  // F11 — полноэкранный режим и обратно
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F11' && !input.alt && !input.control && !input.meta) {
      e.preventDefault();
      win.setFullScreen(!win.isFullScreen());
    }
  });
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // окно лаунчера никуда не переходит: только своя страница (ссылки открываются в браузере)
  const own = pathToFileURL(index).toString();
  win.webContents.on('will-navigate', (e, url) => {
    if (url.split('#')[0] !== own) e.preventDefault();
  });
  win.webContents.on('will-redirect', (e, url) => {
    if (url.split('#')[0] !== own) e.preventDefault();
  });
  // окно упало (сбой процесса отрисовки) — пишем в журнал и перезагружаем, а не оставляем пустой экран
  let crashes = 0;
  win.webContents.on('render-process-gone', (_e, d) => {
    U.uiError({ where: 'render-process-gone', message: `${d.reason} (code ${d.exitCode})` });
    if (d.reason === 'clean-exit' || !win || win.isDestroyed() || ++crashes > 3) return;
    setTimeout(() => win && !win.isDestroyed() && win.webContents.reload(), 500);
  });
  win.on('closed', () => {
    win = null;
  });
  // фоновый режим: крестик прячет окно в трей, только пока что-то работает (установки, помощник, игра).
  // Если ничего не происходит — окно закрывается по-настоящему и лаунчер завершается.
  // Без трея прятать нельзя: не останется ни окна, ни способа вернуть/закрыть приложение
  win.on('close', (e) => {
    if (quitting || !bgMode || !tray || busyOps.size === 0) return;
    e.preventDefault();
    win.hide();
  });
}

let trayShow = () => {};
function buildTrayMenu() {
  if (!tray) return;
  const lang = MT.resolve(cachedLocale, app.getLocale());
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: MT.t(lang, 'trayShow'), click: () => trayShow() },
      { label: MT.t(lang, 'trayKill'), click: () => Game.kill() },
      { type: 'separator' },
      { label: MT.t(lang, 'trayQuit'), click: () => app.quit() },
    ])
  );
}

function createTray() {
  try {
    if (!fs.existsSync(ICON)) return;
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 18, height: 18 }));
    tray.setToolTip('Neo Launcher');
    const show = () => {
      if (!win) createWindow();
      else {
        win.show();
        win.focus();
      }
    };
    trayShow = show;
    buildTrayMenu();
    tray.on('click', show);
  } catch {
    tray = null;
  }
}

/* ---------- IPC ---------- */
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e && e.message ? e.message : String(e) };
    }
  });
}

/** Не чаще 10 раз в секунду: прогресс приходит на каждый кусок файла, и интерфейс не успевал перерисовываться */
function throttle(fn, urgent = () => false) {
  let last = 0;
  return (arg) => {
    const now = Date.now();
    if (!urgent(arg) && now - last < 100) return;
    last = now;
    fn(arg);
  };
}

let installChain = Promise.resolve();
const activeInstalls = new Set();

function registerIpc() {
  handle('app:info', async () => ({ portable: !!PORTABLE, packaged: app.isPackaged, version: APP_VERSION, commit: BUILD.commit, buildDate: BUILD.date, platform: process.platform, arch: process.arch, root: P.root(), electron: process.versions.electron, exe: process.execPath }));

  /* ---------- обновление лаунчера из релизов GitHub ---------- */
  handle('update:check', async () => Updater.check({ current: APP_VERSION, commit: BUILD.commit, portable: !!PORTABLE, beta: (await store.getConfig()).betaUpdates }));
  // same — описание только текущей версии (пересборка с тем же номером)
  handle('update:notes', (q) => Updater.notes({ from: String((q && q.from) || APP_VERSION), to: APP_VERSION, same: !!(q && q.same) }));
  handle('update:install', async () => {
    if (await Game.isRunning()) throw U.err('upd.gameRunning');
    return busyRun('update', () => Updater.install((p) => emit('update:progress', p)));
  });

  handle('catalog:all', (force) => catalog.all(!!force, (name, data) => emit('catalog:part', { name, data })));

  handle('installed:list', async () => V.listInstalled(await store.getConfig()));
  /* свои папка игры и баннер установки */
  const checkInstalled = async (id) => {
    if (typeof id !== 'string' || !(await V.listInstalled()).some((v) => v.id === id)) throw U.err('err.ver.badId');
  };
  handle('installed:setGameDir', async ({ id, dir }) => {
    await checkInstalled(id);
    await Meta.setGameDir(id, dir || '');
    return V.listInstalled(await store.getConfig());
  });
  handle('installed:pickGameDir', async (id) => {
    await checkInstalled(id);
    const lang = MT.resolve(cachedLocale, app.getLocale());
    const r = await dialog.showOpenDialog(win, { title: MT.t(lang, 'pickGameDir'), properties: ['openDirectory', 'createDirectory', 'promptToCreate'] });
    if (r.canceled || !r.filePaths[0]) return null;
    await Meta.setGameDir(id, r.filePaths[0]);
    return V.listInstalled(await store.getConfig());
  });
  handle('installed:pickBanner', async (id) => {
    await checkInstalled(id);
    const lang = MT.resolve(cachedLocale, app.getLocale());
    const ext = (l) => l.map((x) => x.slice(1));
    const r = await dialog.showOpenDialog(win, {
      title: MT.t(lang, 'pickBanner'),
      properties: ['openFile'],
      filters: [
        { name: MT.t(lang, 'bannerFiles'), extensions: [...ext(Meta.IMAGE), ...ext(Meta.VIDEO)] },
        { name: MT.t(lang, 'bannerImages'), extensions: ext(Meta.IMAGE) },
        { name: MT.t(lang, 'bannerVideos'), extensions: ext(Meta.VIDEO) },
      ],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    await Meta.setBanner(id, r.filePaths[0]);
    return V.listInstalled(await store.getConfig());
  });
  handle('installed:resetBanner', async (id) => {
    await checkInstalled(id);
    await Meta.setBanner(id, '');
    return V.listInstalled(await store.getConfig());
  });
  /* своя установка: название, версия, загрузчик, иконка (прогресс — в панели загрузок) */
  handle('installed:createCustom', (req) => {
    req = req && typeof req === 'object' ? req : {};
    const key = `custom:${String(req.key || Date.now()).slice(0, 60)}`;
    return queueInstall(key, (progress, conf) => InstCreate.create({ name: req.name, mc: req.mc, loader: req.loader, icon: req.icon, dedupe: !!req.dedupe }, progress, conf));
  });
  handle('installed:setIcon', async ({ id, icon }) => {
    await checkInstalled(id);
    await Meta.setIcon(id, icon || '');
    return V.listInstalled(await store.getConfig());
  });
  handle('installed:setTitle', async ({ id, title }) => {
    await checkInstalled(id);
    await Meta.setTitle(id, title || '');
    return V.listInstalled(await store.getConfig());
  });
  /* библиотека своих иконок */
  handle('icons:list', () => Meta.listIcons());
  handle('icons:add', async () => {
    const lang = MT.resolve(cachedLocale, app.getLocale());
    const r = await dialog.showOpenDialog(win, { title: MT.t(lang, 'pickIcon'), properties: ['openFile'], filters: [{ name: MT.t(lang, 'bannerImages'), extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    return Meta.addIcon(r.filePaths[0]);
  });
  handle('icons:remove', async (name) => {
    await Meta.removeIcon(name);
    return Meta.listIcons();
  });
  handle('installed:remove', async (id) => {
    await checkInstalled(id);
    await V.removeVersion(id);
    return V.listInstalled(await store.getConfig());
  });

  /** Очередь установок: загрузчики и сборки ставятся по одной (установщики Forge не любят параллельный запуск) */
  const queueInstall = (key, worker, extra = () => {}) => {
    if (activeInstalls.has(key)) throw U.err('err.install.already');
    activeInstalls.add(key);
    let last = 0;
    const progress = (f, text) => {
      const now = Date.now();
      if (f < 1 && now - last < 100) return;
      last = now;
      const percent = Math.round(Math.min(1, Math.max(0, f)) * 100);
      emit('install:progress', { key, state: 'running', percent, text: text || '' });
      extra(percent, text || '');
    };
    emit('install:progress', { key, state: 'queued', percent: 0, text: U.msg('p.queued') });
    const run = async () => {
      busyAcquire(key);
      try {
        const conf = await store.getConfig();
        const id = await worker(progress, conf);
        emit('install:progress', { key, state: 'done', percent: 100, text: U.msg('p.installed'), versionId: id });
        return id;
      } catch (e) {
        emit('install:progress', { key, state: 'error', percent: 0, text: e.message });
        throw e;
      } finally {
        activeInstalls.delete(key);
        busyRelease(key);
      }
    };
    const job = installChain.then(run, run);
    installChain = job.catch(() => {});
    return job;
  };

  /* ---------- импорт из других лаунчеров ---------- */
  handle('import:scan', () => Importer.scan());
  handle('import:pickFolder', async () => {
    const lang = MT.resolve(cachedLocale, app.getLocale());
    const r = await dialog.showOpenDialog(win, { title: MT.t(lang, 'pickImportDir'), properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return Importer.scanFolder(r.filePaths[0]);
  });
  handle('import:run', async (req) => {
    req = req && typeof req === 'object' ? req : {};
    const label = String(req.label || 'Import').replace(/[\u0000-\u001f:]/g, ' ').slice(0, 60);
    let key = `custom:${label}`;
    for (let n = 2; activeInstalls.has(key); n++) key = `custom:${label} (${n})`;
    let res = null;
    await queueInstall(key, async (progress, conf) => {
      res = await Importer.importOne(req.key, req.over, req.cats, progress, conf);
      return res.id;
    });
    return res;
  });
  handle('import:skins', (keys) => Importer.importSkins(keys));
  handle('import:worlds:list', (key) => Importer.listWorlds(key));
  handle('import:worlds', async (req) => {
    req = req && typeof req === 'object' ? req : {};
    const target = String(req.target || '');
    await checkInstalled(target);
    let key = `custom:${target}`;
    for (let n = 2; activeInstalls.has(key); n++) key = `custom:${target} (${n})`;
    let res = null;
    await queueInstall(key, async (progress, conf) => {
      res = await Importer.importWorlds(req.key, req.names, await V.gameDirOf(target, conf), progress);
      return target;
    });
    return res;
  });

  handle('install:start', async (req) =>
    queueInstall(String(req.key || Date.now()), async (progress, conf) => {
      const id = await Loaders.install(req, progress, conf);
      // поставили явно — база своей установки снова видна в списке
      if ((await Meta.get(id)).hiddenBase) await Meta.patch(id, { hiddenBase: undefined });
      return id;
    })
  );

  /* ---------- каталог Modrinth ---------- */
  const fromCF = (q) => !!(q && q.source === 'curseforge');
  handle('catalog:search', (q) => (fromCF(q) ? CF.search(q) : content.search(q || {})));
  handle('catalog:categories', (q) => CF.categories(q && q.type));
  handle('catalog:cfAvailable', () => CF.available());
  handle('catalog:gameVersions', () => content.gameVersions());
  handle('catalog:project', (q) => (fromCF(q) ? CF.project : mods.project)({ versionId: q && q.versionId, projectId: q && q.projectId, kind: q && q.type }));
  handle('catalog:install', async (q) => {
    const projectId = q && q.projectId;
    const report = throttle((f) => emit('catalog:progress', { projectId, percent: f }), (f) => f >= 1);
    if (fromCF(q)) return CF.install(q, report);
    if (q.type === 'mod') return mods.install(q, report);
    if (q.type === 'shader') return mods.installShader(q, (p) => report(p.stage === 'done' ? 1 : p.percent || 0));
    if (q.type === 'resourcepack') return content.installResourcepack(q, report);
    throw U.err('err.installer.kind', { kind: String(q.type) });
  });
  handle('catalog:installModpack', async (q) => {
    const projectId = String((q && q.projectId) || '');
    let blocked = [];
    const worker = async (progress, conf) => {
      if (!fromCF(q)) return content.installModpack({ projectId, fileVersionId: q.fileVersionId }, progress, conf);
      const r = await CF.installModpack({ projectId, fileVersionId: q.fileVersionId }, progress, conf);
      blocked = r.blocked;
      return r.id;
    };
    const id = await queueInstall(`modpack:${projectId}`, worker, (percent) => emit('catalog:progress', { projectId, percent: percent / 100 }));
    return { id, blocked };
  });

  handle('game:launch', ({ versionId, accountId, join }) => busyRun('game', () => launchGame({ versionId, accountId, join })));
  const launchGame = async ({ versionId, accountId, join }) => {
    await checkInstalled(versionId);
    const conf = await store.getConfig();
    await store.setConfig({ selectedAccount: accountId, selectedVersion: versionId });
    return Game.launch({ versionId, accountId, join: join || '' }, (ch, payload) => {
      emit(ch, payload);
      // сервер, на котором играем (или домен e4mc): друзья видят кнопку «Присоединиться»
      if (ch === 'game:server') {
        presence.server = payload.address ? { address: payload.address, coop: !!payload.coop } : null;
        if (presence.status) sendPresence();
      }
      if (ch === 'game:log') Assistant.pushLog(payload && payload.line);
      if (ch === 'game:state') {
        Assistant.noteState(payload);
        if (payload.state === 'running') busyAcquire('game');
        if (payload.state === 'idle' || payload.state === 'crashed') busyRelease('game');
        if (payload.state === 'running' || payload.state === 'idle' || payload.state === 'crashed') {
          (async () => {
            if (payload.state === 'running') {
              const v = (await V.listInstalled(conf).catch(() => [])).find((x) => x.id === versionId);
              presence.status = { inst: v ? v.title || (v.pack && v.pack.title) || v.id : String(versionId), mc: v ? v.mc || '' : '', loader: v ? v.loader || '' : '' };
            } else {
              presence.status = null;
              presence.server = null;
            }
            sendPresence();
          })();
        }
        // прячем окно только если есть иконка в трее, чтобы его можно было вернуть
        if (payload.state === 'running' && conf.hideOnLaunch && win && tray) win.hide();
        if ((payload.state === 'idle' || payload.state === 'crashed') && win && !win.isVisible()) {
          win.show();
          win.focus();
        }
      }
    });
  };
  handle('game:kill', () => Game.kill());

  // ИИ-помощник: запрос к нейросети (сервер Neo Launcher или свой ключ) и данные лаунчера для неё
  handle('assistant:status', () => Assistant.status());
  handle('assistant:chat', (req) => busyRun('assistant', () => Assistant.chat(req || {}, (ev) => emit('assistant:live', ev))));
  handle('assistant:abort', (id) => Assistant.abort(id));
  handle('assistant:quota', () => Assistant.quota());
  handle('assistant:logs', (q) => Assistant.logs(q || {}));
  handle('assistant:context', () => Assistant.context({ version: APP_VERSION, portable: !!PORTABLE }));
  handle('game:running', () => Game.isRunning());

  handle('accounts:list', () => store.listAccounts());
  handle('accounts:addOffline', (name) => store.addOffline(name));
  handle('accounts:rename', ({ id, name }) => store.renameOffline(id, name));
  handle('accounts:loginMicrosoft', () => Auth.signIn(win));
  handle('accounts:remove', async (id) => {
    await store.removeAccount(id);
    return store.listAccounts();
  });
  handle('accounts:setSkin', async ({ id, skinId }) => {
    await store.patchAccount(id, { skinId: skinId || '' });
    return store.listAccounts();
  });
  handle('accounts:refresh', (id) => Auth.refreshProfile(id));

  handle('skins:list', () => skins.list());
  handle('skins:save', (s) => skins.save(s));
  handle('skins:remove', async (id) => {
    await skins.remove(id);
    for (const a of await store.listAccounts()) if (a.skinId === id) await store.patchAccount(a.id, { skinId: '' });
    return skins.list();
  });
  handle('skins:fetchByName', (name) => skins.fetchByName(name));
  handle('skins:fetchUrl', (url) => skins.fetchUrl(url));
  handle('skins:uploadMicrosoft', async ({ accountId, dataUrl, model }) => {
    const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
    if (!m) throw U.err('err.skin.pngExpected');
    return Auth.uploadSkin(accountId, Buffer.from(m[1], 'base64'), model);
  });
  handle('skins:capes', (accountId) => Auth.listCapes(accountId));
  handle('skins:setCape', ({ accountId, capeId }) => Auth.setCape(accountId, capeId || ''));

  handle('settings:get', () => store.getConfig());
  handle('app:notify', ({ title, body } = {}) => {
    if (win && win.isVisible() && !win.isMinimized()) return 'skipped';
    try {
      const n = new Notification({ title: String(title || 'Neo Launcher').slice(0, 60), body: String(body || '').slice(0, 140), icon: fs.existsSync(ICON) ? ICON : undefined, silent: false });
      n.on('click', () => trayShow());
      n.show();
      return 'ok';
    } catch {
      return 'error';
    }
  });
  handle('settings:set', async (patch) => {
    const conf = await store.setConfig(patch);
    if (patch && 'locale' in patch) {
      cachedLocale = conf.locale || 'auto';
      buildTrayMenu();
    }
    if (patch && 'bg' in patch) bgMode = conf.bg !== false;
    return conf;
  });
  handle('app:systemLocales', () => ({ locale: app.getLocale(), preferred: typeof app.getPreferredSystemLanguages === 'function' ? app.getPreferredSystemLanguages() : [] }));

  handle('java:detect', async () => {
    const sys = await Java.system();
    return sys ? { found: true, bin: sys.bin, major: sys.major, text: sys.text } : { found: false };
  });
  handle('dialog:pickJava', async () => {
    const r = await dialog.showOpenDialog(win, { title: MT.t(MT.resolve(cachedLocale, app.getLocale()), 'pickJava'), properties: ['openFile'] });
    return r.canceled ? '' : r.filePaths[0];
  });

  handle('shell:openRoot', () => shell.openPath(P.root()));
  handle('shell:openInstance', async (versionId) => {
    await checkInstalled(versionId);
    const conf = await store.getConfig();
    const dir = await V.gameDirOf(versionId, conf);
    await fs.promises.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });
  handle('shell:openExternal', (url) => {
    if (!/^https:\/\//.test(url)) throw U.err('err.httpsOnly');
    return shell.openExternal(url);
  });

  handle('mods:search', (q) => mods.search(q));
  handle('mods:project', (q) => mods.project({ ...q, kind: 'mod' }));
  handle('shaders:project', (q) => mods.project({ ...q, kind: 'shader' }));
  handle('shaders:search', (q) => mods.searchShaders(q));
  handle('shaders:install', (q) => busyRun('shaders', () => mods.installShader(q, throttle((p) => emit('shaders:progress', p), (p) => p.stage !== 'download'))));
  handle('shaders:list', (versionId) => mods.listShaders(versionId));
  handle('shaders:remove', (q) => mods.removeShader(q));
  handle('mods:install', (q) => busyRun('mods', () => mods.install(q, throttle((f) => emit('mods:progress', { projectId: q && q.projectId, percent: f }), (f) => f >= 1))));
  handle('mods:list', (versionId) => mods.listInstalled(versionId));
  handle('mods:remove', (q) => mods.remove(q));
  handle('mods:toggle', (q) => mods.toggle(q));
  /* «Поделиться сборкой»: список модов с Modrinth (без файлов) → код в Ленте, файл .mrpack, другу, в пост */
  handle('share:export', async (versionId) => {
    await checkInstalled(versionId);
    return busyRun('share', () => Share.exportPack(versionId, throttle((f) => emit('share:progress', { percent: f }), (f) => f >= 1)));
  });
  handle('share:preview', (pack) => Share.preview(pack));
  handle('share:install', async (pack) => {
    const clean = Share.checkPack(pack);
    let skipped = 0;
    const id = await queueInstall(`share:${Date.now().toString(36)}`, async (progress, conf) => {
      const r = await Share.installShared(clean, progress, conf);
      skipped = r.skipped;
      return r.id;
    });
    return { id, skipped };
  });
  handle('share:saveFile', async (pack) => {
    const clean = Share.checkPack(pack);
    const lang = MT.resolve(cachedLocale, app.getLocale());
    const safe = clean.name.replace(/[<>:"/\\|?*\x00-\x1f]+/g, '_').trim() || 'modpack';
    const r = await dialog.showSaveDialog(win, { title: MT.t(lang, 'savePack'), defaultPath: path.join(app.getPath('downloads'), `${safe}.mrpack`), filters: [{ name: MT.t(lang, 'packFiles'), extensions: ['mrpack'] }] });
    if (r.canceled || !r.filePath) return null;
    return Share.writeMrpack(clean, r.filePath.toLowerCase().endsWith('.mrpack') ? r.filePath : r.filePath + '.mrpack');
  });
  // файл выбирает только сам пользователь в системном окне — путь остаётся в главном процессе
  let pickedPack = '';
  handle('share:pickFile', async () => {
    const lang = MT.resolve(cachedLocale, app.getLocale());
    const r = await dialog.showOpenDialog(win, { title: MT.t(lang, 'pickPack'), properties: ['openFile'], filters: [{ name: MT.t(lang, 'packFiles'), extensions: ['mrpack'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    pickedPack = r.filePaths[0];
    return { name: path.basename(pickedPack), ...(await Share.previewFile(pickedPack)) };
  });
  handle('share:installFile', async () => {
    if (!pickedPack) throw U.err('err.share.bad');
    const file = pickedPack;
    const id = await queueInstall(`share:${Date.now().toString(36)}`, async (progress, conf) => (await Share.installFile(file, progress, conf)).id);
    pickedPack = '';
    return { id, skipped: 0 };
  });

  /* ---------- чат с друзьями ---------- */
  handle('chat:get', (q) => Feed.call({ op: 'chat_get', user: String((q && q.user) || ''), before: Number(q && q.before) | 0 }));
  // отправка сообщения: при сетевом сбое тихо повторяем — сервер склеивает повторы по cid (дублей нет)
  handle('chat:send', async (q) => {
    const body = {
      op: 'chat_send',
      user: String((q && q.user) || ''),
      kind: String((q && q.kind) || ''),
      text: String((q && q.text) || '').slice(0, 2000),
      mid: String((q && q.mid) || ''),
      name: String((q && q.name) || '').slice(0, 100),
      dur: Number(q && q.dur) | 0,
      cid: crypto.randomUUID(),
    };
    for (let t = 0; ; t++) {
      try {
        return await Feed.call(body);
      } catch (e) {
        if (t >= 2 || !U.isNetworkError(e) && !U.isTimeout(e) && e.i18nKey !== 'err.timeout') throw e;
        await U.sleep(900 * (t + 1));
      }
    }
  });
  handle('chat:uploadMedia', (q) => Feed.uploadMedia(q || {}));
  handle('chat:media', (q) => Feed.fetchMedia(q || {}));
  handle('chat:typing', (q) => Feed.call({ op: 'chat_typing', user: String((q && q.user) || '') }));
  handle('chat:signal', (q) => Feed.call({ op: 'chat_signal', user: String((q && q.user) || ''), body: String((q && q.body) || '').slice(0, 16384) }));
  handle('chat:del', (q) => Feed.call({ op: 'chat_del', user: String((q && q.user) || ''), id: Number(q && q.id) | 0 }));

  /* «Почему вылетела игра?» — исправление в один клик; «Проверка сборки» */
  handle('crash:fix', async (q) => {
    q = q && typeof q === 'object' ? q : {};
    const versionId = String(q.versionId || '');
    if (q.fix && (q.fix.kind === 'installMods' || q.fix.kind === 'disableMods')) await checkInstalled(versionId);
    return busyRun('crashfix', () => CrashFix.applyFix(versionId, q.fix, throttle((f) => emit('crash:fixProgress', { versionId, percent: f }), (f) => f >= 1)));
  });
  handle('mods:check', async (versionId) => {
    await checkInstalled(versionId);
    return CrashFix.checkPack(versionId);
  });
  handle('mods:checkUpdates', (versionId) => mods.checkUpdates(String(versionId || '')));
  handle('mods:update', (q) => busyRun('modsUpdate', () => mods.updateMods(q || {}, throttle((f) => emit('mods:updateProgress', { versionId: q && q.versionId, percent: f }), (f) => f >= 1))));
  handle('news:list', (force) => News.list(!!force));
  handle('news:patchNotes', (p) => News.patchNotes(p));
  handle('feed:call', (b) => Feed.call(b));
  handle('feed:image', (q) => Feed.image(q || {}));
  handle('feed:upload', (q) => Feed.upload(q || {}, (done, total) => emit('feed:upload-progress', { done, total })));
  handle('feed:remember', (q) => Feed.remember(q || {}));
  handle('feed:link', (id) => Feed.link(id));
  handle('feed:tgStart', async (mode) => {
    const r = await Feed.tgStart(mode);
    // приложение Telegram — напрямую по tg://; не установлено — окно покажет код и ссылку
    if (r.deep && /^tg:\/\/resolve\?domain=\w+&start=[A-Z2-9]{8}$/.test(r.deep)) {
      try {
        await shell.openExternal(r.deep);
      } catch {
        /* нет обработчика tg:// */
      }
    }
    return r;
  });
  handle('feed:tgPoll', (code) => Feed.tgPoll(String(code || '')));
  handle('feed:tgLogout', () => Feed.tgLogout());
  handle('feed:tgOpen', async (url) => {
    // запасной путь: открыть бота на сайте t.me (только эта ссылка)
    if (/^https:\/\/t\.me\/\w+\?start=[A-Z2-9]{8}$/.test(String(url || ''))) await shell.openExternal(String(url));
  });
  handle('friends:ping', () => sendPresence());
  handle('app:uiError', (e) => U.uiError(e));
  handle('net:diagnose', () => NetDiag.diagnose(APP_VERSION));
  handle('shell:openLogs', async () => {
    const dir = path.join(P.root(), 'logs');
    await fs.promises.mkdir(dir, { recursive: true });
    return shell.openPath(dir);
  });
}

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  await fs.promises.mkdir(P.root(), { recursive: true });
  try {
    startConf = await store.getConfig();
    cachedLocale = startConf.locale || 'auto';
    bgMode = startConf.bg !== false;
  } catch {
    /* настройки ещё не созданы */
  }
  const safeDecode = (x) => {
    try {
      return decodeURIComponent(x);
    } catch {
      return '';
    }
  };
  protocol.handle('neo-media', async (req) => {
    const u = new URL(req.url);
    const name = safeDecode(u.pathname.slice(1));
    const file = u.hostname === 'banner' ? Meta.bannerPath(name) : u.hostname === 'icon' ? Meta.iconPath(name) : null;
    if (!file) return new Response('not found', { status: 404 });
    // без кэширования: заменённую иконку/баннер окно показывает сразу, а не старым из памяти
    try {
      const r = await net.fetch(pathToFileURL(file).toString(), { headers: req.headers });
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': r.headers.get('content-type') || 'application/octet-stream', 'Cache-Control': 'no-store' } });
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
  NetDiag.checkTransport().catch(() => {});
  registerIpc();
  createWindow();
  createTray();
  presence.timer = setTimeout(sendPresence, 8000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', (e) => {
  // «не в сети» перед выходом: ждём не больше 1,5 с, потом выходим в любом случае
  if (presence.offSent || !presence.profile) return;
  presence.offSent = true;
  e.preventDefault();
  clearTimeout(presence.timer);
  Promise.race([Feed.call({ op: 'presence', off: true }).catch(() => {}), new Promise((r) => setTimeout(r, 1500))]).finally(() => app.quit());
});

app.on('window-all-closed', () => {
  if (!isMac) app.quit();
});

// любой системный выход (Cmd+Q, app.quit из трея) закрывает окно по-настоящему
app.on('before-quit', () => {
  quitting = true;
});
