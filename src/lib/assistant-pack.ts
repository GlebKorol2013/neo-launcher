/**
 * Своя сборка помощника (build_modpack): тема из описания пользователя → поиск модов на Modrinth,
 * уникальное название и иконка (рисунки пользователя: creeper / zombie / sheep / golden_apple).
 * Нейросеть часто предлагает одни и те же моды «по памяти» — поэтому часть модов лаунчер подбирает сам
 * по теме, с долей случайности: две сборки на одну тему получаются разными.
 */
import type { InstalledVersion } from './types';

export const PACK_ICONS = ['creeper', 'zombie', 'sheep', 'golden_apple'] as const;
export type PackIcon = (typeof PACK_ICONS)[number];

/** Категории модов Modrinth, которые подходят для темы сборки */
export const MR_CATEGORIES = ['adventure', 'decoration', 'economy', 'equipment', 'food', 'game-mechanics', 'magic', 'mobs', 'storage', 'technology', 'transportation', 'utility', 'worldgen'] as const;

interface Theme {
  re: RegExp;
  /** поисковые слова для Modrinth (английские) */
  q: string[];
  cat: string[];
  icon: PackIcon;
}

/** Слова из описания (русские и английские) → запросы, категории и иконка */
const THEMES: Theme[] = [
  { re: /хоррор|ужас|страш|horror|scary|creepy|тьм|мрач/i, q: ['horror', 'cave dweller'], cat: ['mobs', 'adventure'], icon: 'zombie' },
  { re: /зомби|апокалип|zombie|apocalyp|выжива[нт]\w* .*(зомби|апок)/i, q: ['zombie', 'apocalypse'], cat: ['mobs', 'equipment'], icon: 'zombie' },
  { re: /монстр|моб|босс|существ|mob|monster|boss|creature/i, q: ['bosses', 'mobs'], cat: ['mobs', 'adventure'], icon: 'zombie' },
  { re: /дракон|dragon/i, q: ['dragons'], cat: ['mobs', 'adventure'], icon: 'golden_apple' },
  { re: /маги|волшеб|заклин|колдов|magic|wizard|spell|mana/i, q: ['magic', 'spells'], cat: ['magic'], icon: 'golden_apple' },
  { re: /рпг|rpg|прокач|уровн|класс|skill|level/i, q: ['rpg', 'skills'], cat: ['adventure', 'equipment'], icon: 'golden_apple' },
  { re: /приключ|adventure|исследов|explor|путешеств|travel/i, q: ['exploration', 'structures'], cat: ['adventure', 'worldgen'], icon: 'creeper' },
  { re: /данж|подземел|dungeon|лут|loot|сокровищ|treasure/i, q: ['dungeons', 'loot'], cat: ['adventure'], icon: 'golden_apple' },
  { re: /техн|механ|завод|фабрик|автомат|tech|machine|industr|factory|create/i, q: ['technology', 'automation'], cat: ['technology', 'storage'], icon: 'creeper' },
  { re: /ферм|фермер|урожа|еда|готов|кулинар|кухн|farm|food|cook|crop|harvest/i, q: ['farming', 'cooking'], cat: ['food'], icon: 'sheep' },
  { re: /живот|звер|питом|animal|pet|wildlife|фаун/i, q: ['animals', 'wildlife'], cat: ['mobs'], icon: 'sheep' },
  { re: /уют|cozy|спокой|chill|relax|деревн|village|жител/i, q: ['cozy', 'villagers'], cat: ['decoration', 'food'], icon: 'sheep' },
  { re: /строит|декор|мебел|build|decor|furniture|архитект/i, q: ['furniture', 'building'], cat: ['decoration'], icon: 'sheep' },
  { re: /биом|мир|генерац|природ|biome|world ?gen|terrain|nature|ландшафт/i, q: ['biomes', 'terrain'], cat: ['worldgen'], icon: 'creeper' },
  { re: /космос|планет|ракет|space|planet|rocket/i, q: ['space', 'planets'], cat: ['technology', 'adventure'], icon: 'creeper' },
  { re: /оруж|бой|битв|меч|воен|weapon|combat|sword|gun|war/i, q: ['weapons', 'combat'], cat: ['equipment'], icon: 'creeper' },
  { re: /пират|корабл|мор|океан|pirate|ship|boat|ocean|sea/i, q: ['ships', 'ocean'], cat: ['transportation', 'adventure'], icon: 'creeper' },
  { re: /средневек|рыцар|замк|medieval|knight|castle/i, q: ['medieval', 'castles'], cat: ['decoration', 'equipment'], icon: 'golden_apple' },
  { re: /хардкор|сложн|hardcore|difficult|realism|реализм/i, q: ['hardcore', 'realistic'], cat: ['game-mechanics'], icon: 'zombie' },
  { re: /транспорт|поезд|машин|самол|train|vehicle|plane|car\b/i, q: ['trains', 'vehicles'], cat: ['transportation'], icon: 'creeper' },
  { re: /выжива|survival/i, q: ['survival'], cat: ['game-mechanics', 'adventure'], icon: 'creeper' },
];

