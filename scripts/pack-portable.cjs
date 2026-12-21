'use strict';
/*
 * Portable-архивы из собранных папок electron-builder (release/win-unpacked, release/linux-unpacked).
 * Внутри — папка Neo-Launcher с программой и файлом portable.txt: с ним лаунчер хранит все данные
 * в Neo-Launcher/data, поэтому папку можно просто распаковать и переносить куда угодно.
 * Запуск: node scripts/pack-portable.cjs (после electron-builder --win / --linux).
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const AdmZip = require('adm-zip');
const { version } = require('../package.json');

const REL = path.join(__dirname, '..', 'release');
const NAME = 'Neo-Launcher';
const NOTE = `Neo Launcher ${version} — portable

Этот файл включает portable-режим: все данные лаунчера (версии Minecraft, Java,
аккаунты, скины, миры и настройки) хранятся в папке "data" рядом с программой.
Папку Neo-Launcher можно перенести в любое место или на флешку — всё переедет вместе с ней.
Удалите этот файл, чтобы лаунчер хранил данные в обычной системной папке.

This file enables portable mode: all launcher data is stored in the "data" folder
next to the program. Delete this file to use the regular system data folder.
`;

const targets = [
  { dir: 'win-unpacked', out: `${NAME}-${version}-win-x64-portable.zip`, kind: 'zip' },
  { dir: 'linux-unpacked', out: `${NAME}-${version}-linux-x64-portable.tar.gz`, kind: 'tar' },
];

let made = 0;
for (const t of targets) {
  const src = path.join(REL, t.dir);
  if (!fs.existsSync(src)) continue;
  const stage = path.join(REL, 'portable-stage');
  const app = path.join(stage, NAME);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.cpSync(src, app, { recursive: true, verbatimSymlinks: true });
  fs.writeFileSync(path.join(app, 'portable.txt'), NOTE);
  const out = path.join(REL, t.out);
  fs.rmSync(out, { force: true });
  if (t.kind === 'zip') {
    const zip = new AdmZip();
    zip.addLocalFolder(app, NAME);
    zip.writeZip(out);
  } else {
    // tar сохраняет права на запуск файлов (в zip они теряются)
    execFileSync('tar', ['-czf', out, '-C', stage, NAME], { stdio: 'inherit' });
  }
  fs.rmSync(stage, { recursive: true, force: true });
  console.log(`[portable] ${path.relative(process.cwd(), out)} (${(fs.statSync(out).size / 1048576).toFixed(1)} MB)`);
  made++;
}
if (!made) console.log('[portable] нет release/win-unpacked или release/linux-unpacked — сначала соберите приложение');
