'use strict';
/*
 * Каталог CurseForge: поиск сборок, модов, ресурспаков и шейдеров, окно проекта и установка.
 * Ключ API: свой из «Настроек» → переменная окружения CURSEFORGE_API_KEY → ключ, встроенный в релиз
 * при сборке (scripts/cf-key.cjs пишет electron/core/cf-key.cjs, в репозиторий он не попадает).
 *
 * Некоторые авторы запрещают скачивание своих файлов через сторонние программы — у таких файлов
 * нет downloadUrl. Лаунчер их не качает в обход, а показывает ссылку на страницу файла.
 */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const M = require('./mods.cjs');
const C = require('./content.cjs');
const store = require('./store.cjs');
const Loaders = require('./loaders.cjs');

const API = 'https://api.curseforge.com/v1';
const GAME = 432;
const CLASS = { mod: 6, modpack: 4471, resourcepack: 12, shader: 6552 };
const CLASS_DIR = { 6: 'mods', 12: 'resourcepacks', 6552: 'shaderpacks', 17: 'saves' };
const TYPE_OF_CLASS = { 6: 'mod', 4471: 'modpack', 12: 'resourcepack', 6552: 'shader' };
// загрузчики: тип CurseForge ↔ имя в лаунчере
const LOADER_ID = { forge: 1, fabric: 4, quilt: 5, neoforge: 6 };
const LOADER_NAME = { 1: 'forge', 4: 'fabric', 5: 'quilt', 6: 'neoforge' };
const VERSION_LOADERS = { forge: 'forge', fabric: 'fabric', quilt: 'quilt', neoforge: 'neoforge', iris: 'iris', optifine: 'optifine' };
// сортировка каталога → sortField CurseForge (1 Featured, 2 Popularity, 3 LastUpdated, 6 TotalDownloads, 11 ReleasedDate)
const SORT = { relevance: 2, downloads: 6, follows: 2, newest: 11, updated: 3 };
// файлы CurseForge раздаются с forgecdn.net
const FILE_HOSTS = ['forgecdn.net', 'curseforge.com'];
const PACK_MAX = 1024 * 1024 * 1024;
const ZIP_MAX = 512 * 1024 * 1024;

/* ---------- ключ ---------- */
let embedded = null;
function embeddedKey() {
  if (embedded !== null) return embedded;
  embedded = '';
  try {
    const raw = require('./cf-key.cjs');
    const buf = Buffer.from(String(raw || ''), 'base64');
    const mask = Buffer.from('neo-launcher-cf');
    embedded = Buffer.from(buf.map((b, i) => b ^ mask[i % mask.length])).toString('utf8');
  } catch {
    /* сборка без ключа */
  }
  return embedded;
}

async function apiKey() {
  const conf = await store.getConfig();
  return (conf.cfApiKey || '').trim() || (process.env.CURSEFORGE_API_KEY || '').trim() || embeddedKey();
}

/** Есть ли ключ (для интерфейса) */
async function available() {
  return !!(await apiKey());
}