const uniq = <T,>(l: T[]) => [...new Set(l)];

/** Тема сборки по описанию пользователя и подсказке нейросети (theme / categories) */
export function packTheme(user: string, theme: string, categories: string[]): { queries: string[]; cats: string[]; icon: PackIcon | null } {
  const text = `${user} ${theme}`;
  const hit = THEMES.filter((t) => t.re.test(text));
  // слова нейросети (английские) — тоже запросы
  const own = theme
    .split(/[,;/]+|\s{2,}/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 3 && s.length <= 30 && /^[a-z0-9' -]+$/i.test(s));
  const queries = uniq([...own, ...hit.flatMap((t) => t.q)]).slice(0, 5);
  const cats = uniq([...categories.filter((c) => (MR_CATEGORIES as readonly string[]).includes(c)), ...hit.flatMap((t) => t.cat)]).slice(0, 3);
  return { queries, cats, icon: hit[0]?.icon || null };
}

/** Иконка: от нейросети → по теме → самая редкая среди установок пользователя */
export function pickPackIcon(arg: string, themeIcon: PackIcon | null, installed: InstalledVersion[]): PackIcon {
  const a = arg.toLowerCase().replace(/^neo:/, '').replace(/[\s-]+/g, '_');
  if ((PACK_ICONS as readonly string[]).includes(a)) return a as PackIcon;
  if (themeIcon) return themeIcon;
  const used = (i: string) => installed.filter((v) => v.icon === `neo:${i}`).length;
  const min = Math.min(...PACK_ICONS.map(used));
  const free = PACK_ICONS.filter((i) => used(i) === min);
  return free[Math.floor(Math.random() * free.length)];
}

const GENERIC = /^(my |моя |мой |новая |new )?(mod ?pack|modpack|сборка|сборка из модов|pack|пак|модпак|installation|установка)( \d+)?$/i;
const NAMES_RU = ['Тихая долина', 'Затерянные земли', 'Северный рубеж', 'Золотая жила', 'Дикий фронтир', 'Последний рассвет', 'Каменное сердце', 'Туманный край', 'Новые горизонты', 'Лесная тропа', 'Огни в пещерах', 'Край света'];
const NAMES_EN = ['Quiet Valley', 'Lost Lands', 'Northern Frontier', 'Gold Rush', 'Wild Frontier', 'Last Dawn', 'Stone Heart', 'Misty Shores', 'New Horizons', 'Forest Trail', 'Cave Lights', 'World’s Edge'];

/** Уникальное название: своё от нейросети (если не «Сборка»), иначе из списка; занятое — с номером */
export function uniquePackName(arg: string, user: string, installed: InstalledVersion[], planned: string[] = []): string {
  const clean = (s: string) => s.replace(/[\u0000-\u001f\u007f«»"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 40);
  const taken = (s: string) => installed.some((v) => (v.title || v.id).toLowerCase() === s.toLowerCase() || v.id.toLowerCase() === s.toLowerCase()) || planned.some((p) => p.toLowerCase() === s.toLowerCase());
  let base = clean(arg);
  if (!base || GENERIC.test(base)) {
    const pool = /[а-яё]/i.test(user) || !user ? NAMES_RU : NAMES_EN;
    const free = pool.filter((n) => !taken(n));
    base = (free.length ? free : pool)[Math.floor(Math.random() * (free.length || pool.length))];
  }
  let name = base;
  for (let n = 2; taken(name); n++) name = `${base} ${n}`;
  return name;
}

/** Мод для темы не годится: библиотеки, API, оптимизация (её даёт нейросеть) */
export function themeJunk(h: { title: string; categories?: string[]; downloads?: number }, minDownloads = 0): boolean {
  const c = h.categories || [];
  if (c.includes('library') || c.includes('optimization')) return true;
  if ((h.downloads || 0) < minDownloads) return true;
  // библиотеки, устаревшие, совместимость и аддоны к чужим модам («Create: …», «Origins: …»)
  if (/\b(api|lib|library|core|config|kotlin|forge ?config|cloth|architectury|deprecated|archived|compat|compatibility|integration|patch|port|datapack|addon|add-on|expansion)\b/i.test(h.title)) return true;
  return /^[^:]{2,28}:\s/.test(h.title) || /^\[/.test(h.title);
}

/** Случайные k из первых n (результаты поиска отсортированы по популярности/релевантности) */
export function sample<T>(list: T[], k: number, n = 10): T[] {
  const top = list.slice(0, n);
  for (let i = top.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [top[i], top[j]] = [top[j], top[i]];
  }
  return top.slice(0, k);
}
