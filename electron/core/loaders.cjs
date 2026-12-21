'use strict';
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const AdmZip = require('adm-zip');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const Java = require('./java.cjs');

const sub = (progress, a, b) => (f, t) => progress(a + (b - a) * Math.min(1, Math.max(0, f)), t);

function runJava(java, args, { cwd, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(java, args, { cwd, windowsHide: true });
    let tail = [];
    const feed = (buf) => {
      for (const line of String(buf).split(/\r?\n/)) {
        if (!line.trim()) continue;
        tail.push(line);
        if (tail.length > 30) tail.shift();
        onLine && onLine(line);
      }
    };
    child.stdout.on('data', feed);
    child.stderr.on('data', feed);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      if (code === 0) resolve(tail);
      else if (code === null) reject(U.err('err.installer.killed', { signal: String(signal || ''), tail: tail.slice(-6).join('\n') }));
      else reject(U.err('err.installer.exit', { code, tail: tail.slice(-8).join('\n') }));
    });
  });
}

/* ---------- Fabric ---------- */
async function installFabric({ mc, loader }, progress) {
  progress(0.01, U.msg('p.fabricProfile'));
  const prof = await U.fetchJson(`https://meta.fabricmc.net/v2/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(loader)}/profile/json`);
  const id = prof.id;
  prof.neoLoader = 'fabric';
  await U.writeJson(path.join(P.versions(), id, id + '.json'), prof);
  await V.installVanilla(mc, sub(progress, 0.02, 0.8));
  await V.ensureFiles(id, sub(progress, 0.8, 1));
  return id;
}

async function installQuilt({ mc, loader }, progress) {
  progress(0.01, U.msg('p.quiltProfile'));
  const prof = await U.fetchJson(`https://meta.quiltmc.org/v3/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(loader)}/profile/json`);
  const id = prof.id;
  prof.neoLoader = 'quilt';
  await U.writeJson(path.join(P.versions(), id, id + '.json'), prof);
  await V.installVanilla(mc, sub(progress, 0.02, 0.8));
  await V.ensureFiles(id, sub(progress, 0.8, 1));
  return id;
}

