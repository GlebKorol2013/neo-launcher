'use strict';
/*
 * Отпечаток сборки: electron/build-info.json { version, commit, date, aiUrl }.
 * commit — коммит, из которого GitHub Actions собрал релиз (GITHUB_SHA). У локальных сборок он пустой.
 * По нему лаунчер узнаёт, что релиз с тем же номером версии пересобран (тег отправлен заново),
 * и предлагает обновиться. Файл в .gitignore, создаётся при каждой сборке (вызывается из cf-key.cjs).
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const commit = /^[0-9a-f]{40}$/i.test(process.env.GITHUB_SHA || '') ? process.env.GITHUB_SHA.toLowerCase() : '';
// адрес сервера ИИ-помощника (папка worker/). В GitHub Actions — переменная репозитория NEO_AI_URL
function aiFromDotEnv() {
  try {
    const m = /^\s*NEO_AI_URL\s*=\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(fs.readFileSync(path.join(root, '.env'), 'utf8'));
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}
const aiRaw = (process.env.NEO_AI_URL || '').trim() || aiFromDotEnv();
const aiUrl = /^https:\/\/[^\s"']+$/i.test(aiRaw) ? aiRaw.replace(/\/+$/, '') : '';
const info = { version, commit, date: new Date().toISOString(), aiUrl };
fs.writeFileSync(path.join(root, 'electron', 'build-info.json'), JSON.stringify(info, null, 2) + '\n');
console.log(`build-info: ${version}${commit ? ' ' + commit.slice(0, 7) : ' (local build)'}${aiUrl ? ' ai: ' + aiUrl : ' (no AI server)'}`);
