'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const AdmZip = require('adm-zip');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const Meta = require('./instmeta.cjs');
const catalog = require('./catalog.cjs');

/* ---------- правила ---------- */
function ruleMatches(rule, features) {
  if (rule.os) {
    const o = U.osInfo();
    if (rule.os.name && rule.os.name !== o.name) return false;
    if (rule.os.arch && rule.os.arch !== o.arch) return false;
    if (rule.os.version) {
      try {
        if (!new RegExp(rule.os.version).test(os.release())) return false;
      } catch {
        /* ignore */
      }
    }
  }
  if (rule.features) {
    for (const [k, v] of Object.entries(rule.features)) if (!!features[k] !== v) return false;
  }
  return true;
}

function rulesAllow(rules, features = {}) {
  if (!rules || !rules.length) return true;
  let allowed = false;
  for (const r of rules) if (ruleMatches(r, features)) allowed = r.action === 'allow';
  return allowed;
}

/* ---------- maven ---------- */
function parseName(name) {
  let ext = 'jar';
  let n = name;
  const at = n.indexOf('@');
  if (at >= 0) {
    ext = n.slice(at + 1);
    n = n.slice(0, at);
  }
  const [group, artifact, version, classifier] = n.split(':');
  return { group, artifact, version, classifier, ext };
}

function mavenPath(name, classifierOverride) {
  const p = parseName(name);
  const cls = classifierOverride || p.classifier;
  return `${p.group.replace(/\./g, '/')}/${p.artifact}/${p.version}/${p.artifact}-${p.version}${cls ? '-' + cls : ''}.${p.ext}`;
}

/* ---------- версии ---------- */
/** папка установки: id проверен, путь гарантированно внутри versions/ */
function versionDir(id) {
  Meta.checkId(id);
  const root = path.resolve(P.versions());
  const dir = path.resolve(root, id);
  if (path.dirname(dir) !== root) throw U.err('err.ver.badId');
  return dir;
}

async function resolveVersion(id, depth = 0) {
  // inheritsFrom берётся из файла версии — его тоже проверяем, и цепочку ограничиваем (без зацикливания)
  if (depth > 8) throw U.err('err.ver.badId');
  const file = path.join(versionDir(id), id + '.json');
  const j = JSON.parse(await fs.promises.readFile(file, 'utf8'));
  // «jar» из файла версии — имя другой версии; чужой файл не должен увести путь к .jar за пределы versions/
  if (j.jar !== undefined && j.jar !== null && j.jar !== '') Meta.checkId(String(j.jar));
  if (!j.inheritsFrom) return { ...j, _chain: [id], _jarId: j.jar || id };
  const parent = await resolveVersion(String(j.inheritsFrom), depth + 1);
  const merged = { ...parent, ...j };
  merged.libraries = [...(j.libraries || []), ...(parent.libraries || [])];
  if (parent.arguments || j.arguments) {
    merged.arguments = {
      game: [...(parent.arguments?.game || []), ...(j.arguments?.game || [])],
      jvm: [...(parent.arguments?.jvm || []), ...(j.arguments?.jvm || [])],
    };
  }
  merged._chain = [id, ...parent._chain];
  merged._jarId = j.jar || parent._jarId;
  merged.id = j.id || id;
  return merged;
}

