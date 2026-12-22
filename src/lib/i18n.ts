import { createContext, createElement, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { en, type Key } from './lang-en';
import { ru } from './lang-ru';
import { fr } from './lang-fr';
import { de } from './lang-de';
import { es } from './lang-es';
import { ptBR } from './lang-pt-BR';
import { ptPT } from './lang-pt-PT';
import { it } from './lang-it';
import { pl } from './lang-pl';
import { uk } from './lang-uk';
import { zhCN } from './lang-zh-CN';
import { zhTW } from './lang-zh-TW';
import { ja } from './lang-ja';
import { ko } from './lang-ko';
import { tr as trTr } from './lang-tr';
import { ar } from './lang-ar';
import { hi } from './lang-hi';
import { nl } from './lang-nl';

export type { Key };

/** 18 языков интерфейса (+ «автоматически»). Названия языков пишутся на самих языках. */
export const LOCALES = [
  ['auto', ''], ['ru', 'Русский'], ['en', 'English'], ['fr', 'Français'], ['de', 'Deutsch'], ['es', 'Español'],
  ['pt-BR', 'Português (Brasil)'], ['pt-PT', 'Português (Portugal)'], ['it', 'Italiano'], ['pl', 'Polski'], ['uk', 'Українська'],
  ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['ja', '日本語'], ['ko', '한국어'], ['tr', 'Türkçe'], ['ar', 'العربية'], ['hi', 'हिन्दी'], ['nl', 'Nederlands'],
] as const;

export type Lang = Exclude<(typeof LOCALES)[number][0], 'auto'>;

export const DICTS: Record<Lang, Record<Key, string>> = {
  ru, en, fr, de, es, 'pt-BR': ptBR, 'pt-PT': ptPT, it, pl, uk, 'zh-CN': zhCN, 'zh-TW': zhTW, ja, ko, tr: trTr, ar, hi, nl,
};

export const RTL_LANGS: Lang[] = ['ar'];

/** Подбор одного из 18 языков по тегу системы (BCP-47) */
export function matchLang(tag: string | undefined | null): Lang | null {
  const t = String(tag || '').replace('_', '-').toLowerCase();
  if (!t) return null;
  if (t.startsWith('zh')) return /hant|-tw|-hk|-mo/.test(t) ? 'zh-TW' : 'zh-CN';
  if (t.startsWith('pt')) return t.includes('-br') ? 'pt-BR' : 'pt-PT';
  const base = t.split('-')[0];
  if (base === 'be') return 'ru';
  return (Object.keys(DICTS) as Lang[]).find((l) => l.toLowerCase() === base) || null;
}

let systemTags: string[] = [];
/** Языки ОС, полученные из главного процесса (app.getPreferredSystemLanguages) */
export function setSystemTags(tags: string[]) {
  systemTags = tags.filter(Boolean);
}

/** Язык системы: перебираем предпочитаемые языки по порядку */
export function systemLang(): Lang {
  const list: string[] = [...systemTags];
  if (typeof navigator !== 'undefined') {
    if (Array.isArray(navigator.languages)) list.push(...navigator.languages);
    if (navigator.language) list.push(navigator.language);
  }
  for (const tag of list) {
    const m = matchLang(tag);
    if (m) return m;
  }
  return 'en';
}

export function resolveLocale(setting: string | undefined | null): Lang {
  if (setting && setting !== 'auto' && setting in DICTS) return setting as Lang;
  return systemLang();
}

let current: Lang = resolveLocale('auto');

export type Vars = Record<string, string | number | null | undefined>;

function fill(str: string, vars?: Vars) {
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, k) => (vars[k] === undefined || vars[k] === null ? m : String(vars[k])));
}

/** Токен для отложенного перевода (переводится при отрисовке — меняется вместе с языком) */
export function tk(key: Key, vars?: Vars): string {
  return vars && Object.keys(vars).length ? `⟦${key}|${JSON.stringify(vars)}⟧` : `⟦${key}⟧`;
}

/** Перевод по ключу на заданный язык */
export function translate(lang: Lang, key: Key | string, vars?: Vars): string {
  const d = DICTS[lang] as Record<string, string>;
  const s = d[key] ?? (en as Record<string, string>)[key];
  if (s === undefined) return String(key);
  return fill(s, vars ? translateVars(lang, vars) : undefined);
}

