'use strict';
/*
 * «Поделиться сборкой»: список модов, ресурспаков и шейдеров установки (только то, что есть на Modrinth),
 * без самих файлов. Код хранит сервер Ленты (путь + SHA-1 каждого файла); файл — стандартный .mrpack.
 * При установке ссылки на скачивание берутся у самого Modrinth по SHA-1 — чужой код или файл не может
 * подсунуть файл с другого сайта или изменённый файл.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const M = require('./mods.cjs');
const C = require('./content.cjs');
const Meta = require('./instmeta.cjs');

const API = 'https://api.modrinth.com/v2';
const FOLDERS = { mods: /\.jar$/i, resourcepacks: /\.zip$/i, shaderpacks: /\.zip$/i };
const MAX_FILES = 500;
const MRPACK_MAX = 64 * 1024 * 1024;
const postJson = (url, body) => U.fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

const hashFile = (file, algo) =>
  new Promise((resolve, reject) => {
    const h = crypto.createHash(algo);
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });

/** версия загрузчика установки (для mrpack и «поставить такую же») */
function loaderVersion(v, loader) {
  const lib = (re) => {
    for (const l of v.libraries || []) {
      const m = re.exec(String(l.name || ''));
      if (m) return m[1];
    }
    return '';
  };
  const arg = (flag) => {
    const a = (v.arguments && v.arguments.game) || [];
    const i = a.indexOf(flag);
    return i >= 0 && typeof a[i + 1] === 'string' ? a[i + 1] : '';
  };
  if (loader === 'fabric') return lib(/^net\.fabricmc:fabric-loader:([^:]+)$/);
  if (loader === 'quilt') return lib(/^org\.quiltmc:quilt-loader:([^:]+)$/);
  if (loader === 'neoforge') return arg('--fml.neoForgeVersion') || lib(/^net\.neoforged:neoforge:([^:]+)/) || (/^neoforge-(.+)$/.exec(v._chain.find((x) => /^neoforge-/.test(x)) || '') || [])[1] || '';
  if (loader === 'forge') {
    const a = arg('--fml.forgeVersion');
    if (a) return a;
    const l = lib(/^net\.minecraftforge:forge:([^:]+)/);
    // 1.12.2-14.23.5.2860 / 1.7.10-10.13.4.1614-1.7.10 → номер Forge
    return l ? l.split('-')[1] || '' : '';
  }
  return '';
}
const DEP_KEY = { fabric: 'fabric-loader', quilt: 'quilt-loader', forge: 'forge', neoforge: 'neoforge' };

/** версии Modrinth по SHA-1 (пачками) */
async function byHash(hashes) {
  const out = {};
  for (let i = 0; i < hashes.length; i += 200) Object.assign(out, (await postJson(`${API}/version_files`, { hashes: hashes.slice(i, i + 200), algorithm: 'sha1' })) || {});
  return out;
}
async function projects(ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += 100) {
    const list = await U.fetchJson(`${API}/projects?ids=${encodeURIComponent(JSON.stringify(ids.slice(i, i + 100)))}`).catch(() => []);
    for (const p of Array.isArray(list) ? list : []) out[p.id] = p;
  }
  return out;
}
const fileOf = (ver, sha1) => ver && Array.isArray(ver.files) && ver.files.find((f) => f && f.hashes && String(f.hashes.sha1).toLowerCase() === sha1);

/**
 * Что войдёт в сборку: { pack: { name, mc, loader, lv, files:[{p,h}] }, items:[{p,title,icon}], missing:[имена файлов] }
 * missing — файлов нет на Modrinth: их друзьям придётся поставить самим.
 */
