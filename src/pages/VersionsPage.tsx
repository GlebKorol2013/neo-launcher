import { useEffect, useMemo, useState } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, Checkbox, LoaderBadge, Modal, ProgressBar, PxTabs, SearchInput } from '../components/ui';
import { BlockIcon, PixelIcon } from '../components/pixel';
import { cn } from '../utils/cn';
import type { InstallRequest, VanillaType } from '../lib/types';
import { useNav } from '../lib/nav';
import { tk, useI18n, type Key } from '../lib/i18n';

type Kind = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'optifine';
const KINDS: Kind[] = ['vanilla', 'fabric', 'forge', 'neoforge', 'optifine'];
const KIND_LABEL: Record<Kind, string> = { vanilla: 'Vanilla', fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', optifine: 'OptiFine' };

const TYPE_LABEL: Record<VanillaType, Key> = { release: 'ver.type.release', snapshot: 'ver.type.snapshot', old_beta: 'ver.type.beta', old_alpha: 'ver.type.alpha' };

/** «Новая установка»: каталог Vanilla / Fabric / Forge / NeoForge / OptiFine */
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

/** Своя установка на основе выбранной версии Minecraft */
export function CreateInstallationModal({ open, onClose }: { open: boolean; onClose: () => void }) {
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
      if (kind === 'fabric') return v.id.includes(r.loader || '#');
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
            {kind === 'fabric' && (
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