function translateVars(lang: Lang, vars: Vars): Vars {
  const out: Vars = {};
  for (const [k, v] of Object.entries(vars)) out[k] = typeof v === 'string' && v.includes('⟦') ? trIn(lang, v) : v;
  return out;
}

/** Перевод на текущий язык (для кода вне React-компонентов) */
export function t(key: Key | string, vars?: Vars): string {
  return translate(current, key, vars);
}

/**
 * Перевод сообщений основного процесса. Электрон-часть отправляет языконезависимые токены
 * вида ⟦ключ|{"параметр":1}⟧ (в том числе внутри строк и вложенно) — заменяем их на текст выбранного языка.
 */
export function trIn(lang: Lang, text: unknown): string {
  const s = text == null ? '' : String(text);
  if (!s.includes('⟦')) return s;
  let out = '';
  let i = 0;
  while (i < s.length) {
    const start = s.indexOf('⟦', i);
    if (start < 0) {
      out += s.slice(i);
      break;
    }
    out += s.slice(i, start);
    // ищем парную закрывающую скобку с учётом вложенности
    let depth = 0;
    let end = -1;
    for (let j = start; j < s.length; j++) {
      if (s[j] === '⟦') depth++;
      else if (s[j] === '⟧') {
        depth--;
        if (depth === 0) {
          end = j;
          break;
        }
      }
    }
    if (end < 0) {
      out += s.slice(start);
      break;
    }
    const inner = s.slice(start + 1, end);
    const bar = inner.indexOf('|');
    const key = bar < 0 ? inner : inner.slice(0, bar);
    let vars: Vars | undefined;
    if (bar >= 0) {
      try {
        vars = JSON.parse(inner.slice(bar + 1));
      } catch {
        vars = undefined;
      }
    }
    out += /^[\w.]+$/.test(key) ? translate(lang, key, vars) : s.slice(start, end + 1);
    i = end + 1;
  }
  return out;
}

export function tr(text: unknown): string {
  return trIn(current, text);
}

/** Текст ошибки на текущем языке */
export function errText(e: unknown): string {
  const m = e instanceof Error ? e.message : String(e ?? '');
  return tr(m);
}

export function setCurrentLang(lang: Lang) {
  current = lang;
}
export function currentLang(): Lang {
  return current;
}

/** Форматирование чисел и дат под язык */
export function fmtNumber(n: number, lang: Lang = current) {
  try {
    return new Intl.NumberFormat(lang).format(n);
  } catch {
    return String(n);
  }
}
export function fmtDate(d: number | string | Date, lang: Lang = current) {
  try {
    return new Intl.DateTimeFormat(lang, { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(d));
  } catch {
    return String(d);
  }
}
export function fmtBytes(n: number, lang: Lang = current) {
  const units = ['B', 'KB', 'MB', 'GB'];
  let v = n;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${fmtNumber(Math.round(v * 10) / 10, lang)} ${translate(lang, ('unit.' + units[u]) as Key)}`;
}

export interface I18n {
  lang: Lang;
  dir: 'ltr' | 'rtl';
  t: (key: Key, vars?: Vars) => string;
  tr: (text: unknown) => string;
  err: (e: unknown) => string;
  num: (n: number) => string;
  date: (d: number | string | Date) => string;
  bytes: (n: number) => string;
}

function make(lang: Lang): I18n {
  return {
    lang,
    dir: RTL_LANGS.includes(lang) ? 'rtl' : 'ltr',
    t: (key, vars) => translate(lang, key, vars),
    tr: (text) => trIn(lang, text),
    err: (e) => trIn(lang, e instanceof Error ? e.message : String(e ?? '')),
    num: (n) => fmtNumber(n, lang),
    date: (d) => fmtDate(d, lang),
    bytes: (n) => fmtBytes(n, lang),
  };
}

const I18nContext = createContext<I18n>(make(current));

/** Провайдер языка: смена настройки мгновенно перерисовывает весь интерфейс */
export function I18nProvider({ locale, children }: { locale: string | undefined; children: ReactNode }) {
  const lang = resolveLocale(locale);
  current = lang; // синхронно, чтобы уведомления, создаваемые вне компонентов, тоже были на нужном языке
  const value = useMemo(() => make(lang), [lang]);
  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = value.dir;
    document.title = translate(lang, 'app.title');
  }, [lang, value.dir]);
  return createElement(I18nContext.Provider, { value }, children);
}

export function useI18n() {
  return useContext(I18nContext);
}
