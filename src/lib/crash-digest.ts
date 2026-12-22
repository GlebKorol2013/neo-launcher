/*
 * Краткая сводка краша для помощника. Слабая бесплатная нейросеть часто отвечает «пришлите логи»,
 * не вызывая инструменты, поэтому при вопросе про краш лаунчер сам прикладывает главное:
 * установку, ключевые строки краш-репорта (или консоли / latest.log), список модов и память.
 * Сводка маленькая (~3 КБ) — запрос остаётся маленьким и проходит из России.
 */
import { api } from './api';
import type { InstalledVersion, Settings } from './types';

const CRASH_RE = /краш|крэш|вылет|крашит|не запуска|не открыва|закрыва|ошибк|exit code|код выхода|crash|crashes|error|won'?t (start|launch)|doesn'?t (start|launch)|absturz|plant|crashe|se cierra|falha|trava|崩溃|閃退|クラッシュ|크래시|تعطل|क्रैश/i;
const KEY_RE = /Description:|Exception|Error|Caused by|Suspected Mods?|Mixin|requires|incompatible|missing|depends|OutOfMemory|heap space|UnsupportedClassVersion|class file (major )?version|Unrecognized VM|Could not create the Java|Minecraft Version:|Java Version:|Memory:|Launched Version:|Is Modded:|Exit Code|exit code|Process crashed|Failed to|FATAL/i;
const MAX = 3000;
const FRAMEWORK = /^at (org\.spongepowered|net\.fabricmc|org\.quiltmc|net\.minecraft|net\.neoforged|net\.minecraftforge|cpw\.|java\.|jdk\.|sun\.|com\.mojang)/;

export const looksLikeCrash = (q: string) => CRASH_RE.test(q);

/** установка, о которой спрашивают: по версии и загрузчику в тексте, иначе последняя запущенная */
export function pickInstall(q: string, installed: InstalledVersion[], last?: string): InstalledVersion | undefined {
  const text = q.toLowerCase();
  // по id — только «именные» установки (у ванильных id = версия, это ловится ниже)
  const byId = installed.find((v) => v.id !== v.mc && text.includes(v.id.toLowerCase()));
  if (byId) return byId;
  const mcs = installed.filter((v) => new RegExp(`(^|[^\\d.])${v.mc.replace(/\./g, '\\.')}($|[^\\d.])`).test(text));
  const withLoader = mcs.filter((v) => text.includes(v.loader));
  if (withLoader.length === 1) return withLoader[0];
  if (mcs.length === 1) return mcs[0];
  const lastV = last ? installed.find((v) => v.id === last) : undefined;
  if (lastV && (!mcs.length || mcs.includes(lastV))) return lastV;
  return withLoader[0] || mcs[0] || (installed.length === 1 ? installed[0] : undefined);
}

/** ключевые строки лога: описание, исключения, «Caused by», подозреваемые моды, список модов */
export function keyLines(text: string): string {
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  const seen = new Set<string>();
  let modList = 0;
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/\s+$/, '');
    if (!l.trim()) continue;
    // список модов в краш-репорте Fabric/Quilt («Fabric Mods:» + строки с отступом)
    if (/^\s*(Fabric|Quilt) Mods:|^\s*Mod List:/i.test(l)) {
      modList = 40;
      out.push(l.trim());
      continue;
    }
    if (modList > 0 && /^\s{2,}|\t/.test(l)) {
      modList--;
      out.push('  ' + l.trim());
      continue;
    }
    modList = 0;
    if (!KEY_RE.test(l)) continue;
    const k = l.trim().slice(0, 300);
    // строки стека — только из модов (не из Mixin/Fabric/Minecraft/Java)
    if (FRAMEWORK.test(k)) continue;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(k);
    // первая строка стека под исключением — часто там видно мод
    const next = lines[i + 1]?.trim();
    if (next && /^at /.test(next) && !FRAMEWORK.test(next) && /Exception|Error|Caused by/.test(l) && !seen.has(next.slice(0, 300))) {
      seen.add(next.slice(0, 300));
      out.push('  ' + next.slice(0, 200));
    }
  }
  let s = out.join('\n');
  if (s.length > MAX) s = s.slice(0, MAX) + '\n…';
  return s;
}

/** исправление, которое лаунчер сам предложит, если нейросеть его не предложила */
export interface AutoFix {
  action: 'disable_mod' | 'ram' | 'java' | 'jvm';
  installation: string;
  mod?: string;
  ram_mb?: number;
  why: 'mod' | 'ram' | 'java' | 'jvm';
}
export interface CrashDigest {
  text: string;
  fixes: AutoFix[];
}

