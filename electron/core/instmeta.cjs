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

function checkId(id) {
  if (!id || typeof id !== 'string' || id.includes('..') || id.includes('/') || id.includes('\\')) throw U.err('err.ver.badId');
  return id;
}

async function get(id) {
  return (await load())[id] || {};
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

module.exports = { get, all, patch, setGameDir, setBanner, forget, bannerPath, IMAGE, VIDEO };
