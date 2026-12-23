import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, LoaderBadge, Plate, PxTabs, RamSlider, Strip, Toggle, inputCls } from '../components/ui';
import { BlockIcon, PixelIcon, Sprite } from '../components/pixel';
import { PlayButton } from '../components/PlayButton';
import { InstanceMods } from './ModsPage';
import { InstanceShaders } from './ShadersPage';
import { DeleteVersionModal } from './InstallsPage';
import { ShareModal } from '../components/ShareModals';
import { InstIcon, instTitle } from '../components/InstIcon';
import { UserIcon } from '../components/usericons';
import { useNav, type InstTab } from '../lib/nav';
import { useI18n, type Key } from '../lib/i18n';
import type { InstalledVersion } from '../lib/types';
import { cn } from '../utils/cn';
import banner from '../assets/banner.jpg';
import { InstBanner } from '../components/InstBanner';

const MODDED = ['fabric', 'forge', 'neoforge', 'quilt'];

export function InstancePage({ id, tab }: { id: string; tab: InstTab }) {
  const app = useApp();
  const { go } = useNav();
  const { t } = useI18n();
  const [share, setShare] = useState(false);
  const v = app.installed.find((x) => x.id === id);
  if (!v) return null;
  const setTab = (tb: InstTab) => go({ page: 'instance', id, tab: tb });

  return (
    <div className="fade flex h-full flex-col overflow-hidden">
      <div className="mx-auto flex w-full max-w-[1180px] min-h-0 flex-1 flex-col gap-3 p-5">
        {/* шапка */}
        <div className="panel flex items-center gap-4 p-4">
          <InstIcon v={v} size={64} className="h-16 w-16" />
          <div className="min-w-0 flex-1">
            <div className="vid truncate font-pixel text-[30px] font-semibold leading-none text-white">{instTitle(v)}</div>
            <div className="mt-2 flex items-center gap-2 text-[11px] text-slate-500">
              <span className="font-pixel uppercase">◆ {t('inst.version')}</span>
              <span className="text-slate-300">{v.mc}</span>
              <LoaderBadge loader={v.loader} />
              {app.settings.selectedVersion === v.id && <Badge tone="green">{t('ver.badge.selected')}</Badge>}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <PlayButton versionId={v.id} className="h-11 min-w-[170px]" />
            <Button size="sm" className="w-[170px]" onClick={() => go('console')}>
              <PixelIcon name="file" className="h-3 w-3" /> {t('inst.logs')}
            </Button>
            <Button size="sm" className="w-[170px]" onClick={() => setShare(true)} data-share-btn>
              <UserIcon name="share" size={16} /> {t('share.button')}
            </Button>
          </div>
        </div>

        <PxTabs<InstTab>
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'main', label: <span className="flex items-center gap-2"><Sprite name="dirt" size={16} />{t('inst.tab.main')}</span> },
            { id: 'settings', label: <span className="flex items-center gap-2"><Sprite name="gear" size={16} />{t('nav.settings')}</span> },
            { id: 'mods', label: <span className="flex items-center gap-2"><Sprite name="pick" size={16} />{t('nav.mods')}</span> },
            { id: 'shaders', label: <span className="flex items-center gap-2"><Sprite name="sand" size={16} />{t('nav.shaders')}</span> },
          ]}
        />

        <div className="min-h-0 flex-1">
          {tab === 'main' && <MainTab v={v} />}
          {tab === 'settings' && <SettingsTab />}
          {tab === 'mods' && <InstanceMods version={v} />}
          {tab === 'shaders' && <InstanceShaders version={v} />}
        </div>
      </div>
      <ShareModal open={share} onClose={() => setShare(false)} versionId={v.id} />
    </div>
  );
}

