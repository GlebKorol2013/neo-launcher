'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const AdmZip = require('adm-zip');
const P = require('./paths.cjs');
const U = require('./util.cjs');

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PACK_NAME = 'NeoSkin.zip';

function indexPath() {
  return path.join(P.skins(), 'index.json');
}

function dataUrlToBuffer(dataUrl) {
  const m = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
  if (!m) throw U.err('err.skin.pngExpected');
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) throw U.err('err.skin.notPng');
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (w !== 64 || (h !== 64 && h !== 32)) throw U.err('err.skin.size', { w, h });
  return buf;
}

const toDataUrl = (buf) => 'data:image/png;base64,' + buf.toString('base64');

async function list() {
  const idx = await U.readJson(indexPath(), []);
  const out = [];
  for (const s of idx) {
    try {
      const buf = await fs.promises.readFile(path.join(P.skins(), s.id + '.png'));
      out.push({ ...s, dataUrl: toDataUrl(buf) });
    } catch {
      /* файл удалён */
    }
  }
  return out;
}

async function save({ id, name, model, dataUrl }) {
  const buf = dataUrlToBuffer(dataUrl);
  const idx = await U.readJson(indexPath(), []);
  id = id && /^[\w-]+$/.test(id) ? id : crypto.randomUUID();
  const entry = { id, name: String(name || 'Skin').slice(0, 40), model: model === 'slim' ? 'slim' : 'classic', updated: Date.now() };
  const i = idx.findIndex((s) => s.id === id);
  if (i >= 0) idx[i] = entry;
  else idx.push(entry);
  await fs.promises.mkdir(P.skins(), { recursive: true });
  await fs.promises.writeFile(path.join(P.skins(), id + '.png'), buf);
  await U.writeJson(indexPath(), idx);
  return { ...entry, dataUrl: toDataUrl(buf) };
}

async function remove(id) {
  if (!/^[\w-]+$/.test(id)) return;
  const idx = (await U.readJson(indexPath(), [])).filter((s) => s.id !== id);
  await U.writeJson(indexPath(), idx);
  await fs.promises.rm(path.join(P.skins(), id + '.png'), { force: true });
}

async function getPng(id) {
  if (!/^[\w-]+$/.test(id)) return null;
  try {
    return await fs.promises.readFile(path.join(P.skins(), id + '.png'));
  } catch {
    return null;
  }
}

async function getMeta(id) {
  return (await U.readJson(indexPath(), [])).find((s) => s.id === id) || null;
}

async function fetchUrl(url) {
  url = String(url || '').replace(/^http:\/\/textures\.minecraft\.net\//i, 'https://textures.minecraft.net/');
  if (!U.hostAllowed(url, ['textures.minecraft.net', 'mojang.com', 'minecraft.net'])) throw U.err('err.skin.badUrl');
  const res = await U.fetchRetry(url);
  return toDataUrl(Buffer.from(await res.arrayBuffer()));
}

async function fetchByName(name) {
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{1,16}$/.test(name)) throw U.err('err.skin.badNick');
  let prof;
  try {
    prof = await U.fetchJson(`https://api.mojang.com/users/profiles/minecraft/${name}`);
  } catch (e) {
    if (e.status === 404 || e.status === 204) throw U.err('err.skin.playerNotFound', { name });
    throw e;
  }
  if (!prof || !prof.id) throw U.err('err.skin.playerNotFound', { name });
  const sess = await U.fetchJson(`https://sessionserver.mojang.com/session/minecraft/profile/${prof.id}`);
  const prop = (sess.properties || []).find((p) => p.name === 'textures');
  if (!prop) throw U.err('err.skin.noSkin');
  const tex = JSON.parse(Buffer.from(prop.value, 'base64').toString('utf8'));
  const skin = tex.textures?.SKIN;
  if (!skin) throw U.err('err.skin.defaultSkin');
  return { dataUrl: await fetchUrl(skin.url), model: skin.metadata?.model === 'slim' ? 'slim' : 'classic', name: sess.name };
}

