'use strict';
const fs = require('fs');
const path = require('path');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const AdmZip = require('adm-zip');
const store = require('./store.cjs');

const API = 'https://api.modrinth.com/v2';
// Файлы проектов Modrinth раздаются только с доменов modrinth.com (cdn.modrinth.com и т.п.)
const MODRINTH_FILE_HOSTS = ['modrinth.com'];
const AI = require('./assistant.cjs');

/** скачивание файла Modrinth: прямой CDN, при недоступности — то же самое через зеркало нашего сервера.
 *  Подмена исключена: ссылка берётся только из ответов api.modrinth.com, SHA-1 сверяется при записи. */
async function dlFile(file, dest, extra = {}) {
  const opts = { sha1: file.hashes.sha1, size: file.size, allowedHosts: MODRINTH_FILE_HOSTS, ...extra };
  try {
    return await U.download(file.url, dest, opts);
  } catch (e) {
    const base = AI.serverUrl();
    if (e.fatal || !base) throw e;
    let again = null;
    try {
      return await U.download(`${base}/v1/cdn?u=${encodeURIComponent(file.url)}`, dest, { ...opts, allowedHosts: undefined });
    } catch (e2) {
      again = e2;
    }
    throw again || e;
  }
}
const SHADER_MAX_SIZE = 512 * 1024 * 1024;

