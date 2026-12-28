import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from './api';
import { t, tk } from './i18n';
import { Button } from '../components/ui';
import type { Account, AppInfo, Catalog, GameState, InstallProgress, InstallRequest, InstalledVersion, Settings, SkinEntry } from './types';

export interface Toast {
  id: number;
  kind: 'info' | 'success' | 'error';
  text: string;
}

interface Ctx {
  ready: boolean;
  info: AppInfo | null;
  settings: Settings;
  catalog: Catalog | null;
  catalogLoading: boolean;
  catalogError: string;
  newVersions: string[];
  installed: InstalledVersion[];
  accounts: Account[];
  skins: SkinEntry[];
  installs: Record<string, InstallProgress>;
  game: GameState;
  logs: string[];
  toasts: Toast[];
  account: Account | null;
  version: InstalledVersion | null;
  notify: (text: string, kind?: Toast['kind']) => void;
  /** подтверждение в стиле лаунчера (вместо системного окна): yes — текст кнопки действия, по умолчанию «Удалить» */
  confirm: (text: string, yes?: string) => Promise<boolean>;
  dismissToast: (id: number) => void;
  refreshCatalog: (force?: boolean) => Promise<void>;
  refreshInstalled: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  refreshSkins: () => Promise<void>;
  setAccounts: (a: Account[]) => void;
  setSkins: (s: SkinEntry[]) => void;
  setInstalled: (v: InstalledVersion[]) => void;
  installVersion: (req: InstallRequest) => Promise<void>;
  removeVersion: (id: string) => Promise<void>;
  saveSettings: (patch: Partial<Settings>) => Promise<void>;
  /** запуск выбранной версии; versionId — запустить конкретную установку (и сделать её выбранной) */
  launch: (versionId?: string, join?: string) => Promise<void>;
  killGame: () => Promise<void>;
  clearLogs: () => void;
  dismissCrash: () => void;
}

const DEFAULTS: Settings = {
  ramMb: 4096, javaPath: '', jvmArgs: '', isolate: true, hideOnLaunch: true, bg: true, shareServer: true, fullscreen: false, width: 0, height: 0,
  msClientId: '', selectedAccount: '', selectedVersion: '', autoRefreshMin: 10, locale: 'auto', autoUpdate: true, betaUpdates: null, lastVersion: '', lastBuild: '', windowStart: 'maximized', installMenu: 'classic', feedAdminKey: '', cfApiKey: '',
  aiMode: 'neo', aiUrl: '', aiKey: '', aiModel: '',
};

