import { useSyncExternalStore } from 'react';
import { api, isElectron } from './api';
import type { UpdateInfo, UpdateRelease } from './types';

/*
 * Обновление лаунчера: общее состояние для окна обновления, кнопки в заголовке и настроек.
 * Проверка идёт в главном процессе (релизы GitHub), здесь — только интерфейс.
 */
export type UpdPhase = 'idle' | 'download' | 'install' | 'error';

export interface UpdState {
  info: UpdateInfo | null;
  checking: boolean;
  open: boolean;
  phase: UpdPhase;
  percent: number;
  error: string;
  /** окно «Что нового» после обновления */
  whatsNew: { version: string; releases: UpdateRelease[] } | null;
}

let state: UpdState = { info: null, checking: false, open: false, phase: 'idle', percent: 0, error: '', whatsNew: null };
const subs = new Set<() => void>();
function set(p: Partial<UpdState>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
}

export function useUpdate(): UpdState {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state
  );
}

/** Сравнение версий по semver: 2.1.0-beta.1 < 2.1.0-beta.2 < 2.1.0 < 2.1.10 */
export function cmpVer(a: string, b: string): number {
  const [ca, pa = ''] = String(a).split(/-(.*)/s);
  const [cb, pb = ''] = String(b).split(/-(.*)/s);
  const x = ca.split('.').map((v) => parseInt(v, 10) || 0);
  const y = cb.split('.').map((v) => parseInt(v, 10) || 0);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0);
  if (!pa || !pb) return pa ? -1 : pb ? 1 : 0;
  return pa.localeCompare(pb, 'en', { numeric: true });
}

/** Бета-версия (pre-release): 2.1.0-beta.1 */
export const isBeta = (v: string | undefined) => !!v && v.includes('-');

let later = ''; // версия, отложенная кнопкой «Позже» до следующего запуска
let progressHooked = false;

/** Проверка обновлений. manual — по кнопке: ошибки пробрасываются, окно открывается всегда */
export async function checkUpdate(manual = false): Promise<UpdateInfo | null> {
  if (!isElectron || state.checking || state.phase === 'download' || state.phase === 'install') return state.info;
  set({ checking: true });
  try {
    const info = await api.update.check();
    set({ info, checking: false });
    if (info.available && (manual || later !== info.latest)) set({ open: true });
    return info;
  } catch (e) {
    set({ checking: false });
    if (manual) throw e;
    return null;
  }
}

export function openUpdate() {
  if (state.info?.available) set({ open: true });
}

export function closeUpdate() {
  if (state.phase === 'download' || state.phase === 'install') return; // во время загрузки окно не закрываем
  if (state.info) later = state.info.latest;
  set({ open: false, phase: state.phase === 'error' ? 'idle' : state.phase, error: '' });
}

export async function installUpdate() {
  if (!progressHooked) {
    progressHooked = true;
    api.update.onProgress((p) => set({ phase: p.stage, percent: p.percent }));
  }
  set({ phase: 'download', percent: 0, error: '' });
  try {
    const r = await api.update.install();
    if (r.action === 'restart') set({ phase: 'install', percent: 100 });
    else if (r.action === 'dmg') set({ phase: 'error', error: '⟦upd.dmgManual⟧' });
    else set({ phase: 'idle' });
  } catch (e) {
    set({ phase: 'error', error: (e as Error).message });
  }
}

export function showWhatsNew(version: string, releases: UpdateRelease[]) {
  set({ whatsNew: { version, releases } });
}

export function closeWhatsNew() {
  set({ whatsNew: null });
}