/** Имя файла без путей и опасных символов */
function cleanFileName(name, fallback) {
  const base = path.basename(String(name || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').trim();
  return base || fallback;
}

/** Выбор файла версии Modrinth с обязательной проверкой источника и контрольной суммы */
function pickFile(ver, exts) {
  const files = (ver.files || []).filter((f) => f && f.url && exts.some((x) => String(f.filename || '').toLowerCase().endsWith(x)));
  const file = files.find((f) => f.primary) || files[0];
  if (!file) return null;
  if (!U.hostAllowed(file.url, MODRINTH_FILE_HOSTS)) throw U.err('err.untrustedUrl', { url: file.url });
  if (!file.hashes || !/^[0-9a-f]{40}$/i.test(file.hashes.sha1 || '')) throw U.err('err.noChecksum', { file: file.filename });
  return file;
}

async function context(versionId) {
  const v = await V.resolveVersion(versionId);
  const mc = v._chain[v._chain.length - 1];
  const loader = V.classify(v);
  const conf = await store.getConfig();
  const gameDir = await V.gameDirOf(versionId, conf);
  return { mc, loader, gameDir, modsDir: path.join(gameDir, 'mods') };
}

/** Quilt запускает моды Fabric: для Quilt подходят оба (версии под Quilt — в приоритете) */
const loadersFor = (loader) => (loader === 'quilt' ? ['quilt', 'fabric'] : [loader]);

function supported(loader) {
  return ['fabric', 'forge', 'neoforge', 'quilt'].includes(loader);
}

async function search({ versionId, query, offset = 0 }) {
  const { mc, loader } = await context(versionId);
  if (!supported(loader)) throw U.err('err.mods.noLoader');
  const facets = [['project_type:mod'], [`versions:${mc}`], loadersFor(loader).map((l) => `categories:${l}`)];
  const url = `${API}/search?query=${encodeURIComponent(query || '')}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=20&offset=${offset}&index=${query ? 'relevance' : 'downloads'}`;
  const j = await U.fetchJson(url);
  return {
    total: j.total_hits,
    hits: j.hits.map((h) => ({
      id: h.project_id,
      slug: h.slug,
      title: h.title,
      description: h.description,
      icon: h.icon_url,
      author: h.author,
      downloads: h.downloads,
    })),
  };
}

/** Конкретная версия проекта, выбранная пользователем: проверяем, что она от этого проекта и подходит установке */
async function pinnedVersion(projectId, fileVersionId, ctx, needLoader) {
  const ver = await U.fetchJson(`${API}/version/${encodeURIComponent(fileVersionId)}`);
  const okProject = ver && (ver.project_id === projectId);
  const okMc = Array.isArray(ver && ver.game_versions) && ver.game_versions.includes(ctx.mc);
  const okLoader = !needLoader || (Array.isArray(ver && ver.loaders) && loadersFor(ctx.loader).some((l) => ver.loaders.includes(l)));
  if (!okProject || !okMc || !okLoader) return null;
  return ver;
}

async function installOne(projectId, ctx, done, depth = 0, onProgress, fileVersionId) {
  if (done.has(projectId) || depth > 3) return [];
  done.add(projectId);
  let ver = null;
  if (depth === 0 && fileVersionId) {
    ver = await pinnedVersion(projectId, fileVersionId, ctx, true);
    if (!ver) throw U.err('err.mods.noVersion', { mc: ctx.mc, loader: ctx.loader });
  } else {
    const q = `game_versions=${encodeURIComponent(JSON.stringify([ctx.mc]))}&loaders=${encodeURIComponent(JSON.stringify(loadersFor(ctx.loader)))}`;
    const versions = await U.fetchJson(`${API}/project/${encodeURIComponent(projectId)}/version?${q}`);
    if (!Array.isArray(versions) || !versions.length) throw U.err('err.mods.noVersion', { mc: ctx.mc, loader: ctx.loader });
    const own = versions.filter((x) => (x.loaders || []).includes(ctx.loader));
    const pool = own.length ? own : versions;
    ver = pool.find((x) => x.version_type === 'release') || pool[0];
  }
  const file = pickFile(ver, ['.jar']);
  if (!file) throw U.err('err.mods.noFile');
  const name = cleanFileName(file.filename, projectId + '.jar');
  await dlFile(file, path.join(ctx.modsDir, name), {
    onProgress: depth === 0 && onProgress ? (a, b) => onProgress(b ? a / b : 0) : undefined,
  });
  // обязательные зависимости качаются параллельно
  const deps = (ver.dependencies || []).filter((d) => d.dependency_type === 'required' && d.project_id);
  const sub = await Promise.all(deps.map((d) => installOne(d.project_id, ctx, done, depth + 1).catch(() => []))); // зависимость необязательна для успеха
  return [name, ...sub.flat()];
}

async function install({ versionId, projectId, fileVersionId }, onProgress) {
  const ctx = await context(versionId);
  if (!supported(ctx.loader)) throw U.err('err.mods.noLoader');
  return installOne(projectId, ctx, new Set(), 0, onProgress, fileVersionId);
}

/** Расширение файлов по типу контента */
const KIND_EXT = { mod: /\.jar$/i, shader: /\.zip$/i, resourcepack: /\.zip$/i, modpack: /\.mrpack$/i };

/**
 * Карточка проекта Modrinth для окна проекта: описание и версии файлов.
 * С versionId — только версии, подходящие этой установке; без него — все (для сборок).
 */
async function project({ versionId, projectId, kind = 'mod' }) {
  const ctx = versionId ? await context(versionId) : null;
  const id = encodeURIComponent(String(projectId || ''));
  let q = '';
  if (ctx) {
    const gv = `game_versions=${encodeURIComponent(JSON.stringify([ctx.mc]))}`;
    q = kind === 'mod' && supported(ctx.loader) ? `${gv}&loaders=${encodeURIComponent(JSON.stringify(loadersFor(ctx.loader)))}` : gv;
  }
  const [p, versions] = await Promise.all([U.fetchJson(`${API}/project/${id}`), U.fetchJson(`${API}/project/${id}/version${q ? '?' + q : ''}`).catch(() => [])]);
  const ext = KIND_EXT[kind] || KIND_EXT.mod;
  const list = (Array.isArray(versions) ? versions : []).filter((v) => (v.files || []).some((f) => ext.test(f.filename || '')));
  return {
    id: p.id,
    slug: p.slug,
    title: p.title,
    description: p.description || '',
    body: String(p.body || '').slice(0, 200000),
    icon: p.icon_url || null,
    downloads: p.downloads || 0,
    followers: p.followers || 0,
    categories: [...(p.categories || []), ...(p.additional_categories || [])].filter((c) => !['fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine', 'canvas', 'vanilla', 'minecraft'].includes(c)),
    clientSide: p.client_side || 'unknown',
    serverSide: p.server_side || 'unknown',
    license: (p.license && (p.license.name || p.license.id)) || '',
    updated: p.updated || '',
    gallery: (p.gallery || []).filter((g) => g && g.url).slice(0, 12).map((g) => ({ url: g.url, title: g.title || '' })),
    links: { source: p.source_url || '', issues: p.issues_url || '', wiki: p.wiki_url || '', discord: p.discord_url || '' },
    versions: list.slice(0, 100).map((v) => ({
      id: v.id,
      name: v.name || v.version_number,
      number: v.version_number || '',
      type: v.version_type || 'release',
      date: v.date_published || '',
      downloads: v.downloads || 0,
      loaders: v.loaders || [],
      gameVersions: (v.game_versions || []).slice(-6),
    })),
  };
}


async function searchShaders({ versionId, query = '', offset = 0 }) {
  const { mc } = await context(versionId);
  const facets = [['project_type:shader'], [`versions:${mc}`]];
  const url = `${API}/search?query=${encodeURIComponent(query || '')}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=20&offset=${offset}&index=${query ? 'relevance' : 'downloads'}`;
  const j = await U.fetchJson(url);
  return { total: j.total_hits, hits: j.hits.map((h) => ({ id: h.project_id, slug: h.slug, title: h.title, description: h.description, icon: h.icon_url, author: h.author, downloads: h.downloads })) };
}

/** Проверка скачанного пакета шейдеров: целостный ZIP (CRC всех записей) с каталогом shaders/ */
function validateShaderZip(file) {
  let zip;
  try {
    zip = new AdmZip(file);
  } catch (e) {
    throw U.err('err.shader.badZip', null, e);
  }
  const entries = zip.getEntries();
  if (!entries.length) throw U.err('err.shader.badZip');
  let hasShaders = false;
  for (const e of entries) {
    const n = e.entryName.replace(/\\/g, '/');
    if (n.startsWith('/') || n.split('/').includes('..')) throw U.err('err.shader.unsafeZip');
    if (/(^|\/)shaders\//i.test(n)) hasShaders = true;
    if (!e.isDirectory) {
      try {
        e.getData(); // распаковка с проверкой CRC
      } catch (err) {
        throw U.err('err.shader.badZip', null, err);
      }
    }
  }
  if (!hasShaders) throw U.err('err.shader.notShaderpack');
}

async function installShader({ versionId, projectId, fileVersionId }, emit = () => {}) {
  const report = (stage, percent) => emit({ projectId, stage, percent });
  report('resolve', 0);
  const ctx = await context(versionId);
  let ver;
  if (fileVersionId) {
    ver = await pinnedVersion(projectId, fileVersionId, ctx, false);
    if (!ver) throw U.err('err.shader.noVersion', { mc: ctx.mc });
  } else {
    const base = `${API}/project/${encodeURIComponent(projectId)}/version`;
    let versions = await U.fetchJson(`${base}?game_versions=${encodeURIComponent(JSON.stringify([ctx.mc]))}`);
    if (!Array.isArray(versions) || !versions.length) throw U.err('err.shader.noVersion', { mc: ctx.mc });
    versions = versions.filter((v) => (v.files || []).some((f) => /\.zip$/i.test(f.filename || '')));
    if (!versions.length) throw U.err('err.shader.noZip');
    ver = versions.find((x) => x.version_type === 'release') || versions[0];
  }
  const file = pickFile(ver, ['.zip']);
  if (!file) throw U.err('err.shader.noZip');
  if (file.size && file.size > SHADER_MAX_SIZE) throw U.err('err.tooLarge', { size: (file.size / 1048576).toFixed(1) });

  const shaderDir = path.join(ctx.gameDir, 'shaderpacks');
  await fs.promises.mkdir(shaderDir, { recursive: true });
  const name = cleanFileName(file.filename, projectId + '.zip');
  const dest = path.join(shaderDir, name);
  if (path.dirname(path.resolve(dest)) !== path.resolve(shaderDir)) throw U.err('err.badFileName');

  report('download', 0);
  await dlFile(file, dest, {
    maxSize: SHADER_MAX_SIZE,
    onProgress: (a, b) => report('download', b ? Math.min(0.99, a / b) : 0),
    validate: async (tmp) => {
      report('verify', 1);
      validateShaderZip(tmp);
    },
  });
  // файл мог остаться от прошлой установки — проверяем его тоже
  validateShaderZip(dest);
  report('done', 1);
  return { file: name, version: ver.version_number || ver.name || '', dir: shaderDir };
}

async function listShaders(versionId) {
  const { gameDir } = await context(versionId);
  const dir = path.join(gameDir, 'shaderpacks');
  try {
    const out = [];
    for (const f of await fs.promises.readdir(dir)) {
      if (!/\.zip$/i.test(f)) continue;
      const st = await fs.promises.stat(path.join(dir, f));
      if (st.isFile()) out.push({ file: f, size: st.size });
    }
    return out.sort((a, b) => a.file.localeCompare(b.file));
  } catch {
    return [];
  }
}

async function removeShader({ versionId, file }) {
  const { gameDir } = await context(versionId);
  await fs.promises.rm(path.join(gameDir, 'shaderpacks', safeName(file)), { force: true });
  return listShaders(versionId);
}

async function listInstalled(versionId) {
  const { modsDir } = await context(versionId);
  try {
    const files = await fs.promises.readdir(modsDir);
    const out = [];
    for (const f of files) {
      if (!/\.jar(\.disabled)?$/i.test(f)) continue;
      const st = await fs.promises.stat(path.join(modsDir, f));
      out.push({ file: f, size: st.size, enabled: !f.endsWith('.disabled') });
    }
    return out.sort((a, b) => a.file.localeCompare(b.file));
  } catch {
    return [];
  }
}

function safeName(f) {
  if (!f || f.includes('/') || f.includes('\\') || f.includes('..')) throw U.err('err.badFileName');
  return f;
}

async function remove({ versionId, file }) {
  const { modsDir } = await context(versionId);
  await fs.promises.rm(path.join(modsDir, safeName(file)), { force: true });
}

async function toggle({ versionId, file }) {
  const { modsDir } = await context(versionId);
  const from = path.join(modsDir, safeName(file));
  const to = file.endsWith('.disabled') ? from.slice(0, -'.disabled'.length) : from + '.disabled';
  await fs.promises.rename(from, to);
}

/* ---------- обновления модов (Modrinth, по SHA-1 файлов) ---------- */
const postJson = (url, body) => U.fetchJson(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const newer = (a, b) => Date.parse(a.date_published || 0) > Date.parse(b.date_published || 0);

/**
 * Для каждого мода установки: проект Modrinth, текущая и новейшая подходящая версия.
 * Моды не с Modrinth (или собранные вручную) — без проекта, их не трогаем.
 * Бета не предлагается вместо релиза: если стоит релиз, ищем новейший релиз.
 */
async function checkUpdates(versionId) {
  const ctx = await context(versionId);
  const files = await listInstalled(versionId);
  if (!files.length) return [];
  const hashes = {};
  await Promise.all(files.map(async (f) => (hashes[f.file] = await U.sha1File(path.join(ctx.modsDir, f.file)).catch(() => null))));
  const list = Object.values(hashes).filter(Boolean);
  if (!list.length) return files.map((f) => ({ ...f }));
  const loaders = loadersFor(ctx.loader);
  const [cur, latest] = await Promise.all([
    postJson(`${API}/version_files`, { hashes: list, algorithm: 'sha1' }),
    postJson(`${API}/version_files/update`, { hashes: list, algorithm: 'sha1', loaders, game_versions: [ctx.mc] }).catch(() => ({})),
  ]);
  const ids = [...new Set(Object.values(cur || {}).map((v) => v.project_id))];
  const projects = ids.length ? await U.fetchJson(`${API}/projects?ids=${encodeURIComponent(JSON.stringify(ids))}`).catch(() => []) : [];
  const byId = new Map((projects || []).map((p) => [p.id, p]));
  const out = [];
  for (const f of files) {
    const h = hashes[f.file];
    const c = h && cur && cur[h];
    if (!c) {
      out.push({ ...f });
      continue;
    }
    let l = latest && latest[h];
    if (l && c.version_type === 'release' && l.version_type !== 'release') {
      // стоит релиз, а новейшая — бета: ищем новейший релиз
      const vs = await U.fetchJson(`${API}/project/${c.project_id}/version?game_versions=${encodeURIComponent(JSON.stringify([ctx.mc]))}&loaders=${encodeURIComponent(JSON.stringify(loaders))}`).catch(() => []);
      l = (vs || []).find((v) => v.version_type === 'release') || null;
    }
    const p = byId.get(c.project_id);
    const upd = l && l.id !== c.id && newer(l, c) && (l.files || []).some((x) => /\.jar$/i.test(x.filename || ''));
    out.push({
      ...f,
      projectId: c.project_id,
      title: p ? p.title : undefined,
      icon: p ? p.icon_url || '' : '',
      current: c.version_number,
      latest: upd ? l.version_number : undefined,
      latestId: upd ? l.id : undefined,
    });
  }
  return out;
}

/** Обновить моды: новый файл рядом (выключенный мод остаётся выключенным), старый удаляется */
async function updateMods({ versionId, items }, onProgress = () => {}) {
  const ctx = await context(versionId);
  const list = (Array.isArray(items) ? items : []).filter((i) => i && i.file && i.latestId).slice(0, 300);
  const files = await listInstalled(versionId);
  const done = [];
  const failed = [];
  let n = 0;
  for (const it of list) {
    const old = safeName(it.file);
    try {
      if (!files.some((f) => f.file === old)) throw U.err('err.badFileName');
      const ver = await U.fetchJson(`${API}/version/${encodeURIComponent(it.latestId)}`);
      if (!ver || (it.projectId && ver.project_id !== it.projectId)) throw U.err('err.mods.noVersion', { mc: ctx.mc, loader: ctx.loader });
      const file = pickFile(ver, ['.jar']);
      if (!file) throw U.err('err.mods.noFile');
      const disabled = old.endsWith('.disabled');
      const name = cleanFileName(file.filename, ver.project_id + '.jar') + (disabled ? '.disabled' : '');
      await dlFile(file, path.join(ctx.modsDir, name), {});
      if (name !== old) await fs.promises.rm(path.join(ctx.modsDir, old), { force: true });
      done.push({ from: old, to: name });
    } catch (e) {
      failed.push({ file: old, error: e.message });
    }
    onProgress(++n / list.length);
  }
  return { done, failed };
}

module.exports = { checkUpdates, updateMods, API, MODRINTH_FILE_HOSTS, cleanFileName, pickFile, pinnedVersion, supported, search, install, project, searchShaders, installShader, listShaders, removeShader, validateShaderZip, listInstalled, remove, toggle, context };
