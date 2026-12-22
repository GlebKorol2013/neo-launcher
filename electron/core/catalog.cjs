'use strict';
const path = require('path');
const P = require('./paths.cjs');
const U = require('./util.cjs');

const MOJANG_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const FORGE_META = 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml';
const FORGE_PROMOS = 'https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json';
const NEO_META = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml';
const NEO_LEGACY_META = 'https://maven.neoforged.net/releases/net/neoforged/forge/maven-metadata.xml';
const FABRIC_GAME = 'https://meta.fabricmc.net/v2/versions/game';
const FABRIC_LOADER = 'https://meta.fabricmc.net/v2/versions/loader';
const QUILT_GAME = 'https://meta.quiltmc.org/v3/versions/game';
const QUILT_LOADER = 'https://meta.quiltmc.org/v3/versions/loader';
const OPTIFINE_LIST = 'https://bmclapi2.bangbang93.com/optifine/versionList';


const OFFLINE_VANILLA = {
  latest: { release: '1.21.8', snapshot: '25w31a' },
  versions: [
  { id: '25w31a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w30a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w29a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w28a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w27a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w26a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w25a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w24a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w21a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w20a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w19a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w18a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w17a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w16a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w15a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w14a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w13a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w12a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w11a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w10a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w09a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w08a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w07a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w06a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '25w05a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w14a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w13a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w12a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w11a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w10a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w09a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w08a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w07a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w06a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '24w05a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w45a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w44a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w43a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w42a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w41a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w40a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w39a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w38a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w37a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w36a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w35a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w34a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w33a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w32a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '23w31a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
  { id: '1.21.8', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.7', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.6', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.21', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20.6', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.20', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.19.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.19.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.19.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.19.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.19', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.18.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.18.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.18', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.17.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.17', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.16.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.16.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.16.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.16.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.16.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.15.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.15.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.15', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.14.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.14.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.14.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.14.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.14', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.13.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.13.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.13', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.12.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.12.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.12', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.11.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.11.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.11', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.10.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.10', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.9.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.9.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.9', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.8.9', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.8.8', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.8', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.7.10', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.7.9', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.7.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.6.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.5.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.4.7', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.3.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.2.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: '1.0', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
  { id: 'b1.7.3', type: 'old_beta', releaseTime: '2011-07-08T12:00:00+00:00' },
  { id: 'a1.2.6', type: 'old_alpha', releaseTime: '2010-12-22T12:00:00+00:00' },
  { id: 'a1.1.2', type: 'old_alpha', releaseTime: '2010-09-23T12:00:00+00:00' },
  { id: 'inf-20100618', type: 'old_alpha', releaseTime: '2010-06-18T12:00:00+00:00' }
  ],
};

const mem = new Map();
const TTL = 10 * 60 * 1000;

async function cached(name, loader, force) {
  const hit = mem.get(name);
  if (!force && hit && Date.now() - hit.t < TTL) return hit.data;
  const file = path.join(P.cache(), name + '.json');

  // Показываем сохранённый каталог сразу, а обновление выполняем в фоне.
  // Это не заставляет UI ждать долгих сетевых тайм-аутов при запуске.
  if (!force) {
    const disk = await U.readJson(file, null);
    if (disk && disk.data) {
      mem.set(name, { t: Date.now() - TTL + 30000, data: disk.data });
      loader().then((data) => {
        const entry = { t: Date.now(), data };
        mem.set(name, entry);
        U.writeJson(file, entry).catch(() => {});
      }).catch(() => {});
      return disk.data;
    }
  }

  try {
    const data = await loader();
    const entry = { t: Date.now(), data };
    mem.set(name, entry);
    U.writeJson(file, entry).catch(() => {});
    return data;
  } catch (e) {
    const disk = await U.readJson(file, null);
    if (disk && disk.data) {
      mem.set(name, { t: Date.now() - TTL + 30000, data: disk.data });
      return disk.data;
    }
    throw e;
  }
}

function xmlVersions(xml) {
  const out = [];
  const re = /<version>([^<]+)<\/version>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
}

async function vanilla(force) {
  return cached('vanilla', async () => {
    const j = await U.fetchJson(MOJANG_MANIFEST);
    return {
      latest: j.latest,
      versions: j.versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime, url: v.url, sha1: v.sha1 })),
    };
  }, force);
}

async function vanillaIdSet(force) {
  try {
    const v = await vanilla(force);
    return new Set(v.versions.map((x) => x.id));
  } catch {
    return null;
  }
}

async function fabric(force) {
  return cached('fabric', async () => {
    const [games, loaders] = await Promise.all([U.fetchJson(FABRIC_GAME), U.fetchJson(FABRIC_LOADER)]);
    return {
      games: games.map((g) => ({ version: g.version, stable: !!g.stable })),
      loaders: loaders.map((l) => ({ version: l.version, stable: !!l.stable })),
    };
  }, force);
}

/** Quilt: списки не отсортированы и без флага stable — стабильные те, что без «-beta» */
async function quilt(force) {
  return cached('quilt', async () => {
    const [games, loaders] = await Promise.all([U.fetchJson(QUILT_GAME), U.fetchJson(QUILT_LOADER)]);
    const semver = (a, b) => {
      const [ca, pa = ''] = String(a).split(/-(.*)/s);
      const [cb, pb = ''] = String(b).split(/-(.*)/s);
      return U.cmpVer(ca, cb) || (!pa || !pb ? (pa ? -1 : pb ? 1 : 0) : pa.localeCompare(pb, 'en', { numeric: true }));
    };
    return {
      games: games.map((g) => ({ version: g.version, stable: !!g.stable })),
      loaders: loaders
        .map((l) => ({ version: l.version, stable: !String(l.version).includes('-') }))
        .sort((a, b) => semver(b.version, a.version)),
    };
  }, force);
}

