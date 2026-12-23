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
  app: { info: () => call('app:info'), systemLocales: () => call('app:systemLocales'), diagnoseNetwork: () => call('net:diagnose'), uiError: (e) => call('app:uiError', e), notify: (title, body) => call('app:notify', { title, body }) },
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
    setIcon: (id, icon) => call('installed:setIcon', { id, icon }),
    setTitle: (id, title) => call('installed:setTitle', { id, title }),
  },
  importer: {
    scan: () => call('import:scan'),
    pickFolder: () => call('import:pickFolder'),
    run: (req) => call('import:run', req),
    skins: (keys) => call('import:skins', keys),
    worlds: (key) => call('import:worlds:list', key),
    copyWorlds: (req) => call('import:worlds', req),
  },
  icons: { list: () => call('icons:list'), add: () => call('icons:add'), remove: (name) => call('icons:remove', name) },
  install: { start: (req) => call('install:start', req), onProgress: (cb) => on('install:progress', cb) },
  game: {
    launch: (req) => call('game:launch', req),
    kill: () => call('game:kill'),
    running: () => call('game:running'),
    onState: (cb) => on('game:state', cb),
    onLog: (cb) => on('game:log', cb),
    fix: (q) => call('crash:fix', q),
    onFixProgress: (cb) => on('crash:fixProgress', cb),
  },
  accounts: {
    list: () => call('accounts:list'),
    addOffline: (name) => call('accounts:addOffline', name),
    rename: (id, name) => call('accounts:rename', { id, name }),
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
    onLive: (cb) => on('assistant:live', cb),
    abort: (id) => call('assistant:abort', id),
    quota: () => call('assistant:quota'),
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
    checkUpdates: (id) => call('mods:checkUpdates', id),
    update: (q) => call('mods:update', q),
    onUpdateProgress: (cb) => on('mods:updateProgress', cb),
    onProgress: (cb) => on('mods:progress', cb),
    check: (id) => call('mods:check', id),
  },
  news: {
    list: (force) => call('news:list', force),
    patchNotes: (p) => call('news:patchNotes', p),
  },
  feed: {
    call: (body) => call('feed:call', body),
    image: (q) => call('feed:image', q),
    upload: (q) => call('feed:upload', q),
    onUploadProgress: (cb) => on('feed:upload-progress', cb),
    remember: (q) => call('feed:remember', q),
    link: (accountId) => call('feed:link', accountId),
    tgStart: (mode) => call('feed:tgStart', mode),
    tgPoll: (code) => call('feed:tgPoll', code),
    tgLogout: () => call('feed:tgLogout'),
    tgOpen: (url) => call('feed:tgOpen', url),
  },
  friends: {
    ping: () => call('friends:ping'),
    onCounts: (cb) => on('friends:counts', cb),
  },
  share: {
    export: (versionId) => call('share:export', versionId),
    onProgress: (cb) => on('share:progress', cb),
    preview: (pack) => call('share:preview', pack),
    install: (pack) => call('share:install', pack),
    saveFile: (pack) => call('share:saveFile', pack),
    pickFile: () => call('share:pickFile'),
    installFile: () => call('share:installFile'),
  },
  chat: {
    get: (q) => call('chat:get', q),
    send: (q) => call('chat:send', q),
    uploadMedia: (q) => call('chat:uploadMedia', q),
    media: (q) => call('chat:media', q),
    typing: (q) => call('chat:typing', q),
    signal: (q) => call('chat:signal', q),
    del: (q) => call('chat:del', q),
  },
});
