'use strict';
/*
 * Отпечаток сборки: electron/build-info.json { version, commit, date }.
 * commit — коммит, из которого GitHub Actions собрал релиз (GITHUB_SHA). У локальных сборок он пустой.
 * По нему лаунчер узнаёт, что релиз с тем же номером версии пересобран (тег отправлен заново),
 * и предлагает обновиться. Файл в .gitignore, создаётся при каждой сборке (вызывается из cf-key.cjs).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const commit = /^[0-9a-f]{40}$/i.test(process.env.GITHUB_SHA || '') ? process.env.GITHUB_SHA.toLowerCase() : '';
const info = { version, commit, date: new Date().toISOString() };
fs.writeFileSync(path.join(root, 'electron', 'build-info.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`build-info: ${version}${commit ? ' ' + commit.slice(0, 7) : ' (local build)'}`);
