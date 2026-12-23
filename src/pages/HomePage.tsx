import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, LoaderBadge, ProgressBar, PxTabs, Strip } from '../components/ui';
import { BlockIcon, PixelIcon, Sprite } from '../components/pixel';
import { PlayButton } from '../components/PlayButton';
import { SkinViewer, useAccountSkin } from '../components/SkinViewer';
import { InstIcon, instTitle } from '../components/InstIcon';
import { UserIcon } from '../components/usericons';
import { useNav } from '../lib/nav';
import { useI18n } from '../lib/i18n';
import { cn } from '../utils/cn';
import banner from '../assets/banner.jpg';
import bannerSm from '../assets/banner-sm.jpg';
import { InstBanner } from '../components/InstBanner';
import { NewsPanel } from '../components/NewsPanel';

const MODDED = ['fabric', 'forge', 'neoforge', 'quilt'];

export function HomePage() {
  const app = useApp();
  const { go } = useNav();
  const { t, tr } = useI18n();
  const { account, installed, catalog, installs, newVersions, skins, settings } = app;
  const skin = useAccountSkin(account, skins);
  const [anim, setAnim] = useState(true);

  const hasInstalled = (id?: string) => !!id && installed.some((v) => v.id === id);
  const quick = (label: string, id?: string) => {
    if (!id) return null;
    const key = `vanilla:${id}`;
    const p = installs[key];
    const done = hasInstalled(id);
    return (
      <div className="flex items-center gap-3 border-2 border-[#0f1012] bg-[#1c1d20] p-2.5">
        <BlockIcon size={34} />
        <div className="min-w-0 flex-1">
          <div className="font-pixel text-[12px] uppercase text-slate-500">{label}</div>
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <span className="vid">{id}</span>
            {newVersions.includes(id) && <Badge tone="green">{t('badge.new')}</Badge>}
          </div>
          {p && p.state !== 'done' ? (
            <div className="mt-1.5">
              <ProgressBar value={p.percent} />
              <div className="mt-1 truncate text-[10px] text-slate-500">{tr(p.text)}</div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">{done ? t('play.installed') : t('play.available')}</div>
          )}
        </div>
        {!done && !(p && p.state !== 'error') && (
          <Button size="sm" variant="primary" onClick={() => app.installVersion({ key, kind: 'vanilla', mc: id })}>
            <PixelIcon name="download" className="h-3 w-3" /> {t('common.install')}
          </Button>
        )}
        {done && (
          <Button size="sm" onClick={() => go({ page: 'instance', id })}>
            {t('common.open')}
          </Button>
        )}
      </div>
    );
  };

  return (
    <div className="fade relative flex h-full flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto pb-24">
        {/* баннер */}
        <div className="relative h-[250px] shrink-0 overflow-hidden border-b-2 border-[#0f1012]">
          <InstBanner v={app.version} fallback={banner} className="absolute inset-0" />
          <div className="absolute inset-0 bg-gradient-to-t from-[#1a1c1e] via-[#1a1c1e]/30 to-transparent" />
          <div className="absolute inset-x-0 bottom-0 px-8 pb-6">
            <h1 className="font-pixel text-[40px] font-semibold leading-tight text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.8)]">
              {account ? (
                <>
                  {t('play.hello')} <span className="text-gradient">{account.name}</span>
                </>
              ) : (
                t('play.welcome')
              )}
            </h1>
            <p className="mt-1 text-sm text-slate-300 drop-shadow-[1px_1px_0_rgba(0,0,0,0.8)]">{t('play.subtitle')}</p>
          </div>
        </div>

        <div className="mx-auto grid max-w-[1100px] grid-cols-[minmax(0,1fr)_300px] gap-5 px-6 pt-5">
          <div className="flex min-w-0 flex-col gap-5">
            {/* свежие версии */}
            <div className="panel">
              <Strip
                icon="cube"
                right={
                  <Button size="sm" variant="ghost" onClick={() => app.refreshCatalog(true)} disabled={app.catalogLoading}>
                    <PixelIcon name="refresh" className={cn('h-3 w-3', app.catalogLoading && 'animate-spin')} /> {t('common.refresh')}
                  </Button>
                }
              >
                {t('play.fresh')}
              </Strip>
              <div className="p-4">
                {catalog && catalog.vanilla.versions.length > 0 ? (
                  <div className="grid grid-cols-2 gap-3">
                    {quick(t('play.latestRelease'), catalog.vanilla.latest.release)}
                    {quick(t('play.latestSnapshot'), catalog.vanilla.latest.snapshot)}
                  </div>
                ) : (
                  <div className="h-16 animate-pulse bg-white/[0.04]" />
                )}
                <p className="mt-3 text-[11px] text-slate-500">{t('play.autoRefresh', { min: settings.autoRefreshMin })}</p>
              </div>
            </div>

            {/* установки */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 border-2 border-[#0f1012] bg-[#2f3033] px-2 py-0.5 font-pixel text-[12px] uppercase text-slate-200">
                  <Sprite name="installs" size={14} /> {t('home.yourInstalls')}
                </span>
                <Button size="sm" variant="ghost" onClick={() => go('versions')}>
                  {t('home.allInstalls')} <PixelIcon name="chevronR" className="h-2.5 w-2.5 rtl:rotate-180" />
                </Button>
              </div>
              {installed.length === 0 ? (
                <div className="dashed flex items-center gap-4 p-5">
                  <BlockIcon size={40} />
                  <div className="flex-1 text-sm text-slate-300">{t('play.noInstalled')}</div>
                  <Button variant="primary" onClick={() => go('install')}>{t('ver.newInstall')}</Button>
                </div>
              ) : (
                <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
                  {installed.slice(0, 8).map((v) => (
                    <button key={v.id} onClick={() => go({ page: 'instance', id: v.id })} className="panel no-drag group overflow-hidden text-start transition hover:-translate-y-0.5 hover:border-neo-accent/60">
                      <div className="relative h-20 overflow-hidden border-b-2 border-[#0f1012]">
                        <InstBanner v={v} fallback={bannerSm} play="hover" className="opacity-70 transition group-hover:opacity-100" />
                        <span className="absolute bottom-[-14px] start-3 border-2 border-[#0f1012] bg-[#242528] p-1">
                          <InstIcon v={v} size={30} className="h-[30px] w-[30px]" />
                        </span>
                        {settings.selectedVersion === v.id && <span className="absolute end-2 top-2"><Badge tone="green">{t('ver.badge.selected')}</Badge></span>}
                      </div>
                      <div className="px-3 pb-3 pt-5">
                        <div className="vid truncate text-sm font-semibold text-white">{instTitle(v)}</div>
                        <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500">
                          <LoaderBadge loader={v.loader} /> {v.mc}
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* новости Minecraft */}
            <NewsPanel />
          </div>

          {/* скин */}
          <div className="panel flex h-[400px] flex-col overflow-hidden">
            <Strip sprite="tunic">{account?.name || t('side.noProfile')}</Strip>
            <div className="relative min-h-0 flex-1">
              <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(52,240,176,0.14),transparent_65%)]" />
              <SkinViewer dataUrl={skin.url} model={skin.model} animate={anim} autoRotate={!anim} className="h-full" />
            </div>
            <div className="flex gap-2 border-t-2 border-[#0f1012] p-2.5">
              <Button size="sm" variant="ghost" className="flex-1" onClick={() => setAnim((a) => !a)}>
                {anim ? t('skin.stand') : t('skin.walk')}
              </Button>
              <Button size="sm" variant="violet" className="flex-1" onClick={() => go('skins')}>
                {t('nav.skins')}
              </Button>
            </div>
          </div>
        </div>
        <div className="h-4" />
      </div>

      <BottomBar />
    </div>
  );
}

/* ---------- нижняя панель: выбор установки, «ИГРАТЬ», быстрые кнопки ---------- */
function BottomBar() {
  const app = useApp();
  const { go } = useNav();
  const { t, tr } = useI18n();
  const { version, installed, game } = app;
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [tab, setTab] = useState<'all' | 'vanilla' | 'modded'>('all');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener('mousedown', h);
    return () => window.removeEventListener('mousedown', h);
  }, [open]);
  const list = installed.filter((v) => (tab === 'all' ? true : tab === 'modded' ? MODDED.includes(v.loader) : !MODDED.includes(v.loader)) && `${v.id} ${v.title || ''}`.toLowerCase().includes(q.trim().toLowerCase()));
  const busy = game.state === 'preparing';
  const running = game.state === 'running';

  return (
    <div className="absolute inset-x-0 bottom-0 z-20 flex h-[68px] items-stretch border-t-2 border-[#0f1012] bg-[#232427]/95 backdrop-blur">
      {/* выбор установки */}
      <div ref={ref} className="relative w-[260px] shrink-0 border-e-2 border-[#0f1012]">
        <button disabled={busy || running} onClick={() => setOpen((o) => !o)} className="no-drag flex h-full w-full items-center gap-3 px-4 text-start hover:bg-white/[0.04] disabled:opacity-60">
          <InstIcon v={version} size={36} className="h-9 w-9" />
          <span className="min-w-0 flex-1">
            <span className="vid vid block truncate text-[13px] font-semibold text-white">{version ? instTitle(version) : t('play.noVersions')}</span>
            <span className="block truncate text-[11px] text-slate-500">{version ? `Minecraft ${version.mc}` : t('play.installHint')}</span>
          </span>
          <PixelIcon name="chevron" className={cn('h-3 w-3 text-slate-500 transition', !open && 'rotate-180')} />
        </button>
        {open && (
          <div className="pop panel absolute bottom-[70px] start-1 w-[340px] shadow-[6px_6px_0_rgba(0,0,0,0.5)]">
            <div className="space-y-1.5 border-b-2 border-[#0f1012] p-1.5">
              <div className="relative">
                <PixelIcon name="search" className="pointer-events-none absolute start-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-500" />
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('common.search')} className="no-drag h-8 w-full border-2 border-[#404246] bg-[#151618] ps-8 pe-2 text-[13px] outline-none focus:border-neo-accent/60" />
              </div>
              <PxTabs value={tab} onChange={setTab} tabs={[{ id: 'all', label: t('bar.all') }, { id: 'vanilla', label: 'Vanilla' }, { id: 'modded', label: t('bar.modded') }]} className="[&_.pxtab]:px-1" />
            </div>
            <div className="max-h-[300px] overflow-y-auto p-1">
              {list.length === 0 && <div className="px-3 py-5 text-center text-xs text-slate-500">{t('common.nothingFound')}</div>}
              {list.map((v) => (
                <button key={v.id} onClick={() => { app.saveSettings({ selectedVersion: v.id }); setOpen(false); }} className={cn('no-drag flex w-full items-center gap-2.5 px-2 py-1.5 text-start hover:bg-white/[0.06]', version?.id === v.id && 'bg-neo-accent/10 shadow-[inset_3px_0_0_#34f0b0]')}>
                  <InstIcon v={v} size={22} className="h-[22px] w-[22px]" />
                  <span className="vid min-w-0 flex-1 truncate text-[13px] text-slate-100">{instTitle(v)}</span>
                  <LoaderBadge loader={v.loader} />
                  {version?.id === v.id && <UserIcon name="ok" size={16} />}
                </button>
              ))}
            </div>
            <button onClick={() => { setOpen(false); go('install'); }} className="no-drag flex h-9 w-full items-center gap-2 border-t-2 border-[#0f1012] px-3 text-[12px] text-slate-300 hover:bg-white/[0.06] hover:text-white">
              <PixelIcon name="plus" className="h-3 w-3 text-neo-accent" /> {t('inst.add')}
            </button>
          </div>
        )}
      </div>

      {/* центр: «ИГРАТЬ» выступает над панелью */}
      <div className="relative flex min-w-0 flex-1 items-center justify-center">
        <div className="-mt-7">
          <PlayButton size="xl" />
        </div>
        {busy && (
          <div className="absolute inset-x-6 bottom-1.5 truncate text-center text-[10.5px] text-slate-400">{tr(game.text)}</div>
        )}
        {running && (
          <div className="absolute inset-x-6 bottom-1.5 flex items-center justify-center gap-1.5 text-[10.5px] text-emerald-300">
            <span className="h-1.5 w-1.5 animate-pulse bg-neo-accent" /> {t('p.running')}
          </div>
        )}
      </div>

      {/* справа: консоль, папка, настройки установки */}
      <div className="flex shrink-0 items-center gap-2 border-s-2 border-[#0f1012] px-4">
        <Button size="icon" title={t('nav.console')} onClick={() => go('console')}>
          <Sprite name="cmd" size={16} />
        </Button>
        <Button size="icon" title={t('play.gameFolder')} disabled={!version} onClick={() => version && api.shell.openInstance(version.id)}>
          <PixelIcon name="folder" className="h-3.5 w-3.5" />
        </Button>
        <Button size="icon" title={t('play.memoryJava')} disabled={!version} onClick={() => version && go({ page: 'instance', id: version.id, tab: 'settings' })}>
          <PixelIcon name="wrench" className="h-3.5 w-3.5" />
        </Button>
      </div>
    </div>
  );
}
