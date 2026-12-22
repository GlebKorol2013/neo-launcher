'use strict';
/*
 * «Почему вылетела игра?» и «Проверка сборки».
 * Причина ищется по большому куску лога и по свежему отчёту о сбое (crash-reports).
 * id модов читаются прямо из jar (fabric.mod.json, quilt.mod.json, mods.toml), поэтому лаунчер знает,
 * какой файл выключить или какой зависимости не хватает. Исправления — действия в один клик;
 * всё, что не распознано, объясняет помощник (у него есть доступ к логу и отчёту о сбое).
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const AdmZip = require('adm-zip');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const store = require('./store.cjs');

/** id загрузчиков и самой игры: их не ставят как моды */
const PLATFORM = new Set(['minecraft', 'java', 'fabricloader', 'fabric-loader', 'quilt_loader', 'quilted_fabric_api_placeholder', 'forge', 'neoforge', 'fml', 'javafml', 'lowcodefml', 'mixinextras']);
/** id мода → slug проекта на Modrinth (где они различаются) */
const SLUG = {
  fabric: 'fabric-api', 'fabric-api': 'fabric-api', 'fabric-api-base': 'fabric-api', 'quilted_fabric_api': 'qsl', cloth_config: 'cloth-config', 'cloth-config2': 'cloth-config', 'cloth-config': 'cloth-config',
  architectury: 'architectury-api', owo: 'owo-lib', yet_another_config_lib_v3: 'yacl', yet_another_config_lib: 'yacl', yacl: 'yacl', modmenu: 'modmenu',
  'fabric-language-kotlin': 'fabric-language-kotlin', fabric_language_kotlin: 'fabric-language-kotlin', kotlinforforge: 'kotlin-for-forge', forgeconfigapiport: 'forge-config-api-port',
  balm: 'balm', 'balm-fabric': 'balm', 'balm-forge': 'balm', 'balm-neoforge': 'balm', puzzleslib: 'puzzles-lib', collective: 'collective', geckolib: 'geckolib', geckolib3: 'geckolib',
  terrablender: 'terrablender', trinkets: 'trinkets', curios: 'curios', 'cardinal-components': 'cardinal-components-api', 'cardinal-components-base': 'cardinal-components-api',
  playeranimator: 'playeranimator', resourcefullib: 'resourceful-lib', resourcefulconfig: 'resourceful-config', jei: 'jei', rei: 'rei', roughlyenoughitems: 'rei', sodium: 'sodium', iris: 'iris', indium: 'indium',
  lithium: 'lithium', ferritecore: 'ferrite-core', supermartijn642corelib: 'supermartijn642s-core-lib', supermartijn642configlib: 'supermartijn642s-config-lib', bookshelf: 'bookshelf-lib',
  citadel: 'citadel', moonlight: 'moonlight', framework: 'framework', creativecore: 'creativecore', lithostitched: 'lithostitched', libipn: 'libipn', athena: 'athena-ctm', prism: 'prism-lib',
  cristellib: 'cristel-lib', azurelib: 'azurelib', placebo: 'placebo', fzzy_config: 'fzzy-config', sophisticatedcore: 'sophisticated-core', zeta: 'zeta', kotlinlangforge: 'kotlin-for-forge',
};
const ID_RE = /^[a-z][a-z0-9_\-]{1,63}$/;
const SLUG_RE = /^[a-z0-9][a-z0-9_\-]{0,63}$/;

/* ---------- id модов из jar ---------- */
function tomlIds(text) {
  const ids = [];
  const deps = [];
  // [[mods]] modId="x"
  for (const m of text.matchAll(/\[\[mods\]\][\s\S]*?modId\s*=\s*"([^"]+)"/g)) ids.push(m[1].toLowerCase());
  // [[dependencies.x]] modId="y" mandatory=true | type="required"
  for (const block of text.split(/\[\[dependencies\.[^\]]+\]\]/).slice(1)) {
    const head = block.split(/\n\s*\[/)[0];
    const id = (/modId\s*=\s*"([^"]+)"/.exec(head) || [])[1];
    if (!id) continue;
    const mandatory = /mandatory\s*=\s*true/.test(head) || /type\s*=\s*"required"/i.test(head);
    const side = (/side\s*=\s*"(\w+)"/i.exec(head) || [])[1] || 'BOTH';
    if (mandatory && side.toUpperCase() !== 'SERVER') deps.push({ id: id.toLowerCase(), range: (/versionRange\s*=\s*"([^"]*)"/.exec(head) || [])[1] || '' });
  }
  return { ids, deps };
}