/* ---------- ресурспак для оффлайн-скина ---------- */
function packFormat(mc) {
  const m = U.mcMinor(mc);
  if (!m) return 80;
  if (m.major >= 26) return 90;
  const { minor: n, patch: p } = m;
  if (n < 9) return 1;
  if (n < 11) return 2;
  if (n < 13) return 3;
  if (n < 15) return 4;
  if (n === 15) return 5;
  if (n === 16) return p < 2 ? 5 : 6;
  if (n === 17) return 7;
  if (n === 18) return 8;
  if (n === 19) return p < 3 ? 9 : p === 3 ? 12 : 13;
  if (n === 20) return p < 2 ? 15 : p === 2 ? 18 : p < 5 ? 22 : 32;
  if (n === 21) return p < 2 ? 34 : p < 4 ? 42 : p === 4 ? 46 : p === 5 ? 55 : p === 6 ? 63 : p < 9 ? 64 : 69;
  return 75;
}

function isLegacyPackNames(mc) {
  const m = U.mcMinor(mc);
  return !!m && m.major === 1 && m.minor < 13;
}

const DEFAULT_SKINS = ['steve', 'alex', 'ari', 'efe', 'kai', 'makena', 'noor', 'sunny', 'zuri'];

async function editOptions(gameDir, mc, entry, enable) {
  const file = path.join(gameDir, 'options.txt');
  let text = '';
  try {
    text = await fs.promises.readFile(file, 'utf8');
  } catch {
    if (!enable) return;
  }
  const lines = text ? text.split(/\r?\n/) : [];
  const idx = lines.findIndex((l) => l.startsWith('resourcePacks:'));
  let arr = [];
  if (idx >= 0) {
    try {
      arr = JSON.parse(lines[idx].slice('resourcePacks:'.length));
    } catch {
      arr = [];
    }
  }
  arr = arr.filter((x) => x !== entry && x !== 'file/' + PACK_NAME && x !== PACK_NAME);
  if (enable) {
    if (!arr.length && !isLegacyPackNames(mc)) arr.push('vanilla');
    arr.push(entry);
  }
  const line = 'resourcePacks:' + JSON.stringify(arr);
  if (idx >= 0) lines[idx] = line;
  else lines.unshift(line);
  const ii = lines.findIndex((l) => l.startsWith('incompatibleResourcePacks:'));
  if (ii >= 0) {
    try {
      const inc = JSON.parse(lines[ii].slice('incompatibleResourcePacks:'.length)).filter((x) => x !== entry);
      lines[ii] = 'incompatibleResourcePacks:' + JSON.stringify(inc);
    } catch {
      /* ignore */
    }
  }
  await fs.promises.mkdir(gameDir, { recursive: true });
  await fs.promises.writeFile(file, lines.join('\n'));
}

async function applyPack(gameDir, mc, png) {
  const zip = new AdmZip();
  zip.addFile(
    'pack.mcmeta',
    Buffer.from(
      JSON.stringify({
        pack: {
          pack_format: packFormat(mc),
          supported_formats: { min_inclusive: 1, max_inclusive: 999 },
          description: 'Neo Launcher - offline skin',
        },
      })
    )
  );
  const base = 'assets/minecraft/textures/entity/';
  for (const n of ['steve', 'alex']) zip.addFile(base + n + '.png', png);
  zip.addFile(base + 'char.png', png);
  for (const n of DEFAULT_SKINS) {
    zip.addFile(`${base}player/wide/${n}.png`, png);
    zip.addFile(`${base}player/slim/${n}.png`, png);
  }
  const dir = path.join(gameDir, 'resourcepacks');
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, PACK_NAME), zip.toBuffer());
  await editOptions(gameDir, mc, isLegacyPackNames(mc) ? PACK_NAME : 'file/' + PACK_NAME, true);
}

async function removePack(gameDir, mc) {
  await fs.promises.rm(path.join(gameDir, 'resourcepacks', PACK_NAME), { force: true }).catch(() => {});
  await editOptions(gameDir, mc, isLegacyPackNames(mc) ? PACK_NAME : 'file/' + PACK_NAME, false).catch(() => {});
}

module.exports = { list, save, remove, getPng, getMeta, fetchUrl, fetchByName, applyPack, removePack };