/* ---------- Forge / NeoForge ---------- */
async function listVersionDirs() {
  try {
    return (await fs.promises.readdir(P.versions(), { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

async function findLoaderVersion(kind, mc, version) {
  for (const name of await listVersionDirs()) {
    const low = name.toLowerCase();
    const isNeo = low.includes('neoforge');
    if (kind === 'neoforge' ? !isNeo : isNeo || !low.includes('forge')) continue;
    if (!name.includes(version)) continue;
    try {
      const j = JSON.parse(await fs.promises.readFile(path.join(P.versions(), name, name + '.json'), 'utf8'));
      if (j.inheritsFrom === mc || name.includes(mc)) return name;
    } catch {
      /* skip */
    }
  }
  return null;
}

async function installViaInstaller({ kind, mc, version, full, legacy }, progress, settings) {
  await V.installVanilla(mc, sub(progress, 0, 0.35));
  const vjson = await V.resolveVersion(mc);
  progress(0.36, U.msg('p.installerDownload'));
  let url;
  let fileName;
  if (kind === 'forge') {
    url = `https://maven.minecraftforge.net/net/minecraftforge/forge/${full}/forge-${full}-installer.jar`;
    fileName = `forge-${full}-installer.jar`;
  } else if (legacy) {
    url = `https://maven.neoforged.net/releases/net/neoforged/forge/${full}/forge-${full}-installer.jar`;
    fileName = `neoforge-legacy-${full}-installer.jar`;
  } else {
    url = `https://maven.neoforged.net/releases/net/neoforged/neoforge/${full}/neoforge-${full}-installer.jar`;
    fileName = `neoforge-${full}-installer.jar`;
  }
  const installer = path.join(P.tmp(), fileName);
  // контрольная сумма установщика публикуется в Maven рядом с файлом
  let sha1;
  try {
    const t = (await U.fetchText(url + '.sha1', { timeout: 15000 })).trim().slice(0, 40);
    if (/^[0-9a-f]{40}$/i.test(t)) sha1 = t.toLowerCase();
  } catch {
    /* .sha1 недоступен — проверяем целостность архива ниже */
  }
  await U.download(url, installer, { sha1, allowedHosts: ['minecraftforge.net', 'neoforged.net', 'creeperhost.net'] });
  try {
    if (!new AdmZip(installer).getEntry('install_profile.json')) throw new Error('install_profile.json');
  } catch (e) {
    await fs.promises.rm(installer, { force: true }).catch(() => {});
    throw U.err('err.installer.corrupt', null, e);
  }

  // многие установщики требуют launcher_profiles.json
  const lp = path.join(P.root(), 'launcher_profiles.json');
  if (!(await U.exists(lp))) await U.writeJson(lp, { profiles: {}, settings: {}, version: 3 });

  progress(0.4, U.msg('p.java'));
  const java = await Java.select(settings, vjson.javaVersion, sub(progress, 0.4, 0.45));

  const before = new Set(await listVersionDirs());
  let n = 0;
  progress(0.45, U.msg('p.installerRun', { name: kind === 'forge' ? 'Forge' : 'NeoForge' }));
  await runJava(java, ['-jar', installer, '--installClient', P.root()], {
    cwd: P.root(),
    onLine: (line) => {
      n++;
      progress(0.45 + 0.5 * (1 - Math.exp(-n / 120)), line.slice(0, 110));
    },
  });

  let id = null;
  const after = await listVersionDirs();
  const fresh = after.filter((x) => !before.has(x));
  if (fresh.length === 1) id = fresh[0];
  else if (fresh.length > 1) id = fresh.find((x) => /forge/i.test(x)) || fresh[0];
  if (!id) id = await findLoaderVersion(kind, mc, version);
  if (!id) throw U.err('err.installer.noVersion');

  await V.ensureFiles(id, sub(progress, 0.95, 1));
  return id;
}

/* ---------- OptiFine ---------- */
async function installOptifine({ mc, type, patch }, progress, settings) {
  const tag = `${mc}_${type}_${patch}`;
  const id = `${mc}-OptiFine_${type}_${patch}`;
  await V.installVanilla(mc, sub(progress, 0, 0.4));
  const vjson = await V.resolveVersion(mc);

  progress(0.42, U.msg('p.optifineDownload'));
  const installer = path.join(P.tmp(), `OptiFine_${tag}.jar`);
  await U.download(`https://bmclapi2.bangbang93.com/optifine/${encodeURIComponent(mc)}/${encodeURIComponent(type)}/${encodeURIComponent(patch)}`, installer);

  const zip = new AdmZip(installer);
  const libs = [];
  const lwTxt = zip.getEntry('launchwrapper-of.txt');
  const lwJar = zip.getEntry('launchwrapper-of.jar');
  if (lwTxt && lwJar) {
    const ver = lwTxt.getData().toString('utf8').trim();
    const dest = path.join(P.libraries(), 'optifine', 'launchwrapper-of', ver, `launchwrapper-of-${ver}.jar`);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    await fs.promises.writeFile(dest, lwJar.getData());
    libs.push({ name: `optifine:launchwrapper-of:${ver}` });
  } else {
    libs.push({ name: 'net.minecraft:launchwrapper:1.12', url: 'https://libraries.minecraft.net/' });
    libs.push({ name: 'org.ow2.asm:asm-all:5.0.3', url: 'https://libraries.minecraft.net/' });
    libs.push({ name: 'net.sf.jopt-simple:jopt-simple:5.0.3', url: 'https://libraries.minecraft.net/' });
  }

  progress(0.5, U.msg('p.java'));
  const java = await Java.select(settings, vjson.javaVersion, sub(progress, 0.5, 0.55));
  const vanillaJar = path.join(P.versions(), vjson._jarId, vjson._jarId + '.jar');
  const out = path.join(P.libraries(), 'optifine', 'OptiFine', tag, `OptiFine-${tag}.jar`);
  await fs.promises.mkdir(path.dirname(out), { recursive: true });
  progress(0.6, U.msg('p.optifinePatch'));
  await runJava(java, ['-cp', installer, 'optifine.Patcher', vanillaJar, installer, out], { cwd: P.root() });

  const json = {
    id,
    inheritsFrom: mc,
    type: 'release',
    releaseTime: vjson.releaseTime,
    time: vjson.time,
    mainClass: 'net.minecraft.launchwrapper.Launch',
    libraries: [{ name: `optifine:OptiFine:${tag}` }, ...libs],
    neoLoader: 'optifine',
    neoExtraGameArgs: ['--tweakClass', 'optifine.OptiFineTweaker'],
  };
  await U.writeJson(path.join(P.versions(), id, id + '.json'), json);
  await V.ensureFiles(id, sub(progress, 0.9, 1));
  return id;
}

/* ---------- единая точка входа ---------- */
async function install(req, progress, settings) {
  switch (req.kind) {
    case 'vanilla':
      await V.installVanilla(req.mc, progress);
      return req.mc;
    case 'fabric':
      return installFabric(req, progress);
    case 'quilt':
      return installQuilt(req, progress);
    case 'forge':
    case 'neoforge':
      return installViaInstaller(req, progress, settings);
    case 'optifine':
      return installOptifine(req, progress, settings);
    default:
      throw U.err('err.installer.kind', { kind: String(req.kind) });
  }
}

module.exports = { install, runJava };