async function exportPack(versionId, onProgress = () => {}) {
  const ctx = await M.context(versionId);
  const v = await V.resolveVersion(versionId);
  const all = await V.listInstalled(await require('./store.cjs').getConfig());
  const inst = all.find((x) => x.id === versionId);
  const name = (inst && (inst.title || (inst.pack && inst.pack.title))) || versionId;
  const local = [];
  for (const [dir, re] of Object.entries(FOLDERS)) {
    let names = [];
    try {
      names = await fs.promises.readdir(path.join(ctx.gameDir, dir));
    } catch {
      continue;
    }
    for (const n of names) if (re.test(n) && !n.startsWith('.')) local.push({ p: `${dir}/${n}`, file: path.join(ctx.gameDir, dir, n) });
  }
  if (!local.length) throw U.err('err.share.empty');
  if (local.length > MAX_FILES) throw U.err('err.share.tooMany', { n: MAX_FILES });
  let done = 0;
  await U.pool(local, 6, async (f) => {
    f.h = await hashFile(f.file, 'sha1');
    onProgress((++done / local.length) * 0.7);
  });
  const vers = await byHash([...new Set(local.map((f) => f.h))]);
  onProgress(0.85);
  const found = local.filter((f) => fileOf(vers[f.h], f.h));
  const proj = await projects([...new Set(found.map((f) => vers[f.h].project_id))]);
  onProgress(1);
  return {
    pack: { name: String(name).slice(0, 60), mc: ctx.mc, loader: ctx.loader === 'optifine' ? 'vanilla' : ctx.loader, lv: loaderVersion(v, ctx.loader), files: found.map((f) => ({ p: f.p, h: f.h })) },
    items: found.map((f) => {
      const p = proj[vers[f.h].project_id] || {};
      return { p: f.p, title: p.title || path.basename(f.p), icon: p.icon_url || '' };
    }),
    missing: local.filter((f) => !found.includes(f)).map((f) => f.p),
  };
}

/** проверка присланной сборки (код с сервера / файл) — те же правила, что на сервере */
const PATH_RE = /^(mods|resourcepacks|shaderpacks)\/[^/\\:*?"<>|\x00-\x1f]{1,160}$/;
function checkPack(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.files) || !p.files.length || p.files.length > MAX_FILES) throw U.err('err.share.bad');
  if (!/^[\w.\-]{1,40}$/.test(String(p.mc || '')) || !['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'].includes(p.loader) || !/^[\w.\-+]{0,60}$/.test(String(p.lv || ''))) throw U.err('err.share.bad');
  const files = [];
  const seen = new Set();
  for (const f of p.files) {
    const fp = String((f && f.p) || '');
    const h = String((f && f.h) || '').toLowerCase();
    if (!PATH_RE.test(fp) || fp.split('/')[1].startsWith('.') || fp.split('/')[1] === '..' || !/^[0-9a-f]{40}$/.test(h)) throw U.err('err.share.bad');
    if (!seen.has(fp.toLowerCase())) seen.add(fp.toLowerCase()), files.push({ p: fp, h });
  }
  return { name: String(p.name || '').replace(/[\x00-\x1f]/g, ' ').trim().slice(0, 60) || `${p.loader} ${p.mc}`, mc: String(p.mc), loader: p.loader, lv: String(p.lv || ''), files };
}

/** превью перед установкой: названия и иконки с Modrinth; файлы, которых на Modrinth нет, — отдельно */
async function preview(raw) {
  const pack = checkPack(raw);
  const vers = await byHash([...new Set(pack.files.map((f) => f.h))]);
  const ok = pack.files.filter((f) => fileOf(vers[f.h], f.h));
  const proj = await projects([...new Set(ok.map((f) => vers[f.h].project_id))]);
  return {
    pack,
    items: ok.map((f) => {
      const p = proj[vers[f.h].project_id] || {};
      return { p: f.p, title: p.title || path.basename(f.p), icon: p.icon_url || '' };
    }),
    missing: pack.files.filter((f) => !ok.includes(f)).map((f) => f.p),
  };
}

/** установить сборку из кода: новая установка с тем же Minecraft и загрузчиком, файлы — с Modrinth */
async function installShared(raw, progress = () => {}, conf) {
  const pack = checkPack(raw);
  progress(0.01, U.msg('p.mrpack.resolve'));
  const vers = await byHash([...new Set(pack.files.map((f) => f.h))]);
  const files = [];
  for (const f of pack.files) {
    const file = fileOf(vers[f.h], f.h);
    if (!file || !U.hostAllowed(file.url, M.MODRINTH_FILE_HOSTS)) continue; // нет на Modrinth — пропускаем
    files.push({ path: f.p, hashes: { sha1: f.h }, downloads: [file.url], fileSize: file.size });
  }
  if (!files.length) throw U.err('err.share.nothing');
  const deps = { minecraft: pack.mc };
  if (DEP_KEY[pack.loader]) deps[DEP_KEY[pack.loader]] = pack.lv || (await latestLoader(pack.loader, pack.mc));
  const id = await C.installIndex(
    { index: { formatVersion: 1, game: 'minecraft', name: pack.name, files, dependencies: deps }, baseId: pack.name, meta: { source: 'share', title: pack.name, version: '', icon: '' }, hosts: M.MODRINTH_FILE_HOSTS },
    progress,
    conf
  );
  await Meta.setTitle(id, pack.name).catch(() => {});
  return { id, skipped: pack.files.length - files.length };
}

