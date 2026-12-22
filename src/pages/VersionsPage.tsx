import { useEffect, useMemo, useState } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, Checkbox, LoaderBadge, Modal, ProgressBar, PxTabs, SearchInput } from '../components/ui';
import { BlockIcon, PixelIcon } from '../components/pixel';
import { cn } from '../utils/cn';
import type { Catalog, CustomLoader, InstallRequest, VanillaType } from '../lib/types';
import { Dropdown } from '../components/Dropdown';
import { IconGrid, IconPicker } from '../components/InstIcon';
import bannerImg from '../assets/banner-sm.jpg';
import { useNav } from '../lib/nav';
import { tk, useI18n, type Key } from '../lib/i18n';

type Kind = 'vanilla' | 'fabric' | 'quilt' | 'forge' | 'neoforge' | 'optifine';
const KINDS: Kind[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge', 'optifine'];
const KIND_LABEL: Record<Kind, string> = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', optifine: 'OptiFine' };

const TYPE_LABEL: Record<VanillaType, Key> = { release: 'ver.type.release', snapshot: 'ver.type.snapshot', old_beta: 'ver.type.beta', old_alpha: 'ver.type.alpha' };

/** «Новая установка»: каталог Vanilla / Fabric / Quilt / Forge / NeoForge / OptiFine */
export function InstallPage({ initialKind, initialMc }: { initialKind?: string; initialMc?: string }) {
  const app = useApp();
  const { t: tt, tr, num } = useI18n();
  const [kind, setKind] = useState<Kind>(KINDS.includes(initialKind as Kind) ? (initialKind as Kind) : 'vanilla');
  const [createOpen, setCreateOpen] = useState(false);
  return (
    <div className="fade flex h-full flex-col gap-3 p-5">
      <div className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="font-pixel text-[30px] font-semibold uppercase leading-none text-white">{tt('ver.newInstall')}</h1>
          <p className="mt-2 text-[12px] text-slate-500">
            {app.catalog ? (
              <>
                {tt('ver.catalogUpdated')} <TimeAgo ts={app.catalog.updatedAt} /> · {tt('ver.mcCount', { n: num(app.catalog.vanilla.versions.length) })}
              </>
            ) : (
              tt('ver.catalogLoading')
            )}
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={() => setCreateOpen(true)}>
            <PixelIcon name="edit" className="h-3.5 w-3.5" /> {tt('ver.createTitle')}
          </Button>
          <Button onClick={() => app.refreshCatalog(true)} loading={app.catalogLoading}>
            {!app.catalogLoading && <PixelIcon name="refresh" className="h-3.5 w-3.5" />} {tt('ver.refreshList')}
          </Button>
        </div>
      </div>

      {app.catalogError && (
        <div className="flex items-start gap-2 border-2 border-s-4 border-amber-500/50 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
          <TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <span className="selectable">{tt('ver.sourcesDown', { list: tr(app.catalogError) })}</span>
        </div>
      )}

      <PxTabs value={kind} onChange={setKind} tabs={KINDS.map((k) => ({ id: k, label: KIND_LABEL[k] }))} />

      <div className="min-h-0 flex-1">
        <Browser key={kind} kind={kind} initialMc={initialMc} />
      </div>
      <CreateInstallationModal open={createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

function TimeAgo({ ts }: { ts: number }) {
  const { t } = useI18n();
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, []);
  const m = Math.floor((Date.now() - ts) / 60000);
  return <span className="text-slate-300">{m < 1 ? t('time.justNow') : t('time.minAgo', { n: m })}</span>;
}

/* ---------- «Новая установка» (как в JustLauncher, в стиле Neo) ---------- */
type ModLoader = 'fabric' | 'quilt' | 'forge' | 'neoforge';
const TYPE_TONE: Record<string, 'green' | 'amber' | 'slate'> = { release: 'green', snapshot: 'amber' };

/** Версии загрузчика для выбранной версии Minecraft (по каталогу) */
function loaderVersions(catalog: Catalog | null, kind: ModLoader, mc: string): { value: string; label: string; badge?: Key; req: CustomLoader }[] {
  if (!catalog) return [];
  if (kind === 'fabric' || kind === 'quilt') {
    const part = kind === 'fabric' ? catalog.fabric : catalog.quilt;
    if (!part || !part.games.some((g) => g.version === mc)) return [];
    return part.loaders.slice(0, 60).map((l) => ({ value: l.version, label: l.version, badge: l.stable ? 'ver.badge.stable' : undefined, req: { kind, loader: l.version } }));
  }
  if (kind === 'forge') {
    return catalog.forge
      .filter((f) => f.mc === mc)
      .slice(0, 60)
      .map((f) => ({ value: f.version, label: f.version, badge: f.recommended ? 'ver.badge.recommended' : f.latest ? 'ver.badge.latest' : undefined, req: { kind, version: f.version, full: f.full } }));
  }
  return catalog.neoforge
    .filter((f) => f.mc === mc)
    .slice(0, 60)
    .map((f) => ({ value: f.version, label: f.version, badge: f.beta ? 'ver.badge.beta' : undefined, req: { kind, version: f.version, full: f.full, legacy: f.legacy } }));
}

/** Окно создания установки: какое — выбирается в настройках (classic / new) */
export function CreateInstallationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { settings } = useApp();
  return settings.installMenu === 'new' ? <NewCreateInstallationModal open={open} onClose={onClose} /> : <OldCreateInstallationModal open={open} onClose={onClose} />;
}

/** Старое окно создания установки (как в 2.1.0-beta.1) */
function OldCreateInstallationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const { go } = useNav();
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [mc, setMc] = useState('');
  const [launchAfter, setLaunchAfter] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open && !mc) setMc(app.catalog?.vanilla.latest.release || app.catalog?.vanilla.versions[0]?.id || ''); }, [open, mc, app.catalog]);
  const versions = app.catalog?.vanilla.versions || [];
  const create = async () => {
    setBusy(true);
    try {
      const id = await api.installed.createCustom({ name, mc });
      await app.refreshInstalled();
      await app.saveSettings({ selectedVersion: id });
      app.notify(tk('ver.created', { id }), 'success');
      onClose();
      go({ page: 'instance', id });
      if (launchAfter) {
        if (!app.account) { app.notify(tk('ver.createdNeedProfile'), 'info'); go('accounts'); }
        else { await api.game.launch({ versionId: id, accountId: app.account.id }); }
      }
    } catch (e) { app.notify((e as Error).message, 'error'); }
    finally { setBusy(false); }
  };
  const ic = 'no-drag h-10 w-full border-2 border-[#404246] bg-[#151618] px-3 text-sm outline-none shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70';
  return <Modal open={open} onClose={onClose} title={t('ver.createTitle')} wide>
    <div className="mx-auto max-w-xl space-y-4">
      <div><label className="mb-1.5 block text-[13px] font-medium text-slate-200">{t('ver.name')}</label><input value={name} onChange={(e) => setName(e.target.value)} placeholder={t('ver.namePh')} className={ic} /></div>
      <div><label className="mb-1.5 block text-[13px] font-medium text-slate-200">{t('ver.mcVersion')}</label><select value={mc} onChange={(e) => setMc(e.target.value)} className={ic}>{versions.map((v) => <option key={v.id} value={v.id}>{v.id} ({t(TYPE_LABEL[v.type] || 'ver.type.release')})</option>)}</select></div>
      <div><label className="mb-1.5 block text-[13px] font-medium text-slate-200">{t('ver.gameDir')}</label><div className="border-2 border-[#0f1012] bg-black/20 px-3 py-2 text-xs text-slate-500">{t('ver.gameDirText')}</div></div>
      <div><label className="mb-1.5 block text-[13px] font-medium text-slate-200">{t('ver.resolution')}</label><div className="grid grid-cols-2 gap-3"><input disabled placeholder={t('ver.autoWidth')} className={cn(ic, 'text-slate-500')}/><input disabled placeholder={t('ver.autoHeight')} className={cn(ic, 'text-slate-500')}/></div></div>
      <Checkbox checked={launchAfter} onChange={setLaunchAfter} label={<span className="text-sm">{t('ver.launchAfter')}</span>} />
      <div className="flex justify-end gap-2 border-t-2 border-[#0f1012] pt-4"><Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button><Button variant="primary" loading={busy} disabled={!name.trim() || !mc || busy} onClick={create}>{t('common.install')}</Button></div>
    </div>
  </Modal>;
}

