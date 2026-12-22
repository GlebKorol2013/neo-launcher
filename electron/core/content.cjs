'use strict';
/* Каталог Modrinth: поиск сборок, модов, ресурспаков и шейдеров; установка ресурспаков и сборок (.mrpack) */
const fs = require('fs');
const path = require('path');
const AdmZip = require('adm-zip');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const M = require('./mods.cjs');
const store = require('./store.cjs');
const Loaders = require('./loaders.cjs');
const catalog = require('./catalog.cjs');

const API = M.API;
const TYPES = ['modpack', 'mod', 'resourcepack', 'shader'];
const SORTS = ['relevance', 'downloads', 'follows', 'newest', 'updated'];
const LOADERS = {
  modpack: ['fabric', 'forge', 'neoforge', 'quilt'],
  mod: ['fabric', 'forge', 'neoforge', 'quilt'],
  shader: ['iris', 'optifine', 'canvas', 'vanilla'],
  resourcepack: [],
};
const ALL_LOADERS = ['babric', 'legacy-fabric', 'ornithe', 'nilloader', 'java-agent', 'bta-babric', 'risugami', 'fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine', 'canvas', 'vanilla', 'minecraft', 'liteloader', 'rift', 'modloader', 'datapack', 'bukkit', 'paper', 'spigot', 'purpur', 'folia', 'velocity', 'bungeecord', 'waterfall', 'sponge'];
// по спецификации .mrpack файлы можно скачивать только с этих доменов
const MRPACK_HOSTS = ['modrinth.com', 'github.com', 'githubusercontent.com', 'gitlab.com'];
const PACK_MAX = 1024 * 1024 * 1024;
const RP_MAX = 512 * 1024 * 1024;

const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40);
const strList = (a, max = 40) => (Array.isArray(a) ? a.map(String).filter((x) => /^[\w.\-+ ]{1,40}$/.test(x)).slice(0, max) : []);

/** Поиск по каталогу Modrinth с фильтрами (фасеты: внутри группы — ИЛИ, между группами — И) */
async function search(q = {}) {
  const type = TYPES.includes(q.type) ? q.type : 'mod';
  const facets = [[`project_type:${type}`]];
  const versions = strList(q.versions);
  if (versions.length) facets.push(versions.map((v) => `versions:${v}`));
  const loaders = strList(q.loaders).filter((l) => (LOADERS[type] || []).includes(l));
  if (loaders.length) facets.push(loaders.map((l) => `categories:${l}`));
  for (const c of strList(q.categories).map(slug).filter(Boolean)) facets.push([`categories:${c}`]);
  const env = strList(q.env).filter((e) => e === 'client' || e === 'server');
  for (const e of env) facets.push([`${e}_side:required`, `${e}_side:optional`]);
  if (q.openSource) facets.push(['open_source:true']);
  const limit = Math.min(100, Math.max(1, parseInt(q.limit, 10) || 24));
  const offset = Math.max(0, parseInt(q.offset, 10) || 0);
  const sort = SORTS.includes(q.sort) ? q.sort : 'relevance';
  const url = `${API}/search?query=${encodeURIComponent(String(q.query || '').slice(0, 200))}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=${limit}&offset=${offset}&index=${sort}`;
  const j = await U.fetchJson(url);
  return {
    total: j.total_hits || 0,
    offset: j.offset || offset,
    limit,
    hits: (j.hits || []).map((h) => {
      const cats = h.display_categories || h.categories || [];
      return {
        id: h.project_id,
        slug: h.slug,
        type: h.project_type || type,
        title: h.title,
        description: h.description || '',
        icon: h.icon_url || null,
        author: h.author || '',
        downloads: h.downloads || 0,
        followers: h.follows || 0,
        categories: cats.filter((c) => !ALL_LOADERS.includes(c)),
        loaders: (h.categories || []).filter((c) => ALL_LOADERS.includes(c)),
        gameVersions: Array.isArray(h.versions) ? h.versions : [],
        updated: h.date_modified || '',
        color: typeof h.color === 'number' ? h.color : null,
      };
    }),
  };
}

let versionsCache = null;
/** Версии игры для фильтра (релизы + снапшоты/старые) */
async function gameVersions() {
  if (versionsCache && Date.now() - versionsCache.at < 3600e3) return versionsCache.list;
  const j = await U.fetchJson(`${API}/tag/game_version`);
  const list = (Array.isArray(j) ? j : []).map((v) => ({ version: String(v.version), type: String(v.version_type || 'release'), major: !!v.major, date: v.date || '' }));
  versionsCache = { at: Date.now(), list };
  return list;
}

/** Путь внутри папки установки без выхода за её пределы */
function safeJoin(root, rel) {
  const clean = String(rel || '').replace(/\\/g, '/');
  if (!clean || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean) || clean.split('/').some((x) => x === '..')) throw U.err('err.unsafePath', { path: clean.slice(0, 120) });
  const dest = path.resolve(root, clean);
  if (!dest.startsWith(path.resolve(root) + path.sep)) throw U.err('err.unsafePath', { path: clean.slice(0, 120) });
  return dest;
}

