'use strict';
/*
 * Своя установка (окно «Новая установка» и своя сборка помощника):
 *   название — любое (пробелы, кириллица), id папки — латиницей и уникальный;
 *   версия Minecraft + необязательный загрузчик модов (Fabric / Quilt / Forge / NeoForge);
 *   иконка — встроенная или своя из библиотеки.
 */
const fs = require('fs');
const path = require('path');
const P = require('./paths.cjs');
const U = require('./util.cjs');
const V = require('./vanilla.cjs');
const Meta = require('./instmeta.cjs');
const Loaders = require('./loaders.cjs');

const MODDED = ['fabric', 'quilt', 'forge', 'neoforge'];
const SAFE = /^[\w.+\-]{1,80}$/;

const RU = { а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya', і: 'i', ї: 'yi', є: 'ye', ґ: 'g' };

/** Название → id папки: транслит кириллицы, остальное — дефисы */
function slug(name) {
  const t = String(name || '')
    .toLowerCase()
    .split('')
    .map((c) => (RU[c] !== undefined ? RU[c] : c))
    .join('')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
  return t.replace(/[^a-z0-9._-]+/g, '-').replace(/-{2,}/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 40);
}

async function freeId(base, reserved = []) {
  const first = base || 'installation';
  let id = first;
  for (let n = 2; reserved.includes(id) || (await U.exists(path.join(P.versions(), id))) || (await U.exists(path.join(P.instances(), id))); n++) id = `${first}-${n}`;
  return id;
}

function cleanTitle(name) {
  return String(name || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
}

/** Проверка запроса загрузчика из интерфейса (те же поля, что у install:start) */
function cleanLoader(l, mc) {
  if (!l || !l.kind || l.kind === 'vanilla') return null;
  const kind = String(l.kind);
  if (!MODDED.includes(kind)) throw U.err('err.installer.kind', { kind });
  const req = { kind, mc };
  for (const k of ['loader', 'version', 'full']) {
    if (l[k] === undefined || l[k] === null || l[k] === '') continue;
    const v = String(l[k]);
    if (!SAFE.test(v)) throw U.err('err.ver.badMc');
    req[k] = v;
  }
  if (l.legacy) req.legacy = true;
  if ((kind === 'fabric' || kind === 'quilt') && !req.loader) throw U.err('err.installer.kind', { kind });
  if ((kind === 'forge' || kind === 'neoforge') && !req.version) throw U.err('err.installer.kind', { kind });
  return req;
}

/**
 * Создать установку. progress(доля, текст) — общий прогресс (идёт в панель загрузок).
 * dedupe — для помощника: занятое название получает « 2», « 3»… вместо ошибки.
 */
async function create({ name, mc, loader, icon, dedupe } = {}, progress = () => {}, conf) {
  let title = cleanTitle(name);
  mc = String(mc || '').trim();
  if (!title || title.length > 48) throw U.err('err.ver.badName');
  if (!/^[A-Za-z0-9._-]{1,48}$/.test(mc)) throw U.err('err.ver.badMc');
  icon = Meta.checkIcon(icon);
  const req = cleanLoader(loader, mc);

  const list = await V.listInstalled();
  const taken = (t) => list.some((v) => (v.title || v.id).toLowerCase() === t.toLowerCase() || v.id.toLowerCase() === t.toLowerCase());
  if (taken(title)) {
    if (!dedupe) throw U.err('err.ver.exists');
    const first = title.slice(0, 44);
    for (let n = 2; taken(title); n++) title = `${first} ${n}`;
  }
  const id = await freeId(slug(title) || slug(`${req ? req.kind : 'vanilla'}-${mc}`), [mc]);

  // база: ваниль или загрузчик (у них свой id вида fabric-loader-…)
  const dirs = async () => new Set(await fs.promises.readdir(P.versions()).catch(() => []));
  const before = await dirs();
  const base = await Loaders.install(req || { kind: 'vanilla', mc }, progress, conf);
  // базы, появившиеся только ради этой установки, в списке не показываем (как в JustLauncher)
  for (const d of await dirs()) if (!before.has(d) && d !== id) await Meta.patch(d, { hiddenBase: true }).catch(() => {});
  let type = 'release';
  let releaseTime = null;
  try {
    const bj = JSON.parse(await fs.promises.readFile(path.join(P.versions(), mc, mc + '.json'), 'utf8'));
    type = bj.type || 'release';
    releaseTime = bj.releaseTime || null;
  } catch {
    /* у загрузчика своя база — не страшно */
  }
  const vdir = path.join(P.versions(), id);
  const json = { id, inheritsFrom: base, type, releaseTime, time: new Date().toISOString() };
  if (req) Object.assign(json, { neoLoader: req.kind, neoMc: mc, neoIsolated: true });
  await fs.promises.mkdir(vdir, { recursive: true });
  await U.writeJson(path.join(vdir, id + '.json'), json);
  if (req) await fs.promises.mkdir(path.join(P.instances(), id), { recursive: true }).catch(() => {});
  await Meta.patch(id, { title: title !== id ? title : undefined, icon: icon || undefined });
  return id;
}

module.exports = { create, slug };