async function api(p, body) {
  const key = await apiKey();
  if (!key) throw U.err('err.cf.noKey');
  const opts = { headers: { 'x-api-key': key, Accept: 'application/json' } };
  if (body !== undefined) {
    opts.method = 'POST';
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  try {
    return await U.fetchJson(API + p, opts);
  } catch (e) {
    if (e.status === 403 || e.status === 401) throw U.err('err.cf.badKey', null, e);
    throw e;
  }
}

/* ---------- справочники ---------- */
const catCache = {};
/** Категории верхнего уровня для типа контента */
async function categories(type) {
  const classId = CLASS[type] || CLASS.mod;
  if (catCache[classId] && Date.now() - catCache[classId].at < 6 * 3600e3) return catCache[classId].list;
  const j = await api(`/categories?gameId=${GAME}&classId=${classId}`);
  const list = (j.data || [])
    .filter((c) => c && c.parentCategoryId === classId && !/modjam/i.test(c.slug || ''))
    .map((c) => ({ id: String(c.id), slug: String(c.slug || ''), name: String(c.name || '') }))
    .sort((a, b) => a.name.localeCompare(b.name));
  catCache[classId] = { at: Date.now(), list };
  return list;
}

const isMcVersion = (v) => /^\d+\.\d+(\.\d+)?$/.test(v) || /^\d{2}w\d{2}[a-z]$/.test(v);

/** Загрузчики из списка gameVersions файла («Forge», «NeoForge», «Iris», «OptiFine»…) */
function fileLoaders(f) {
  return [...new Set((f.gameVersions || []).map((g) => VERSION_LOADERS[String(g).toLowerCase()]).filter(Boolean))];
}

function toHit(m, type) {
  const idx = Array.isArray(m.latestFilesIndexes) ? m.latestFilesIndexes : [];
  const files = Array.isArray(m.latestFiles) ? m.latestFiles : [];
  const loaders = new Set(idx.map((x) => LOADER_NAME[x.modLoader]).filter(Boolean));
  for (const f of files) for (const l of fileLoaders(f)) loaders.add(l);
  const t = TYPE_OF_CLASS[m.classId] || type;
  // шейдеры CurseForge почти всегда идут и под Iris, и под OptiFine, а в индексе загрузчик не указан
  if (t === 'shader' && !loaders.size) ['iris', 'optifine'].forEach((l) => loaders.add(l));
  const versions = new Set(idx.map((x) => x.gameVersion).filter(isMcVersion));
  for (const f of files) for (const g of f.gameVersions || []) if (isMcVersion(g)) versions.add(g);
  return {
    id: String(m.id),
    slug: m.slug || String(m.id),
    type: t,
    source: 'curseforge',
    title: m.name || '',
    description: m.summary || '',
    icon: (m.logo && (m.logo.thumbnailUrl || m.logo.url)) || null,
    author: (m.authors && m.authors[0] && m.authors[0].name) || '',
    downloads: Math.round(m.downloadCount || 0),
    followers: m.thumbsUpCount || 0,
    categories: (m.categories || []).filter((c) => c.parentCategoryId === m.classId || c.classId === m.classId).map((c) => `cf:${c.slug}|${c.name}`).slice(0, 8),
    loaders: [...loaders],
    gameVersions: [...versions],
    updated: m.dateModified || '',
    color: null,
    url: (m.links && m.links.websiteUrl) || `https://www.curseforge.com/minecraft/search?search=${encodeURIComponent(m.name || '')}`,
    blocked: m.allowModDistribution === false,
  };
}

/** Поиск. q — тот же запрос, что и для Modrinth (categories — id категорий CurseForge) */
async function search(q = {}) {
  const type = CLASS[q.type] ? q.type : 'mod';
  const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 24));
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);
  const params = new URLSearchParams({ gameId: String(GAME), classId: String(CLASS[type]), sortField: String(SORT[q.sort] || 2), sortOrder: 'desc' });
  const query = String(q.query || '').trim().slice(0, 200);
  if (query) params.set('searchFilter', query);
  const ver = (Array.isArray(q.versions) ? q.versions : []).map(String).find((v) => /^[\w.\-]{1,40}$/.test(v));
  if (ver) params.set('gameVersion', ver);
  const loaders = (Array.isArray(q.loaders) ? q.loaders : []).map((l) => LOADER_ID[l]).filter(Boolean);
  if (loaders.length === 1) params.set('modLoaderType', String(loaders[0]));
  else if (loaders.length > 1) params.set('modLoaderTypes', JSON.stringify(loaders.slice(0, 5)));
  const cats = (Array.isArray(q.categories) ? q.categories : []).map((c) => parseInt(c, 10)).filter((n) => n > 0).slice(0, 10);
  if (cats.length === 1) params.set('categoryId', String(cats[0]));
  else if (cats.length > 1) params.set('categoryIds', JSON.stringify(cats));
  // CurseForge отдаёт не больше 50 за запрос и не дальше 10 000-го результата
  const hits = [];
  let total = 0;
  for (let at = offset; at < offset + limit && at < 10000; at += 50) {
    const size = Math.min(50, offset + limit - at, 10000 - at);
    params.set('index', String(at));
    params.set('pageSize', String(size));
    const j = await api(`/mods/search?${params}`);
    total = (j.pagination && j.pagination.totalCount) || 0;
    hits.push(...(j.data || []).map((m) => toHit(m, type)));
    if (!j.data || j.data.length < size) break;
  }
  return { total: Math.min(total, 10000), offset, limit, hits };
}