function collectLibs(v, features = {}) {
  const o = U.osInfo();
  const bits = o.arch === 'x86' ? '32' : '64';
  const out = [];
  const seen = new Set();
  for (const lib of v.libraries || []) {
    if (!rulesAllow(lib.rules, features)) continue;
    const pn = parseName(lib.name);
    // классические natives (до 1.19)
    if (lib.natives && lib.natives[o.name]) {
      const cls = lib.natives[o.name].replace('${arch}', bits);
      const dl = lib.downloads?.classifiers?.[cls];
      const rel = dl?.path || mavenPath(lib.name, cls);
      out.push({
        name: lib.name + ':' + cls,
        path: rel,
        url: dl?.url ?? (lib.url || 'https://libraries.minecraft.net/') + rel,
        sha1: dl?.sha1,
        size: dl?.size,
        extract: true,
        exclude: lib.extract?.exclude || [],
        classpath: false,
      });
      if (!lib.downloads?.artifact) continue;
    } else if (lib.natives) {
      if (!lib.downloads?.artifact) continue;
    }
    const art = lib.downloads?.artifact;
    const rel = art?.path || mavenPath(lib.name);
    const key = `${pn.group}:${pn.artifact}:${pn.classifier || ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const base = lib.url ? (lib.url.endsWith('/') ? lib.url : lib.url + '/') : 'https://libraries.minecraft.net/';
    out.push({
      name: lib.name,
      path: rel,
      url: art ? art.url : base + rel,
      sha1: art?.sha1,
      size: art?.size,
      extract: !!pn.classifier && pn.classifier.startsWith('natives'),
      exclude: ['META-INF/'],
      classpath: true,
    });
  }
  return out;
}

function libFile(l) {
  return path.join(P.libraries(), l.path);
}

/* ---------- установка файлов ---------- */
async function installVanilla(id, progress = () => {}) {
  const dir = versionDir(id);
  const jsonPath = path.join(dir, id + '.json');
  if (!(await U.exists(jsonPath))) {
    const cat = await catalog.vanilla();
    const entry = cat.versions.find((v) => v.id === id);
    if (!entry) throw U.err('err.ver.notInManifest', { id });
    progress(0.02, U.msg('p.versionJson'));
    const j = await U.fetchJson(entry.url);
    await U.writeJson(jsonPath, j);
  }
  await ensureFiles(id, progress);
}

async function ensureFiles(id, progress = () => {}) {
  const v = await resolveVersion(id);
  const sub = (a, b) => (f, t) => progress(a + (b - a) * Math.min(1, Math.max(0, f)), t);

  // клиентский jar
  const jarId = v._jarId;
  const jarPath = path.join(P.versions(), jarId, jarId + '.jar');
  const client = v.downloads?.client;
  if (client) {
    progress(0.05, U.msg('p.client'));
    await U.download(client.url, jarPath, { sha1: client.sha1, size: client.size });
  } else if (!(await U.exists(jarPath))) {
    throw U.err('err.launch.jarMissing', { id: jarId });
  }

  // библиотеки
  const libs = collectLibs(v);
  const lp = sub(0.1, 0.4);
  let done = 0;
  await U.pool(libs, 6, async (l) => {
    const dest = libFile(l);
    if (!l.url) {
      if (!(await U.exists(dest))) throw U.err('err.ver.libMissing', { name: l.name });
    } else {
      await U.download(l.url, dest, { sha1: l.sha1, size: l.size });
    }
    done++;
    lp(done / libs.length, U.msg('p.libs', { a: done, b: libs.length }));
  });

  // конфиг логирования (защита от log4shell)
  const lg = v.logging?.client;
  if (lg?.file) {
    await U.download(lg.file.url, path.join(P.assets(), 'log_configs', lg.file.id), { sha1: lg.file.sha1 });
  }

  // ассеты
  if (v.assetIndex) {
    const ai = v.assetIndex;
    const idxPath = path.join(P.assets(), 'indexes', ai.id + '.json');
    await U.download(ai.url, idxPath, { sha1: ai.sha1 });
    const index = JSON.parse(await fs.promises.readFile(idxPath, 'utf8'));
    const objs = [...new Map(Object.values(index.objects).map((o) => [o.hash, o])).values()];
    const ap = sub(0.4, 0.98);
    let ad = 0;
    await U.pool(objs, 12, async (o) => {
      const h2 = o.hash.slice(0, 2);
      await U.download(`https://resources.download.minecraft.net/${h2}/${o.hash}`, path.join(P.assets(), 'objects', h2, o.hash), { size: o.size });
      ad++;
      if (ad % 25 === 0 || ad === objs.length) ap(ad / objs.length, U.msg('p.assets', { a: ad, b: objs.length }));
    });
    // старые версии: virtual / map_to_resources
    if (index.virtual) {
      const vdir = path.join(P.assets(), 'virtual', 'legacy');
      for (const [name, o] of Object.entries(index.objects)) {
        const dest = path.join(vdir, ...name.split('/'));
        if (await U.exists(dest)) continue;
        await fs.promises.mkdir(path.dirname(dest), { recursive: true });
        await fs.promises.copyFile(path.join(P.assets(), 'objects', o.hash.slice(0, 2), o.hash), dest);
      }
    }
  }
  progress(1, U.msg('p.done'));
}

/** Распаковка natives. Возвращает путь к каталогу. */
async function extractNatives(id, v) {
  const dir = path.join(P.versions(), id, 'natives');
  const libs = collectLibs(v).filter((l) => l.extract);
  const stamp = libs.map((l) => l.path).join('|');
  const marker = path.join(dir, '.neo-natives');
  try {
    if ((await fs.promises.readFile(marker, 'utf8')) === stamp) return dir;
  } catch {
    /* extract */
  }
  await fs.promises.rm(dir, { recursive: true, force: true }).catch(() => {});
  await fs.promises.mkdir(dir, { recursive: true });
  for (const l of libs) {
    try {
      const zip = new AdmZip(libFile(l));
      for (const e of zip.getEntries()) {
        if (e.isDirectory) continue;
        const n = e.entryName;
        if ((l.exclude || []).some((x) => n.startsWith(x))) continue;
        if (!/\.(dll|so|dylib|jnilib|sha1)$/i.test(n) && !/\.so\.\d/.test(n)) continue;
        if (/\.sha1$/i.test(n)) continue;
        await fs.promises.writeFile(path.join(dir, path.basename(n)), e.getData());
      }
    } catch (e) {
      /* повреждённый архив — игра сама сообщит */
    }
  }
  await fs.promises.writeFile(marker, stamp);
  return dir;
}

