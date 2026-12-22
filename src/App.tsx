import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AssistantIcon } from './components/AssistantIcon';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { AppProvider, useApp } from './lib/store';
import { api, isElectron } from './lib/api';
import { Button, IconBtn, Modal, ProgressBar, Toasts } from './components/ui';
import { NeoMark, PixelIcon, Sprite, type SpriteName } from './components/pixel';
import { InstIcon, instTitle } from './components/InstIcon';
import { Face, useAccountSkin } from './components/SkinViewer';
import { HomePage } from './pages/HomePage';
import { InstallsPage } from './pages/InstallsPage';
import { InstallPage } from './pages/VersionsPage';
import { FeedPage } from './pages/FeedPage';
import { FriendsPage } from './pages/FriendsPage';
import { InstancePage } from './pages/InstancePage';
import { CatalogPage } from './pages/CatalogPage';
import { SkinsPage } from './pages/SkinsPage';
import { AccountsPage } from './pages/AccountsPage';
import { SettingsPage, SECTION_LABEL } from './pages/SettingsPage';
import { ConsolePage } from './pages/ConsolePage';
import { AssistantPage } from './pages/AssistantPage';
import { askAssistant } from './lib/assistant';
import { UpdateModal, UpdateWatcher, WhatsNewModal } from './components/UpdateModal';
import { isBeta, openUpdate, useUpdate } from './lib/update';
import { cn } from './utils/cn';
import { ErrorBoundary } from './components/ErrorBoundary';
import { I18nProvider, setSystemTags, useI18n, type Key } from './lib/i18n';
import { NavProvider, useNav, type Page, type Route } from './lib/nav';
import { FixButtons } from './components/CrashFix';

export type { Page, Route } from './lib/nav';

/** Закрытие всплывающих панелей по клику снаружи */
function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open, close]);
  return ref;
}

const TAB_LABEL: Record<string, Key> = { settings: 'nav.settings', mods: 'nav.mods', shaders: 'nav.shaders' };

