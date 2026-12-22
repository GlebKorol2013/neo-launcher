import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';

/** Разделы интерфейса 2.0 */
export type Page = 'play' | 'versions' | 'install' | 'instance' | 'catalog' | 'skins' | 'assistant' | 'feed' | 'friends' | 'accounts' | 'console' | 'settings';
export type InstTab = 'main' | 'settings' | 'mods' | 'shaders';
export type SettingsSection = 'general' | 'java' | 'minecraft' | 'network' | 'data';

export interface Route {
  page: Page;
  /** id установки для page = 'instance' */
  id?: string;
  tab?: InstTab;
  /** предвыбор в каталоге установки */
  kind?: string;
  mc?: string;
  section?: SettingsSection;
  /** открыть профиль в Ленте */
  user?: string;
}

export type Go = (to: Page | Route) => void;

interface NavCtx {
  route: Route;
  go: Go;
  back: () => void;
  forward: () => void;
  canBack: boolean;
  canForward: boolean;
}

const Ctx = createContext<NavCtx>(null as unknown as NavCtx);
export const useNav = () => useContext(Ctx);

const same = (a: Route, b: Route) => a.page === b.page && a.id === b.id && (a.tab || 'main') === (b.tab || 'main') && a.kind === b.kind && a.mc === b.mc && a.section === b.section && a.user === b.user;

/** Навигация с историей — кнопки «назад/вперёд» в заголовке окна */
export function NavProvider({ children }: { children: ReactNode }) {
  const [hist, setHist] = useState<{ list: Route[]; i: number }>({ list: [{ page: 'play' }], i: 0 });
  const go = useCallback<Go>((to) => {
    const r: Route = typeof to === 'string' ? { page: to } : to;
    setHist((h) => {
      if (same(h.list[h.i], r)) return h;
      const list = [...h.list.slice(0, h.i + 1), r].slice(-60);
      return { list, i: list.length - 1 };
    });
  }, []);
  const back = useCallback(() => setHist((h) => (h.i > 0 ? { ...h, i: h.i - 1 } : h)), []);
  const forward = useCallback(() => setHist((h) => (h.i < h.list.length - 1 ? { ...h, i: h.i + 1 } : h)), []);
  const value = useMemo(
    () => ({ route: hist.list[hist.i], go, back, forward, canBack: hist.i > 0, canForward: hist.i < hist.list.length - 1 }),
    [hist, go, back, forward]
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