/* ---------- ГЛАВНАЯ ---------- */
function MainTab({ v }: { v: InstalledVersion }) {
  const app = useApp();
  const { go } = useNav();
  const { t, date } = useI18n();
  const [del, setDel] = useState<string | null>(null);
  const type = useMemo(() => app.catalog?.vanilla.versions.find((x) => x.id === v.mc)?.type, [app.catalog, v.mc]);
  const typeKey: Record<string, Key> = { release: 'ver.type.release', snapshot: 'ver.type.snapshot', old_beta: 'ver.type.beta', old_alpha: 'ver.type.alpha' };
  const modded = MODDED.includes(v.loader) || v.loader === 'optifine';
  const [busy, setBusy] = useState('');
  // свой баннер и своя папка игры
  const run = async (key: string, fn: () => Promise<InstalledVersion[] | null>, done?: string) => {
    setBusy(key);
    try {
      const list = await fn();
      if (list) {
        app.setInstalled(list);
        if (done) app.notify(done, 'success');
      }
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_260px] gap-5 overflow-y-auto pe-1">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="panel group relative h-44 shrink-0 overflow-hidden">
          <InstBanner v={v} fallback={banner} />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#1a1c1e]/80 to-transparent" />
          <div className="vid absolute bottom-4 start-5 font-pixel text-[20px] text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.8)]">{instTitle(v)}</div>
          <div className="absolute end-3 top-3 flex gap-1.5 opacity-80 transition group-hover:opacity-100">
            <Button size="sm" loading={busy === 'banner'} disabled={!!busy} onClick={() => run('banner', () => api.installed.pickBanner(v.id), t('inst.bannerSet'))}>
              <PixelIcon name="edit" className="h-3 w-3" /> {t('inst.bannerChange')}
            </Button>
            {v.banner && (
              <Button size="sm" title={t('inst.bannerReset')} disabled={!!busy} onClick={() => run('bannerReset', () => api.installed.resetBanner(v.id))}>
                <PixelIcon name="x" className="h-3 w-3" />
              </Button>
            )}
          </div>
        </div>

        <div className="panel">
          <Strip icon="cube">{t('ver.mcVersion')}</Strip>
          <div className="flex items-center gap-3 p-4">
            <BlockIcon size={30} />
            <span className="text-sm font-semibold text-white">{v.mc}</span>
            {type && <Badge tone={type === 'release' ? 'green' : type === 'snapshot' ? 'amber' : 'slate'}>{t(typeKey[type])}</Badge>}
          </div>
        </div>

        <div className="panel">
          <Strip sprite="craft">{t('inst.loader')}</Strip>
          <div className="flex items-center gap-3 p-4">
            {modded ? (
              <>
                <BlockIcon loader={v.loader} size={30} />
                <LoaderBadge loader={v.loader} />
                <span className="vid truncate text-xs text-slate-400">{v.id}</span>
              </>
            ) : (
              <>
                <span className="flex-1 text-sm text-slate-400">{t('inst.noLoader')}</span>
                <Button size="sm" variant="primary" onClick={() => go({ page: 'install', kind: 'fabric', mc: v.mc })}>
                  <PixelIcon name="plus" className="h-3 w-3" /> {t('inst.addLoader')}
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="panel">
          <Strip icon="info">{t('inst.about')}</Strip>
          <div className="space-y-1.5 p-4 text-[13px] text-slate-400">
            {v.installedAt > 0 && <div>{t('ver.installedOn', { date: date(v.installedAt) })}</div>}
            <div>
              {t('inst.gameDir')}:{' '}
              <span className="text-slate-200">{v.customDir ? t('inst.dirCustom') : v.pack || app.settings.isolate ? t('play.folderSeparate') : t('play.folderShared')}</span>
            </div>
            {v.gameDir && (
              <button title={t('mods.openGameFolder')} onClick={() => api.shell.openInstance(v.id)} className="no-drag selectable block w-full truncate border-2 border-[#0f1012] bg-[#151618] px-2.5 py-1.5 text-start font-mono text-[12px] text-slate-300 hover:text-white" dir="ltr">
                {v.gameDir}
              </button>
            )}
            <div className="flex flex-wrap gap-2 pt-1.5">
              <Button size="sm" loading={busy === 'dir'} disabled={!!busy} onClick={() => run('dir', () => api.installed.pickGameDir(v.id), t('inst.dirSet'))}>
                <PixelIcon name="folder" className="h-3 w-3" /> {t('inst.dirPick')}
              </Button>
              {v.customDir && (
                <Button size="sm" disabled={!!busy} onClick={() => run('dirReset', () => api.installed.resetGameDir(v.id), t('inst.dirResetDone'))}>
                  <PixelIcon name="x" className="h-3 w-3" /> {t('inst.dirReset')}
                </Button>
              )}
            </div>
            <div className="text-[11.5px] text-slate-500">{t('inst.dirHint')}</div>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 self-start">
        <div className="panel space-y-2 p-3">
          <Button className="w-full justify-start" onClick={() => api.shell.openInstance(v.id)}>
            <PixelIcon name="folder" className="h-3.5 w-3.5" /> {t('mods.openGameFolder')}
          </Button>
          <Button className="w-full justify-start" disabled={app.settings.selectedVersion === v.id} onClick={() => app.saveSettings({ selectedVersion: v.id })}>
            <PixelIcon name="check" className="h-3.5 w-3.5" /> {t('common.select')}
          </Button>
          <Button variant="danger" className="w-full justify-start" onClick={() => setDel(v.id)}>
            <PixelIcon name="trash" className="h-3.5 w-3.5" /> {t('common.delete')}
          </Button>
        </div>
      </div>
      <DeleteVersionModal id={del} onClose={() => setDel(null)} />
    </div>
  );
}

/* ---------- НАСТРОЙКИ (общие для всех установок) ---------- */
function SettingsTab() {
  const app = useApp();
  const { go } = useNav();
  const { t, lang } = useI18n();
  const { settings, saveSettings } = app;
  const gb = (mb: number) => (mb / 1024).toLocaleString(lang, { maximumFractionDigits: 1 }) + ' ' + t('unit.GB');
  const [ram, setRam] = useState(String(settings.ramMb));
  const [w, setW] = useState(String(settings.width || ''));
  const [h, setH] = useState(String(settings.height || ''));
  useEffect(() => setRam(String(settings.ramMb)), [settings.ramMb]);
  useEffect(() => {
    setW(String(settings.width || ''));
    setH(String(settings.height || ''));
  }, [settings.width, settings.height]);
  const clampRam = (n: number) => Math.min(16384, Math.max(1024, Math.round(n / 256) * 256 || 4096));
  const mode = settings.fullscreen ? 'full' : settings.width || settings.height ? 'custom' : 'auto';
  const modes: { id: string; label: Key; icon: 'cube' | 'edit' | 'stop' }[] = [
    { id: 'auto', label: 'inst.winAuto', icon: 'cube' },
    { id: 'custom', label: 'inst.winCustom', icon: 'edit' },
    { id: 'full', label: 'inst.winFull', icon: 'stop' },
  ];
  const setMode = (m: string) => {
    if (m === 'auto') saveSettings({ fullscreen: false, width: 0, height: 0 });
    else if (m === 'custom') saveSettings({ fullscreen: false, width: settings.width || 1280, height: settings.height || 720 });
    else saveSettings({ fullscreen: true });
  };

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_260px] gap-5 overflow-y-auto pe-1">
      <div className="flex min-w-0 flex-col gap-3">
        <Plate tone="info">{t('inst.globalNote')}</Plate>
        <div className="panel">
          <Strip icon="disk">{t('set.memory')}</Strip>
          <div className="p-4">
            <div className="flex items-start gap-4">
              <RamSlider className="flex-1" value={settings.ramMb} min={1024} max={16384} step={512} marks={[1024, 2048, 4096, 8192, 12288, 16384]} format={gb} onChange={(v) => saveSettings({ ramMb: v })} />
              <div className="flex items-stretch">
                <Button size="icon" onClick={() => saveSettings({ ramMb: clampRam(settings.ramMb - 512) })}>−</Button>
                <input value={ram} inputMode="numeric" onChange={(e) => setRam(e.target.value.replace(/\D/g, ''))} onBlur={() => saveSettings({ ramMb: clampRam(Number(ram)) })} className={cn(inputCls, 'h-8 w-20 text-center')} />
                <Button size="icon" onClick={() => saveSettings({ ramMb: clampRam(settings.ramMb + 512) })}>+</Button>
              </div>
            </div>
            <p className="mt-2 text-[11.5px] text-slate-500">{t('set.ramHint')}</p>
          </div>
        </div>

        <div className="panel">
          <Strip icon="stop">{t('inst.window')}</Strip>
          <div className="p-4">
            <div className="grid grid-cols-3 gap-2">
              {modes.map((m) => (
                <button key={m.id} onClick={() => setMode(m.id)} className={cn('pxtab no-drag flex h-20 flex-col items-center justify-center gap-2 text-[15px]', '')} data-active={mode === m.id}>
                  <PixelIcon name={m.icon} className={cn('h-5 w-5', mode === m.id ? 'text-neo-accent' : 'text-slate-500')} />
                  {t(m.label)}
                </button>
              ))}
            </div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-slate-300">{t('set.width')}</span>
                <input disabled={mode !== 'custom'} value={w} inputMode="numeric" placeholder={t('set.auto')} onChange={(e) => setW(e.target.value.replace(/\D/g, ''))} onBlur={() => saveSettings({ width: Number(w) || 0 })} className={cn(inputCls, 'disabled:opacity-40')} />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[13px] text-slate-300">{t('set.height')}</span>
                <input disabled={mode !== 'custom'} value={h} inputMode="numeric" placeholder={t('set.auto')} onChange={(e) => setH(e.target.value.replace(/\D/g, ''))} onBlur={() => saveSettings({ height: Number(h) || 0 })} className={cn(inputCls, 'disabled:opacity-40')} />
              </label>
            </div>
          </div>
        </div>

        <div className="panel">
          <Strip icon="play">{t('set.launch')}</Strip>
          <div className="px-4 py-2">
            <Toggle checked={settings.hideOnLaunch} onChange={(x) => saveSettings({ hideOnLaunch: x })} label={t('set.hideOnLaunch')} hint={t('set.hideOnLaunchHint')} />
            <Toggle checked={settings.isolate} onChange={(x) => saveSettings({ isolate: x })} label={t('set.isolate')} hint={t('set.isolateHint')} />
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2 self-start">
        <div className="panel space-y-2 p-3">
          <Button className="w-full justify-start" onClick={() => go({ page: 'settings', section: 'java' })}>
            <PixelIcon name="gear" className="h-3.5 w-3.5" /> {t('inst.globalBtn')}
          </Button>
          <Button variant="ghost" className="w-full justify-start" onClick={() => saveSettings({ ramMb: 4096, fullscreen: false, width: 0, height: 0 })}>
            <PixelIcon name="refresh" className="h-3.5 w-3.5" /> {t('set.reset')}
          </Button>
        </div>
      </div>
    </div>
  );
}