/** Своя установка: иконка, название, версия Minecraft и необязательный загрузчик модов */
function NewCreateInstallationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const { go } = useNav();
  const { t } = useI18n();
  const [name, setName] = useState('');
  const [touched, setTouched] = useState(false);
  const [mc, setMc] = useState('');
  const [snaps, setSnaps] = useState(false);
  const [loader, setLoader] = useState<ModLoader | null>(null);
  const [lver, setLver] = useState('');
  const [icon, setIcon] = useState('');
  const [grid, setGrid] = useState(false);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState('');
  const catalog = app.catalog;

  // каждое открытие — с чистого листа
  useEffect(() => {
    if (!open) return;
    setName('');
    setTouched(false);
    setLoader(null);
    setLver('');
    setIcon('');
    setGrid(false);
    setPicker(false);
    setBusy(false);
    setSnaps(false);
    setMc(catalog?.vanilla.latest.release || catalog?.vanilla.versions[0]?.id || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && !mc && catalog) setMc(catalog.vanilla.latest.release || catalog.vanilla.versions[0]?.id || '');
  }, [open, mc, catalog]);

  const versions = useMemo(() => (catalog?.vanilla.versions || []).filter((v) => snaps || v.type === 'release' || v.id === mc), [catalog, snaps, mc]);
  const lvs = useMemo(() => (loader ? loaderVersions(catalog, loader, mc) : []), [catalog, loader, mc]);
  useEffect(() => {
    if (!loader) return;
    if (!lvs.some((x) => x.value === lver)) setLver((lvs.find((x) => x.badge === 'ver.badge.stable' || x.badge === 'ver.badge.recommended') || lvs.find((x) => x.badge !== 'ver.badge.beta') || lvs[0])?.value || '');
  }, [loader, lvs, lver]);

  // название по умолчанию: «1.21.1» / «1.21.1 Fabric», занятое — с номером
  const taken = (s: string) => app.installed.some((v) => (v.title || v.id).toLowerCase() === s.toLowerCase() || v.id.toLowerCase() === s.toLowerCase());
  const suggest = useMemo(() => {
    const base = loader ? `${mc} ${KIND_LABEL[loader]}` : mc;
    if (!base) return '';
    let s = base;
    for (let n = 2; taken(s); n++) s = `${base} ${n}`;
    return s;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mc, loader, app.installed]);
  const shown = touched ? name : suggest;
  const finalName = shown.trim();
  const dup = !!finalName && taken(finalName);
  const noLoader = !!loader && lvs.length === 0;
  const prog = key ? app.installs[`custom:${key}`] : undefined;

  const create = async () => {
    if (!finalName || !mc || dup || noLoader || busy) return;
    const lv = loader ? lvs.find((x) => x.value === lver) : null;
    const k = Date.now().toString(36);
    setKey(k);
    setBusy(true);
    try {
      const id = await api.installed.createCustom({ name: finalName, mc, loader: lv ? lv.req : null, icon, key: k });
      await app.refreshInstalled();
      await app.saveSettings({ selectedVersion: id });
      app.notify(tk('ver.created', { id: finalName }), 'success');
      onClose();
      go({ page: 'instance', id });
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;
  const label = 'mb-1.5 block font-pixel text-[13px] text-slate-200';
  const ic = 'no-drag h-10 w-full border-2 border-[#404246] bg-[#151618] px-3 text-sm text-slate-100 outline-none shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70';
  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={() => !busy && onClose()}>
      <div className="pop panel no-drag flex max-h-[92vh] w-full max-w-[440px] flex-col overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-12 shrink-0 items-center justify-between ps-4 pe-2">
          <h2 className="truncate font-pixel text-[15px] uppercase tracking-wider text-white">{t('ver.newInstall')}</h2>
          <button onClick={onClose} disabled={busy} title={t('common.close')} className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500 disabled:opacity-50">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>
        <div className="relative h-[132px] shrink-0 border-b-2 border-[#0f1012]">
          <img src={bannerImg} alt="" draggable={false} className="h-full w-full object-cover" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/45 to-transparent" />
          <IconPicker value={icon} loader={loader || 'vanilla'} open={grid} onToggle={setGrid} className="absolute -bottom-9 start-4" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4 pt-12">
          {grid ? (
            <IconGrid value={icon} loader={loader || 'vanilla'} onPick={(v) => { setIcon(v); setGrid(false); }} />
          ) : (
            <div className="space-y-3.5">
              <div>
                <label className={label}>{t('ver.name')}</label>
                <input value={shown} maxLength={48} onChange={(e) => { setTouched(true); setName(e.target.value); }} placeholder={t('ver.namePh')} className={cn(ic, dup && 'border-rose-500/70')} />
                {dup && <div className="mt-1 text-[11px] text-rose-300">{t('err.ver.exists')}</div>}
              </div>
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label className="font-pixel text-[13px] text-slate-200">{t('ver.mcVersion')}</label>
                  <Checkbox checked={snaps} onChange={setSnaps} label={<span className="text-[11px] text-slate-400">{t('ver.showSnapshots')}</span>} />
                </div>
                <Dropdown<string>
                  value={mc}
                  onChange={setMc}
                  options={versions.map((v) => ({ value: v.id, label: v.id, left: <Badge tone={TYPE_TONE[v.type] || 'slate'}>{t(TYPE_LABEL[v.type] || 'ver.type.release')}</Badge> }))}
                  placeholder={t('ver.catalogLoading')}
                />
              </div>
              <div>
                <label className={label}>{t('ver.modLoader')}</label>
                {!loader ? (
                  <button type="button" onClick={() => setPicker(true)} className="pxb pxb-soft no-drag flex h-10 w-full items-center justify-center gap-2 text-[14px] font-semibold">
                    <PixelIcon name="plus" className="h-3 w-3 text-neo-accent" /> {t('ver.addModLoader')}
                  </button>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2.5 border-2 border-[#0f1012] bg-black/20 p-2">
                      <BlockIcon loader={loader} size={26} />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-bold text-slate-100">{KIND_LABEL[loader]}</div>
                        <div className="truncate text-[11px] text-slate-400">{noLoader ? t('ver.noLoaderShort') : lver}</div>
                      </div>
                      <button type="button" onClick={() => setPicker(true)} className="pxb pxb-soft no-drag h-8 px-2.5 text-[12px] font-semibold">
                        {t('ver.changeLoader')}
                      </button>
                      <button type="button" title={t('ver.removeModLoader')} onClick={() => setLoader(null)} className="pxb pxb-soft no-drag flex h-8 w-8 shrink-0 items-center justify-center hover:text-rose-300">
                        <PixelIcon name="trash" className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    {noLoader && <div className="border-2 border-amber-500/40 bg-amber-950/30 px-2.5 py-2 text-[11px] text-amber-200">{t('ver.noLoaderFor', { loader: KIND_LABEL[loader], mc })}</div>}
                  </div>
                )}
              </div>
              {busy && prog && (
                <div className="space-y-1">
                  <ProgressBar value={prog.percent} indeterminate={prog.state === 'queued'} />
                  <div className="truncate text-[11px] text-slate-400">{prog.text}</div>
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <Button variant="primary" loading={busy} disabled={!finalName || !mc || dup || noLoader || (!!loader && !lver)} onClick={create}>
                  {t('ver.create')}
                </Button>
                <Button onClick={onClose} disabled={busy}>{t('common.cancel')}</Button>
              </div>
            </div>
          )}
        </div>
      </div>
      {picker && (
        <LoaderPickerModal
          catalog={catalog}
          mc={mc}
          loader={loader}
          version={lver}
          onClose={() => setPicker(false)}
          onPick={(l, v) => {
            setLoader(l);
            setLver(v);
            setPicker(false);
          }}
        />
      )}
    </div>
  );
}

/** «Выбор загрузчика модов» (как в JustLauncher): список загрузчиков → версия загрузчика */
function LoaderPickerModal({ catalog, mc, loader, version, onClose, onPick }: { catalog: Catalog | null; mc: string; loader: ModLoader | null; version: string; onClose: () => void; onPick: (l: ModLoader | null, v: string) => void }) {
  const { t } = useI18n();
  const [step, setStep] = useState<ModLoader | null>(null);
  const [ver, setVer] = useState('');
  const lvs = useMemo(() => (step ? loaderVersions(catalog, step, mc) : []), [catalog, step, mc]);
  useEffect(() => {
    if (!step) return;
    if (step === loader && lvs.some((x) => x.value === version)) setVer(version);
    else setVer((lvs.find((x) => x.badge === 'ver.badge.stable' || x.badge === 'ver.badge.recommended') || lvs.find((x) => x.badge !== 'ver.badge.beta') || lvs[0])?.value || '');
  }, [step, lvs, loader, version]);
  const cur = loader ? (
    <span className="flex items-center gap-1.5">
      <BlockIcon loader={loader} size={16} /> {KIND_LABEL[loader]}
    </span>
  ) : (
    <span className="flex items-center gap-1.5">
      <BlockIcon loader="vanilla" size={16} /> {t('ver.noLoader')}
    </span>
  );
  const hatch = 'bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.06)_0_6px,transparent_6px_12px)]';
  return (
    <div className="fade fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-6" onMouseDown={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="pop panel no-drag w-full max-w-[420px] overflow-hidden border-2 border-slate-300/70 shadow-[8px_8px_0_rgba(0,0,0,0.55)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="h-2 bg-[repeating-linear-gradient(135deg,#34f0b0_0_8px,#0f1012_8px_16px)]" />
        <div className="strip flex h-11 items-center justify-between ps-4 pe-2">
          <h3 className="truncate font-pixel text-[14px] uppercase tracking-wider text-neo-accent">{t('ver.pickLoader')}</h3>
          <button onClick={onClose} title={t('common.close')} className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>
        <div className="grid grid-cols-2 border-y-2 border-[#0f1012] bg-black/20">
          <div className="relative py-3 pe-6 ps-4 [clip-path:polygon(0_0,calc(100%-16px)_0,100%_50%,calc(100%-16px)_100%,0_100%)] bg-[#2a2b2e]">
            <div className="text-[12px] font-bold text-white">{t('ver.currentLoader')}</div>
            <div className="mt-1 text-[12px] text-slate-300">{cur}</div>
          </div>
          <div className="flex items-center justify-center px-3 text-center text-[13px] text-slate-200">
            {step ? (
              <span className="flex items-center gap-2 font-bold text-white">
                <BlockIcon loader={step} size={20} /> {KIND_LABEL[step]}
              </span>
            ) : (
              t('ver.chooseLoader')
            )}
          </div>
        </div>
        {!step ? (
          <div className="space-y-2 p-4">
            <button type="button" onClick={() => onPick(null, '')} className={cn('pxb pxb-soft no-drag flex h-10 w-full items-center gap-2.5 px-3 text-[13px] font-semibold', !loader && hatch)}>
              <BlockIcon loader="vanilla" size={18} /> {t('ver.noLoader')}
              {!loader && <PixelIcon name="check" className="ms-auto h-3 w-3 text-neo-accent" />}
            </button>
            {(['forge', 'neoforge', 'fabric', 'quilt'] as ModLoader[]).map((l) => {
              const none = loaderVersions(catalog, l, mc).length === 0;
              return (
                <button key={l} type="button" disabled={none} onClick={() => setStep(l)} className={cn('pxb pxb-soft no-drag flex h-10 w-full items-center gap-2.5 px-3 text-[13px] font-semibold disabled:opacity-45', loader === l && hatch)}>
                  <BlockIcon loader={l} size={18} /> {KIND_LABEL[l]}
                  <span className="ms-auto flex items-center gap-2">
                    {none && <span className="text-[10px] font-normal text-slate-500">{t('ver.noLoaderShort')}</span>}
                    {loader === l && <PixelIcon name="check" className="h-3 w-3 text-neo-accent" />}
                    <PixelIcon name="chevronR" className="h-3 w-3 text-slate-400" />
                  </span>
                </button>
              );
            })}
          </div>
        ) : (
          <div>
            <button type="button" onClick={() => setStep(null)} className="no-drag flex w-full items-center gap-1.5 border-b-2 border-[#0f1012] px-4 py-2.5 text-[12px] font-semibold text-slate-300 hover:text-white">
              <PixelIcon name="arrowL" className="h-3 w-3" /> {t('top.back')}
            </button>
            <div className="space-y-3 p-4">
              <div>
                <label className="mb-1.5 block text-[13px] font-bold text-slate-200">{t('ver.loaderVersion', { loader: KIND_LABEL[step] })}</label>
                <Dropdown<string>
                  value={ver}
                  onChange={setVer}
                  options={lvs.map((x, i) => ({
                    value: x.value,
                    label: x.label,
                    left: i === 0 ? <Badge tone="rose">{t('ver.badge.lastVer')}</Badge> : undefined,
                    right: x.badge && !(i === 0 && x.badge === 'ver.badge.latest') ? <Badge tone={x.badge === 'ver.badge.beta' ? 'amber' : 'green'}>{t(x.badge)}</Badge> : undefined,
                  }))}
                />
              </div>
              <div className="flex gap-2">
                <Button variant="primary" disabled={!ver} onClick={() => onPick(step, ver)}>
                  {t('ver.continue')}
                </Button>
                <Button onClick={onClose}>{t('common.cancel')}</Button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- каталог для установки ---------- */
interface Row {
  id: string;
  type: VanillaType | 'release';
  date?: string;
}

function Browser({ kind, initialMc }: { kind: Kind; initialMc?: string }) {
  const app = useApp();
  const { t: tt, date } = useI18n();
  const { catalog } = app;
  const [q, setQ] = useState('');
  const [types, setTypes] = useState<Record<string, boolean>>({ release: true, snapshot: false, old_beta: false, old_alpha: false });
  const [sel, setSel] = useState(initialMc || '');
  const [limit, setLimit] = useState(120);

  const typeMap = useMemo(() => {
    const m = new Map<string, { type: VanillaType; date: string }>();
    catalog?.vanilla.versions.forEach((v) => m.set(v.id, { type: v.type, date: v.releaseTime }));
    return m;
  }, [catalog]);

  const rows: Row[] = useMemo(() => {
    if (!catalog) return [];
    let ids: string[] = [];
    if (kind === 'vanilla') ids = catalog.vanilla.versions.map((v) => v.id);
    else if (kind === 'fabric') ids = catalog.fabric.games.map((g) => g.version);
    else if (kind === 'quilt') ids = (catalog.quilt?.games || []).map((g) => g.version);
    else if (kind === 'forge') ids = [...new Set(catalog.forge.map((f) => f.mc))];
    else if (kind === 'neoforge') ids = [...new Set(catalog.neoforge.map((f) => f.mc))];
    else ids = [...new Set(catalog.optifine.map((f) => f.mc))];
    return ids.map((id) => ({ id, type: typeMap.get(id)?.type || 'release', date: typeMap.get(id)?.date }));
  }, [catalog, kind, typeMap]);

  const filtered = rows.filter((r) => types[r.type] && r.id.toLowerCase().includes(q.trim().toLowerCase()));
  const selected = sel && filtered.some((r) => r.id === sel) ? sel : filtered[0]?.id || '';
  const isInst = (id: string) => app.installed.some((v) => v.mc === id && v.loader === kind);

  // список этого загрузчика ещё грузится (источники приходят по очереди)
  if (!catalog || (rows.length === 0 && app.catalogLoading)) return <div className="h-full animate-pulse bg-white/[0.03]" />;

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_360px] gap-5">
      <div className="panel flex min-h-0 flex-col overflow-hidden">
        <div className="flex flex-wrap items-center gap-3 border-b-2 border-[#0f1012] bg-[#2c2d31] p-3">
          <SearchInput className="min-w-40 flex-1" value={q} onChange={(v) => { setQ(v); setLimit(120); }} placeholder={tt('ver.searchPh')} />
          {(['release', 'snapshot', 'old_beta', 'old_alpha'] as VanillaType[]).map((t) => (
            <Checkbox key={t} checked={types[t]} onChange={() => setTypes((s) => ({ ...s, [t]: !s[t] }))} label={tt(TYPE_LABEL[t])} />
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {filtered.length === 0 && <div className="p-8 text-center text-sm text-slate-500">{tt('ver.nothingFound')}</div>}
          {filtered.slice(0, limit).map((r) => (
            <button
              key={r.id}
              onClick={() => setSel(r.id)}
              className={cn('no-drag flex w-full items-center gap-3 px-3 py-2 text-start transition', selected === r.id ? 'bg-neo-accent/10 shadow-[inset_3px_0_0_#34f0b0]' : 'hover:bg-white/[0.04]')}
            >
              <BlockIcon loader={kind} size={20} />
              <span className="vid w-28 truncate text-sm font-medium text-slate-100">{r.id}</span>
              <Badge tone={r.type === 'release' ? 'green' : r.type === 'snapshot' ? 'amber' : 'slate'}>{tt(TYPE_LABEL[r.type as VanillaType] || 'ver.type.release')}</Badge>
              {app.newVersions.includes(r.id) && <Badge tone="violet">{tt('badge.new')}</Badge>}
              <span className="ms-auto text-xs text-slate-500">{r.date ? date(r.date) : ''}</span>
              {isInst(r.id) && <Check className="h-4 w-4 text-emerald-300" />}
            </button>
          ))}
          {filtered.length > limit && (
            <button onClick={() => setLimit((l) => l + 200)} className="no-drag mt-1 w-full py-2 font-pixel text-[12px] text-slate-400 hover:bg-white/5">
              {tt('common.showMore', { n: filtered.length - limit })}
            </button>
          )}
        </div>
      </div>

      <div className="panel min-h-0 overflow-y-auto p-5">{selected ? <Detail kind={kind} mc={selected} /> : <div className="text-sm text-slate-500">{tt('ver.pickLeft')}</div>}</div>
    </div>
  );
}

interface Build {
  id: string;
  title: string;
  badges: { text: Key; tone: 'green' | 'amber' | 'violet' | 'slate' | 'rose' }[];
  req: Omit<InstallRequest, 'key'>;
}

function Detail({ kind, mc }: { kind: Kind; mc: string }) {
  const app = useApp();
  const { t, tr } = useI18n();
  const { catalog, installs } = app;
  const [pick, setPick] = useState('');
  const [unstable, setUnstable] = useState(false);

  const builds: Build[] = useMemo(() => {
    if (!catalog) return [];
    if (kind === 'vanilla') return [{ id: mc, title: `Minecraft ${mc}`, badges: [], req: { kind: 'vanilla', mc } }];
    if (kind === 'fabric') {
      return catalog.fabric.loaders
        .filter((l) => unstable || l.stable)
        .slice(0, 40)
        .map((l, i) => ({
          id: l.version,
          title: `Fabric Loader ${l.version}`,
          badges: [...(i === 0 ? [{ text: 'ver.badge.latest' as Key, tone: 'green' as const }] : []), ...(l.stable ? [] : [{ text: 'ver.badge.unstable' as Key, tone: 'amber' as const }])],
          req: { kind: 'fabric' as const, mc, loader: l.version },
        }));
    }
    if (kind === 'quilt') {
      return (catalog.quilt?.loaders || [])
        .filter((l) => unstable || l.stable)
        .slice(0, 40)
        .map((l, i) => ({
          id: l.version,
          title: `Quilt Loader ${l.version}`,
          badges: [...(i === 0 ? [{ text: 'ver.badge.latest' as Key, tone: 'green' as const }] : []), ...(l.stable ? [] : [{ text: 'ver.badge.unstable' as Key, tone: 'amber' as const }])],
          req: { kind: 'quilt' as const, mc, loader: l.version },
        }));
    }
    if (kind === 'forge')
      return catalog.forge.filter((f) => f.mc === mc).map((f) => ({
        id: f.full,
        title: `Forge ${f.version}`,
        badges: [...(f.recommended ? [{ text: 'ver.badge.recommended' as Key, tone: 'green' as const }] : []), ...(f.latest ? [{ text: 'ver.badge.newest' as Key, tone: 'violet' as const }] : [])],
        req: { kind: 'forge' as const, mc, version: f.version, full: f.full },
      }));
    if (kind === 'neoforge')
      return catalog.neoforge.filter((f) => f.mc === mc).map((f, i) => ({
        id: f.full,
        title: `NeoForge ${f.version}`,
        badges: [...(i === 0 && !f.beta ? [{ text: 'ver.badge.latest' as Key, tone: 'green' as const }] : []), ...(f.beta ? [{ text: 'ver.badge.beta' as Key, tone: 'amber' as const }] : []), ...(f.legacy ? [{ text: 'ver.badge.legacy' as Key, tone: 'slate' as const }] : [])],
        req: { kind: 'neoforge' as const, mc, version: f.version, full: f.full, legacy: f.legacy },
      }));
    return catalog.optifine.filter((o) => o.mc === mc).map((o, i) => ({
      id: `${o.type}_${o.patch}`,
      title: `OptiFine ${o.type.replace(/_/g, ' ')} ${o.patch}`,
      badges: [...(i === 0 && !o.preview ? [{ text: 'ver.badge.latest' as Key, tone: 'green' as const }] : []), ...(o.preview ? [{ text: 'ver.badge.preview' as Key, tone: 'amber' as const }] : [])],
      req: { kind: 'optifine' as const, mc, type: o.type, patch: o.patch },
    }));
  }, [catalog, kind, mc, unstable]);

  const cur = builds.find((b) => b.id === pick) || builds.find((b) => b.badges.some((x) => x.text === 'ver.badge.recommended')) || builds[0];
  const key = cur ? `${kind}:${mc}:${cur.id}` : '';
  const prog = key ? installs[key] : undefined;
  const busy = !!prog && (prog.state === 'running' || prog.state === 'queued');
  const alreadyInstalled = (b: Build) => {
    const r = b.req;
    return app.installed.some((v) => {
      if (v.loader !== kind || v.mc !== mc) return false;
      if (kind === 'vanilla') return true;
      if (kind === 'fabric' || kind === 'quilt') return v.id.includes(r.loader || '#');
      if (kind === 'optifine') return v.id.endsWith(`${r.type}_${r.patch}`);
      return v.id.includes(r.version || '#');
    });
  };

  const meta = t(('ver.meta.' + kind) as Key);

  return (
    <div>
      <div className="flex items-center gap-3">
        <BlockIcon loader={kind} size={44} />
        <div>
          <h2 className="font-pixel text-[30px] font-semibold leading-none text-white">{mc}</h2>
          <div className="mt-1.5"><LoaderBadge loader={kind} /></div>
        </div>
      </div>
      <p className="mt-1.5 text-xs leading-relaxed text-slate-400">{meta}</p>

      {kind !== 'vanilla' && (
        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">{t('ver.builds', { n: builds.length })}</span>
            {(kind === 'fabric' || kind === 'quilt') && (
              <Checkbox checked={unstable} onChange={setUnstable} label={t('ver.unstable')} />
            )}
          </div>
          <div className="max-h-72 space-y-1 overflow-y-auto pe-1">
            {builds.map((b) => (
              <button
                key={b.id}
                onClick={() => setPick(b.id)}
                className={cn('no-drag flex w-full items-center gap-2 border-2 px-3 py-2 text-start text-sm transition', cur?.id === b.id ? 'border-neo-accent/60 bg-neo-accent/[0.08]' : 'border-[#0f1012] bg-[#1c1d20] hover:bg-white/[0.04]')}
              >
                <span className="min-w-0 flex-1 truncate text-slate-100">{b.title}</span>
                {b.badges.map((x) => (
                  <Badge key={x.text} tone={x.tone}>{t(x.text)}</Badge>
                ))}
                {alreadyInstalled(b) && <Check className="h-4 w-4 text-emerald-300" />}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="mt-5">
        {busy || (prog && prog.state === 'error') ? (
          <div>
            <ProgressBar value={prog!.percent} indeterminate={prog!.state === 'queued'} className={prog!.state === 'error' ? 'opacity-30' : ''} />
            <div className={cn('selectable mt-2 whitespace-pre-line break-words text-xs', prog!.state === 'error' ? 'text-rose-300' : 'text-slate-400')}>
              {prog!.state === 'error' ? t('common.errorPrefix') + ' ' : `${prog!.percent}% · `}
              {tr(prog!.text)}
            </div>
            {prog!.state === 'error' && (
              <Button className="mt-3 w-full" onClick={() => cur && app.installVersion({ key, ...cur.req })}>
                {t('common.retry')}
              </Button>
            )}
          </div>
        ) : (
          <Button variant="primary" size="lg" className="w-full" disabled={!cur} onClick={() => cur && app.installVersion({ key, ...cur.req })}>
            <PixelIcon name="download" className="h-4 w-4" />
            {cur && alreadyInstalled(cur) ? t('ver.reinstall') : t('common.install')}
          </Button>
        )}
        {kind !== 'vanilla' && !app.installed.some((v) => v.id === mc) && (
          <p className="mt-2 text-[11px] text-slate-500">{t('ver.baseAuto', { mc })}</p>
        )}
      </div>
    </div>
  );
}
