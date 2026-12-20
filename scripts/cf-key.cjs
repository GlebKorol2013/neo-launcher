'use strict';
/*
 * Встраивает ключ CurseForge API в сборку.
 * Ключ берётся из переменной окружения CURSEFORGE_API_KEY (в GitHub Actions — из секрета репозитория)
 * или из файла .env рядом с package.json (строка CURSEFORGE_API_KEY=...).
 * Результат — electron/core/cf-key.cjs. Он в .gitignore: в репозиторий ключ не попадает.
 * Без ключа файл не создаётся — каталог CurseForge попросит указать свой ключ в настройках.
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

// заодно отпечаток сборки (версия и коммит) — нужен проверке обновлений
require('./build-info.cjs');
const out = path.join(root, 'electron', 'core', 'cf-key.cjs');

function fromDotEnv() {
  try {
    const txt = fs.readFileSync(path.join(root, '.env'), 'utf8');
    const m = /^\s*CURSEFORGE_API_KEY\s*=\s*['"]?([^'"\r\n]+)['"]?\s*$/m.exec(txt);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

const key = (process.env.CURSEFORGE_API_KEY || '').trim() || fromDotEnv();
if (!key) {
  console.log('cf-key: CURSEFORGE_API_KEY is not set, building without CurseForge key');
  process.exit(0);
}
// не шифрование, а лишь защита от поиска ключа простым текстовым поиском по файлам приложения
const mask = Buffer.from('neo-launcher-cf');
const enc = Buffer.from(Buffer.from(key, 'utf8').map((b, i) => b ^ mask[i % mask.length])).toString('base64');
fs.writeFileSync(out, `'use strict';\n// создан scripts/cf-key.cjs при сборке, не добавляйте в git\nmodule.exports = '${enc}';\n`);
console.log('cf-key: CurseForge key embedded');
