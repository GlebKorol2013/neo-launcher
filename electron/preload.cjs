'use strict';
const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
}

function on(channel, cb) {
  const fn = (_e, payload) => cb(payload);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

contextBridge.exposeInMainWorld('neo', {
  isElectron: true,
  platform: process.platform,
  app: { info: () => call('app:info'), systemLocales: () => call('app:systemLocales'), diagnoseNetwork: () => call('net:diagnose') },
  update: {
    check: () => call('update:check'),
    notes: (from, same) => call('update:notes', { from, same: !!same }),
    install: () => call('update:install'),
    onProgress: (cb) => on('update:progress', cb),
  },
  catalog: { all: (force) => call('catalog:all', force), onPart: (cb) => on('catalog:part', cb) },
  installed: {
    list: () => call('installed:list'),
    remove: (id) => call('installed:remove', id),
    createCustom: (req) => call('installed:createCustom', req),
    pickGameDir: (id) => call('installed:pickGameDir', id),
    resetGameDir: (id) => call('installed:setGameDir', { id, dir: '' }),
    pickBanner: (id) => call('installed:pickBanner', id),
    resetBanner: (id) => call('installed:resetBanner', id),
  },
  install: { start: (req) => call('install:start', req), onProgress: (cb) => on('install:progress', cb) },
  game: {
    launch: (req) => call('game:launch', req),
    kill: () => call('game:kill'),
    running: () => call('game:running'),
    onState: (cb) => on('game:state', cb),
    onLog: (cb) => on('game:log', cb),
  },
  accounts: {
    list: () => call('accounts:list'),
    addOffline: (name) => call('accounts:addOffline', name),
    loginMicrosoft: () => call('accounts:loginMicrosoft'),
    remove: (id) => call('accounts:remove', id),
    setSkin: (id, skinId) => call('accounts:setSkin', { id, skinId }),
    refresh: (id) => call('accounts:refresh', id),
  },
  skins: {
    list: () => call('skins:list'),
    save: (s) => call('skins:save', s),
    remove: (id) => call('skins:remove', id),
    fetchByName: (name) => call('skins:fetchByName', name),
    fetchUrl: (url) => call('skins:fetchUrl', url),
    uploadMicrosoft: (req) => call('skins:uploadMicrosoft', req),
    capes: (accountId) => call('skins:capes', accountId),
    setCape: (accountId, capeId) => call('skins:setCape', { accountId, capeId }),
  },
  settings: { get: () => call('settings:get'), set: (p) => call('settings:set', p) },
  assistant: {
    status: () => call('assistant:status'),
    chat: (req) => call('assistant:chat', req),
    abort: (id) => call('assistant:abort', id),
    logs: (q) => call('assistant:logs', q),
    context: () => call('assistant:context'),
  },
  java: { detect: () => call('java:detect'), pick: () => call('dialog:pickJava') },
  shell: {
    openRoot: () => call('shell:openRoot'),
    openLogs: () => call('shell:openLogs'),
    openInstance: (id) => call('shell:openInstance', id),
    openExternal: (url) => call('shell:openExternal', url),
  },
  content: {
    search: (q) => call('catalog:search', q),
    gameVersions: () => call('catalog:gameVersions'),
    categories: (q) => call('catalog:categories', q),
    cfAvailable: () => call('catalog:cfAvailable'),
    project: (q) => call('catalog:project', q),
    install: (q) => call('catalog:install', q),
    installModpack: (q) => call('catalog:installModpack', q),
    onProgress: (cb) => on('catalog:progress', cb),
  },
  shaders: {
    search: (q) => call('shaders:search', q),
    project: (q) => call('shaders:project', q),
    install: (q) => call('shaders:install', q),
    list: (versionId) => call('shaders:list', versionId),
    remove: (q) => call('shaders:remove', q),
    onProgress: (cb) => on('shaders:progress', cb),
  },
  mods: {
    search: (q) => call('mods:search', q),
    project: (q) => call('mods:project', q),
    install: (q) => call('mods:install', q),
    list: (id) => call('mods:list', id),
    remove: (q) => call('mods:remove', q),
    toggle: (q) => call('mods:toggle', q),
    onProgress: (cb) => on('mods:progress', cb),
  },
});
