'use strict';
const crypto = require('crypto');
const P = require('./paths.cjs');
const U = require('./util.cjs');

let safeStorage = null;
try {
  safeStorage = require('electron').safeStorage;
} catch {
  /* вне Electron */
}

const DEFAULTS = {
  ramMb: 4096,
  javaPath: '',
  jvmArgs: '',
  isolate: true,
  hideOnLaunch: true,
  /** фоновый режим: крестик сворачивает в трей — помощник и установки продолжают работать */
  bg: true,
  /** друзья видят сервер / кооператив, где я играю, и могут присоединиться */
  shareServer: true,
  fullscreen: false,
  width: 0,
  height: 0,
  msClientId: '',
  selectedAccount: '',
  selectedVersion: '',
  autoRefreshMin: 10,
  locale: 'auto',
  autoUpdate: true,
  /** «Бета-тестирование»: null — не выбрано (как у самой копии), true/false — выбор пользователя */
  betaUpdates: null,
  lastVersion: '',
  /** коммит сборки, запущенной в прошлый раз */
  lastBuild: '',
  /** как открывается окно лаунчера: maximized | normal | fullscreen */
  windowStart: 'maximized',
  installMenu: 'classic',
  feedAdminKey: '',
  /** размер и место обычного окна { x, y, width, height } */
  windowBounds: null,
  /** свой ключ CurseForge (необязательно — в релизах ключ встроен) */
  cfApiKey: '',
  /** ИИ-помощник: neo — сервер Neo Launcher, custom — свой API, совместимый с OpenAI */
  aiMode: 'neo',
  aiUrl: '',
  aiKey: '',
  aiModel: '',
  /** случайный номер копии лаунчера — для суточного лимита на сервере помощника */
  aiClientId: '',
};

function enc(s) {
  if (!s) return '';
  try {
    if (safeStorage && safeStorage.isEncryptionAvailable()) return 'e:' + safeStorage.encryptString(s).toString('base64');
  } catch {
    /* fallthrough */
  }
  return 'p:' + Buffer.from(s, 'utf8').toString('base64');
}

function dec(s) {
  if (!s) return '';
  try {
    if (s.startsWith('e:')) return safeStorage.decryptString(Buffer.from(s.slice(2), 'base64'));
    if (s.startsWith('p:')) return Buffer.from(s.slice(2), 'base64').toString('utf8');
  } catch {
    /* повреждено */
  }
  return '';
}

/* ключи (CurseForge, свой ИИ, модератор ленты) хранятся на диске зашифрованными системой (safeStorage),
   как токены аккаунтов: файл настроек, скопированный с чужого ПК, ключей не выдаст */
const SECRET_KEYS = ['cfApiKey', 'aiKey', 'feedAdminKey'];
let config = null;
async function getConfig() {
  if (!config) {
    config = { ...DEFAULTS, ...(await U.readJson(P.config(), {})) };
    for (const k of SECRET_KEYS) if (/^[ep]:/.test(String(config[k] || ''))) config[k] = dec(config[k]);
  }
  return config;
}
async function setConfig(patch) {
  const c = await getConfig();
  for (const k of Object.keys(patch || {})) if (k in DEFAULTS) c[k] = patch[k];
  c.ramMb = Math.max(512, Math.min(65536, parseInt(c.ramMb, 10) || 4096));
  if (!['maximized', 'normal', 'fullscreen'].includes(c.windowStart)) c.windowStart = 'maximized';
  if (!['classic', 'new'].includes(c.installMenu)) c.installMenu = 'classic';
  c.cfApiKey = String(c.cfApiKey || '').trim().slice(0, 200);
  if (typeof c.betaUpdates !== 'boolean') c.betaUpdates = null;
  c.shareServer = c.shareServer !== false;
  if (typeof c.bg !== 'boolean') c.bg = true;
  if (c.aiMode !== 'custom') c.aiMode = 'neo';
  c.aiUrl = String(c.aiUrl || '').trim().slice(0, 300);
  c.aiKey = String(c.aiKey || '').trim().slice(0, 400);
  c.feedAdminKey = String(c.feedAdminKey || '').trim().slice(0, 200);
  c.aiModel = String(c.aiModel || '').trim().slice(0, 120);
  const disk = { ...c };
  for (const k of SECRET_KEYS) disk[k] = enc(c[k]);
  await U.writeJson(P.config(), disk);
  return c;
}

/* ---------- аккаунты ---------- */
let accounts = null;
async function load() {
  if (!accounts) accounts = await U.readJson(P.accounts(), []);
  return accounts;
}
async function save() {
  await U.writeJson(P.accounts(), accounts);
}