/* ---------- ресурспаки ---------- */
function validatePackZip(file) {
  let zip;
  try {
    zip = new AdmZip(file);
  } catch (e) {
    throw U.err('err.rp.badZip', null, e);
  }
  const names = zip.getEntries().map((e) => e.entryName.replace(/\\/g, '/'));
  if (!names.length) throw U.err('err.rp.badZip');
  if (names.some((n) => n.startsWith('/') || n.split('/').includes('..'))) throw U.err('err.shader.unsafeZip');
  if (!names.some((n) => /^([^/]+\/)?pack\.mcmeta$/i.test(n))) throw U.err('err.rp.notPack');
}

async function installResourcepack({ versionId, projectId, fileVersionId }, onProgress = () => {}) {
  const ctx = await M.context(versionId);
  let ver;
  if (fileVersionId) {
    ver = await M.pinnedVersion(projectId, fileVersionId, ctx, false);
    if (!ver) throw U.err('err.rp.noVersion', { mc: ctx.mc });
  } else {
    const list = await U.fetchJson(`${API}/project/${encodeURIComponent(projectId)}/version?game_versions=${encodeURIComponent(JSON.stringify([ctx.mc]))}`);
    const ok = (Array.isArray(list) ? list : []).filter((v) => (v.files || []).some((f) => /\.zip$/i.test(f.filename || '')));
    if (!ok.length) throw U.err('err.rp.noVersion', { mc: ctx.mc });
    ver = ok.find((v) => v.version_type === 'release') || ok[0];
  }
  const file = M.pickFile(ver, ['.zip']);
  if (!file) throw U.err('err.rp.noVersion', { mc: ctx.mc });
  if (file.size && file.size > RP_MAX) throw U.err('err.tooLarge', { size: (file.size / 1048576).toFixed(1) });
  const dir = path.join(ctx.gameDir, 'resourcepacks');
  const name = M.cleanFileName(file.filename, projectId + '.zip');
  const dest = path.join(dir, name);
  await U.download(file.url, dest, {
    sha1: file.hashes.sha1,
    size: file.size,
    allowedHosts: M.MODRINTH_FILE_HOSTS,
    maxSize: RP_MAX,
    onProgress: (a, b) => onProgress(b ? Math.min(0.99, a / b) : 0),
    validate: async (tmp) => validatePackZip(tmp),
  });
  onProgress(1);
  return { file: name, dir };
}

/* ---------- сборки (.mrpack) ---------- */
async function loaderRequest(deps) {
  const mc = String(deps.minecraft || '');
  if (!/^[\w.\-]{1,40}$/.test(mc)) throw U.err('err.mrpack.bad');
  if (deps['fabric-loader']) return { kind: 'fabric', loader: 'fabric', mc, req: { kind: 'fabric', mc, loader: String(deps['fabric-loader']) } };
  if (deps['quilt-loader']) return { kind: 'quilt', loader: 'quilt', mc, req: { kind: 'quilt', mc, loader: String(deps['quilt-loader']) } };
  if (deps.neoforge) {
    const v = String(deps.neoforge);
    const list = await catalog.neoforge().catch(() => []);
    const e = list.find((x) => x.version === v && x.mc === mc) || list.find((x) => x.version === v);
    return { kind: 'neoforge', loader: 'neoforge', mc, req: { kind: 'neoforge', mc, version: v, full: e ? e.full : v, legacy: e ? !!e.legacy : false } };
  }
  if (deps.forge) {
    const v = String(deps.forge);
    const list = await catalog.forge().catch(() => []);
    const e = list.find((x) => x.mc === mc && x.version === v);
    return { kind: 'forge', loader: 'forge', mc, req: { kind: 'forge', mc, version: v, full: e ? e.full : `${mc}-${v}` } };
  }
  return { kind: 'vanilla', loader: 'vanilla', mc, req: { kind: 'vanilla', mc } };
}

async function uniqueId(base) {
  let id = base.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 44) || 'modpack';
  const first = id;
  for (let n = 2; (await U.exists(path.join(P.versions(), id))) || (await U.exists(path.join(P.instances(), id))); n++) id = `${first}-${n}`;
  return id;
}

/**
 * Установка сборки Modrinth как новой установки: загрузчик + все файлы из modrinth.index.json + overrides.
 * progress(доля, текст) — общий прогресс.
 */