/* ---------- файлы ---------- */
const sha1Of = (f) => ((f.hashes || []).find((h) => h.algo === 1) || {}).value || '';

function toVersion(f) {
  return {
    id: String(f.id),
    name: f.displayName || f.fileName,
    number: f.fileName || '',
    type: f.releaseType === 2 ? 'beta' : f.releaseType === 3 ? 'alpha' : 'release',
    date: f.fileDate || '',
    downloads: f.downloadCount || 0,
    loaders: fileLoaders(f),
    gameVersions: (f.gameVersions || []).filter(isMcVersion).sort(U.cmpVer).slice(-6),
    blocked: !f.downloadUrl,
  };
}

const KIND_EXT = { mod: /\.jar$/i, shader: /\.zip$/i, resourcepack: /\.zip$/i, modpack: /\.zip$/i };

/** Подходит ли файл установке: версия игры и (для модов) загрузчик */
function fits(f, ctx, kind) {
  if (!ctx) return true;
  const gv = f.gameVersions || [];
  if (!gv.includes(ctx.mc)) return false;
  if (kind === 'mod') {
    const ls = fileLoaders(f);
    // старые файлы бывают без указания загрузчика — считаем их подходящими только для Forge
    return ls.length ? ls.includes(ctx.loader) : ctx.loader === 'forge';
  }
  return true;
}

async function filesOf(modId, ctx, kind) {
  const params = new URLSearchParams({ pageSize: '50' });
  if (ctx) {
    params.set('gameVersion', ctx.mc);
    if (kind === 'mod' && LOADER_ID[ctx.loader]) params.set('modLoaderType', String(LOADER_ID[ctx.loader]));
  }
  const j = await api(`/mods/${encodeURIComponent(modId)}/files?${params}`);
  const ext = KIND_EXT[kind] || KIND_EXT.mod;
  return (j.data || []).filter((f) => f && f.isAvailable !== false && ext.test(f.fileName || '') && fits(f, ctx, kind));
}

/** Окно проекта: описание (HTML), галерея и файлы (с установкой — только подходящие ей) */
async function project({ versionId, projectId, kind = 'mod' }) {
  const ctx = versionId && kind !== 'modpack' ? await M.context(versionId) : null;
  const id = encodeURIComponent(String(projectId || ''));
  const [m, desc, files] = await Promise.all([api(`/mods/${id}`), api(`/mods/${id}/description`).catch(() => ({ data: '' })), filesOf(projectId, ctx, kind).catch(() => [])]);
  const p = m.data || {};
  const hit = toHit(p, kind);
  return {
    id: hit.id,
    slug: hit.slug,
    source: 'curseforge',
    url: hit.url,
    title: hit.title,
    description: hit.description,
    body: String(desc.data || '').slice(0, 300000),
    icon: hit.icon,
    downloads: hit.downloads,
    followers: hit.followers,
    categories: hit.categories,
    clientSide: 'unknown',
    serverSide: 'unknown',
    license: '',
    updated: p.dateModified || '',
    gallery: (p.screenshots || []).filter((g) => g && g.url).slice(0, 12).map((g) => ({ url: g.url, title: g.title && !/\.(png|jpe?g|gif|webp)$/i.test(g.title) ? g.title : g.description || '' })),
    links: { source: (p.links && p.links.sourceUrl) || '', issues: (p.links && p.links.issuesUrl) || '', wiki: (p.links && p.links.wikiUrl) || '', discord: '' },
    blocked: hit.blocked,
    versions: files.slice(0, 100).map(toVersion),
  };
}

