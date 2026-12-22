import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useNav } from '../lib/nav';
import { tk, useI18n } from '../lib/i18n';
import type { BlockedFile, CatalogCategory, CatalogHit, CatalogSort, CatalogSource, ContentType, GameVersionTag, InstalledVersion } from '../lib/types';
import { Badge, Button, Checkbox, Empty, Plate, PxTabs, SearchInput } from '../components/ui';
import { Dropdown } from '../components/Dropdown';
import { LoaderSprite, PixelIcon, ProjIcon, Sprite } from '../components/pixel';
import { ProjectModal, TYPE_SPRITE, tagLabel, type Target } from '../components/ProjectModal';
import { cn } from '../utils/cn';

/* ---------- справочники ---------- */
const TYPES: ContentType[] = ['modpack', 'mod', 'resourcepack', 'shader'];
/** Категории Modrinth (заголовок «categories») для каждого типа */
const CATS: Record<ContentType, string[]> = {
  modpack: ['adventure', 'challenging', 'combat', 'kitchen-sink', 'lightweight', 'magic', 'multiplayer', 'optimization', 'quests', 'technology'],
  mod: ['adventure', 'cursed', 'decoration', 'economy', 'equipment', 'food', 'game-mechanics', 'library', 'magic', 'management', 'minigame', 'mobs', 'optimization', 'social', 'storage', 'technology', 'transportation', 'utility', 'worldgen'],
  resourcepack: ['combat', 'cursed', 'decoration', 'modded', 'realistic', 'simplistic', 'themed', 'tweaks', 'utility', 'vanilla-like'],
  shader: ['cartoon', 'cursed', 'fantasy', 'realistic', 'semi-realistic', 'vanilla-like'],
};
const LOADERS: Record<ContentType, string[]> = {
  modpack: ['fabric', 'forge', 'neoforge', 'quilt'],
  mod: ['fabric', 'forge', 'neoforge', 'quilt'],
  resourcepack: [],
  shader: ['iris', 'optifine', 'canvas', 'vanilla'],
};
const LOADER_LABEL: Record<string, string> = { fabric: 'Fabric', forge: 'Forge', neoforge: 'NeoForge', quilt: 'Quilt', iris: 'Iris', optifine: 'OptiFine', canvas: 'Canvas', vanilla: 'Vanilla' };
const SORTS: CatalogSort[] = ['relevance', 'downloads', 'follows', 'newest', 'updated'];
/** CurseForge: свои категории (загружаются с сервера), загрузчики только для модов и сборок, без «подписчиков» */
const CF_LOADERS: Record<ContentType, string[]> = { modpack: ['fabric', 'forge', 'neoforge', 'quilt'], mod: ['fabric', 'forge', 'neoforge', 'quilt'], resourcepack: [], shader: [] };
const CF_SORTS: CatalogSort[] = ['relevance', 'downloads', 'newest', 'updated'];
const SOURCES: CatalogSource[] = ['modrinth', 'curseforge'];
const cfCats: Partial<Record<ContentType, CatalogCategory[]>> = {};
const LIMITS = ['12', '24', '48', '96'] as const;
const HAS_ENV: ContentType[] = ['modpack', 'mod'];

interface Filters {
  query: string;
  version: string;
  loaders: string[];
  categories: string[];
  env: ('client' | 'server')[];
  openSource: boolean;
  sort: CatalogSort;
  page: number;
}
const blank = (): Filters => ({ query: '', version: '', loaders: [], categories: [], env: [], openSource: false, sort: 'relevance', page: 0 });

/* состояние каталога переживает уход на другие страницы: у каждой вкладки свои фильтры */
const LS_KEY = 'neo.catalog.view';
const saved = {
  type: 'modpack' as ContentType,
  f: { modpack: blank(), mod: blank(), resourcepack: blank(), shader: blank() } as Record<ContentType, Filters>,
  other: false,
  version: '',
  ...(() => {
    try {
      const j = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
      return { limit: LIMITS.includes(String(j.limit) as never) ? Number(j.limit) : 24, view: j.view === 'grid' ? ('grid' as const) : ('list' as const), source: SOURCES.includes(j.source) ? (j.source as CatalogSource) : ('modrinth' as CatalogSource) };
    } catch {
      return { limit: 24, view: 'list' as const, source: 'modrinth' as CatalogSource };
    }
  })(),
};

let versionsCache: GameVersionTag[] | null = null;

