import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Button, Empty, Plate, ProgressBar, PxSwitch, SearchInput, Strip } from '../components/ui';
import { PackCheckButton } from '../components/CrashFix';
import { ShareModal } from '../components/ShareModals';
import { PixelIcon, ProjIcon, Sprite } from '../components/pixel';
import { UserIcon } from '../components/usericons';
import { ProjectModal } from '../components/ProjectModal';
import type { InstalledVersion, ModFile, ModHit, ModUpdate } from '../lib/types';
import { useNav } from '../lib/nav';
import { tk, useI18n } from '../lib/i18n';
import { cn } from '../utils/cn';

const MODDED = ['fabric', 'forge', 'neoforge', 'quilt'];

/** Иконка проекта Modrinth; нет картинки — серый логотип Neo */
export function HitIcon({ icon }: { icon: string | null }) {
  return <ProjIcon src={icon} className="h-12 w-12" />;
}

/**
 * Моды установки — как в 1.4.0: слева сразу поиск Modrinth с кнопкой «Установить»,
 * справа список установленных модов (вкл/выкл, удаление).
 */
export function InstanceMods({ version }: { version: InstalledVersion }) {
  const app = useApp();
  const { go } = useNav();
  const { t, tr, lang, bytes } = useI18n();
  const modded = MODDED.includes(version.loader);
  const [query, setQuery] = useState('');
  const [share, setShare] = useState(false);
  const [hits, setHits] = useState<ModHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const searchKey = useRef('');
  const [files, setFiles] = useState<ModFile[]>([]);
  const [filter, setFilter] = useState('');
  const [busy, setBusy] = useState('');
  const [openHit, setOpenHit] = useState<ModHit | null>(null);
  // обновления: ключ — имя файла без «.disabled» (переживает вкл/выкл мода)
  const [upd, setUpd] = useState<Record<string, ModUpdate> | null>(null);
  const [checking, setChecking] = useState(false);
  const [updating, setUpdating] = useState<string | null>(null);
  const [updPct, setUpdPct] = useState(0);
  const keyOf = (f: string) => f.replace(/\.disabled$/, '');

  const loadFiles = useCallback(async () => {
    try {
      setFiles(await api.mods.list(version.id));
    } catch {
      setFiles([]);
    }
  }, [version.id]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  const checkUpdates = useCallback(
    async (silent = false) => {
      setChecking(true);
      try {
        const list = await api.mods.checkUpdates(version.id);
        setUpd(Object.fromEntries(list.map((m) => [m.file.replace(/\.disabled$/, ''), m])));
        if (!silent) {
          const n = list.filter((m) => m.latest).length;
          app.notify(n ? tk('mods.updatesN', { n }) : tk('mods.upToDate'), n ? 'info' : 'success');
        }
      } catch (e) {
        if (!silent) app.notify((e as Error).message, 'error');
      } finally {
        setChecking(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version.id]
  );

  // проверка при открытии вкладки — один запрос к Modrinth на все моды
  useEffect(() => {
    setUpd(null);
    if (modded) void checkUpdates(true);
  }, [version.id, modded, checkUpdates]);

  useEffect(() => api.mods.onUpdateProgress((p) => p.versionId === version.id && setUpdPct(p.percent)), [version.id]);

  const updatable = files.map((f) => upd?.[keyOf(f.file)]).filter((m): m is ModUpdate => !!m && !!m.latestId);

  const runUpdate = async (items: ModUpdate[], key: string) => {
    if (!items.length || updating) return;
    setUpdating(key);
    setUpdPct(0);
    try {
      // имя файла могло поменяться (вкл/выкл) — берём текущее
      const cur = items.map((m) => ({ ...m, file: files.find((f) => keyOf(f.file) === keyOf(m.file))?.file || m.file }));
      const r = await api.mods.update({ versionId: version.id, items: cur });
      if (r.done.length) app.notify(tk('mods.updated', { n: r.done.length }), 'success');
      if (r.failed.length) app.notify(tk('mods.updateFailed', { n: r.failed.length }) + ': ' + r.failed.map((f) => f.file).join(', '), 'error');
      await loadFiles();
      await checkUpdates(true);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setUpdating(null);
    }
  };

  useEffect(() => {
    if (!modded) return;
    let alive = true;
    searchKey.current = version.id + '\n' + query;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const r = await api.mods.search({ versionId: version.id, query });
        if (!alive) return;
        setHits(r.hits);
        setTotal(r.total);
      } catch (e) {
        if (alive) {
          setError((e as Error).message);
          setHits([]);
        }
      } finally {
        if (alive) setLoading(false);
      }
    }, query ? 350 : 0);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [version.id, query, retryTick, modded]);

  const loadMore = async () => {
    if (loadingMore || loading || hits.length >= total) return;
    setLoadingMore(true);
    const key = searchKey.current;
    try {
      const r = await api.mods.search({ versionId: version.id, query, offset: hits.length });
      if (key !== searchKey.current) return; // пока грузилось, поиск изменился
      setHits((prev) => [...prev, ...r.hits]);
      setTotal(r.total);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const install = async (h: ModHit, fileVersionId?: string) => {
    setBusy(h.id);
    try {
      const r = await api.mods.install({ versionId: version.id, projectId: h.id, fileVersionId });
      app.notify(tk('toast.installed', { id: r.join(', ') }), 'success');
      loadFiles();
      if (fileVersionId !== undefined) setOpenHit(null);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
    setBusy('');
  };

  const shown = files.filter((f) => f.file.toLowerCase().includes(filter.trim().toLowerCase()));

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_320px] gap-5">
      {/* поиск и установка */}
      <div className="flex min-h-0 flex-col gap-3">
        {!modded ? (
          <>
            <Plate tone="warn" action={<Button size="sm" variant="warn" onClick={() => go({ page: 'install', kind: 'fabric', mc: version.mc })}>{t('inst.pickLoader')}</Button>}>
              {t('inst.noLoaderMods')}
            </Plate>
            <div className="panel">
              <Empty icon={<Sprite name="pick" size={32} />} title={t('mods.needLoader')} text={t('mods.needLoaderText')} />
            </div>
          </>
        ) : (
          <>
            <SearchInput value={query} onChange={setQuery} placeholder={t('mods.searchPh', { mc: version.mc, loader: version.loader })} />
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pe-1">
              {error && (
                <Plate tone="error" action={<Button size="sm" onClick={() => setRetryTick((n) => n + 1)} disabled={loading}>{t('common.retry')}</Button>}>
                  {tr(error)}
                </Plate>
              )}
              {loading && hits.length === 0 && Array.from({ length: 6 }).map((_, i) => <div key={i} className="h-[72px] animate-pulse bg-white/[0.04]" />)}
              {hits.map((h) => (
                <div key={h.id} className="panel flex items-center gap-3 p-3">
                  <button title={t('proj.details')} onClick={() => setOpenHit(h)} className="no-drag group flex min-w-0 flex-1 items-center gap-3 text-start">
                    <HitIcon icon={h.icon} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline gap-2">
                        <span className="truncate text-sm font-semibold text-white group-hover:text-neo-accent group-hover:underline">{h.title}</span>
                        <span className="shrink-0 text-[11px] text-slate-500">{h.author}</span>
                      </div>
                      <div className="line-clamp-2 text-xs leading-snug text-slate-400">{h.description}</div>
                    </div>
                  </button>
                  <div className="shrink-0 text-end">
                    <div className="mb-1.5 text-[10px] text-slate-500">{t('mods.downloads', { n: Intl.NumberFormat(lang, { notation: 'compact' }).format(h.downloads) })}</div>
                    <Button size="sm" variant="primary" loading={busy === h.id} disabled={!!busy && busy !== h.id} onClick={() => install(h)}>
                      {busy !== h.id && <PixelIcon name="download" className="h-3 w-3" />} {t('common.install')}
                    </Button>
                  </div>
                </div>
              ))}
              {!loading && !error && hits.length === 0 && <div className="py-10 text-center text-sm text-slate-500">{t('common.nothingFound')}</div>}
              {total > hits.length && hits.length > 0 && (
                <div className="flex flex-col items-center gap-2 py-3">
                  <Button onClick={loadMore} loading={loadingMore} disabled={loadingMore || loading}>
                    {loadingMore ? t('common.loading') : t('common.loadMore')}
                  </Button>
                  <span className="text-[11px] text-slate-600">{t('common.shownOf', { a: hits.length, b: total })}</span>
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* установленные моды */}
      <div className="flex min-h-0 flex-col gap-3">
        <div className="panel flex min-h-0 flex-1 flex-col">
          <Strip
            sprite="craft"
            className="px-3 text-[12px]"
            right={
              <span className="flex items-center gap-1">
                <button title={t('share.button')} onClick={() => setShare(true)} className="no-drag flex h-7 w-7 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white" data-share-btn>
                  <UserIcon name="share" size={16} />
                </button>
                <button title={t('common.refresh')} onClick={loadFiles} className="no-drag flex h-7 w-7 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
                  <PixelIcon name="refresh" className="h-3.5 w-3.5" />
                </button>
                <button title={t('mods.openGameFolder')} onClick={() => api.shell.openInstance(version.id)} className="no-drag flex h-7 w-7 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
                  <PixelIcon name="folder" className="h-3.5 w-3.5" />
                </button>
              </span>
            }
          >
            {t('mods.installedMods', { n: files.length })}
          </Strip>
          {modded && files.length > 0 && (
            <div className="border-b-2 border-[#0f1012] bg-black/10 px-2.5 py-2">
              <PackCheckButton versionId={version.id} onChanged={loadFiles} />
            </div>
          )}
          {modded && files.length > 0 && (
            <div className="flex items-center gap-2 border-b-2 border-[#0f1012] bg-black/10 px-2.5 py-2">
              {updating ? (
                <div className="min-w-0 flex-1">
                  <div className="mb-1 text-[11px] text-cyan-300">{t('mods.updating')}</div>
                  <ProgressBar value={updPct * 100} />
                </div>
              ) : updatable.length > 0 ? (
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <span className="text-[11.5px] text-amber-200">{t('mods.updatesN', { n: updatable.length })}</span>
                  <Button size="sm" variant="primary" className="w-full" onClick={() => void runUpdate(updatable, 'all')}>
                    <PixelIcon name="download" className="h-3 w-3" /> {t('mods.updateAll')}
                  </Button>
                </div>
              ) : (
                <>
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-slate-400">
                    {checking ? t('mods.checking') : upd ? (
                      <span className="inline-flex items-center gap-1.5 text-neo-accent/90">
                        <PixelIcon name="check" className="h-2.5 w-2.5" /> {t('mods.upToDate')}
                      </span>
                    ) : null}
                  </span>
                  <Button size="sm" onClick={() => void checkUpdates(false)} loading={checking} disabled={checking}>
                    {!checking && <PixelIcon name="refresh" className="h-3 w-3" />} {t('mods.checkUpdates')}
                  </Button>
                </>
              )}
            </div>
          )}
          {files.length > 6 && (
            <div className="border-b-2 border-[#0f1012] p-2">
              <SearchInput value={filter} onChange={setFilter} placeholder={t('mods.filterPh')} />
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-y-auto">
            {files.length === 0 && <p className="p-4 text-xs text-slate-500">{t('mods.emptyFolder')}</p>}
            {shown.map((f) => {
              const u = upd?.[keyOf(f.file)];
              return (
              <div key={f.file} className="flex items-center gap-2 border-b-2 border-[#0f1012]/60 px-3 py-2 hover:bg-white/[0.03]">
                {u?.projectId && <ProjIcon src={u.icon} className={cn('h-7 w-7 !border', !f.enabled && 'opacity-50 grayscale')} mark={0.6} />}
                <div className="min-w-0 flex-1">
                  <div className={cn('truncate text-xs', f.enabled ? 'text-slate-100' : 'text-slate-500 line-through')} title={f.file}>{u?.title || f.file.replace(/\.disabled$/, '')}</div>
                  <div className="truncate text-[10px] text-slate-600" title={f.file}>{u?.current || bytes(f.size)}</div>
                  {u?.latest && (
                    <div className="truncate text-[10px] text-amber-300" title={t('mods.newVersion', { v: u.latest })}>
                      → {u.latest}
                    </div>
                  )}
                </div>
                {u?.latestId && (
                  <button title={t('mods.newVersion', { v: u.latest || '' })} disabled={!!updating} className="no-drag flex h-7 w-7 items-center justify-center bg-amber-400/15 text-amber-300 hover:bg-amber-400/30 disabled:opacity-40" onClick={() => void runUpdate([u], f.file)}>
                    {updating === f.file ? <PixelIcon name="refresh" className="h-3.5 w-3.5 animate-spin" /> : <PixelIcon name="download" className="h-3.5 w-3.5" />}
                  </button>
                )}
                <button title={f.enabled ? t('mods.disable') : t('mods.enable')} className="no-drag" onClick={async () => { await api.mods.toggle({ versionId: version.id, file: f.file }); loadFiles(); }}>
                  <PxSwitch checked={f.enabled} />
                </button>
                <button title={t('common.delete')} className="no-drag flex h-7 w-7 items-center justify-center text-rose-300 hover:bg-rose-500/20" onClick={async () => { await api.mods.remove({ versionId: version.id, file: f.file }); loadFiles(); }}>
                  <PixelIcon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
              );
            })}
          </div>
        </div>
        <Button className="w-full" onClick={() => api.shell.openExternal(`https://www.curseforge.com/minecraft/search?class=mc-mods&search=${encodeURIComponent(query)}`)}>
          <PixelIcon name="link" className="h-3.5 w-3.5" /> {t('mods.curseforge')}
        </Button>
      </div>
      <ShareModal open={share} onClose={() => setShare(false)} versionId={version.id} />

      <ProjectModal kind="mod" hit={openHit} version={version} busy={!!openHit && busy === openHit.id} onInstall={(fv) => openHit && install(openHit, fv || '')} onClose={() => setOpenHit(null)} />
    </div>
  );
}