/** Страница файла на сайте — для файлов, которые нельзя скачать через лаунчер */
const filePage = (projectUrl, fileId) => `${String(projectUrl || 'https://www.curseforge.com/minecraft').replace(/\/+$/, '')}/files/${fileId}`;

async function projectUrl(modId) {
  try {
    const m = await api(`/mods/${encodeURIComponent(modId)}`);
    return (m.data && m.data.links && m.data.links.websiteUrl) || '';
  } catch {
    return '';
  }
}

/** Ошибка «автор запретил скачивание через лаунчеры» со ссылкой на файл */
async function blockedError(f) {
  const url = filePage(await projectUrl(f.modId), f.id);
  const e = U.err('err.cf.blocked', { name: f.displayName || f.fileName || String(f.id), url });
  e.url = url;
  return e;
}

/** Выбранный или самый свежий подходящий файл */
async function pickFile(projectId, fileVersionId, ctx, kind) {
  if (fileVersionId) {
    const j = await api(`/mods/${encodeURIComponent(projectId)}/files/${encodeURIComponent(fileVersionId)}`);
    const f = j.data;
    if (!f || String(f.modId) !== String(projectId) || !fits(f, ctx, kind)) return null;
    return f;
  }
  const list = await filesOf(projectId, ctx, kind);
  return list.find((f) => f.releaseType === 1) || list[0] || null;
}

async function downloadFile(f, dest, opts = {}) {
  if (!f.downloadUrl) throw await blockedError(f);
  if (!U.hostAllowed(f.downloadUrl, FILE_HOSTS)) throw U.err('err.untrustedUrl', { url: f.downloadUrl });
  const sha1 = sha1Of(f);
  if (!/^[0-9a-f]{40}$/i.test(sha1)) throw U.err('err.noChecksum', { file: f.fileName });
  await U.download(f.downloadUrl, dest, { sha1, size: f.fileLength || undefined, allowedHosts: FILE_HOSTS, ...opts });
}

/* ---------- установка в установку ---------- */
async function installMod(projectId, ctx, done, depth, onProgress, fileVersionId) {
  const key = String(projectId);
  if (done.has(key) || depth > 3) return [];
  done.add(key);
  const f = await pickFile(projectId, depth === 0 ? fileVersionId : undefined, ctx, 'mod');
  if (!f) throw U.err('err.mods.noVersion', { mc: ctx.mc, loader: ctx.loader });
  const name = M.cleanFileName(f.fileName, key + '.jar');
  await downloadFile(f, path.join(ctx.modsDir, name), { onProgress: depth === 0 && onProgress ? (a, b) => onProgress(b ? a / b : 0) : undefined });
  // обязательные зависимости (relationType 3); ошибка зависимости не мешает установке самого мода
  const deps = (f.dependencies || []).filter((d) => d.relationType === 3 && d.modId);
  const sub = await Promise.all(deps.map((d) => installMod(d.modId, ctx, done, depth + 1).catch(() => [])));
  return [name, ...sub.flat()];
}

/** Мод, ресурспак или шейдер в выбранную установку */
async function install({ type, versionId, projectId, fileVersionId }, onProgress = () => {}) {
  const ctx = await M.context(versionId);
  if (type === 'mod') {
    if (!M.supported(ctx.loader)) throw U.err('err.mods.noLoader');
    return installMod(projectId, ctx, new Set(), 0, onProgress, fileVersionId);
  }
  const shader = type === 'shader';
  if (!shader && type !== 'resourcepack') throw U.err('err.installer.kind', { kind: String(type) });
  const f = await pickFile(projectId, fileVersionId, ctx, type);
  if (!f) throw shader ? U.err('err.shader.noVersion', { mc: ctx.mc }) : U.err('err.rp.noVersion', { mc: ctx.mc });
  if (f.fileLength && f.fileLength > ZIP_MAX) throw U.err('err.tooLarge', { size: (f.fileLength / 1048576).toFixed(1) });
  const dir = path.join(ctx.gameDir, shader ? 'shaderpacks' : 'resourcepacks');
  await fs.promises.mkdir(dir, { recursive: true });
  const name = M.cleanFileName(f.fileName, projectId + '.zip');
  await downloadFile(f, path.join(dir, name), {
    maxSize: ZIP_MAX,
    onProgress: (a, b) => onProgress(b ? Math.min(0.99, a / b) : 0),
    validate: async (tmp) => (shader ? M.validateShaderZip(tmp) : C.validatePackZip(tmp)),
  });
  onProgress(1);
  return { file: name, dir };
}