/** Описание одного jar: id (с provides), название, обязательные зависимости */
function readJar(file) {
  const zip = new AdmZip(file);
  const txt = (n) => {
    const e = zip.getEntry(n);
    return e ? zip.readAsText(e) : null;
  };
  const out = { ids: [], name: '', deps: [], loader: '' };
  const fj = txt('fabric.mod.json');
  if (fj) {
    try {
      const j = JSON.parse(fj.replace(/^\uFEFF/, '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, ' '));
      if (j.id) out.ids.push(String(j.id).toLowerCase());
      for (const p of Array.isArray(j.provides) ? j.provides : []) out.ids.push(String(p).toLowerCase());
      out.name = String(j.name || j.id || '');
      for (const [id, range] of Object.entries(j.depends || {})) out.deps.push({ id: id.toLowerCase(), range: Array.isArray(range) ? range.join(' || ') : String(range) });
      out.loader = 'fabric';
    } catch {
      /* битый fabric.mod.json — игра скажет сама */
    }
  }
  const qj = txt('quilt.mod.json');
  if (qj && !out.ids.length) {
    try {
      const j = JSON.parse(qj).quilt_loader || {};
      if (j.id) out.ids.push(String(j.id).toLowerCase());
      for (const p of Array.isArray(j.provides) ? j.provides : []) out.ids.push(String(typeof p === 'object' ? p.id : p).toLowerCase());
      out.name = String((j.metadata && j.metadata.name) || j.id || '');
      for (const d of Array.isArray(j.depends) ? j.depends : []) {
        const id = typeof d === 'object' ? d.id : d;
        if (id && !(typeof d === 'object' && d.optional)) out.deps.push({ id: String(id).toLowerCase(), range: typeof d === 'object' ? String(d.versions || '*') : '*' });
      }
      out.loader = 'quilt';
    } catch {
      /* битый quilt.mod.json */
    }
  }
  const toml = txt('META-INF/neoforge.mods.toml') || txt('META-INF/mods.toml');
  if (toml && !out.ids.length) {
    const t = tomlIds(toml);
    out.ids.push(...t.ids);
    out.deps.push(...t.deps);
    out.name = (/displayName\s*=\s*"([^"]+)"/.exec(toml) || [])[1] || t.ids[0] || '';
    out.loader = 'forge';
  }
  out.ids = [...new Set(out.ids.filter(Boolean))];
  return out;
}

/** Все моды установки: файл, включён ли, id, название, зависимости */
async function modIndex(versionId) {
  const conf = await store.getConfig();
  const dir = path.join(await V.gameDirOf(versionId, conf), 'mods');
  let files = [];
  try {
    files = await fs.promises.readdir(dir);
  } catch {
    return { dir, mods: [] };
  }
  const mods = [];
  for (const f of files) {
    if (!/\.jar(\.disabled)?$/i.test(f)) continue;
    const full = path.join(dir, f);
    let st;
    try {
      st = await fs.promises.stat(full);
      if (!st.isFile() || st.size > 512 * 1048576) continue;
    } catch {
      continue;
    }
    let info = { ids: [], name: '', deps: [], loader: '' };
    try {
      info = readJar(full);
    } catch {
      /* не zip — оставляем без id */
    }
    mods.push({ file: f, enabled: !/\.disabled$/i.test(f), mtime: st.mtimeMs, ...info });
  }
  return { dir, mods };
}

/* ---------- разбор лога и отчёта о сбое ---------- */
async function newestCrashReport(versionId, since) {
  try {
    const conf = await store.getConfig();
    const dir = path.join(await V.gameDirOf(versionId, conf), 'crash-reports');
    let best = null;
    for (const f of await fs.promises.readdir(dir)) {
      if (!/\.txt$/i.test(f)) continue;
      const st = await fs.promises.stat(path.join(dir, f));
      if (st.mtimeMs >= since - 5000 && (!best || st.mtimeMs > best.t)) best = { f, t: st.mtimeMs, size: st.size };
    }
    if (!best) return '';
    const fd = await fs.promises.open(path.join(dir, best.f), 'r');
    try {
      const buf = Buffer.alloc(Math.min(best.size, 256 * 1024));
      await fd.read(buf, 0, buf.length, 0);
      return buf.toString('utf8');
    } finally {
      await fd.close();
    }
  } catch {
    return '';
  }
}

const uniq = (a) => [...new Set(a)];
const gb = (mb) => Math.round(mb / 1024);
const name = (idx, id) => (idx.mods.find((m) => m.ids.includes(id)) || {}).name || (idx.logNames && idx.logNames[id]) || id;

/**
 * Разбор вылета. Возвращает { key, vars, fixes[] }:
 *   key — понятное объяснение (crash.*), fixes — кнопки исправления:
 *   { kind: 'installMods', ids[], names[] } | { kind: 'disableMods', files[], names[] } |
 *   { kind: 'ram', mb } | { kind: 'javaAuto' } | { kind: 'relogin' } | { kind: 'openMods' }
 */
async function analyze({ versionId, lines = [], since = 0, accountType = '' }) {
  const report = await newestCrashReport(versionId, since);
  const text = `${lines.join('\n')}\n${report}`;
  const conf = await store.getConfig();
  let idx = { mods: [] };
  try {
    idx = await modIndex(versionId);
  } catch {
    /* установка без модов */
  }
  // имена модов, которых нет в папке, — из самого лога: «mod 'Fabric API' (fabric-api)»
  idx.logNames = {};
  for (const m of text.matchAll(/mod '([^'\n]{1,60})' \(([a-z0-9_.-]{1,64})\)/gi)) idx.logNames[m[2].toLowerCase()] = m[1];
  const enabled = idx.mods.filter((m) => m.enabled);
  const fileOf = (id) => enabled.filter((m) => m.ids.includes(id)).map((m) => m.file);
  const has = (id) => enabled.some((m) => m.ids.includes(id));
  const fixes = [];
  let key = null;
  const vars = {};

  // 1) не хватает модов-зависимостей (Fabric/Quilt и Forge/NeoForge)
  const missing = [];
  const outdated = [];
  for (const m of text.matchAll(/requires [^\n]*? of (?:mod '[^']*' \()?([a-z0-9_\-]+)\)?, which is missing/gi)) missing.push(m[1].toLowerCase());
  for (const m of text.matchAll(/- Install ([a-z0-9_\-]+), /gi)) missing.push(m[1].toLowerCase());
  for (const m of text.matchAll(/Mod ID: '([a-z0-9_\-]+)', Requested by: '[^']*', Expected range: '[^']*', Actual version: '([^']*)'/gi)) (m[2] === '[MISSING]' ? missing : outdated).push(m[1].toLowerCase());
  for (const m of text.matchAll(/requires [^\n]*? of (?:mod '[^']*' \()?([a-z0-9_\-]+)\)?, but only the wrong version is present/gi)) outdated.push(m[1].toLowerCase());
  for (const m of text.matchAll(/- Replace mod '[^']*' \(([a-z0-9_\-]+)\)/gi)) outdated.push(m[1].toLowerCase());
  // мод для другой версии игры / загрузчика: «requires version 1.21 of minecraft» — выключаем сам мод
  const wrongGame = [];
  for (const m of text.matchAll(/Mod '[^']*' \(([a-z0-9_\-]+)\)[^\n]*? requires [^\n]*? of (?:mod '[^']*' \()?(minecraft|fabricloader|java|quilt_loader)\)?/gi)) wrongGame.push(m[1].toLowerCase());
  for (const m of text.matchAll(/Mod ID: '(minecraft|neoforge|forge)', Requested by: '([a-z0-9_\-]+)'/gi)) wrongGame.push(m[2].toLowerCase());
  const toInstall = uniq([...missing, ...outdated].filter((id) => !PLATFORM.has(id)));
  const games = uniq(wrongGame.filter((id) => !PLATFORM.has(id)));
  if (toInstall.length) {
    key = missing.length ? 'crash.fix.missing' : 'crash.fix.outdated';
    vars.mods = toInstall.map((id) => name(idx, id)).join(', ');
    fixes.push({ kind: 'installMods', ids: toInstall.slice(0, 8), names: toInstall.slice(0, 8).map((id) => name(idx, id)), replace: uniq(outdated.flatMap(fileOf)) });
  }
  if (games.length) {
    const files = uniq(games.flatMap(fileOf));
    if (files.length) {
      key = key || 'crash.fix.wrongGame';
      vars.bad = games.map((id) => name(idx, id)).join(', ');
      fixes.push({ kind: 'disableMods', files, names: games.map((id) => name(idx, id)) });
    }
  }

  // 2) одинаковые моды дважды (разные версии одного мода)
  const dupIds = uniq(enabled.flatMap((m) => m.ids).filter((id, i, a) => a.indexOf(id) !== i && !PLATFORM.has(id)));
  const explicitDup = /duplicate mods|DuplicateModsFoundException|were found at the same time|Duplicate mods found/i.test(text);
  const dupFix = () => {
    const files = [];
    for (const id of dupIds) {
      const list = enabled.filter((m) => m.ids[0] === id).sort((a, b) => b.mtime - a.mtime);
      files.push(...list.slice(1).map((m) => m.file));
    }
    if (files.length) {
      key = key || 'crash.fix.duplicate';
      vars.dups = dupIds.map((id) => name(idx, id)).join(', ');
      fixes.push({ kind: 'disableMods', files: uniq(files), names: dupIds.map((id) => name(idx, id)), dup: true });
    }
  };
  // в логе прямо сказано про дубли — это причина; иначе дубли — запасная догадка в самом конце
  if (dupIds.length && explicitDup) dupFix();

  // 3) несовместимые моды: «Remove mod 'X' (x)» / «is incompatible with»
  const remove = [];
  for (const m of text.matchAll(/- Remove mod '[^']*' \(([a-z0-9_\-]+)\)/gi)) remove.push(m[1].toLowerCase());
  for (const m of text.matchAll(/Mod '[^']*' \(([a-z0-9_\-]+)\)[^\n]*? is incompatible with/gi)) remove.push(m[1].toLowerCase());
  const removeFiles = uniq(remove.filter((id) => !PLATFORM.has(id)).flatMap(fileOf));
  if (removeFiles.length) {
    key = key || 'crash.fix.incompatible';
    const ids = uniq(remove);
    vars.bad = ids.map((id) => name(idx, id)).join(', ');
    fixes.push({ kind: 'disableMods', files: removeFiles, names: ids.map((id) => name(idx, id)) });
  }

  // 4) мод упал сам: Mixin или «Suspected Mods» в отчёте
  if (!key) {
    const suspects = [];
    for (const m of text.matchAll(/Mixin apply for mod ([a-z0-9_\-]+) failed/gi)) suspects.push(m[1].toLowerCase());
    for (const m of text.matchAll(/from mod ([a-z0-9_\-]+)\]/gi)) suspects.push(m[1].toLowerCase());
    const sm = /Suspected Mods?:\s*([^\n]*(?:\n[ \t]+[^\n]*)*)/i.exec(text);
    if (sm && !/NONE|Unknown/i.test(sm[1].split('\n')[0])) for (const m of sm[1].matchAll(/\(([a-z0-9_\-]+)\)/gi)) suspects.push(m[1].toLowerCase());
    for (const m of text.matchAll(/-- MOD ([a-z0-9_\-]+) --/gi)) suspects.push(m[1].toLowerCase());
    const ids = uniq(suspects.filter((id) => !PLATFORM.has(id) && has(id)));
    if (ids.length) {
      key = /Mixin/i.test(text) ? 'crash.fix.mixin' : 'crash.fix.suspect';
      vars.bad = ids.map((id) => name(idx, id)).join(', ');
      fixes.push({ kind: 'disableMods', files: uniq(ids.slice(0, 3).flatMap(fileOf)), names: ids.slice(0, 3).map((id) => name(idx, id)) });
    }
  }

  // 5) память
  const totalMb = Math.floor(os.totalmem() / 1048576);
  const ram = Number(conf.ramMb) || 4096;
  if (!key && /Could not reserve enough space|Invalid maximum heap size|Invalid initial heap size|There is insufficient memory|Native memory allocation \(mmap\) failed/i.test(text)) {
    const mb = Math.max(1024, Math.min(Math.floor(ram / 2 / 512) * 512, Math.floor((totalMb * 0.4) / 512) * 512));
    key = 'crash.fix.ramHigh';
    vars.gb = gb(ram);
    if (mb < ram) fixes.push({ kind: 'ram', mb });
  } else if (!key && /OutOfMemoryError|Java heap space|GC overhead limit exceeded/i.test(text)) {
    const cap = Math.floor((totalMb * 0.6) / 512) * 512;
    const mb = Math.min(cap, Math.max(ram + 1024, Math.ceil((ram * 1.5) / 1024) * 1024));
    key = 'crash.fix.ramLow';
    vars.gb = gb(ram);
    if (mb > ram) fixes.push({ kind: 'ram', mb });
  }

  // 6) Java
  if (!key && /UnsupportedClassVersionError|compiled by a more recent version of the Java Runtime/i.test(text)) {
    key = 'crash.fix.java';
    if (conf.javaPath) fixes.push({ kind: 'javaAuto' });
  }
  // 7) вход
  if (!key && /Invalid session|Failed to login: Invalid|Bad login|401 Unauthorized/i.test(text)) {
    key = 'crash.fix.session';
    if (accountType === 'microsoft') fixes.push({ kind: 'relogin' });
  }
  if (!key && dupIds.length) dupFix();
  if (key && fixes.every((f) => f.kind !== 'openMods') && idx.mods.length && /installMods|disableMods/.test(fixes.map((f) => f.kind).join())) fixes.push({ kind: 'openMods' });
  return { key, vars, fixes: fixes.slice(0, 4) };
}

/* ---------- исправления ---------- */
async function resolveSlug(id, ctx) {
  const mods = require('./mods.cjs');
  const want = SLUG[id] || id.replace(/_/g, '-');
  if (!SLUG_RE.test(want)) return null;
  try {
    const p = await U.fetchJson(`https://api.modrinth.com/v2/project/${encodeURIComponent(want)}`);
    if (p && p.project_type === 'mod') return p.slug || want;
  } catch {
    /* нет такого slug — ищем */
  }
  try {
    const r = await mods.search({ versionId: ctx, query: id.replace(/[_-]/g, ' ') });
    const hits = (r && r.hits) || [];
    const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const hit = hits.find((h) => norm(h.slug) === norm(id) || norm(h.title) === norm(id)) || null;
    return hit ? hit.slug || hit.project_id : null;
  } catch {
    return null;
  }
}

/** Применить исправление из analyze/check: проверяем всё заново — окну не доверяем */
async function applyFix(versionId, fix, onProgress = () => {}) {
  if (!fix || typeof fix !== 'object') throw U.err('err.badRequest');
  const mods = require('./mods.cjs');
  if (fix.kind === 'ram') {
    const totalMb = Math.floor(os.totalmem() / 1048576);
    const mb = Math.round(Number(fix.mb));
    if (!(mb >= 1024 && mb <= Math.max(2048, totalMb * 0.8))) throw U.err('err.badRequest');
    await store.setConfig({ ramMb: mb });
    return { ok: true };
  }
  if (fix.kind === 'javaAuto') {
    await store.setConfig({ javaPath: '' });
    return { ok: true };
  }
  if (fix.kind === 'disableMods') {
    const list = await mods.listInstalled(versionId);
    const files = (Array.isArray(fix.files) ? fix.files : []).map(String).filter((f) => list.some((x) => x.file === f && x.enabled));
    for (const f of files) await mods.toggle({ versionId, file: f });
    return { ok: true, done: files.length };
  }
  if (fix.kind === 'installMods') {
    const ids = (Array.isArray(fix.ids) ? fix.ids : []).map((x) => String(x).toLowerCase()).filter((id) => ID_RE.test(id) && !PLATFORM.has(id)).slice(0, 8);
    const installed = [];
    const failed = [];
    for (let i = 0; i < ids.length; i++) {
      onProgress(i / ids.length);
      const slug = await resolveSlug(ids[i], versionId);
      if (!slug) {
        failed.push(ids[i]);
        continue;
      }
      try {
        // старая версия того же мода выключается после успешной загрузки новой (иначе будет дубль)
        const before = await mods.listInstalled(versionId);
        const got = await mods.install({ versionId, projectId: slug });
        const fresh = new Set(got);
        const repl = (Array.isArray(fix.replace) ? fix.replace : []).map(String);
        for (const f of repl) if (!fresh.has(f) && before.some((x) => x.file === f && x.enabled)) await mods.toggle({ versionId, file: f }).catch(() => {});
        installed.push(ids[i]);
      } catch {
        failed.push(ids[i]);
      }
    }
    onProgress(1);
    return { ok: failed.length === 0, installed, failed };
  }
  throw U.err('err.badRequest');
}

/* ---------- проверка сборки до запуска ---------- */
/** semver-упрощение: проверяем только «есть ли мод», а не диапазоны версий (их точно проверит загрузчик) */
async function checkPack(versionId) {
  const idx = await modIndex(versionId);
  const enabled = idx.mods.filter((m) => m.enabled);
  const all = new Set(enabled.flatMap((m) => m.ids));
  const issues = [];
  const missing = new Map();
  for (const m of enabled) {
    for (const d of m.deps) {
      if (PLATFORM.has(d.id) || all.has(d.id) || d.id.startsWith('fabric-') && all.has('fabric-api')) continue;
      if (!missing.has(d.id)) missing.set(d.id, []);
      missing.get(d.id).push(m.name || m.ids[0] || m.file);
    }
  }
  for (const [id, by] of missing) issues.push({ kind: 'missing', id, by: uniq(by).slice(0, 5) });
  const seen = new Map();
  for (const m of enabled) {
    const id = m.ids[0];
    if (!id || PLATFORM.has(id)) continue;
    if (!seen.has(id)) seen.set(id, []);
    seen.get(id).push(m);
  }
  for (const [id, list] of seen) if (list.length > 1) issues.push({ kind: 'duplicate', id, name: list[0].name || id, files: list.sort((a, b) => b.mtime - a.mtime).map((m) => m.file) });
  // моды не для этого загрузчика (Forge-мод в Fabric-установке и наоборот)
  let loader = '';
  try {
    loader = V.classify(await V.resolveVersion(versionId));
  } catch {
    /* нет версии */
  }
  const family = (l) => (l === 'quilt' ? 'fabric' : l === 'neoforge' ? 'forge' : l);
  const modded = ['fabric', 'quilt', 'forge', 'neoforge'].includes(loader);
  const wrong = enabled.filter((m) => modded && m.loader && family(m.loader) !== family(loader) && !(loader === 'quilt' && m.loader === 'fabric'));
  if (wrong.length) issues.push({ kind: 'wrongLoader', loader, files: wrong.map((m) => m.file), names: wrong.map((m) => m.name || m.file) });
  const fixes = [];
  const miss = [...missing.keys()].filter((id) => ID_RE.test(id));
  if (miss.length) fixes.push({ kind: 'installMods', ids: miss.slice(0, 8), names: miss.slice(0, 8) });
  const dupFiles = issues.filter((i) => i.kind === 'duplicate').flatMap((i) => i.files.slice(1));
  if (dupFiles.length) fixes.push({ kind: 'disableMods', files: dupFiles, names: issues.filter((i) => i.kind === 'duplicate').map((i) => i.name), dup: true });
  if (wrong.length) fixes.push({ kind: 'disableMods', files: wrong.map((m) => m.file), names: wrong.map((m) => m.name || m.file) });
  return { mods: enabled.length, issues, fixes };
}

module.exports = { analyze, applyFix, checkPack, modIndex, readJar };
