'use strict';
/*
 * Свои настройки отдельных установок (neo-instances.json в папке лаунчера):
 *   gameDir — своя папка игры (миры, моды, настройки) вместо стандартной;
 *   banner  — свой баннер установки: картинка или видео из папки banners.
 * Хранятся отдельно от JSON версии, поэтому переживают переустановку загрузчика.
 */
const fs = require('fs');
const path = require('path');
const P = require('./paths.cjs');
const U = require('./util.cjs');

const IMAGE = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp'];
const VIDEO = ['.mp4', '.webm', '.m4v', '.mov', '.ogv'];
const MAX_IMAGE = 50 * 1024 * 1024;
const MAX_VIDEO = 500 * 1024 * 1024;

let cache = null;
async function load() {
  if (!cache) {
    const j = await U.readJson(P.instanceMeta(), {});
    cache = j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  }
  return cache;
}
async function save() {
  await U.writeJson(P.instanceMeta(), cache || {});
}

/**
 * id установки = имя папки в versions/. Приходит из окна лаунчера и из чужих JSON (inheritsFrom, импорт),
 * поэтому проверяем строго: никаких разделителей пути, «..», управляющих символов, двоеточия (диск/ADS в Windows),
 * служебных имён объектов и имён устройств Windows.
 */
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
function checkId(id) {
  if (
    typeof id !== 'string' ||
    !id ||
    id.length > 128 ||
    id !== id.trim() ||
    /[\/\\:*?"<>|\u0000-\u001f\u007f]/.test(id) ||
    id.includes('..') ||
    /^\.|\.$/.test(id) ||
    RESERVED.test(id) ||
    ['__proto__', 'constructor', 'prototype'].includes(id)
  )
    throw U.err('err.ver.badId');
  return id;
}

async function get(id) {
  const m = await load();
  return typeof id === 'string' && Object.prototype.hasOwnProperty.call(m, id) ? m[id] || {} : {};
}

async function all() {
  return { ...(await load()) };
}

async function patch(id, p) {
  const m = await load();
  const cur = { ...(m[checkId(id)] || {}), ...p };
  for (const k of Object.keys(cur)) if (cur[k] === undefined || cur[k] === null || cur[k] === '') delete cur[k];
  if (Object.keys(cur).length) m[id] = cur;
  else delete m[id];
  await save();
  return m[id] || {};
}

/** Своя папка игры: абсолютный путь, создаётся при необходимости и должна быть доступна для записи */
async function setGameDir(id, dir) {
  checkId(id);
  if (!dir) return patch(id, { gameDir: undefined });
  dir = String(dir);
  if (!path.isAbsolute(dir) || dir.includes('\0')) throw U.err('err.dir.bad', { dir });
  dir = path.resolve(dir);
  try {
    // ближайшая существующая папка должна быть доступна для записи: mkdir с recursive
    // на некоторых системах (несуществующий диск, /proc) может зависнуть
    let up = dir;
    while (!(await fs.promises.stat(up).catch(() => null))) {
      const parent = path.dirname(up);
      if (parent === up) throw new Error('no existing parent');
      up = parent;
    }
    if (up !== dir) {
      await fs.promises.access(up, fs.constants.W_OK);
      await fs.promises.mkdir(dir, { recursive: true });
    }
    const st = await fs.promises.stat(dir);
    if (!st.isDirectory()) throw new Error('not a directory');
    await fs.promises.access(dir, fs.constants.W_OK);
  } catch (e) {
    throw U.err('err.dir.noWrite', { dir }, e);
  }
  return patch(id, { gameDir: dir });
}

const bannerKind = (file) => {
  const ext = path.extname(file).toLowerCase();
  return IMAGE.includes(ext) ? 'image' : VIDEO.includes(ext) ? 'video' : null;
};

async function removeBannerFile(m) {
  if (m && m.banner && m.banner.file) await fs.promises.rm(path.join(P.banners(), path.basename(m.banner.file)), { force: true }).catch(() => {});
}

/** Свой баннер: файл копируется в папку banners (исходник можно потом удалить) */
async function setBanner(id, src) {
  checkId(id);
  const cur = await get(id);
  if (!src) {
    await removeBannerFile(cur);
    return patch(id, { banner: undefined });
  }
  const kind = bannerKind(src);
  if (!kind) throw U.err('err.banner.type');
  const st = await fs.promises.stat(src).catch(() => null);
  if (!st || !st.isFile()) throw U.err('err.banner.type');
  const max = kind === 'video' ? MAX_VIDEO : MAX_IMAGE;
  if (st.size > max) throw U.err('err.tooLarge', { size: (st.size / 1048576).toFixed(1) });
  const name = `${id.replace(/[^A-Za-z0-9._-]+/g, '_')}-${Date.now().toString(36)}${path.extname(src).toLowerCase()}`;
  await fs.promises.mkdir(P.banners(), { recursive: true });
  await fs.promises.copyFile(src, path.join(P.banners(), name));
  await removeBannerFile(cur);
  return patch(id, { banner: { file: name, kind } });
}

/* ---------- название и иконка установки ---------- */
const ICON_BUILTIN = /^(neo|block|sprite):[a-z_]{1,24}$/;
const ICON_FILE = /^file:[A-Za-z0-9._-]{1,80}$/;
const ICON_MAX = 5 * 1024 * 1024;
const ICON_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp'];

function checkIcon(icon) {
  icon = String(icon || '');
  if (!icon) return '';
  if (!ICON_BUILTIN.test(icon) && !ICON_FILE.test(icon)) throw U.err('err.icon.bad');
  return icon;
}

/** Иконка установки: встроенная (neo:/block:/sprite:) или своя из библиотеки (file:) */
async function setIcon(id, icon) {
  return patch(checkId(id), { icon: checkIcon(icon) || undefined });
}

/** Отображаемое название установки (может быть с пробелами и кириллицей; id папки — латиницей) */
async function setTitle(id, title) {
  title = String(title || '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 48);
  return patch(checkId(id), { title: title || undefined });
}

/** Библиотека своих иконок: файлы в папке icons */
async function listIcons() {
  try {
    const l = await fs.promises.readdir(P.icons(), { withFileTypes: true });
    const out = [];
    for (const d of l) {
      if (!d.isFile() || !ICON_EXT.includes(path.extname(d.name).toLowerCase()) || !ICON_FILE.test('file:' + d.name)) continue;
      const st = await fs.promises.stat(path.join(P.icons(), d.name)).catch(() => null);
      out.push({ name: d.name, t: st ? st.mtimeMs : 0 });
    }
    return out.sort((a, b) => a.t - b.t).map((x) => x.name);
  } catch {
    return [];
  }
}

async function addIcon(src) {
  const ext = path.extname(String(src || '')).toLowerCase();
  if (!ICON_EXT.includes(ext)) throw U.err('err.icon.bad');
  const st = await fs.promises.stat(src).catch(() => null);
  if (!st || !st.isFile()) throw U.err('err.icon.bad');
  if (st.size > ICON_MAX) throw U.err('err.tooLarge', { size: (st.size / 1048576).toFixed(1) });
  const name = `icon-${Date.now().toString(36)}${ext}`;
  await fs.promises.mkdir(P.icons(), { recursive: true });
  await fs.promises.copyFile(src, path.join(P.icons(), name));
  return name;
}

/** Убрать свою иконку из библиотеки; установки с ней получают стандартную */
async function removeIcon(name) {
  name = path.basename(String(name || ''));
  if (!ICON_FILE.test('file:' + name)) throw U.err('err.icon.bad');
  await fs.promises.rm(path.join(P.icons(), name), { force: true });
  const m = await load();
  let changed = false;
  for (const k of Object.keys(m)) if (m[k] && m[k].icon === 'file:' + name) { delete m[k].icon; changed = true; if (!Object.keys(m[k]).length) delete m[k]; }
  if (changed) await save();
}

function iconPath(name) {
  name = path.basename(String(name || ''));
  return ICON_FILE.test('file:' + name) ? path.join(P.icons(), name) : null;
}

/** Установка удалена — забываем её настройки и баннер (своя папка игры не трогается) */
async function forget(id) {
  const m = await load();
  if (!m[id]) return;
  await removeBannerFile(m[id]);
  delete m[id];
  await save();
}

/** Путь к файлу баннера по имени из адреса neo-media://banner/<имя> */
function bannerPath(name) {
  const base = path.basename(String(name || ''));
  if (!base || !bannerKind(base)) return null;
  return path.join(P.banners(), base);
}

module.exports = { checkId, get, all, patch, setGameDir, setBanner, forget, bannerPath, setIcon, setTitle, checkIcon, listIcons, addIcon, removeIcon, iconPath, IMAGE, VIDEO };