/* ---------- сборки ---------- */
/** manifest.json сборки → зависимости в формате .mrpack для content.loaderRequest */
function packDeps(manifest) {
  const mc = String((manifest.minecraft && manifest.minecraft.version) || '');
  const list = (manifest.minecraft && manifest.minecraft.modLoaders) || [];
  const main = list.find((l) => l && l.primary) || list[0];
  const deps = { minecraft: mc };
  const m = main && /^(forge|neoforge|fabric|quilt)-(.+)$/i.exec(String(main.id || ''));
  if (m) {
    const v = m[2];
    const kind = m[1].toLowerCase();
    if (kind === 'fabric') deps['fabric-loader'] = v;
    else if (kind === 'quilt') deps['quilt-loader'] = v;
    else if (kind === 'neoforge') deps.neoforge = v.replace(/^1\.20\.1-/, '');
    else deps.forge = v.replace(new RegExp(`^${mc.replace(/\./g, '\\.')}-`), '');
  }
  return deps;
}

async function chunked(list, size, fn) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(...(await fn(list.slice(i, i + size))));
  return out;
}

/** Файлы сборки: куда класть и откуда качать; файлы без downloadUrl — в список «скачать вручную» */
async function resolvePackFiles(manifest) {
  const entries = (manifest.files || []).filter((x) => x && x.projectID && x.fileID && x.required !== false);
  const files = await chunked(entries.map((x) => Number(x.fileID)), 500, async (ids) => (await api('/mods/files', { fileIds: ids })).data || []);
  const mods = await chunked([...new Set(entries.map((x) => Number(x.projectID)))], 500, async (ids) => (await api('/mods', { modIds: ids, filterPcOnly: true })).data || []);
  const modById = new Map(mods.map((m) => [m.id, m]));
  const fileById = new Map(files.map((f) => [f.id, f]));
  const ok = [];
  const blocked = [];
  for (const e of entries) {
    const f = fileById.get(Number(e.fileID));
    const m = modById.get(Number(e.projectID));
    const dir = CLASS_DIR[(m && m.classId) || 6] || 'mods';
    const name = (f && f.fileName) || `${e.projectID}-${e.fileID}.jar`;
    if (!f || !f.downloadUrl) {
      blocked.push({ name: (m && m.name) || name, file: name, dir, url: filePage(m && m.links && m.links.websiteUrl, e.fileID) });
      continue;
    }
    ok.push({ f, dir, name: M.cleanFileName(f.fileName, `${e.fileID}.jar`) });
  }
  return { ok, blocked };
}

/**
 * Сборка CurseForge как новая установка: загрузчик + файлы из manifest.json + overrides.
 * Возвращает { id, blocked } — blocked: файлы, которые автор разрешает скачать только с сайта.
 */