async function forge(force) {
  return cached('forge', async () => {
    const [xml, promos, ids] = await Promise.all([
      U.fetchText(FORGE_META),
      U.fetchJson(FORGE_PROMOS).catch(() => ({ promos: {} })),
      vanillaIdSet(force),
    ]);
    const rec = new Set();
    const lat = new Set();
    for (const [k, v] of Object.entries(promos.promos || {})) {
      const mc = k.replace(/-(recommended|latest)$/, '');
      if (k.endsWith('-recommended')) rec.add(mc + '|' + v);
      if (k.endsWith('-latest')) lat.add(mc + '|' + v);
    }
    const out = [];
    for (const full of xmlVersions(xml)) {
      const dash = full.indexOf('-');
      if (dash < 0) continue;
      const mc = full.slice(0, dash);
      let fv = full.slice(dash + 1);
      if (fv.endsWith('-' + mc)) fv = fv.slice(0, -(mc.length + 1));
      if (!/^\d+\.\d+/.test(mc) || U.cmpVer(mc, '1.7.10') < 0) continue;
      if (ids && !ids.has(mc)) continue;
      out.push({ mc, version: fv, full, recommended: rec.has(mc + '|' + fv), latest: lat.has(mc + '|' + fv) });
    }
    out.sort((a, b) => U.cmpVer(b.mc, a.mc) || U.cmpVer(b.version, a.version));
    return out;
  }, force);
}

function neoMc(version, ids) {
  const parts = version.split(/[.\-+]/);
  const a = parseInt(parts[0], 10);
  const b = parseInt(parts[1], 10);
  const c = parseInt(parts[2], 10);
  if (!a || Number.isNaN(b)) return null;
  const cands = [];
  if (a < 26) {
    cands.push(b === 0 ? `1.${a}` : `1.${a}.${b}`);
  } else {
    if (!Number.isNaN(c) && c !== 0) cands.push(`${a}.${b}.${c}`);
    cands.push(`${a}.${b}`);
  }
  if (!ids) return cands[0];
  return cands.find((x) => ids.has(x)) || null;
}

async function neoforge(force) {
  return cached('neoforge', async () => {
    const [xml, legacyXml, ids] = await Promise.all([
      U.fetchText(NEO_META),
      U.fetchText(NEO_LEGACY_META).catch(() => ''),
      vanillaIdSet(force),
    ]);
    const out = [];
    for (const v of xmlVersions(xml)) {
      const mc = neoMc(v, ids);
      if (!mc) continue;
      out.push({ mc, version: v, full: v, beta: /alpha|beta|rc|snapshot/i.test(v), legacy: false });
    }
    for (const full of xmlVersions(legacyXml)) {
      const dash = full.indexOf('-');
      if (dash < 0) continue;
      const mc = full.slice(0, dash);
      if (ids && !ids.has(mc)) continue;
      out.push({ mc, version: full.slice(dash + 1), full, beta: false, legacy: true });
    }
    out.sort((a, b) => U.cmpVer(b.mc, a.mc) || U.cmpVer(b.version, a.version));
    return out;
  }, force);
}

async function optifine(force) {
  return cached('optifine', async () => {
    const [list, ids] = await Promise.all([U.fetchJson(OPTIFINE_LIST), vanillaIdSet(force)]);
    const out = [];
    for (const o of list) {
      if (ids && !ids.has(o.mcversion)) continue;
      out.push({
        mc: o.mcversion,
        type: o.type,
        patch: o.patch,
        preview: /^preview_/.test(o.filename || '') || /pre\d*$/i.test(o.patch || ''),
        filename: o.filename,
      });
    }
    const nat = (o) => `${o.type}_${o.patch}`;
    out.sort((a, b) => U.cmpVer(b.mc, a.mc) || Number(a.preview) - Number(b.preview) || nat(b).localeCompare(nat(a), 'en', { numeric: true }));
    return out;
  }, force);
}

/**
 * Все списки версий. onPart(name, data) вызывается сразу, как только готов каждый источник, —
 * интерфейс показывает Vanilla, не дожидаясь медленных списков (OptiFine, Forge).
 */
async function all(force, onPart) {
  const names = ['vanilla', 'fabric', 'forge', 'neoforge', 'optifine', 'quilt'];
  const tasks = [vanilla(force), fabric(force), forge(force), neoforge(force), optifine(force), quilt(force)];
  if (typeof onPart === 'function') {
    tasks.forEach((t, i) => t.then((data) => { try { onPart(names[i], data); } catch { /* окно закрыто */ } }, () => {}));
  }
  const settled = await Promise.allSettled(tasks);
  const pick = (i, fb) => (settled[i].status === 'fulfilled' ? settled[i].value : fb);
  return {
    vanilla: pick(0, OFFLINE_VANILLA),
    fabric: pick(1, { games: [], loaders: [] }),
    forge: pick(2, []),
    neoforge: pick(3, []),
    optifine: pick(4, []),
    quilt: pick(5, { games: [], loaders: [] }),
    errors: settled.map((s, i) => (s.status === 'rejected' ? names[i] + ': ' + s.reason.message : null)).filter(Boolean),
    updatedAt: Date.now(),
  };
}

module.exports = { vanilla, fabric, quilt, forge, neoforge, optifine, all, neoMc, xmlVersions };
