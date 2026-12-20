/*
 * Копирует инструкции помощника (src/lib/assistant-prompt.ts) на сервер: worker/src/prompt.js.
 * Запускается в npm run build. После изменения инструкций сервер нужно выложить заново:
 * cd worker && npx wrangler deploy
 */
const fs = require('fs');
const path = require('path');
const ts = require('typescript');

const root = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(root, 'src/lib/assistant-prompt.ts'), 'utf8');
const out = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, removeComments: false } }).outputText;
const text = `// Создано автоматически из src/lib/assistant-prompt.ts (scripts/gen-worker-prompt.cjs) — не редактируйте вручную.\n${out}`;
const dest = path.join(root, 'worker/src/prompt.js');
const old = fs.existsSync(dest) ? fs.readFileSync(dest, 'utf8') : '';
if (old !== text) {
  fs.writeFileSync(dest, text);
  console.log('worker/src/prompt.js обновлён — выложите сервер: cd worker && npx wrangler deploy');
}
