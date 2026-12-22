import { useEffect, useMemo, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Button, Checkbox, LoaderBadge, PxTabs } from './ui';
import { BlockIcon, PixelIcon } from './pixel';
import { Dropdown } from './Dropdown';
import { instTitle } from './InstIcon';
import { cn } from '../utils/cn';
import { tk, useI18n, type Key } from '../lib/i18n';
import type { ImportCat, ImportItem, ImportScan, Loader } from '../lib/types';

type Tab = 'inst' | 'worlds' | 'skins' | 'settings';
type Edit = { on: boolean; name: string; mc: string; loader: Loader };

const CATS: ImportCat[] = ['mods', 'worlds', 'resourcepacks', 'shaders', 'screenshots', 'other'];
const LOADERS: Loader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const LOADER_NAME: Record<Loader, string> = { vanilla: 'Vanilla', fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge', optifine: 'OptiFine' };

const size = (b: number) => (b >= 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b >= 1048576 ? `${Math.round(b / 1048576)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const gb = (mb: number) => `${(mb / 1024).toFixed(mb % 1024 ? 1 : 0)} GB`;

/** Окно «Импорт из других лаунчеров»: установки, отдельные миры, скины и настройки. Файлы только копируются. */
export function ImportModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const app = useApp();
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('inst');
  const [scan, setScan] = useState<ImportScan | null>(null);
  const [loading, setLoading] = useState(false);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [cats, setCats] = useState<ImportCat[]>(CATS);
  const [busy, setBusy] = useState(false);
  // миры
  const [wFrom, setWFrom] = useState('');
  const [worlds, setWorlds] = useState<{ name: string; size: number }[] | null>(null);
  const [wPick, setWPick] = useState<string[]>([]);
  const [wTo, setWTo] = useState('');
  // скины
  const [sPick, setSPick] = useState<string[]>([]);

  const editOf = (it: ImportItem): Edit => edits[it.key] || { on: !it.shared || !!it.loader, name: it.name, mc: it.mc, loader: it.loader?.kind || 'vanilla' };
  const setEdit = (it: ImportItem, patch: Partial<Edit>) => setEdits((e) => ({ ...e, [it.key]: { ...editOf(it), ...patch } }));

  const run = async () => {
    setLoading(true);
    try {
      const r = await api.importer.scan();
      setScan(r);
      setEdits({});
      setSPick(r.skins.map((s) => s.key));
      const w = r.items.find((x) => x.counts.worlds > 0);
      setWFrom(w ? w.key : '');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open) {
      setTab('inst');
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // список миров выбранной установки
  useEffect(() => {
    if (!open || !wFrom) {
      setWorlds(null);
      return;
    }
    let alive = true;
    setWorlds(null);
    setWPick([]);
    api.importer.worlds(wFrom).then((l) => alive && setWorlds(l)).catch(() => alive && setWorlds([]));
    return () => {
      alive = false;
    };
  }, [wFrom, open]);

  useEffect(() => {
    if (!wTo && app.installed[0]) setWTo(app.installed[0].id);
  }, [app.installed, wTo]);

  const mcOptions = useMemo(() => (app.catalog?.vanilla.versions || []).filter((v) => v.type === 'release').map((v) => ({ value: v.id, label: v.id })), [app.catalog]);
  const items = scan?.items || [];
  const chosen = items.filter((it) => editOf(it).on);
  const missingMc = chosen.some((it) => !editOf(it).mc);
  const srcName = (it: ImportItem) => (it.source === 'folder' ? t('imp.src.folder') : scan?.sources.find((s) => s.id === it.source)?.name || it.source);

  const pickFolder = async () => {
    try {
      const r = await api.importer.pickFolder();
      if (!r) return;
      if (!r.found) return app.notify(tk('imp.folderEmpty'), 'info');
      setScan((s) => {
        const base = s || { sources: [], items: [], skins: [], settings: [] };
        const known = new Set(base.items.map((x) => x.key));
        return { ...base, items: [...r.items.filter((x) => !known.has(x.key)), ...base.items] };
      });
      setEdits((e) => ({ ...e, ...Object.fromEntries(r.items.map((it) => [it.key, { on: true, name: it.name, mc: it.mc, loader: it.loader?.kind || 'vanilla' }])) }));
      app.notify(tk('imp.folderFound', { n: r.found }), 'success');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const startImport = () => {
    if (!chosen.length || missingMc || !cats.length) return;
    const jobs = chosen.map((it) => {
      const e = editOf(it);
      const name = e.name.trim() || it.name;
      const loaderChanged = e.loader !== (it.loader?.kind || 'vanilla');
      return { it, name, req: { key: it.key, label: name, cats, over: { name, mc: e.mc, ...(loaderChanged ? { loader: e.loader === 'vanilla' ? null : { kind: e.loader } } : {}) } } };
    });
    app.notify(tk('imp.started'), 'info');
    onClose();
    for (const j of jobs) {
      api.importer
        .run(j.req)
        .then(async (r) => {
          await app.refreshInstalled();
          app.notify(r.failed ? tk('imp.doneFailed', { name: j.name, n: r.failed }) : tk('imp.done', { name: j.name }), r.failed ? 'info' : 'success');
        })
        .catch((e) => app.notify(`${j.name}: ${(e as Error).message}`, 'error'));
    }
  };

  const copyWorlds = async () => {
    if (!wFrom || !wTo || !wPick.length) return;
    setBusy(true);
    try {
      const r = await api.importer.copyWorlds({ key: wFrom, names: wPick, target: wTo });
      app.notify(tk('imp.w.done', { list: r.worlds.join(', ') }), 'success');
      setWPick([]);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const addSkins = async () => {
    setBusy(true);
    try {
      const n = await api.importer.skins(sPick);
      await app.refreshSkins();
      app.notify(n ? tk('imp.s.done', { n }) : tk('imp.s.zero'), n ? 'success' : 'info');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!open) return null;
  const ic = 'no-drag h-8 min-w-0 flex-1 border-2 border-[#404246] bg-[#151618] px-2 text-[13px] text-slate-100 outline-none shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70';
  const worldSources = items.filter((x) => x.counts.worlds > 0);

  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={() => !busy && onClose()}>
      <div className="pop panel no-drag flex h-[min(760px,90vh)] w-full max-w-3xl flex-col overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-12 shrink-0 items-center justify-between ps-4 pe-2">
          <h2 className="truncate font-pixel text-[15px] uppercase tracking-wider text-white">{t('imp.title')}</h2>
          <button onClick={onClose} disabled={busy} title={t('common.close')} className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500 disabled:opacity-50">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>

        {/* где искали */}
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b-2 border-[#0f1012] px-4 py-2.5">
          {(scan?.sources || []).map((s) => (
            <span key={s.id} title={s.error || s.root} className={cn('inline-flex items-center gap-1.5 border px-1.5 py-0.5 text-[11px]', s.found ? 'border-neo-accent/40 bg-neo-accent/10 text-slate-100' : 'border-white/10 text-slate-500')}>
              {s.name}
              <span className={cn('font-pixel text-[12px]', s.found ? 'text-neo-accent' : '')}>{s.found ? s.count : t('imp.notFound')}</span>
            </span>
          ))}
          <div className="ms-auto flex gap-1.5">
            <Button size="sm" variant="soft" onClick={pickFolder} disabled={loading}>
              <PixelIcon name="folder" className="h-3.5 w-3.5" /> {t('imp.pickFolder')}
            </Button>
            <Button size="sm" variant="soft" onClick={run} loading={loading}>
              <PixelIcon name="refresh" className="h-3.5 w-3.5" /> {t('imp.rescan')}
            </Button>
          </div>
        </div>

        <div className="shrink-0 px-4 pt-3">
          <PxTabs<Tab>
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'inst', label: t('imp.tab.inst'), count: items.length },
              { id: 'worlds', label: t('imp.tab.worlds') },
              { id: 'skins', label: t('imp.tab.skins'), count: scan?.skins.length || 0 },
              { id: 'settings', label: t('imp.tab.settings') },
            ]}
          />
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">
          {loading && !scan ? (
            <div className="flex items-center justify-center gap-2 py-14 text-[13px] text-slate-400">
              <PixelIcon name="search" className="h-4 w-4 animate-pulse text-neo-accent" /> {t('imp.scanning')}
            </div>
          ) : tab === 'inst' ? (
            items.length === 0 ? (
              <div className="py-12 text-center">
                <div className="font-pixel text-[15px] text-slate-200">{t('imp.none')}</div>
                <div className="mx-auto mt-1.5 max-w-sm text-xs text-slate-500">{t('imp.noneHint')}</div>
              </div>
            ) : (
              <div className="space-y-2">
                {items.map((it) => {
                  const e = editOf(it);
                  return (
                    <div key={it.key} className={cn('border-2 border-[#0f1012] p-2.5 transition-colors', e.on ? 'bg-[#2a2c30]' : 'bg-black/20 opacity-70')}>
                      <div className="flex items-center gap-2.5">
                        <Checkbox checked={e.on} onChange={(v) => setEdit(it, { on: v })} />
                        <BlockIcon loader={e.loader} size={30} />
                        <input value={e.name} maxLength={48} onChange={(ev) => setEdit(it, { name: ev.target.value })} className={ic} />
                        <span className="hidden shrink-0 text-[11px] text-slate-500 sm:inline">{size(it.size)}</span>
                      </div>
                      <div className="mt-2 flex flex-wrap items-center gap-2 ps-[26px]">
                        <span className="border border-white/10 bg-black/20 px-1.5 py-0.5 text-[11px] text-slate-300">{srcName(it)}</span>
                        <div className="w-[150px]">
                          <Dropdown<string> compact value={e.mc} onChange={(v) => setEdit(it, { mc: v })} options={e.mc && !mcOptions.some((o) => o.value === e.mc) ? [{ value: e.mc, label: e.mc }, ...mcOptions] : mcOptions} placeholder={t('imp.pickMc')} />
                        </div>
                        <div className="w-[180px]">
                          <Dropdown<Loader> compact value={e.loader} onChange={(v) => setEdit(it, { loader: v })} options={LOADERS.map((l) => ({ value: l, label: LOADER_NAME[l] + (l === it.loader?.kind && it.loader.version ? ` ${it.loader.version}` : '') }))} />
                        </div>
                        {e.loader !== 'vanilla' && <LoaderBadge loader={e.loader} />}
                        <span className="text-[11px] text-slate-500">{t('imp.cnt', { mods: it.counts.mods, worlds: it.counts.worlds, rp: it.counts.resourcepacks, sh: it.counts.shaders })}</span>
                      </div>
                      {!e.mc && <div className="mt-1.5 ps-[26px] text-[11px] text-amber-300">{t('imp.noMcHint')}</div>}
                      {it.shared && <div className="mt-1.5 ps-[26px] text-[11px] text-slate-500">{t('imp.shared')}</div>}
                    </div>
                  );
                })}
              </div>
            )
          ) : tab === 'worlds' ? (
            worldSources.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-slate-400">{t('imp.w.noSrc')}</div>
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  <div>
                    <div className="mb-1.5 font-pixel text-[13px] text-slate-200">{t('imp.w.from')}</div>
                    <Dropdown<string> value={wFrom} onChange={setWFrom} options={worldSources.map((x) => ({ value: x.key, label: `${x.name} · ${srcName(x)}` }))} />
                  </div>
                  <div>
                    <div className="mb-1.5 font-pixel text-[13px] text-slate-200">{t('imp.w.to')}</div>
                    {app.installed.length ? (
                      <Dropdown<string> value={wTo} onChange={setWTo} options={app.installed.map((v) => ({ value: v.id, label: instTitle(v) }))} />
                    ) : (
                      <div className="text-[12px] text-amber-300">{t('imp.w.noTarget')}</div>
                    )}
                  </div>
                </div>
                {worlds === null ? (
                  <div className="py-6 text-center text-[12px] text-slate-500">…</div>
                ) : worlds.length === 0 ? (
                  <div className="py-6 text-center text-[12px] text-slate-500">{t('imp.w.none')}</div>
                ) : (
                  <div className="grid gap-1.5 sm:grid-cols-2">
                    {worlds.map((w) => {
                      const on = wPick.includes(w.name);
                      return (
                        <button key={w.name} type="button" onClick={() => setWPick((p) => (on ? p.filter((x) => x !== w.name) : [...p, w.name]))} className={cn('no-drag flex items-center gap-2 border-2 px-2.5 py-2 text-start', on ? 'border-neo-accent/60 bg-neo-accent/10' : 'border-[#0f1012] bg-black/20 hover:bg-white/5')}>
                          <Checkbox checked={on} onChange={() => {}} className="pointer-events-none" />
                          <PixelIcon name="cube" className="h-4 w-4 shrink-0 text-emerald-400" />
                          <span className="min-w-0 flex-1 truncate text-[13px] text-slate-100">{w.name}</span>
                          <span className="shrink-0 text-[11px] text-slate-500">{size(w.size)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )
          ) : tab === 'skins' ? (
            !scan?.skins.length ? (
              <div className="py-12 text-center text-[13px] text-slate-400">{t('imp.s.none')}</div>
            ) : (
              <div>
                <div className="mb-2.5 text-[12px] text-slate-400">{t('imp.s.hint')}</div>
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                  {scan.skins.map((s) => {
                    const on = sPick.includes(s.key);
                    return (
                      <button key={s.key} type="button" title={s.name} onClick={() => setSPick((p) => (on ? p.filter((x) => x !== s.key) : [...p, s.key]))} className={cn('no-drag relative flex flex-col items-center gap-1 border-2 p-2', on ? 'border-neo-accent/60 bg-neo-accent/10' : 'border-[#0f1012] bg-black/20 opacity-60 hover:opacity-100')}>
                        <SkinFace src={s.dataUrl} />
                        <span className="w-full truncate text-center text-[11px] text-slate-200">{s.name}</span>
                        {on && <PixelIcon name="check" className="absolute end-1 top-1 h-3 w-3 text-neo-accent" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            )
          ) : !scan?.settings.length ? (
            <div className="py-12 text-center text-[13px] text-slate-400">{t('imp.set.none')}</div>
          ) : (
            <div className="space-y-2">
              <div className="text-[12px] text-slate-400">{t('imp.set.hint')}</div>
              <div className="border-2 border-dashed border-white/10 px-3 py-2 text-[12px] text-slate-400">
                {t('imp.set.now')}: <span className="text-slate-200">{t('imp.set.ram')} {gb(app.settings.ramMb)}</span>
                {app.settings.jvmArgs && <span className="ms-2 font-mono text-[11px] text-slate-300">{app.settings.jvmArgs}</span>}
              </div>
              {scan.settings.map((s) => {
                const name = scan.sources.find((x) => x.id === s.source)?.name || s.source;
                const same = (!s.ramMb || s.ramMb === app.settings.ramMb) && (!s.jvmArgs || s.jvmArgs === app.settings.jvmArgs);
                return (
                  <div key={s.source} className="flex items-center gap-3 border-2 border-[#0f1012] bg-[#2a2c30] px-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-semibold text-slate-100">{name}</div>
                      <div className="mt-0.5 truncate text-[11.5px] text-slate-400">
                        {s.ramMb ? `${t('imp.set.ram')} ${gb(s.ramMb)}` : ''}
                        {s.jvmArgs && <span className="ms-2 font-mono text-[11px]">{s.jvmArgs}</span>}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant={same ? 'soft' : 'primary'}
                      disabled={same}
                      onClick={async () => {
                        await app.saveSettings({ ...(s.ramMb ? { ramMb: s.ramMb } : {}), ...(s.jvmArgs ? { jvmArgs: s.jvmArgs } : {}) });
                        app.notify(tk('imp.set.applied'), 'success');
                      }}
                    >
                      {same ? <PixelIcon name="check" className="h-3.5 w-3.5" /> : t('imp.set.apply')}
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* низ: что переносить и кнопка */}
        {tab === 'inst' && items.length > 0 && (
          <div className="shrink-0 space-y-2.5 border-t-2 border-[#0f1012] bg-black/15 px-4 py-3">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
              <span className="font-pixel text-[13px] text-slate-200">{t('imp.cats')}</span>
              {CATS.map((c) => (
                <Checkbox key={c} checked={cats.includes(c)} onChange={(v) => setCats((p) => (v ? [...p, c] : p.filter((x) => x !== c)))} label={t(`imp.cat.${c}` as Key)} />
              ))}
            </div>
            <div className="flex items-center gap-3">
              <span className="min-w-0 flex-1 text-[11px] text-slate-500">{t('imp.copyNote')}</span>
              <Button variant="primary" onClick={startImport} disabled={!chosen.length || missingMc || !cats.length}>
                <PixelIcon name="download" className="h-3.5 w-3.5" /> {t('imp.run', { n: chosen.length })}
              </Button>
            </div>
          </div>
        )}
        {tab === 'worlds' && worldSources.length > 0 && (
          <div className="flex shrink-0 items-center justify-end gap-3 border-t-2 border-[#0f1012] bg-black/15 px-4 py-3">
            <span className="min-w-0 flex-1 text-[11px] text-slate-500">{t('imp.copyNote')}</span>
            <Button variant="primary" onClick={copyWorlds} loading={busy} disabled={!wPick.length || !wTo}>
              {t('imp.w.run', { n: wPick.length })}
            </Button>
          </div>
        )}
        {tab === 'skins' && !!scan?.skins.length && (
          <div className="flex shrink-0 justify-end border-t-2 border-[#0f1012] bg-black/15 px-4 py-3">
            <Button variant="primary" onClick={addSkins} loading={busy} disabled={!sPick.length}>
              {t('imp.s.run', { n: sPick.length })}
            </Button>
          </div>
        )}
      </div>
    </div>
  );
}

/** Лицо скина 64×64 (слой головы + второй слой) — крупно и пиксельно */
function SkinFace({ src }: { src: string }) {
  const s = 40;
  const bg = (x: number, y: number) => ({ backgroundImage: `url(${src})`, backgroundSize: `${s * 8}px auto`, backgroundPosition: `-${x * s}px -${y * s}px`, imageRendering: 'pixelated' as const });
  return (
    <span className="relative block border-2 border-[#0f1012]" style={{ width: s, height: s }}>
      <span className="absolute inset-0" style={bg(1, 1)} />
      <span className="absolute inset-0" style={bg(5, 1)} />
    </span>
  );
}