/* ---------- заголовок окна ---------- */
function Titlebar() {
  const app = useApp();
  const nav = useNav();
  const { t, tr } = useI18n();
  const mac = isElectron && window.neo?.platform === 'darwin';
  const r = nav.route;
  const [dl, setDl] = useState(false);
  const dlRef = useOutside(dl, () => setDl(false));
  const active = Object.values(app.installs).filter((i) => i.state === 'running' || i.state === 'queued');
  const all = Object.values(app.installs);
  const upd = useUpdate();

  // хлебные крошки
  const crumbs: { label: ReactNode; to?: Route }[] = [];
  const top: Record<Page, Key> = { play: 'nav.home', versions: 'nav.installs', install: 'nav.installs', instance: 'nav.installs', catalog: 'nav.catalog', skins: 'nav.skins', assistant: 'nav.assistant', feed: 'nav.feed', friends: 'nav.friends', accounts: 'nav.accounts', console: 'nav.console', settings: 'nav.settings' };
  crumbs.push({ label: t(top[r.page]), to: r.page === 'install' || r.page === 'instance' ? { page: 'versions' } : r.page === 'settings' && r.section ? { page: 'settings' } : undefined });
  if (r.page === 'install') crumbs.push({ label: t('ver.newInstall') });
  if (r.page === 'instance' && r.id) {
    const v = app.installed.find((x) => x.id === r.id);
    crumbs.push({
      label: (
        <span className="inline-flex items-center gap-1.5">
          <InstIcon v={v} size={14} className="h-3.5 w-3.5" />
          {v ? instTitle(v) : r.id}
        </span>
      ),
      to: r.tab && r.tab !== 'main' ? { page: 'instance', id: r.id } : undefined,
    });
    if (r.tab && r.tab !== 'main') crumbs.push({ label: t(TAB_LABEL[r.tab]) });
  }
  if (r.page === 'settings' && r.section) crumbs.push({ label: SECTION_LABEL[r.section] ? t(SECTION_LABEL[r.section] as Key) : r.section === 'java' ? 'Java' : 'Minecraft' });

  return (
    <header dir="ltr" className={cn('drag relative z-30 flex h-9 shrink-0 items-stretch border-b-2 border-[#0f1012] bg-neo-bar text-[12px]', mac ? 'ps-[76px]' : '')}>
      <div className={cn('flex shrink-0 items-center gap-2 border-e-2 border-[#0f1012] ps-3 pe-1', mac ? 'w-[124px]' : 'w-[200px]')}>
        {!mac && <NeoMark size={20} />}
        {!mac && <span className="font-pixel min-w-0 flex-1 truncate text-[12px] tracking-normal text-white">Neo Launcher</span>}
        {mac && <span className="flex-1" />}
        <IconBtn icon="arrowL" title={t('top.back')} disabled={!nav.canBack} onClick={nav.back} />
        <IconBtn icon="arrowR" title={t('top.forward')} disabled={!nav.canForward} onClick={nav.forward} />
      </div>
      <nav dir="auto" className="flex min-w-0 flex-1 items-center gap-1.5 px-3 text-slate-400">
        {crumbs.map((c, i) => (
          <span key={i} className="flex min-w-0 items-center gap-1.5">
            {i > 0 && <PixelIcon name="chevronR" className="h-2.5 w-2.5 shrink-0 text-slate-600 rtl:rotate-180" />}
            {c.to ? (
              <button className="no-drag truncate hover:text-white" onClick={() => nav.go(c.to!)}>{c.label}</button>
            ) : (
              <span className={cn('truncate', i === crumbs.length - 1 && 'font-semibold text-slate-100')}>{c.label}</span>
            )}
          </span>
        ))}
      </nav>
      <div className={cn('flex items-center gap-1 pe-2', !mac && 'me-[138px]')}>
        {isBeta(app.info?.version) && (
          <span title={t('app.betaHint')} className="no-drag me-2 border border-violet-400/50 bg-violet-500/15 px-2 py-0.5 font-pixel text-[11px] uppercase text-violet-200">
            {t('app.beta')} <span className="normal-case text-violet-300/80">· {app.info?.version}</span>
          </span>
        )}
        {!isElectron && <span className="no-drag me-2 hidden border border-amber-400/40 bg-amber-400/10 px-2 py-0.5 text-[11px] text-amber-200 xl:inline">{t('top.demo')}</span>}
        {app.catalogLoading && (
          <span className="me-2 flex items-center gap-1.5 text-[11px] text-slate-500">
            <Loader2 className="h-3 w-3 animate-spin" /> {t('top.catalogRefresh')}
          </span>
        )}
        {upd.info?.available && !upd.open && (
          <button onClick={openUpdate} title={t('upd.available', { v: upd.info.latest })} className="no-drag me-1 flex h-7 items-center gap-1.5 border border-neo-accent/40 bg-neo-accent/10 px-2 text-neo-accent hover:bg-neo-accent/20">
            <PixelIcon name="download" className="h-3.5 w-3.5" />
            <span className="font-pixel text-[12px] uppercase">{t('upd.badge')}</span>
            {upd.phase === 'download' && <span className="font-pixel text-[12px]">{upd.percent}%</span>}
          </button>
        )}
        <IconBtn icon="folder" title={t('set.openData')} onClick={() => api.shell.openRoot()} />
        <div ref={dlRef} className="relative">
          <button onClick={() => setDl((o) => !o)} className={cn('no-drag flex h-7 items-center gap-1.5 px-2 text-slate-300 hover:bg-white/[0.08] hover:text-white', dl && 'bg-white/[0.08]')}>
            <PixelIcon name="download" className={cn('h-3.5 w-3.5', active.length && 'text-neo-accent')} />
            <span>{t('top.downloads')}</span>
            {active.length > 0 && <span className="bg-neo-accent px-1 font-pixel text-[12px] text-[#04130e]">{active.length}</span>}
          </button>
          {dl && (
            <div dir="auto" className="pop panel absolute end-0 top-9 w-80 p-2 shadow-[6px_6px_0_rgba(0,0,0,0.5)]">
              <div className="font-pixel px-1 pb-2 text-[12px] uppercase text-slate-500">{t('top.downloads')}</div>
              {all.length === 0 && <div className="px-1 py-4 text-center text-xs text-slate-500">{t('top.noDownloads')}</div>}
              <div className="max-h-72 space-y-2 overflow-y-auto">
                {all.map((p) => (
                  <div key={p.key} className="border-2 border-[#0f1012] bg-[#1c1d20] p-2">
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="truncate text-slate-200">{p.versionId || p.key.split(':').slice(1).join(' ')}</span>
                      <span className={cn('shrink-0 font-pixel', p.state === 'error' ? 'text-rose-300' : 'text-slate-400')}>{p.state === 'error' ? '!' : `${p.percent}%`}</span>
                    </div>
                    <ProgressBar value={p.percent} indeterminate={p.state === 'queued'} className={p.state === 'error' ? 'opacity-30' : ''} />
                    <div className={cn('mt-1 truncate text-[10.5px]', p.state === 'error' ? 'text-rose-300' : 'text-slate-500')}>{tr(p.text)}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

/* ---------- блок аккаунта в сайдбаре ---------- */
function AccountSwitcher() {
  const app = useApp();
  const { go } = useNav();
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const skin = useAccountSkin(app.account, app.skins);
  const acc = app.account;
  return (
    <div ref={ref} className="relative border-b-2 border-[#0f1012]">
      <button onClick={() => (acc ? setOpen((o) => !o) : go('accounts'))} className="no-drag flex h-14 w-full items-center gap-2.5 px-3 text-start hover:bg-white/[0.04]">
        <Face dataUrl={skin.url} size={30} className="border-2 border-[#0f1012]" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-white">{acc?.name || t('side.noProfile')}</span>
          <span className="flex items-center gap-1 text-[11px] text-slate-500">
            <span className={cn('h-1.5 w-1.5', acc?.type === 'microsoft' ? 'bg-violet-400' : acc ? 'bg-neo-accent' : 'bg-slate-600')} />
            {acc ? (acc.type === 'microsoft' ? 'Microsoft' : t('acc.offline')) : t('side.createProfile')}
          </span>
        </span>
        {acc && <PixelIcon name="chevron" className={cn('h-3 w-3 text-slate-500 transition', open && 'rotate-180')} />}
      </button>
      {open && (
        <div className="pop panel absolute inset-x-1 top-[58px] z-40 p-1 shadow-[6px_6px_0_rgba(0,0,0,0.5)]">
          <div className="max-h-64 overflow-y-auto">
            {app.accounts.map((a) => (
              <AccountItem key={a.id} id={a.id} onPick={() => setOpen(false)} />
            ))}
          </div>
          <button onClick={() => { setOpen(false); go('accounts'); }} className="no-drag mt-1 flex h-9 w-full items-center justify-between border-t-2 border-[#0f1012] px-2.5 text-[12px] text-slate-300 hover:bg-white/[0.06] hover:text-white">
            {t('nav.accounts')} <PixelIcon name="chevronR" className="h-2.5 w-2.5 rtl:rotate-180" />
          </button>
        </div>
      )}
    </div>
  );
}

function AccountItem({ id, onPick }: { id: string; onPick: () => void }) {
  const app = useApp();
  const { t } = useI18n();
  const a = app.accounts.find((x) => x.id === id)!;
  const skin = useAccountSkin(a, app.skins);
  const sel = app.account?.id === id;
  return (
    <button onClick={() => { app.saveSettings({ selectedAccount: id }); onPick(); }} className={cn('no-drag flex w-full items-center gap-2 px-2 py-1.5 text-start hover:bg-white/[0.06]', sel && 'bg-neo-accent/10 shadow-[inset_3px_0_0_#34f0b0]')}>
      <Face dataUrl={skin.url} size={24} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12px] text-slate-100">{a.name}</span>
        <span className="block text-[10px] text-slate-500">{a.type === 'microsoft' ? 'Microsoft' : t('acc.offline')}</span>
      </span>
      {sel && <PixelIcon name="check" className="h-3 w-3 text-neo-accent" />}
    </button>
  );
}

/* ---------- сайдбар ---------- */
function Sidebar() {
  const app = useApp();
  const nav = useNav();
  const { t } = useI18n();
  const [expanded, setExpanded] = useState(true);
  const [counts, setCounts] = useState({ incoming: 0, chat: 0 });
  useEffect(
    () =>
      api.friends.onCounts((c) =>
        setCounts((p) => ({
          incoming: typeof c.incoming === 'number' ? c.incoming : p.incoming,
          chat: typeof c.chat === 'number' ? c.chat : p.chat,
        })),
      ),
    [],
  );
  const reqTotal = counts.incoming + counts.chat;
  const r = nav.route;
  const item = (key: string, label: string, icon: SpriteName | 'assistant', active: boolean, onClick: () => void, extra?: ReactNode) => (
    <div className={cn('group relative flex h-11 items-stretch border-b-2 border-[#0f1012]', active ? 'bg-[#2f3033]' : 'hover:bg-white/[0.03]')}>
      {active && <span className="absolute inset-y-0 start-0 w-[3px] bg-neo-accent shadow-[0_0_8px_#34f0b0]" />}
      <button onClick={onClick} className="no-drag flex min-w-0 flex-1 items-center gap-2.5 ps-3 text-start">
        {icon === 'assistant' ? (
          <AssistantIcon size={24} className={cn('transition', active ? 'drop-shadow-[0_0_6px_rgba(52,240,176,0.35)]' : 'opacity-90 group-hover:opacity-100')} />
        ) : (
          <Sprite name={icon} size={24} className={cn('transition', active ? 'drop-shadow-[0_0_6px_rgba(52,240,176,0.35)]' : 'opacity-90 group-hover:opacity-100')} />
        )}
        <span className={cn('truncate text-[13px] font-semibold', active ? 'text-white' : 'text-slate-300 group-hover:text-white')}>{label}</span>
        {key === 'console' && app.game.state === 'running' && <span className="ms-auto me-3 h-2 w-2 animate-pulse bg-neo-accent" />}
        {key === 'friends' && reqTotal > 0 && (
          <span
            title={[counts.incoming ? t('fr.tab.requests', { n: counts.incoming }) : '', counts.chat ? t('chat.unread', { n: counts.chat }) : ''].filter(Boolean).join(' · ')}
            className="ms-auto me-3 min-w-[18px] border-2 border-[#0f1012] bg-rose-600 px-1 text-center font-pixel text-[11px] leading-[14px] text-white"
          >
            {reqTotal > 99 ? '99+' : reqTotal}
          </span>
        )}
      </button>
      {extra}
    </div>
  );

  return (
    <aside className="flex w-[200px] shrink-0 flex-col border-e-2 border-[#0f1012] bg-neo-side">
      <AccountSwitcher />
      <nav className="min-h-0 flex-1 overflow-y-auto">
        {item('home', t('nav.home'), 'dirt', r.page === 'play', () => nav.go('play'))}
        {item(
          'installs',
          t('nav.installs'),
          'installs',
          r.page === 'versions' || r.page === 'install',
          () => nav.go('versions'),
          app.installed.length > 0 && (
            <button title={t(expanded ? 'side.collapse' : 'side.expand')} onClick={() => setExpanded((e) => !e)} className="no-drag flex w-9 items-center justify-center border-s-2 border-[#0f1012] text-slate-400 hover:bg-white/[0.05] hover:text-white">
              <PixelIcon name="chevron" className={cn('h-3 w-3 transition', expanded && 'rotate-180')} />
            </button>
          )
        )}
        {expanded && app.installed.length > 0 && (
          <div className="border-b-2 border-[#0f1012] bg-black/20 py-1">
            {app.installed.map((v) => {
              const on = r.page === 'instance' && r.id === v.id;
              return (
                <button key={v.id} title={instTitle(v)} onClick={() => nav.go({ page: 'instance', id: v.id })} className={cn('no-drag relative flex h-8 w-full items-center gap-2 ps-5 pe-2 text-start text-[12px]', on ? 'bg-[#2f3033] text-white' : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-100')}>
                  {on && <span className="absolute inset-y-0 start-0 w-[3px] bg-neo-accent" />}
                  <InstIcon v={v} size={16} className="h-4 w-4" />
                  <span className="vid truncate">{instTitle(v)}</span>
                  {app.game.state === 'running' && app.game.versionId === v.id && <span className="ms-auto h-1.5 w-1.5 shrink-0 animate-pulse bg-neo-accent" />}
                </button>
              );
            })}
          </div>
        )}
        {item('catalog', t('nav.catalog'), 'book', r.page === 'catalog', () => nav.go('catalog'))}
        {item('skins', t('nav.skins'), 'steve', r.page === 'skins', () => nav.go('skins'))}
        {item('console', t('nav.console'), 'cmd', r.page === 'console', () => nav.go('console'))}
        {item('assistant', t('nav.assistant'), 'assistant', r.page === 'assistant', () => nav.go('assistant'))}
        {item('feed', t('nav.feed'), 'board', r.page === 'feed', () => nav.go('feed'))}
        {item('friends', t('nav.friends'), 'heads', r.page === 'friends', () => nav.go('friends'))}
      </nav>
      <div className="border-t-2 border-[#0f1012]">
        {item('accounts', t('nav.accounts'), 'heads', r.page === 'accounts', () => nav.go('accounts'))}
        <div className="-mb-[2px]">{item('settings', t('nav.settings'), 'gear', r.page === 'settings', () => nav.go('settings'))}</div>
      </div>
    </aside>
  );
}

/* ---------- окно ошибки игры (доступно с любой страницы) ---------- */
function CrashModal() {
  const app = useApp();
  const { go } = useNav();
  const { t, tr } = useI18n();
  const { game } = app;
  const [fixed, setFixed] = useState(false);
  useEffect(() => {
    if (game.state === 'crashed') setFixed(false);
  }, [game.state]);
  const fix = game.fix;
  const vid = game.versionId || '';
  return (
    <Modal open={game.state === 'crashed'} onClose={app.dismissCrash} title={t('play.crashTitle')} wide>
      <div className="flex items-start gap-3 border-2 border-s-4 border-rose-500/50 bg-rose-950/40 p-3 text-sm text-rose-200">
        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="selectable whitespace-pre-line break-words">{tr(game.text)}</span>
      </div>
      {game.hint && !fix && (
        <div className="mt-3 border-2 border-s-4 border-amber-400/40 bg-amber-950/30 p-3 text-xs leading-relaxed text-amber-100">
          <b className="text-amber-200">{t('play.crashHint')}</b> {tr(game.hint)}
        </div>
      )}
      {fix && (
        <div className="mt-3 space-y-3 border-2 border-s-4 border-neo-accent/50 bg-emerald-950/25 p-3" data-crash-fix>
          <div className="text-[13px] leading-relaxed text-emerald-50">
            <b className="text-neo-accent">{t('fix.why')}</b> {t(fix.key as Key, Object.fromEntries(Object.entries(fix.vars || {}).map(([k, v]) => [k, String(v)])))}
          </div>
          {vid && <FixButtons versionId={vid} fixes={fix.fixes} onFixed={() => setFixed(true)} onNavigate={app.dismissCrash} />}
        </div>
      )}
      {game.tail && game.tail.length > 0 && (
        <pre dir="ltr" className="selectable mt-3 max-h-64 overflow-auto border-2 border-[#0f1012] bg-black/50 p-3 font-mono text-[11px] leading-relaxed text-slate-300">{game.tail.join('\n')}</pre>
      )}
      <div className="mt-4 flex justify-end gap-2">
        <Button
          variant="violet"
          onClick={() => {
            app.dismissCrash();
            go('assistant');
            askAssistant(t('ai.askCrash'), true);
          }}
        >
          <AssistantIcon size={16} /> {t('ai.askCrashBtn')}
        </Button>
        <span className="flex-1" />
        <Button onClick={() => { app.dismissCrash(); go('console'); }}>{t('play.openConsole')}</Button>
        {fixed && vid ? (
          <Button variant="primary" onClick={() => { app.dismissCrash(); void app.launch(vid); }}>
            <PixelIcon name="play" className="h-3 w-3" /> {t('fix.relaunch')}
          </Button>
        ) : (
          <Button variant="primary" onClick={app.dismissCrash}>{t('common.ok')}</Button>
        )}
      </div>
    </Modal>
  );
}

function Shell() {
  const app = useApp();
  const nav = useNav();
  const r = nav.route;
  const [visitedSkins, setVisitedSkins] = useState(false);
  const [visitedCatalog, setVisitedCatalog] = useState(false);
  const [visitedAssistant, setVisitedAssistant] = useState(false);

  useEffect(() => {
    if (r.page === 'skins') setVisitedSkins(true);
    if (r.page === 'catalog') setVisitedCatalog(true);
    if (r.page === 'assistant') setVisitedAssistant(true);
  }, [r.page]);

  // удалённая установка — уходим к списку
  useEffect(() => {
    if (r.page === 'instance' && app.ready && r.id && !app.installed.some((v) => v.id === r.id)) nav.go('versions');
  }, [r, app.ready, app.installed, nav]);

  // мышь: кнопки «назад/вперёд»
  useEffect(() => {
    const h = (e: MouseEvent) => {
      if (e.button === 3) nav.back();
      if (e.button === 4) nav.forward();
    };
    window.addEventListener('mouseup', h);
    return () => window.removeEventListener('mouseup', h);
  }, [nav]);

  let content: ReactNode = null;
  if (r.page === 'play') content = <HomePage />;
  else if (r.page === 'versions') content = <InstallsPage />;
  else if (r.page === 'install') content = <InstallPage key={`${r.kind}|${r.mc}`} initialKind={r.kind} initialMc={r.mc} />;
  else if (r.page === 'instance' && r.id) content = <InstancePage key={r.id} id={r.id} tab={r.tab || 'main'} />;
  else if (r.page === 'accounts') content = <AccountsPage go={nav.go} />;
  else if (r.page === 'console') content = <ConsolePage />;
  else if (r.page === 'feed') content = <FeedPage key={r.user || ''} user={r.user} />;
  else if (r.page === 'friends') content = <FriendsPage />;
  else if (r.page === 'settings') content = <SettingsPage section={r.section || 'general'} />;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-neo-bg text-slate-200">
      <Titlebar />
      <div className="flex min-h-0 flex-1">
        <Sidebar />
        <main className="bg-neo-glow relative min-w-0 flex-1">
          {content && (
            <ErrorBoundary key={`${r.page}|${r.id || ''}|${r.section || ''}`} where={r.page}>
              {content}
            </ErrorBoundary>
          )}
          {(visitedCatalog || r.page === 'catalog') && (
            <div className={cn('h-full', r.page === 'catalog' ? 'block' : 'hidden')}>
              <ErrorBoundary where="catalog">
                <CatalogPage />
              </ErrorBoundary>
            </div>
          )}
          {(visitedAssistant || r.page === 'assistant') && (
            <div className={cn('h-full', r.page === 'assistant' ? 'block' : 'hidden')}>
              <ErrorBoundary where="assistant">
                <AssistantPage />
              </ErrorBoundary>
            </div>
          )}
          {visitedSkins && (
            <div className={cn('h-full', r.page === 'skins' ? 'block' : 'hidden')}>
              <ErrorBoundary where="skins">
                <SkinsPage />
              </ErrorBoundary>
            </div>
          )}
        </main>
      </div>
      <CrashModal />
      <UpdateModal />
      <WhatsNewModal />
      <UpdateWatcher />
      <Toasts toasts={app.toasts} onClose={app.dismissToast} />
    </div>
  );
}

function Localized() {
  const app = useApp();
  const [, setSysKey] = useState('');
  useEffect(() => {
    // при первом запуске (locale = auto) берём язык ОС из главного процесса
    api.app
      .systemLocales()
      .then((r) => {
        setSystemTags([...(r.preferred || []), r.locale]);
        setSysKey((r.preferred || []).join(',') + '|' + r.locale);
      })
      .catch(() => {});
  }, []);
  return (
    <I18nProvider locale={app.settings.locale}>
      <NavProvider>
        <Shell />
      </NavProvider>
    </I18nProvider>
  );
}

export default function App() {
  return (
    <AppProvider>
      <Localized />
    </AppProvider>
  );
}