const NOT_MODS = new Set(['minecraft', 'java', 'none', 'fabricloader', 'fabric', 'fabric-api', 'fabric-api-base', 'forge', 'neoforge', 'quilt_loader', 'quilted_fabric_api', 'mixinextras', 'unknown']);

/** очевидные причины краша по логу → исправления */
export function autoFixes(log: string, inst: string, s: { ramMb: number; javaPath: string; jvmArgs: string }, pcRamMb?: number): AutoFix[] {
  const out: AutoFix[] = [];
  const ids = new Set<string>();
  for (const m of log.matchAll(/Suspected Mods?:\s*([^\n]+)/gi)) for (const g of m[1].matchAll(/\(([a-z0-9_.-]+)\)/gi)) ids.add(g[1].toLowerCase());
  for (const m of log.matchAll(/from mod ([a-z0-9_.-]+)/gi)) ids.add(m[1].toLowerCase());
  for (const id of [...ids].filter((x) => !NOT_MODS.has(x) && !x.startsWith('fabric-')).slice(0, 3)) out.push({ action: 'disable_mod', installation: inst, mod: id, why: 'mod' });
  if (/OutOfMemoryError|Java heap space/i.test(log)) {
    const cap = pcRamMb ? Math.max(2048, pcRamMb - 2048) : 8192;
    const want = Math.min(cap, Math.max(s.ramMb + 2048, 6144));
    if (want > s.ramMb) out.push({ action: 'ram', installation: inst, ram_mb: want, why: 'ram' });
  }
  if (s.javaPath && /UnsupportedClassVersionError|class file (major )?version|requires Java \d+|Unsupported Java/i.test(log)) out.push({ action: 'java', installation: inst, why: 'java' });
  if (s.jvmArgs && /Unrecognized VM option|Could not create the Java Virtual Machine|Invalid (maximum|initial) heap/i.test(log)) out.push({ action: 'jvm', installation: inst, why: 'jvm' });
  return out;
}

/** сводка для вложения в вопрос; null — нечего приложить */
export async function crashDigest(q: string, installed: InstalledVersion[], settings: Settings): Promise<CrashDigest | null> {
  const ctx = (await api.assistant.context().catch(() => ({}))) as { lastGame?: { versionId?: string; state?: string; code?: number | null; hint?: string }; launcher?: { ramTotalMb?: number } };
  const last = ctx.lastGame?.versionId || '';
  const inst = pickInstall(q, installed, last);
  if (!inst) return null;
  let source = 'crash_report';
  let r = await api.assistant.logs({ source: 'crash_report', versionId: inst.id }).catch(() => ({}) as Record<string, unknown>);
  // свежий краш-репорт — только если он не старше суток; иначе смотрим консоль/лог
  const fresh = typeof r.modified === 'string' && Date.now() - Date.parse(r.modified) < 86400000;
  if (!r.text || !fresh) {
    const con = last === inst.id ? await api.assistant.logs({ source: 'console', lines: 400 }).catch(() => ({}) as Record<string, unknown>) : {};
    if (con.text) {
      source = 'console';
      r = con;
    } else if (!r.text) {
      source = 'game_log';
      r = await api.assistant.logs({ source: 'game_log', versionId: inst.id, lines: 400 }).catch(() => ({}) as Record<string, unknown>);
    }
  }
  const lines = r.text ? keyLines(String(r.text)) : '';
  const mods = inst.loader !== 'vanilla' ? await api.mods.list(inst.id).catch(() => []) : [];
  const info = {
    installation: inst.id,
    minecraft: inst.mc,
    loader: inst.loader,
    lastGame: last === inst.id ? { state: ctx.lastGame?.state, exitCode: ctx.lastGame?.code ?? null, hint: ctx.lastGame?.hint || undefined } : undefined,
    gameRamMb: settings.ramMb,
    pcRamMb: ctx.launcher?.ramTotalMb,
    customJava: !!settings.javaPath,
    jvmArgs: settings.jvmArgs ? settings.jvmArgs.slice(0, 200) : undefined,
    modFiles: mods.length ? mods.slice(0, 60).map((m) => (m.enabled ? m.file : `${m.file} (disabled)`)) : undefined,
  };
  const text = `[The launcher attached crash diagnostics automatically — use them, do not ask the user for logs. If one of the fix_problem actions solves the cause, call fix_problem with installation "${inst.id}" instead of telling the user to do it by hand.]\n${JSON.stringify(info)}\n${source}${r.file ? ` (${String(r.file)})` : ''}, key lines:\n${lines || '(empty)'}`;
  return { text, fixes: r.text ? autoFixes(String(r.text), inst.id, settings, ctx.launcher?.ramTotalMb) : [] };
}