async function installModpack({ projectId, fileVersionId }, progress = () => {}, settings) {
  progress(0.01, U.msg('p.mrpack.resolve'));
  const pid = encodeURIComponent(String(projectId || ''));
  const proj = await U.fetchJson(`${API}/project/${pid}`);
  let ver;
  if (fileVersionId) {
    ver = await U.fetchJson(`${API}/version/${encodeURIComponent(fileVersionId)}`);
    if (!ver || ver.project_id !== proj.id) throw U.err('err.mrpack.noVersion');
  } else {
    const list = (await U.fetchJson(`${API}/project/${pid}/version`)) || [];
    const ok = list.filter((v) => (v.files || []).some((f) => /\.mrpack$/i.test(f.filename || '')));
    ver = ok.find((v) => v.version_type === 'release') || ok[0];
    if (!ver) throw U.err('err.mrpack.noVersion');
  }
  const file = M.pickFile(ver, ['.mrpack']);
  if (!file) throw U.err('err.mrpack.noVersion');
  if (file.size && file.size > PACK_MAX) throw U.err('err.tooLarge', { size: (file.size / 1048576).toFixed(1) });

  const tmp = path.join(P.tmp(), 'mrpack', M.cleanFileName(file.filename, proj.id + '.mrpack'));
  progress(0.02, U.msg('p.mrpack.download'));
  await U.download(file.url, tmp, {
    sha1: file.hashes.sha1,
    size: file.size,
    allowedHosts: M.MODRINTH_FILE_HOSTS,
    maxSize: PACK_MAX,
    onProgress: (a, b) => progress(0.02 + 0.06 * (b ? a / b : 0), U.msg('p.mrpack.download')),
  });

  let zip;
  let index;
  try {
    zip = new AdmZip(tmp);
    index = JSON.parse(zip.readAsText('modrinth.index.json'));
  } catch (e) {
    throw U.err('err.mrpack.bad', null, e);
  }
  try {
    return await installIndex(
      {
        index,
        zip,
        baseId: `${proj.slug || 'modpack'}-${ver.version_number || ''}`,
        meta: { projectId: proj.id, versionId: ver.id, title: proj.title || '', version: ver.version_number || '', icon: proj.icon_url || '' },
      },
      progress,
      settings
    );
  } finally {
    await fs.promises.rm(tmp, { force: true }).catch(() => {});
  }
}

/**
 * Установка по modrinth.index.json (сборка из каталога, файл .mrpack или «Поделиться сборкой»):
 * загрузчик → своя установка с папкой игры → файлы (только с доверенных хостов, с проверкой SHA-1) → overrides из zip.
 */
async function installIndex({ index, zip, baseId, meta, hosts }, progress = () => {}, settings) {
  if (!index || index.game !== 'minecraft' || !index.dependencies || !Array.isArray(index.files)) throw U.err('err.mrpack.bad');
  const allowed = hosts || MRPACK_HOSTS;
  const L = await loaderRequest(index.dependencies);
  const id = await uniqueId(baseId || 'modpack');
  const gameDir = path.join(P.instances(), id);
  const conf = settings || (await store.getConfig());
  const created = [];
  try {
    // 1. загрузчик
    progress(0.08, U.msg('p.mrpack.loader', { name: L.kind }));
    const base = await Loaders.install(L.req, (f, t) => progress(0.08 + 0.42 * Math.min(1, Math.max(0, f)), t || U.msg('p.mrpack.loader', { name: L.kind })), conf);

    // 2. своя установка поверх загрузчика — со своей папкой игры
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
      neoModpack: meta,
    });
    await fs.promises.mkdir(gameDir, { recursive: true });

    // 3. файлы сборки
    const files = index.files.filter((f) => f && f.path && !(f.env && f.env.client === 'unsupported'));
    let done = 0;
    progress(0.5, U.msg('p.mrpack.files', { done: 0, total: files.length }));
    await U.pool(files, 6, async (f) => {
      const dest = safeJoin(gameDir, f.path);
      const url = (f.downloads || []).find((u) => U.hostAllowed(u, allowed));
      if (!url) throw U.err('err.untrustedUrl', { url: String((f.downloads || [])[0] || f.path) });
      const sha1 = f.hashes && f.hashes.sha1;
      if (!/^[0-9a-f]{40}$/i.test(sha1 || '')) throw U.err('err.noChecksum', { file: f.path });
      await U.download(url, dest, { sha1, size: f.fileSize, allowedHosts: allowed });
      done++;
      progress(0.5 + 0.45 * (done / files.length), U.msg('p.mrpack.files', { done, total: files.length }));
    });

    // 4. overrides (сначала общие, затем клиентские)
    progress(0.96, U.msg('p.mrpack.overrides'));
    for (const prefix of zip ? ['overrides/', 'client-overrides/'] : []) {
      for (const e of zip.getEntries()) {
        const n = e.entryName.replace(/\\/g, '/');
        if (!n.startsWith(prefix) || e.isDirectory) continue;
        const dest = safeJoin(gameDir, n.slice(prefix.length));
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        await fs.promises.writeFile(dest, e.getData());
      }
    }
  } catch (e) {
    for (const d of created) await fs.promises.rm(d, { recursive: true, force: true }).catch(() => {});
    throw e;
  }
  progress(1, U.msg('p.installed'));
  return id;
}

module.exports = { search, gameVersions, installResourcepack, installModpack, installIndex, validatePackZip, safeJoin, loaderRequest, uniqueId, MRPACK_HOSTS };