/* ---------- установленные версии ---------- */
function classify(j) {
  const id = j.id || '';
  const text = id.toLowerCase();
  if (j.neoLoader) return j.neoLoader;
  if (text.includes('neoforge')) return 'neoforge';
  if (text.includes('forge')) return 'forge';
  if (text.includes('fabric-loader')) return 'fabric';
  if (text.includes('quilt-loader')) return 'quilt';
  if (text.includes('optifine')) return 'optifine';
  return 'vanilla';
}

/** Адрес баннера для интерфейса (протокол neo-media, см. main.cjs) */
function bannerOf(meta) {
  const b = meta && meta.banner;
  return b && b.file ? { url: `neo-media://banner/${encodeURIComponent(b.file)}`, kind: b.kind === 'video' ? 'video' : 'image' } : undefined;
}

async function listInstalled(conf) {
  const metaAll = await Meta.all();
  let dirs = [];
  try {
    dirs = await fs.promises.readdir(P.versions(), { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const d of dirs) {
    if (!d.isDirectory()) continue;
    if (metaAll[d.name] && metaAll[d.name].hiddenBase) continue;
    const jp = path.join(P.versions(), d.name, d.name + '.json');
    try {
      const j = JSON.parse(await fs.promises.readFile(jp, 'utf8'));
      const st = await fs.promises.stat(jp);
      out.push({
        id: d.name,
        type: j.type || 'release',
        loader: classify(j),
        mc: j.neoMc || j.inheritsFrom || j.id || d.name,
        pack: j.neoModpack && typeof j.neoModpack === 'object' ? { title: String(j.neoModpack.title || ''), icon: String(j.neoModpack.icon || '') } : undefined,
        releaseTime: j.releaseTime || null,
        installedAt: st.mtimeMs,
        customDir: !!(metaAll[d.name] && metaAll[d.name].gameDir),
        gameDir: dirFor(d.name, j, metaAll[d.name], conf),
        banner: bannerOf(metaAll[d.name]),
        title: (metaAll[d.name] && metaAll[d.name].title) || undefined,
        icon: (metaAll[d.name] && metaAll[d.name].icon) || undefined,
      });
    } catch {
      /* пропускаем мусор */
    }
  }
  out.sort((a, b) => b.installedAt - a.installedAt);
  return out;
}


/** Папка игры по уже прочитанному JSON версии и настройкам установки */
function dirFor(id, j, meta, conf) {
  if (meta && meta.gameDir) return meta.gameDir;
  if ((conf && conf.isolate) || (j && j.neoIsolated)) return path.join(P.instances(), id);
  return P.root();
}

/**
 * Папка игры установки: своя папка, выбранная пользователем; иначе instances/<id>
 * (отдельные папки включены или это сборка); иначе общая папка лаунчера.
 */
async function gameDirOf(id, conf) {
  const vdir = versionDir(id);
  const meta = await Meta.get(id);
  let j = null;
  try {
    j = JSON.parse(await fs.promises.readFile(path.join(vdir, id + '.json'), 'utf8'));
  } catch {
    /* нет файла — общая папка */
  }
  return dirFor(id, j, meta, conf);
}

async function createCustomInstallation({ name, mc }) {
  name = String(name || '').trim();
  mc = String(mc || '').trim();
  if (!/^[A-Za-z0-9._-]{1,48}$/.test(name)) throw U.err('err.ver.badName');
  if (!/^[A-Za-z0-9._-]{1,48}$/.test(mc)) throw U.err('err.ver.badMc');
  const target = path.join(P.versions(), name);
  if (await U.exists(path.join(target, name + '.json'))) throw U.err('err.ver.exists');
  await installVanilla(mc);
  const baseJsonPath = path.join(P.versions(), mc, mc + '.json');
  const base = JSON.parse(await fs.promises.readFile(baseJsonPath, 'utf8'));
  const custom = { id: name, inheritsFrom: mc, type: base.type || 'release', releaseTime: base.releaseTime || null, time: new Date().toISOString() };
  await fs.promises.mkdir(target, { recursive: true });
  await U.writeJson(path.join(target, name + '.json'), custom);
  return name;
}

async function removeVersion(id) {
  const dir = versionDir(id);
  // каталог instances (миры, моды, настройки) намеренно НЕ удаляем
  await fs.promises.rm(dir, { recursive: true, force: true });
  await Meta.forget(id).catch(() => {});
}

module.exports = {
  versionDir,
  gameDirOf,
  rulesAllow, parseName, mavenPath, resolveVersion, collectLibs, libFile,
  installVanilla, ensureFiles, extractNatives, listInstalled, createCustomInstallation, removeVersion, classify,
};