/** версия загрузчика не указана — самая свежая стабильная */
async function latestLoader(loader, mc) {
  const catalog = require('./catalog.cjs');
  if (loader === 'fabric' || loader === 'quilt') {
    const part = await catalog[loader]();
    const l = (part.loaders || []).find((x) => x.stable) || (part.loaders || [])[0];
    if (l) return l.version;
  } else {
    const list = (await catalog[loader]()).filter((x) => x.mc === mc);
    const f = list.find((x) => x.recommended || (!x.beta && loader === 'neoforge')) || list.find((x) => x.latest) || list[0];
    if (f) return f.version;
  }
  throw U.err('err.mods.noVersion', { mc, loader });
}

/** сохранить как .mrpack (стандартный формат Modrinth: только ссылки, без самих файлов) */
async function writeMrpack(raw, dest) {
  const pack = checkPack(raw);
  const vers = await byHash([...new Set(pack.files.map((f) => f.h))]);
  const files = [];
  for (const f of pack.files) {
    const file = fileOf(vers[f.h], f.h);
    if (!file) continue;
    files.push({ path: f.p, hashes: { sha1: f.h, ...(file.hashes.sha512 ? { sha512: file.hashes.sha512 } : {}) }, downloads: [file.url], fileSize: file.size });
  }
  const deps = { minecraft: pack.mc };
  if (DEP_KEY[pack.loader]) deps[DEP_KEY[pack.loader]] = pack.lv || (await latestLoader(pack.loader, pack.mc));
  const zip = new AdmZip();
  zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify({ formatVersion: 1, game: 'minecraft', versionId: '1.0.0', name: pack.name, summary: 'Neo Launcher', files, dependencies: deps }, null, 2)));
  await fs.promises.writeFile(dest, zip.toBuffer());
  return { file: dest, n: files.length };
}

/** открыть .mrpack с диска: превью (как у кода) + сам индекс для установки */
async function readMrpack(file) {
  const st = await fs.promises.stat(file);
  if (st.size > MRPACK_MAX) throw U.err('err.tooLarge', { size: (st.size / 1048576).toFixed(1) });
  let zip;
  let index;
  try {
    zip = new AdmZip(file);
    index = JSON.parse(zip.readAsText('modrinth.index.json'));
  } catch (e) {
    throw U.err('err.mrpack.bad', null, e);
  }
  if (!index || index.game !== 'minecraft' || !index.dependencies || !Array.isArray(index.files)) throw U.err('err.mrpack.bad');
  return { zip, index };
}
async function previewFile(file) {
  const { zip, index } = await readMrpack(file);
  const L = await C.loaderRequest(index.dependencies);
  const files = index.files.filter((f) => f && f.path && !(f.env && f.env.client === 'unsupported'));
  const overrides = zip.getEntries().filter((e) => !e.isDirectory && /^(client-)?overrides\//.test(e.entryName.replace(/\\/g, '/'))).length;
  const hashes = files.map((f) => String((f.hashes && f.hashes.sha1) || '').toLowerCase()).filter((h) => /^[0-9a-f]{40}$/.test(h));
  const vers = await byHash([...new Set(hashes)]).catch(() => ({}));
  const proj = await projects([...new Set(Object.values(vers).map((v) => v.project_id))]);
  return {
    pack: { name: String(index.name || path.basename(file, '.mrpack')).slice(0, 60), mc: L.mc, loader: L.loader, lv: '', files: [] },
    items: files.map((f) => {
      const h = String((f.hashes && f.hashes.sha1) || '').toLowerCase();
      const p = vers[h] ? proj[vers[h].project_id] || {} : {};
      return { p: String(f.path), title: p.title || path.basename(String(f.path)), icon: p.icon_url || '' };
    }),
    missing: [],
    overrides,
  };
}
async function installFile(file, progress = () => {}, conf) {
  const { zip, index } = await readMrpack(file);
  const name = String(index.name || path.basename(file, '.mrpack')).slice(0, 60);
  const id = await C.installIndex({ index, zip, baseId: name, meta: { source: 'file', title: name, version: String(index.versionId || ''), icon: '' } }, progress, conf);
  await Meta.setTitle(id, name).catch(() => {});
  return { id };
}

module.exports = { exportPack, preview, installShared, writeMrpack, previewFile, installFile, checkPack, loaderVersion };
