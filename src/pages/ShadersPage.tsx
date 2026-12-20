import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Button, Empty, Plate, ProgressBar, SearchInput, Strip } from '../components/ui';
import { PixelIcon, Sprite } from '../components/pixel';
import { ProjectModal } from '../components/ProjectModal';
import { HitIcon } from './ModsPage';
import type { InstalledVersion, ModHit, ShaderFile, ShaderProgress } from '../lib/types';
import { useNav } from '../lib/nav';
import { tk, useI18n } from '../lib/i18n';

const MODDED = ['fabric', 'forge', 'neoforge', 'quilt'];

/**
 * Шейдеры установки — как в 1.4.0: слева сразу поиск Modrinth с прогрессом установки,
 * справа список установленных пакетов шейдеров.
 */
export function InstanceShaders({ version }: { version: InstalledVersion }) {
  const app = useApp();
  const { go } = useNav();
  const { t, tr, lang, bytes } = useI18n();
  const modded = MODDED.includes(version.loader);
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<ModHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState('');
  const [prog, setProg] = useState<ShaderProgress | null>(null);
  const [error, setError] = useState('');
  const [retryTick, setRetryTick] = useState(0);
  const [files, setFiles] = useState<ShaderFile[]>([]);
  const [openHit, setOpenHit] = useState<ModHit | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const searchKey = useRef(0);

  const loadFiles = useCallback(async () => {
    try {
      setFiles(await api.shaders.list(version.id));
    } catch {
      setFiles([]);
    }
  }, [version.id]);

  useEffect(() => {
    loadFiles();
  }, [loadFiles]);

  useEffect(() => api.shaders.onProgress((p) => setProg(p)), []);

  useEffect(() => {
    if (!modded) return;
    let alive = true;
    const key = ++searchKey.current;
    setLoading(true);
    setError('');
    const timer = setTimeout(async () => {
      try {
        const r = await api.shaders.search({ versionId: version.id, query });
        if (key !== searchKey.current) return;
        if (alive) {
          setHits(r.hits);
          setTotal(r.total);
        }
      } catch (e) {
        if (alive) {
          setError((e as Error).message);
          setHits([]);
        }
      } finally {
        if (alive) setLoading(false);
      }
    }, query ? 300 : 0);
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
      const r = await api.shaders.search({ versionId: version.id, query, offset: hits.length });
      if (key !== searchKey.current) return; // пока грузилось, поиск изменился
      setHits((prev) => [...prev, ...r.hits.filter((h) => !prev.some((x) => x.id === h.id))]);
      setTotal(r.total);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const install = async (h: ModHit, fileVersionId?: string) => {
    setBusy(h.id);
    setProg({ projectId: h.id, stage: 'resolve', percent: 0 });
    try {
      const r = await api.shaders.install({ versionId: version.id, projectId: h.id, fileVersionId });
      app.notify(tk('sh.installed', { name: r.file }), 'success');
      loadFiles();
      if (fileVersionId !== undefined) setOpenHit(null);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy('');
      setProg(null);
    }
  };

  const remove = async (file: string) => {
    try {
      setFiles(await api.shaders.remove({ versionId: version.id, file }));
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const stageText = (p: ShaderProgress) =>
    p.stage === 'download' ? t('sh.stage.download', { n: Math.round(p.percent * 100) }) : t(('sh.stage.' + p.stage) as 'sh.stage.resolve');
  const progressFor = (id: string) =>
    busy === id && prog && prog.projectId === id ? (
      <div>
        <ProgressBar value={Math.round(prog.percent * 100)} indeterminate={prog.stage === 'resolve'} />
        <div className="mt-1 text-[11px] text-slate-400">{stageText(prog)}</div>
      </div>
    ) : null;

  return (
    <div className="grid h-full grid-cols-[minmax(0,1fr)_320px] gap-5">
      {/* поиск и установка */}
      <div className="flex min-h-0 flex-col gap-3">
        {!modded ? (
          <>
            <Plate tone="warn" action={<Button size="sm" variant="warn" onClick={() => go({ page: 'install', kind: 'fabric', mc: version.mc })}>{t('inst.pickLoader')}</Button>}>
              {t('inst.noLoaderShaders')}
            </Plate>
            <div className="panel">
              <Empty icon={<Sprite name="glow" size={32} />} title={t('mods.needLoader')} text={t('sh.needLoaderText')} />
            </div>
          </>
        ) : (
          <>
            <SearchInput value={query} onChange={setQuery} placeholder={t('sh.searchPh', { mc: version.mc })} />
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto pe-1">
              {error && (
                <Plate tone="error" action={<Button size="sm" onClick={() => setRetryTick((n) => n + 1)} disabled={loading}>{t('common.retry')}</Button>}>
                  {tr(error)}
                </Plate>
              )}
              {loading && hits.length === 0 && Array.from({ length: 5 }).map((_, i) => <div key={i} className="h-[72px] animate-pulse bg-white/[0.04]" />)}
              {hits.map((h) => (
                <div key={h.id} className="panel p-3">
                  <div className="flex items-center gap-3">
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
                  {!openHit && progressFor(h.id) && <div className="mt-2.5">{progressFor(h.id)}</div>}
                </div>
              ))}
              {!loading && !error && !hits.length && <div className="py-10 text-center text-sm text-slate-500">{t('common.nothingFound')}</div>}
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

      {/* установленные шейдеры */}
      <div className="flex min-h-0 flex-col gap-3">
        <div className="panel flex min-h-0 flex-1 flex-col">
          <Strip
            sprite="glow"
            className="px-3 text-[12px]"
            right={
              <span className="flex items-center gap-1">
                <button title={t('common.refresh')} onClick={loadFiles} className="no-drag flex h-7 w-7 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
                  <PixelIcon name="refresh" className="h-3.5 w-3.5" />
                </button>
                <button title={t('mods.openGameFolder')} onClick={() => api.shell.openInstance(version.id)} className="no-drag flex h-7 w-7 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
                  <PixelIcon name="folder" className="h-3.5 w-3.5" />
                </button>
              </span>
            }
          >
            {t('sh.installedList', { n: files.length })}
          </Strip>
          <div className="min-h-0 flex-1 overflow-y-auto">
            {files.length === 0 && <p className="p-4 text-xs text-slate-500">{t('sh.emptyFolder')}</p>}
            {files.map((f) => (
              <div key={f.file} className="flex items-center gap-2 border-b-2 border-[#0f1012]/60 px-3 py-2 hover:bg-white/[0.03]">
                <Sprite name="glow" size={16} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs text-slate-100" title={f.file}>{f.file}</div>
                  <div className="text-[10px] text-slate-600">{bytes(f.size)}</div>
                </div>
                <button title={t('common.delete')} className="no-drag flex h-7 w-7 items-center justify-center text-rose-300 hover:bg-rose-500/20" onClick={() => remove(f.file)}>
                  <PixelIcon name="trash" className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
        <Button className="w-full" onClick={() => api.shell.openExternal(`https://www.curseforge.com/minecraft/search?class=shaders&search=${encodeURIComponent(query)}`)}>
          <PixelIcon name="link" className="h-3.5 w-3.5" /> {t('mods.curseforge')}
        </Button>
        <p className="flex gap-2 px-1 text-[11.5px] leading-relaxed text-slate-500">
          <PixelIcon name="info" className="mt-0.5 h-3 w-3 shrink-0 text-neo-accent" />
          {t('sh.irisHint')}
        </p>
      </div>

      <ProjectModal
        kind="shader"
        hit={openHit}
        version={version}
        busy={!!openHit && busy === openHit.id}
        progress={openHit ? progressFor(openHit.id) || undefined : undefined}
        onInstall={(fv) => openHit && install(openHit, fv || '')}
        onClose={() => setOpenHit(null)}
      />
    </div>
  );
}