/** Список версий игры для фильтра: Modrinth, при ошибке — каталог Mojang из лаунчера */
function useGameVersions(): GameVersionTag[] {
  const app = useApp();
  const [list, setList] = useState<GameVersionTag[]>(versionsCache || []);
  useEffect(() => {
    if (versionsCache) return;
    let alive = true;
    api.content
      .gameVersions()
      .then((r) => {
        versionsCache = r;
        if (alive) setList(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  if (list.length) return list;
  return (app.catalog?.vanilla.versions || []).map((v) => ({ version: v.id, type: v.type, major: false, date: v.releaseTime }));
}

/** Подходит ли установка проекту: версия игры и (для модов) загрузчик */
function targetsFor(hit: CatalogHit, installed: InstalledVersion[]): Target[] {
  const okMc = (v: InstalledVersion) => !hit.gameVersions.length || hit.gameVersions.includes(v.mc);
  const ok = (v: InstalledVersion) => {
    if (hit.type === 'mod') return okMc(v) && (hit.loaders.includes(v.loader) || (v.loader === 'quilt' && hit.loaders.includes('fabric')));
    if (hit.type === 'shader') return okMc(v) && v.loader !== 'vanilla' && (v.loader !== 'optifine' || hit.loaders.includes('optifine'));
    return okMc(v);
  };
  return installed.map((v) => ({ v, ok: ok(v) })).sort((a, b) => Number(b.ok) - Number(a.ok));
}

/* открыть проект из другого раздела (карточки ИИ-помощника): окно проекта поверх каталога */
let pendingOpen: CatalogHit | null = null;
const openListeners = new Set<() => void>();
export function openInCatalog(hit: CatalogHit) {
  pendingOpen = hit;
  openListeners.forEach((f) => f());
}

/* ---------- страница ---------- */
export function CatalogPage() {
  const app = useApp();
  const { go } = useNav();
  const { t, tr, lang } = useI18n();
  const [type, setTypeState] = useState<ContentType>(saved.type);
  const [source, setSourceState] = useState<CatalogSource>(saved.source);
  const [cats, setCats] = useState<CatalogCategory[]>(cfCats[saved.type] || []);
  const [blocked, setBlocked] = useState<{ id: string; title: string; files: BlockedFile[] } | null>(null);
  const cf = source === 'curseforge';
  const [all, setAll] = useState<Record<ContentType, Filters>>(saved.f);
  const [limit, setLimit] = useState(saved.limit);
  const [view, setView] = useState<'list' | 'grid'>(saved.view);
  const [other, setOther] = useState(saved.other);
  const [version, setVersion] = useState(saved.version);
  const [hits, setHits] = useState<CatalogHit[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [openHit, setOpenHit] = useState<CatalogHit | null>(null);
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [prog, setProg] = useState<Record<string, number>>({});
  const listRef = useRef<HTMLDivElement>(null);
  const versions = useGameVersions();
  const f = { ...all[type], version };

  useEffect(() => {
    const take = () => {
      const h = pendingOpen;
      if (!h) return;
      pendingOpen = null;
      setOpenHit(h);
    };
    take();
    openListeners.add(take);
    return () => {
      openListeners.delete(take);
    };
  }, []);

  // запоминаем состояние между переходами
  useEffect(() => {
    saved.type = type;
    saved.f = all;
    saved.other = other;
    saved.version = version;
    saved.limit = limit;
    saved.view = view;
    saved.source = source;
    try {
      localStorage.setItem(LS_KEY, JSON.stringify({ limit, view, source }));
    } catch {
      /* ignore */
    }
  }, [type, all, other, limit, view, version, source]);

  // смена источника: категории и фильтры у Modrinth и CurseForge разные
  const setSource = (s: CatalogSource) => {
    if (s === source) return;
    setSourceState(s);
    setAll((cur) => {
      const next = { ...cur };
      for (const x of TYPES) next[x] = { ...cur[x], categories: [], env: [], openSource: false, loaders: s === 'curseforge' ? cur[x].loaders.filter((l) => CF_LOADERS[x].includes(l)) : cur[x].loaders, page: 0 };
      return next;
    });
  };

  // категории CurseForge для текущей вкладки
  useEffect(() => {
    if (!cf) return;
    if (cfCats[type]) {
      setCats(cfCats[type] || []);
      return;
    }
    let alive = true;
    setCats([]);
    api.content
      .categories({ type })
      .then((r) => {
        cfCats[type] = r;
        if (alive) setCats(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [cf, type]);

  const patch = useCallback(
    (p: Partial<Filters>, keepPage = false) => {
      // версия игры общая для всех вкладок; при её смене страницы всех вкладок сбрасываются
      if (p.version !== undefined) {
        const v = p.version;
        setVersion(v);
        setAll((cur) => Object.fromEntries(TYPES.map((x) => [x, { ...cur[x], page: 0 }])) as Record<ContentType, Filters>);
        delete p.version;
      }
      setAll((cur) => ({ ...cur, [type]: { ...cur[type], ...p, page: keepPage ? (p.page ?? cur[type].page) : 0 } }));
    },
    [type]
  );
  const toggleIn = <T extends string>(list: T[], v: T) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

  // поиск (с задержкой при вводе текста)
  const debounced = useDebounced(f.query, 350);
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    api.content
      .search({ source, type, query: debounced, versions: f.version ? [f.version] : [], loaders: f.loaders, categories: f.categories, env: !cf && HAS_ENV.includes(type) ? f.env : [], openSource: !cf && f.openSource, sort: f.sort, limit, offset: f.page * limit })
      .then((r) => {
        if (!alive) return;
        setHits(r.hits);
        setTotal(r.total);
        listRef.current?.scrollTo({ top: 0 });
      })
      .catch((e: Error) => {
        if (!alive) return;
        setError(e.message);
        setHits([]);
        setTotal(0);
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [source, type, debounced, f.version, f.loaders, f.categories, f.env, f.openSource, f.sort, f.page, limit, tick]);

  useEffect(() => api.content.onProgress((p) => setProg((cur) => ({ ...cur, [p.projectId]: p.percent }))), []);

  const pages = Math.max(1, Math.ceil(total / limit));
  const filtersOn = !!(f.version || f.loaders.length || f.categories.length || f.env.length || f.openSource);
  const fmt = (n: number) => Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const site = (h: CatalogHit) => h.url || `https://modrinth.com/${h.type}/${h.slug}`;
  const sorts = cf ? CF_SORTS : SORTS;
  const loaderList = cf ? CF_LOADERS[type] : LOADERS[type];

  const setBusyFor = (id: string, on: boolean) =>
    setBusy((b) => {
      const n = { ...b };
      if (on) n[id] = true;
      else delete n[id];
      return n;
    });

  const install = async (hit: CatalogHit, fileVersionId: string | undefined, targetId: string | undefined) => {
    setProg((cur) => ({ ...cur, [hit.id]: 0 }));
    if (hit.type === 'modpack') {
      setBusyFor(hit.id, true);
      setOpenHit(null);
      app.notify(tk('cat.packStarted'), 'info');
      try {
        const r = await api.content.installModpack({ source: hit.source, projectId: hit.id, fileVersionId });
        await app.refreshInstalled();
        if (r && r.blocked && r.blocked.length) setBlocked({ id: r.id, title: hit.title, files: r.blocked });
      } catch (e) {
        app.notify((e as Error).message, 'error');
      } finally {
        setBusyFor(hit.id, false);
      }
      return;
    }
    if (!targetId) return;
    setBusyFor(hit.id, true);
    try {
      const r = await api.content.install({ source: hit.source, type: hit.type, versionId: targetId, projectId: hit.id, fileVersionId });
      const name = Array.isArray(r) ? String(r[0] || '') : String((r as { file?: string })?.file || '');
      app.notify(tk('cat.installed', { name: name || hit.title }) + (hit.type === 'resourcepack' ? ' ' + tk('cat.rpHint') : ''), 'success');
      setOpenHit(null);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusyFor(hit.id, false);
    }
  };

  const createInstall = (hit: CatalogHit) => {
    const kind = hit.type === 'resourcepack' ? 'vanilla' : hit.loaders.find((l) => ['fabric', 'forge', 'neoforge', 'quilt'].includes(l)) || 'fabric';
    const mc = f.version || [...hit.gameVersions].reverse().find((v) => versions.some((x) => x.version === v && x.type === 'release')) || undefined;
    setOpenHit(null);
    go({ page: 'install', kind, mc });
  };

  const targets = useMemo(() => (openHit ? targetsFor(openHit, app.installed) : undefined), [openHit, app.installed]);

  return (
    <div className="fade flex h-full min-h-0 gap-4 overflow-hidden p-4">
      {/* слева: вкладки, поиск, результаты */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <PxTabs<ContentType>
          value={type}
          onChange={(v) => setTypeState(v)}
          tabs={TYPES.map((x) => ({
            id: x,
            label: (
              <span className="flex items-center gap-2">
                <Sprite name={TYPE_SPRITE[x]} size={16} />
                {t(`cat.tab.${x}`)}
              </span>
            ),
          }))}
        />
        <div className="flex gap-2.5">
          <SearchInput className="min-w-0 flex-1" value={f.query} onChange={(v) => patch({ query: v })} placeholder={t(`cat.search.${type}`)} />
          <Dropdown<CatalogSort>
            className="w-[210px] shrink-0"
            compact
            value={f.sort}
            onChange={(v) => patch({ sort: v })}
            options={sorts.map((s) => ({ value: s, label: t(`cat.sort.${s}`), left: <PixelIcon name="sort" className="h-3 w-3 text-slate-400" /> }))}
          />
        </div>
        <div className="flex items-center gap-2.5">
          <Dropdown<(typeof LIMITS)[number]>
            className="w-[205px] shrink-0"
            compact
            value={String(limit) as (typeof LIMITS)[number]}
            onChange={(v) => {
              setLimit(Number(v));
              patch({});
            }}
            options={LIMITS.map((n) => ({ value: n, label: t('cat.show', { n }), left: <PixelIcon name="list" className="h-3 w-3 text-slate-400" /> }))}
          />
          <span className="truncate text-[12px] text-slate-500">{!loading && !error && t('cat.found', { n: total.toLocaleString(lang) })}</span>
          <span className="flex-1" />
          <Pager page={f.page} pages={pages} onPage={(p) => patch({ page: p }, true)} disabled={loading} />
        </div>

        <div ref={listRef} className={cn('min-h-0 flex-1 overflow-y-auto pe-1', view === 'grid' ? 'grid auto-rows-min grid-cols-2 content-start gap-2.5 2xl:grid-cols-3' : 'space-y-2.5')}>
          {error && (
            <div className={view === 'grid' ? 'col-span-full' : ''}>
              <Plate tone="error" action={<Button size="sm" onClick={() => setTick((n) => n + 1)}>{t('common.retry')}</Button>}>
                <b>{t('cat.loadError')}</b>
                {'\n'}
                {tr(error)}
              </Plate>
            </div>
          )}
          {loading && hits.length === 0 && Array.from({ length: 6 }).map((_, i) => <div key={i} className={cn('animate-pulse bg-white/[0.04]', view === 'grid' ? 'h-[210px]' : 'h-[118px]')} />)}
          {hits.map((h) => (
            <HitCard
              key={h.id}
              hit={h}
              grid={view === 'grid'}
              dim={loading}
              fmt={fmt}
              busy={!!busy[h.id]}
              percent={prog[h.id]}
              onOpen={() => setOpenHit(h)}
              onSite={() => api.shell.openExternal(site(h))}
            />
          ))}
          {!loading && !error && hits.length === 0 && (
            <div className={cn('panel', view === 'grid' && 'col-span-full')}>
              <Empty
                icon={<Sprite name={TYPE_SPRITE[type]} size={36} />}
                title={t('cat.nothing')}
                text={t('cat.nothingHint')}
                action={filtersOn ? <Button size="sm" onClick={() => patch({ version: '', loaders: [], categories: [], env: [], openSource: false })}>{t('cat.reset')}</Button> : undefined}
              />
            </div>
          )}
          {hits.length > 0 && pages > 1 && (
            <div className={cn('flex justify-center py-2', view === 'grid' && 'col-span-full')}>
              <Pager page={f.page} pages={pages} onPage={(p) => patch({ page: p }, true)} disabled={loading} />
            </div>
          )}
        </div>
      </div>

      {/* справа: источник, вид и фильтры */}
      <aside className="panel flex w-[250px] shrink-0 flex-col overflow-hidden">
        <div className="space-y-3 border-b-2 border-[#0f1012] p-3">
          <Dropdown<CatalogSource>
            compact
            value={source}
            onChange={setSource}
            options={[
              { value: 'modrinth', label: <span className="font-semibold">Modrinth</span>, left: <ModrinthMark /> },
              { value: 'curseforge', label: <span className="font-semibold">CurseForge</span>, left: <CurseForgeMark /> },
            ]}
          />
          <div className="flex items-center justify-between">
            <span className="text-[12px] font-semibold text-slate-300">{t('cat.view')}</span>
            <span className="flex gap-1">
              <ViewBtn active={view === 'list'} title={t('cat.viewList')} icon="list" onClick={() => setView('list')} />
              <ViewBtn active={view === 'grid'} title={t('cat.viewGrid')} icon="grid" onClick={() => setView('grid')} />
            </span>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <Section title={t('cat.f.version')}>
            <VersionFilter value={f.version} onChange={(v) => patch({ version: v })} versions={versions} other={other} />
            <Checkbox className="mt-2.5" checked={other} onChange={setOther} label={t('cat.otherVersions')} />
          </Section>
          {loaderList.length > 0 && (
            <Section title={t('cat.f.loader')}>
              {loaderList.map((l) => (
                <FilterRow key={l} active={f.loaders.includes(l)} onClick={() => patch({ loaders: toggleIn(f.loaders, l) })} icon={<LoaderSprite loader={l} size={16} />}>
                  {LOADER_LABEL[l]}
                </FilterRow>
              ))}
            </Section>
          )}
          <Section title={t('cat.f.categories')}>
            {!cf &&
              CATS[type].map((c) => (
                <FilterRow key={c} active={f.categories.includes(c)} onClick={() => patch({ categories: toggleIn(f.categories, c) })}>
                  {tagLabel(c, t)}
                </FilterRow>
              ))}
            {cf && cats.length === 0 && Array.from({ length: 6 }).map((_, i) => <div key={i} className="mb-1 h-6 animate-pulse bg-white/[0.04]" />)}
            {cf &&
              cats
                .map((c) => ({ c, label: tagLabel(`cf:${c.slug}|${c.name}`, t) }))
                .sort((a, b) => a.label.localeCompare(b.label, lang))
                .map(({ c, label }) => (
                  <FilterRow key={c.id} active={f.categories.includes(c.id)} onClick={() => patch({ categories: toggleIn(f.categories, c.id) })}>
                    {label}
                  </FilterRow>
                ))}
          </Section>
          {!cf && HAS_ENV.includes(type) && (
            <Section title={t('cat.f.env')}>
              <FilterRow active={f.env.includes('client')} onClick={() => patch({ env: toggleIn(f.env, 'client') })} icon={<PixelIcon name="user" className="h-3 w-3" />}>
                {t('cat.env.client')}
              </FilterRow>
              <FilterRow active={f.env.includes('server')} onClick={() => patch({ env: toggleIn(f.env, 'server') })} icon={<PixelIcon name="server" className="h-3 w-3" />}>
                {t('cat.env.server')}
              </FilterRow>
            </Section>
          )}
          {!cf && (
            <Section title={t('cat.f.license')}>
              <FilterRow active={f.openSource} onClick={() => patch({ openSource: !f.openSource })} icon={<PixelIcon name="shield" className="h-3 w-3" />}>
                {t('cat.openSource')}
              </FilterRow>
            </Section>
          )}
          {filtersOn && (
            <div className="p-3">
              <Button size="sm" className="w-full" onClick={() => patch({ version: '', loaders: [], categories: [], env: [], openSource: false })}>
                <PixelIcon name="x" className="h-2.5 w-2.5" /> {t('cat.reset')}
              </Button>
            </div>
          )}
        </div>
      </aside>

      <ProjectModal
        kind={openHit?.type || type}
        hit={openHit}
        targets={targets}
        busy={!!(openHit && busy[openHit.id])}
        progress={openHit && busy[openHit.id] && openHit.type !== 'modpack' ? <InlineProgress value={prog[openHit.id] || 0} /> : undefined}
        onInstall={(fv, target) => openHit && install(openHit, fv, target)}
        onClose={() => setOpenHit(null)}
        onCreateInstall={openHit ? () => createInstall(openHit) : undefined}
        preferMc={version || undefined}
      />
      {blocked && <BlockedModal data={blocked} onClose={() => setBlocked(null)} />}
    </div>
  );
}

/** После установки сборки CurseForge: файлы, которые автор разрешает скачать только с сайта */
function BlockedModal({ data, onClose }: { data: { id: string; title: string; files: BlockedFile[] }; onClose: () => void }) {
  const { t } = useI18n();
  const dirs = [...new Set(data.files.map((f) => f.dir))];
  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={onClose}>
      <div className="pop panel no-drag flex max-h-[80vh] w-full max-w-[620px] flex-col overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-11 shrink-0 items-center px-4">
          <h2 className="truncate text-[15px] text-white">{t('cf.blockedTitle')}</h2>
        </div>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
          <Plate tone="warn">{t('cf.blockedText', { pack: data.title, n: data.files.length, dirs: dirs.join(', ') })}</Plate>
          <div className="border-2 border-[#0f1012]">
            {data.files.map((f) => (
              <div key={f.url + f.file} className="flex items-center gap-2 border-b border-[#0f1012] px-3 py-2 last:border-b-0">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13px] text-slate-100">{f.name}</div>
                  <div className="truncate text-[11px] text-slate-500">
                    {f.dir}/{f.file}
                  </div>
                </div>
                <Button size="sm" onClick={() => api.shell.openExternal(f.url)}>
                  <PixelIcon name="link" className="h-3 w-3" /> {t('cf.download')}
                </Button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex shrink-0 gap-2 border-t-2 border-[#0f1012] p-4">
          <Button variant="primary" className="flex-1" onClick={() => api.shell.openInstance(data.id)}>
            <PixelIcon name="folder" className="h-3.5 w-3.5" /> {t('common.openFolder')}
          </Button>
          <Button onClick={onClose}>{t('common.ok')}</Button>
        </div>
      </div>
    </div>
  );
}

/** Значок CurseForge (пиксельная наковальня) */
function CurseForgeMark() {
  return (
    <svg viewBox="0 0 10 10" width={16} height={16} shapeRendering="crispEdges" aria-hidden className="shrink-0">
      <rect x="0" y="2" width="10" height="2" fill="#f16436" />
      <rect x="0" y="1" width="3" height="1" fill="#f16436" />
      <rect x="2" y="4" width="7" height="1" fill="#f16436" />
      <rect x="3" y="5" width="5" height="2" fill="#f16436" />
      <rect x="2" y="7" width="7" height="2" fill="#f16436" />
      <rect x="4" y="2" width="3" height="1" fill="#ff9a6c" />
    </svg>
  );
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), value === '' ? 0 : ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

/* ---------- карточка результата ---------- */
function HitCard({ hit, grid, dim, fmt, busy, percent, onOpen, onSite }: { hit: CatalogHit; grid: boolean; dim: boolean; fmt: (n: number) => string; busy: boolean; percent?: number; onOpen: () => void; onSite: () => void }) {
  const { t } = useI18n();
  const icon = (
    <button onClick={onOpen} className="no-drag shrink-0">
      <ProjIcon src={hit.icon} className="h-14 w-14" />
    </button>
  );
  const stats = (
    <span className="flex shrink-0 gap-1">
      {hit.source !== 'curseforge' && (
        <Badge tone="rose">
          <PixelIcon name="heart" className="h-2.5 w-2.5" />
          {fmt(hit.followers)}
        </Badge>
      )}
      <Badge tone="green">
        <PixelIcon name="download" className="h-2.5 w-2.5" />
        {fmt(hit.downloads)}
      </Badge>
    </span>
  );
  const tags = (
    <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1 overflow-hidden">
      <PixelIcon name="tag" className="h-3 w-3 shrink-0 text-slate-500" />
      {hit.categories.slice(0, grid ? 3 : 6).map((c) => (
        <span key={c} className="border border-white/10 bg-white/[0.05] px-1.5 py-px text-[11px] text-slate-300">
          {tagLabel(c, t)}
        </span>
      ))}
    </span>
  );
  const pct = percent !== undefined ? Math.round(percent * 100) : 0;
  const actions = (
    <span className="flex shrink-0 items-center gap-1.5">
      <button title={t(hit.source === 'curseforge' ? 'cf.openSite' : 'proj.openSite')} onClick={onSite} className="no-drag flex h-8 w-8 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
        <PixelIcon name="link" className="h-3.5 w-3.5" />
      </button>
      <Button size="sm" variant="primary" loading={busy} onClick={onOpen} className="min-w-[112px]">
        {busy ? `${pct}%` : (
          <>
            <PixelIcon name="download" className="h-3 w-3" /> {t('cat.download')}
          </>
        )}
      </Button>
    </span>
  );
  const title = (
    <button onClick={onOpen} className="no-drag min-w-0 truncate text-start text-[14px] font-semibold text-white hover:text-neo-accent hover:underline">
      {hit.title}
    </button>
  );
  const author = hit.author && (
    <span className="flex shrink-0 items-center gap-1 text-[11.5px] text-slate-500">
      <PixelIcon name="user" className="h-2.5 w-2.5" />
      {hit.author}
    </span>
  );

  if (grid)
    return (
      <div className={cn('panel flex flex-col gap-2.5 p-3 transition-opacity', dim && 'opacity-60')}>
        <div className="flex items-start gap-3">
          {icon}
          <div className="min-w-0 flex-1">
            <div className="flex">{title}</div>
            {author}
            <div className="mt-1.5">{stats}</div>
          </div>
        </div>
        <p className="line-clamp-3 min-h-[3.6em] text-[12px] leading-snug text-slate-400" dir="auto">{hit.description}</p>
        <div className="flex h-5 overflow-hidden">{tags}</div>
        <div className="mt-auto flex justify-end">{actions}</div>
      </div>
    );

  return (
    <div className={cn('panel flex flex-col gap-2 p-3 transition-opacity', dim && 'opacity-60')}>
      <div className="flex gap-3">
        {icon}
        <div className="min-w-0 flex-1">
          <div className="flex items-start gap-3">
            <div className="flex min-w-0 flex-1 items-baseline gap-2">
              {title}
              {author}
            </div>
            {stats}
          </div>
          <p className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-slate-400" dir="auto">{hit.description}</p>
        </div>
      </div>
      <div className="flex items-center gap-3">
        {tags}
        {actions}
      </div>
    </div>
  );
}

function InlineProgress({ value }: { value: number }) {
  return (
    <div className="px-progress relative h-3 w-full overflow-hidden">
      <div className="fill h-full transition-[width] duration-200" style={{ width: `${Math.max(2, Math.round(value * 100))}%` }} />
    </div>
  );
}

/* ---------- элементы панели фильтров ---------- */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="border-b-2 border-[#0f1012]">
      <button onClick={() => setOpen((o) => !o)} className="strip no-drag flex h-8 w-full items-center justify-between px-3 text-[12px] text-slate-200 hover:text-white">
        {title}
        <PixelIcon name="chevron" className={cn('h-2.5 w-2.5 transition', open && 'rotate-180')} />
      </button>
      {open && <div className="p-2.5">{children}</div>}
    </div>
  );
}

function FilterRow({ active, onClick, icon, children }: { active: boolean; onClick: () => void; icon?: ReactNode; children: ReactNode }) {
  return (
    <button onClick={onClick} className={cn('no-drag flex h-7 w-full items-center gap-2 px-1.5 text-start text-[12.5px] transition', active ? 'bg-neo-accent/10 text-white shadow-[inset_3px_0_0_#34f0b0]' : 'text-slate-300 hover:bg-white/[0.05] hover:text-white')}>
      <span className={cn('flex h-3.5 w-3.5 shrink-0 items-center justify-center border-2 border-[#0f1012]', active ? 'bg-neo-accent text-[#04130e]' : 'bg-[#151618]')}>{active && <PixelIcon name="check" className="h-2 w-2" />}</span>
      {icon && <span className="flex w-4 shrink-0 justify-center text-slate-400">{icon}</span>}
      <span className="truncate">{children}</span>
    </button>
  );
}

function ViewBtn({ active, title, icon, onClick }: { active: boolean; title: string; icon: 'list' | 'grid'; onClick: () => void }) {
  return (
    <button title={title} onClick={onClick} className={cn('pxb no-drag flex h-7 w-7 items-center justify-center', active ? 'pxb-primary' : 'pxb-soft')}>
      <PixelIcon name={icon} className="h-3.5 w-3.5" />
    </button>
  );
}

/** Выбор версии игры: поиск внутри списка, «Пусто», если ничего не нашлось */
function VersionFilter({ value, onChange, versions, other }: { value: string; onChange: (v: string) => void; versions: GameVersionTag[]; other: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => ref.current && !ref.current.contains(e.target as Node) && setOpen(false);
    const k = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('mousedown', h);
    window.addEventListener('keydown', k);
    setTimeout(() => input.current?.focus(), 0);
    return () => {
      window.removeEventListener('mousedown', h);
      window.removeEventListener('keydown', k);
    };
  }, [open]);
  const needle = q.trim().toLowerCase();
  const list = versions.filter((v) => (other || v.type === 'release' || v.version === value) && (!needle || v.version.toLowerCase().includes(needle)));
  const allLabel = t('cat.allVersions');
  const showAll = !needle || allLabel.toLowerCase().includes(needle);
  const pick = (v: string) => {
    onChange(v);
    setOpen(false);
    setQ('');
  };
  const row = (v: string, label: string) => (
    <button key={v || '*'} onClick={() => pick(v)} className={cn('no-drag flex h-8 w-full shrink-0 items-center justify-between border-b border-[#0f1012] px-2.5 text-start text-[13px]', value === v ? 'bg-neo-accent/15 text-neo-accent shadow-[inset_0_0_0_2px_rgba(52,240,176,0.5)]' : 'text-slate-200 hover:bg-white/[0.06]')}>
      <span className="vid truncate">{label}</span>
      {value === v && <PixelIcon name="check" className="h-3 w-3" />}
    </button>
  );
  return (
    <div ref={ref} className="relative">
      <button onClick={() => setOpen((o) => !o)} className="no-drag flex h-9 w-full items-center gap-2 border-2 border-[#404246] bg-[#151618] px-2.5 text-start shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] hover:border-[#3a4360]">
        <span className="vid min-w-0 flex-1 truncate text-[13px] text-slate-100">{value || allLabel}</span>
        <PixelIcon name="chevron" className={cn('h-3 w-3 shrink-0 text-slate-400 transition', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="pop absolute inset-x-0 top-[calc(100%+4px)] z-40 border-2 border-[#0f1012] bg-[#242528] shadow-[6px_6px_0_rgba(0,0,0,0.5)]">
          <div className="flex h-9 items-center gap-2 border-b-2 border-[#0f1012] bg-[#151618] px-2.5">
            <PixelIcon name="search" className="h-3 w-3 shrink-0 text-slate-500" />
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  if (showAll && !needle) pick('');
                  else if (list[0]) pick(list[0].version);
                }
              }}
              placeholder={t('cat.search')}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-slate-100 outline-none placeholder:text-slate-500"
            />
            {q && (
              <button title={t('cat.clear')} onClick={() => { setQ(''); input.current?.focus(); }} className="no-drag flex h-5 w-5 items-center justify-center text-slate-400 hover:text-white">
                <PixelIcon name="x" className="h-2.5 w-2.5" />
              </button>
            )}
          </div>
          <div className="flex max-h-64 flex-col overflow-y-auto">
            {showAll && row('', allLabel)}
            {list.map((v) => row(v.version, v.version))}
            {!showAll && list.length === 0 && <div className="py-6 text-center text-[13px] text-slate-500">{t('cat.emptyList')}</div>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Пагинация: ‹ 1 2 3 … 808 › */
function Pager({ page, pages, onPage, disabled }: { page: number; pages: number; onPage: (p: number) => void; disabled?: boolean }) {
  const { t } = useI18n();
  if (pages <= 1) return null;
  const items: (number | 'gap')[] = [];
  if (pages <= 7) for (let i = 0; i < pages; i++) items.push(i);
  else {
    items.push(0);
    const from = Math.max(1, Math.min(page - 1, pages - 4));
    const to = Math.min(pages - 2, Math.max(page + 1, 3));
    if (from > 1) items.push('gap');
    for (let i = from; i <= to; i++) items.push(i);
    if (to < pages - 2) items.push('gap');
    items.push(pages - 1);
  }
  const box = 'no-drag flex h-7 min-w-7 items-center justify-center border-2 border-[#0f1012] px-1.5 font-pixel text-[12px] disabled:opacity-40';
  return (
    <div className="flex items-center gap-1" dir="ltr">
      <button title={t('cat.prev')} disabled={disabled || page === 0} onClick={() => onPage(page - 1)} className={cn(box, 'bg-[#2f3033] text-slate-300 hover:text-white')}>
        <PixelIcon name="chevronR" className="h-2.5 w-2.5 rotate-180" />
      </button>
      {items.map((it, i) =>
        it === 'gap' ? (
          <span key={`g${i}`} className={cn(box, 'bg-[#2f3033] text-slate-500')}>…</span>
        ) : (
          <button key={it} disabled={disabled && it !== page} onClick={() => it !== page && onPage(it)} className={cn(box, it === page ? 'bg-neo-accent text-[#04130e] shadow-[0_0_8px_rgba(52,240,176,0.4)]' : 'bg-[#2f3033] text-slate-300 hover:bg-[#3c3e42] hover:text-white')}>
            {it + 1}
          </button>
        )
      )}
      <button title={t('cat.next')} disabled={disabled || page >= pages - 1} onClick={() => onPage(page + 1)} className={cn(box, 'bg-[#2f3033] text-slate-300 hover:text-white')}>
        <PixelIcon name="chevronR" className="h-2.5 w-2.5" />
      </button>
    </div>
  );
}

/** Значок Modrinth (пиксельный) */
function ModrinthMark() {
  return (
    <svg viewBox="0 0 10 10" width={16} height={16} shapeRendering="crispEdges" aria-hidden className="shrink-0">
      <rect x="3" y="0" width="4" height="1" fill="#1bd96a" />
      <rect x="1" y="1" width="2" height="1" fill="#1bd96a" />
      <rect x="7" y="1" width="2" height="1" fill="#1bd96a" />
      <rect x="0" y="3" width="1" height="4" fill="#1bd96a" />
      <rect x="1" y="2" width="1" height="1" fill="#1bd96a" />
      <rect x="8" y="2" width="1" height="1" fill="#1bd96a" />
      <rect x="9" y="3" width="1" height="4" fill="#1bd96a" />
      <rect x="1" y="7" width="1" height="1" fill="#1bd96a" />
      <rect x="8" y="7" width="1" height="1" fill="#1bd96a" />
      <rect x="1" y="8" width="2" height="1" fill="#1bd96a" />
      <rect x="7" y="8" width="2" height="1" fill="#1bd96a" />
      <rect x="3" y="9" width="4" height="1" fill="#1bd96a" />
      <rect x="3" y="3" width="4" height="1" fill="#1bd96a" />
      <rect x="3" y="4" width="1" height="2" fill="#1bd96a" />
      <rect x="6" y="4" width="1" height="3" fill="#1bd96a" />
      <rect x="4" y="6" width="2" height="1" fill="#1bd96a" />
    </svg>
  );
}