async function installModpack({ projectId, fileVersionId }, progress = () => {}, settings) {
  progress(0.01, U.msg('p.mrpack.resolve'));
  const pj = await api(`/mods/${encodeURIComponent(projectId)}`);
  const proj = pj.data || {};
  const f = await pickFile(projectId, fileVersionId, null, 'modpack');
  if (!f) throw U.err('err.mrpack.noVersion');
  if (f.fileLength && f.fileLength > PACK_MAX) throw U.err('err.tooLarge', { size: (f.fileLength / 1048576).toFixed(1) });
  const tmp = path.join(P.tmp(), 'cfpack', M.cleanFileName(f.fileName, `${f.id}.zip`));
  progress(0.02, U.msg('p.mrpack.download'));
  await downloadFile(f, tmp, { maxSize: PACK_MAX, onProgress: (a, b) => progress(0.02 + 0.06 * (b ? a / b : 0), U.msg('p.mrpack.download')) });

  let zip;
  let manifest;
  try {
    zip = new AdmZip(tmp);
    manifest = JSON.parse(zip.readAsText('manifest.json'));
  } catch (e) {
    throw U.err('err.mrpack.bad', null, e);
  }
  if (!manifest || !manifest.minecraft || !Array.isArray(manifest.files)) throw U.err('err.mrpack.bad');

  const L = await C.loaderRequest(packDeps(manifest));
  const id = await C.uniqueId(`${proj.slug || 'modpack'}-${manifest.version || f.id}`);
  const gameDir = path.join(P.instances(), id);
  const conf = settings || (await store.getConfig());
  const created = [];
  let blocked = [];
  try {
    progress(0.04, U.msg('p.mrpack.resolve'));
    const resolved = await resolvePackFiles(manifest);
    blocked = resolved.blocked;

    // 1. загрузчик
    progress(0.08, U.msg('p.mrpack.loader', { name: L.kind }));
    const base = await Loaders.install(L.req, (x, t) => progress(0.08 + 0.42 * Math.min(1, Math.max(0, x)), t || U.msg('p.mrpack.loader', { name: L.kind })), conf);

    // 2. своя установка поверх загрузчика
    const vdir = path.join(P.versions(), id);
    created.push(vdir, gameDir);
    await U.writeJson(path.join(vdir, id + '.json'), {
      id,
      inheritsFrom: base,
      type: 'release',
      time: new Date().toISOString(),
      releaseTime: new Date().toISOString(),
      neoLoader: L.loader,
      neoMc: L.mc,
      neoIsolated: true,
      neoModpack: { source: 'curseforge', projectId: String(proj.id || projectId), versionId: String(f.id), title: proj.name || manifest.name || '', version: manifest.version || '', icon: (proj.logo && (proj.logo.thumbnailUrl || proj.logo.url)) || '' },
    });
    await fs.promises.mkdir(gameDir, { recursive: true });

    // 3. файлы сборки
    const files = resolved.ok;
    let done = 0;
    progress(0.5, U.msg('p.mrpack.files', { done: 0, total: files.length }));
    await U.pool(files, 6, async (x) => {
      await downloadFile(x.f, C.safeJoin(gameDir, `${x.dir}/${x.name}`));
      done++;
      progress(0.5 + 0.45 * (done / Math.max(1, files.length)), U.msg('p.mrpack.files', { done, total: files.length }));
    });

    // 4. overrides
    progress(0.96, U.msg('p.mrpack.overrides'));
    const prefix = String(manifest.overrides || 'overrides').replace(/\\/g, '/').replace(/\/+$/, '') + '/';
    for (const e of zip.getEntries()) {
      const n = e.entryName.replace(/\\/g, '/');
      if (!n.startsWith(prefix) || e.isDirectory) continue;
      const dest = C.safeJoin(gameDir, n.slice(prefix.length));
      await fs.promises.mkdir(path.dirname(dest), { recursive: true });
      await fs.promises.writeFile(dest, e.getData());
    }
    // папки для файлов, которые нужно положить вручную
    for (const b of blocked) await fs.promises.mkdir(path.join(gameDir, b.dir), { recursive: true }).catch(() => {});
  } catch (e) {
    for (const d of created) await fs.promises.rm(d, { recursive: true, force: true }).catch(() => {});
    throw e;
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
  progress(1, U.msg('p.installed'));
  return { id, blocked };
}

module.exports = { search, categories, project, install, installModpack, available, packDeps, resolvePackFiles, toHit, FILE_HOSTS };