function offlineUuid(name) {
  const h = crypto.createHash('md5').update('OfflinePlayer:' + name, 'utf8').digest();
  h[6] = (h[6] & 0x0f) | 0x30;
  h[8] = (h[8] & 0x3f) | 0x80;
  return h.toString('hex');
}

function toPublic(a) {
  return {
    id: a.id,
    type: a.type,
    name: a.name,
    uuid: a.uuid,
    skinId: a.skinId || '',
    skinUrl: a.skinUrl || '',
    model: a.model || 'classic',
    expired: a.type === 'microsoft' ? !a.refreshToken : false,
  };
}

async function listAccounts() {
  return (await load()).map(toPublic);
}

async function addOffline(name) {
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw U.err('err.acc.badNick');
  const list = await load();
  if (list.some((a) => a.type === 'offline' && a.name.toLowerCase() === name.toLowerCase())) throw U.err('err.acc.exists');
  const acc = { id: crypto.randomUUID(), type: 'offline', name, uuid: offlineUuid(name), skinId: '' };
  list.push(acc);
  await save();
  return toPublic(acc);
}

async function addMicrosoft(data) {
  const list = await load();
  const i = list.findIndex((a) => a.type === 'microsoft' && a.uuid === data.uuid);
  const acc = {
    id: i >= 0 ? list[i].id : crypto.randomUUID(),
    type: 'microsoft',
    name: data.name,
    uuid: data.uuid,
    mcToken: enc(data.mcToken),
    mcExpires: data.mcExpires,
    refreshToken: enc(data.refreshToken),
    clientId: data.clientId || '',
    skinUrl: data.skinUrl || '',
    model: data.model || 'classic',
  };
  if (i >= 0) list[i] = acc;
  else list.push(acc);
  await save();
  return toPublic(acc);
}

async function getRaw(id) {
  const a = (await load()).find((x) => x.id === id);
  if (!a) return null;
  return { ...a, mcToken: dec(a.mcToken), refreshToken: dec(a.refreshToken) };
}

/** свежий аккаунт с диска, мимо кэша в памяти: другой экземпляр лаунчера мог уже сменить токены
    (все копии — установленная, portable, из исходников — работают с одним файлом аккаунтов) */
async function getRawFresh(id) {
  const list = await U.readJson(P.accounts(), []);
  accounts = list;
  const a = list.find((x) => x.id === id);
  if (!a) return null;
  return { ...a, mcToken: dec(a.mcToken), refreshToken: dec(a.refreshToken) };
}

async function updateMicrosoft(id, patch, rtUsed = null) {
  // патчим свежие данные с диска: в памяти другого экземпляра мог остаться старый токен,
  // и запись по нему откатила бы ротацию, сделанную другим экземпляром
  const list = await U.readJson(P.accounts(), []);
  accounts = list;
  const a = list.find((x) => x.id === id);
  if (!a) return;
  // rtUsed — refresh-токен, с которым работали: если на диске уже другой (кто-то ротировал раньше нас), его не трогаем
  const rtNewer = rtUsed !== null && dec(a.refreshToken) !== rtUsed;
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'refreshToken' && rtNewer) continue;
    a[k] = k === 'mcToken' || k === 'refreshToken' ? enc(v) : v;
  }
  await save();
}

/** переименовать оффлайн-профиль: новый ник → новый игровой UUID (id аккаунта не меняется — скины и выбор остаются) */
async function renameOffline(id, name) {
  name = String(name || '').trim();
  if (!/^[A-Za-z0-9_]{3,16}$/.test(name)) throw U.err('err.acc.badNick');
  const list = await load();
  const a = list.find((x) => x.id === id);
  if (!a) throw U.err('err.acc.notFound');
  if (a.type !== 'offline') throw U.err('err.acc.onlyOffline');
  if (list.some((x) => x.id !== id && x.type === 'offline' && x.name.toLowerCase() === name.toLowerCase())) throw U.err('err.acc.exists');
  a.name = name;
  a.uuid = offlineUuid(name);
  await save();
  return toPublic(a);
}

async function patchAccount(id, patch) {
  const list = await load();
  const a = list.find((x) => x.id === id);
  if (!a) throw U.err('err.acc.notFound');
  Object.assign(a, patch);
  await save();
  return toPublic(a);
}

async function removeAccount(id) {
  accounts = (await load()).filter((a) => a.id !== id);
  await save();
}

module.exports = {
  getConfig, setConfig, listAccounts, addOffline, renameOffline, addMicrosoft, getRaw, getRawFresh, updateMicrosoft,
  patchAccount, removeAccount, offlineUuid, enc, dec,
};
