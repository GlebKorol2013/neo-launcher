'use strict';
const path = require('path');

let root = '';

module.exports = {
  init(r) {
    root = r;
  },
  root: () => root,
  versions: () => path.join(root, 'versions'),
  libraries: () => path.join(root, 'libraries'),
  assets: () => path.join(root, 'assets'),
  runtime: () => path.join(root, 'runtime'),
  instances: () => path.join(root, 'instances'),
  skins: () => path.join(root, 'skins'),
  cache: () => path.join(root, 'cache'),
  tmp: () => path.join(root, 'tmp'),
  config: () => path.join(root, 'neo-config.json'),
  accounts: () => path.join(root, 'neo-accounts.json'),
  /** свои настройки установок: папка игры, баннер */
  instanceMeta: () => path.join(root, 'neo-instances.json'),
  banners: () => path.join(root, 'banners'),
  icons: () => path.join(root, 'icons'),
};