const AppCtx = createContext<Ctx>(null as unknown as Ctx);
export const useApp = () => useContext(AppCtx);

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [settings, setSettings] = useState<Settings>(DEFAULTS);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState('');
  const [newVersions, setNewVersions] = useState<string[]>([]);
  const [installed, setInstalled] = useState<InstalledVersion[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [skins, setSkins] = useState<SkinEntry[]>([]);
  const [installs, setInstalls] = useState<Record<string, InstallProgress>>({});
  const [game, setGame] = useState<GameState>({ state: 'idle' });
  const [logs, setLogs] = useState<string[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const toastId = useRef(0);
  const lastCatalog = useRef(0);

  const notify = useCallback((text: string, kind: Toast['kind'] = 'info') => {
    const id = ++toastId.current;
    setToasts((t) => [...t.slice(-3), { id, kind, text }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 8000 : 4500);
  }, []);
  const dismissToast = useCallback((id: number) => setToasts((t) => t.filter((x) => x.id !== id)), []);

  /* подтверждение вместо window.confirm: системное окно не подкрашивается и выбивается из стиля */
  const [ask, setAsk] = useState<{ text: string; yes: string; resolve: (v: boolean) => void } | null>(null);
  const confirm = useCallback(
    (text: string, yes = t('common.delete')) =>
      new Promise<boolean>((resolve) => setAsk({ text, yes, resolve })),
    [],
  );
  const answer = useCallback((v: boolean) => {
    setAsk((a) => {
      a?.resolve(v);
      return null;
    });
  }, []);
  useEffect(() => {
    if (!ask) return;
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') answer(false);
      if (e.key === 'Enter') answer(true);
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [ask, answer]);

  const refreshInstalled = useCallback(async () => setInstalled(await api.installed.list()), []);
  const refreshAccounts = useCallback(async () => setAccounts(await api.accounts.list()), []);
  const refreshSkins = useCallback(async () => setSkins(await api.skins.list()), []);

  const refreshCatalog = useCallback(
    async (force = false) => {
      setCatalogLoading(true);
      try {
        const c = await api.catalog.all(force);
        setCatalog(c);
        lastCatalog.current = Date.now();
        setCatalogError(c.errors.length ? c.errors.join('; ') : '');
        // уведомление о новых версиях Minecraft
        const ids = c.vanilla.versions.map((v) => v.id);
        let seen: string[] | null = null;
        try {
          seen = JSON.parse(localStorage.getItem('neo.seenVersions') || 'null');
        } catch {
          seen = null;
        }
        if (seen && ids.length) {
          const known = new Set(seen);
          const fresh = c.vanilla.versions.filter((v) => !known.has(v.id)).map((v) => v.id);
          if (fresh.length) {
            setNewVersions(fresh);
            notify(tk('toast.newVersion', { list: fresh.slice(0, 3).join(', ') + (fresh.length > 3 ? '…' : '') }), 'success');
          }
        }
        if (ids.length) localStorage.setItem('neo.seenVersions', JSON.stringify(ids));
      } catch (e) {
        setCatalogError((e as Error).message);
      } finally {
        setCatalogLoading(false);
      }
    },
    [notify]
  );

  // первоначальная загрузка
  useEffect(() => {
    (async () => {
      try {
        const [i, s, inst, acc, sk, running] = await Promise.all([
          api.app.info(), api.settings.get(), api.installed.list(), api.accounts.list(), api.skins.list(), api.game.running(),
        ]);
        setInfo(i);
        setSettings({ ...DEFAULTS, ...s });
        setInstalled(inst);
        setAccounts(acc);
        setSkins(sk);
        if (running) setGame({ state: 'running' });
      } catch (e) {
        notify((e as Error).message, 'error');
      }
      setReady(true);
      refreshCatalog(false);
    })();
  }, [notify, refreshCatalog]);

  // списки версий приходят по частям: показываем каждый сразу, не дожидаясь медленных
  useEffect(
    () =>
      api.catalog.onPart(({ name, data }) =>
        setCatalog((cur) => {
          const base: Catalog = cur || { vanilla: { latest: {}, versions: [] }, fabric: { games: [], loaders: [] }, quilt: { games: [], loaders: [] }, forge: [], neoforge: [], optifine: [], errors: [], updatedAt: Date.now() };
          return { ...base, [name]: data } as Catalog;
        })
      ),
    []
  );

  // события от основного процесса
  useEffect(() => {
    const offInstall = api.install.onProgress((p) => {
      setInstalls((cur) => ({ ...cur, [p.key]: p }));
      if (p.state === 'done') {
        refreshInstalled();
        // свои установки сообщают о себе сами (с названием, а не id папки)
        if (!p.key.startsWith('custom:')) notify(tk('toast.installed', { id: p.versionId || '' }), 'success');
        setTimeout(() => setInstalls((cur) => {
          const n = { ...cur };
          if (n[p.key]?.state === 'done') delete n[p.key];
          return n;
        }), 4000);
      }
    });
    const offState = api.game.onState((s) => setGame((g) => ({ ...g, ...s, tail: s.tail, text: s.text, percent: s.percent, hint: s.hint, fix: s.fix || null })));
    const offLog = api.game.onLog((l) => setLogs((cur) => (cur.length > 2000 ? [...cur.slice(-1500), l.line] : [...cur, l.line])));
    return () => {
      offInstall();
      offState();
      offLog();
    };
  }, [notify, refreshInstalled]);

  // автообновление списка версий
  useEffect(() => {
    if (!ready) return;
    const every = Math.max(2, settings.autoRefreshMin || 10) * 60000;
    const t = setInterval(() => refreshCatalog(true), every);
    const onFocus = () => {
      if (Date.now() - lastCatalog.current > 5 * 60000) refreshCatalog(true);
    };
    window.addEventListener('focus', onFocus);
    return () => {
      clearInterval(t);
      window.removeEventListener('focus', onFocus);
    };
  }, [ready, settings.autoRefreshMin, refreshCatalog]);

  const installVersion = useCallback(
    async (req: InstallRequest) => {
      try {
        await api.install.start(req);
      } catch (e) {
        notify(tk('toast.installError', { reason: (e as Error).message }), 'error');
      }
    },
    [notify]
  );

  const removeVersion = useCallback(
    async (id: string) => {
      try {
        setInstalled(await api.installed.remove(id));
        notify(tk('toast.versionRemoved'), 'info');
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  const saveSettings = useCallback(
    async (patch: Partial<Settings>) => {
      setSettings((s) => ({ ...s, ...patch }));
      try {
        setSettings({ ...DEFAULTS, ...(await api.settings.set(patch)) });
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    },
    [notify]
  );

  const account = useMemo(() => accounts.find((a) => a.id === settings.selectedAccount) || accounts[0] || null, [accounts, settings.selectedAccount]);
  const version = useMemo(() => installed.find((v) => v.id === settings.selectedVersion) || installed[0] || null, [installed, settings.selectedVersion]);

  const launch = useCallback(async (versionId?: string, join?: string) => {
    // только что созданной установки ещё может не быть в списке этого замыкания — запускаем по id
    const v = (versionId && (installed.find((x) => x.id === versionId) || ({ id: versionId } as InstalledVersion))) || version;
    if (!account) return notify(tk('toast.needAccount'), 'error');
    if (!v) return notify(tk('toast.needVersion'), 'error');
    if (v.id !== settings.selectedVersion) saveSettings({ selectedVersion: v.id });
    setLogs([]);
    setGame({ state: 'preparing', versionId: v.id, text: tk('p.starting'), percent: 0 });
    try {
      await api.game.launch({ versionId: v.id, accountId: account.id, ...(join ? { join } : {}) });
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  }, [account, version, installed, settings.selectedVersion, saveSettings, notify]);

  const killGame = useCallback(async () => {
    await api.game.kill();
  }, []);
  const clearLogs = useCallback(() => setLogs([]), []);
  const dismissCrash = useCallback(() => setGame({ state: 'idle' }), []);

  const value: Ctx = {
    ready, info, settings, catalog, catalogLoading, catalogError, newVersions, installed, accounts, skins, installs, game, logs, toasts,
    account, version, notify, confirm, dismissToast, refreshCatalog, refreshInstalled, refreshAccounts, refreshSkins, setAccounts, setSkins, setInstalled,
    installVersion, removeVersion, saveSettings, launch, killGame, clearLogs, dismissCrash,
  };
  return (
    <AppCtx.Provider value={value}>
      {children}
      {ask && (
        <div className="fade fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-6" onMouseDown={() => answer(false)}>
          <div className="pop panel no-drag w-full max-w-sm p-5 shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
            <div className="mb-4 text-[13px] leading-relaxed text-slate-100">{ask.text}</div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => answer(false)}>
                {t('common.cancel')}
              </Button>
              <Button variant="danger" onClick={() => answer(true)}>
                {ask.yes}
              </Button>
            </div>
          </div>
        </div>
      )}
    </AppCtx.Provider>
  );
}
