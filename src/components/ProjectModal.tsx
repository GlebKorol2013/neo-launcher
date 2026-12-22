import { useEffect, useMemo, useState, type MouseEvent, type ReactNode } from 'react';
import { api } from '../lib/api';
import { MOD_IMAGE_HOSTS, renderHtml, renderMd } from '../lib/markdown';
import { useI18n } from '../lib/i18n';
import type { ContentType, InstalledVersion, ModHit, ModProject } from '../lib/types';
import { cn } from '../utils/cn';
import { Dropdown } from './Dropdown';
import { BlockIcon, PixelIcon, ProjIcon, Sprite, type SpriteName } from './pixel';
import { Badge, Button, LoaderBadge, Plate, PxTabs } from './ui';

const TYPE_TONE = { release: 'green', beta: 'amber', alpha: 'rose' } as const;
export const TYPE_SPRITE: Record<ContentType, SpriteName> = { modpack: 'diamond_ore', mod: 'pick', resourcepack: 'planet', shader: 'sand' };
const TITLE_KEY = { mod: 'proj.installMod', shader: 'proj.installShader', resourcepack: 'cat.installRp', modpack: 'cat.installPack' } as const;

/** Установка-кандидат для каталога: ok = подходит по версии игры и загрузчику */
export interface Target {
  v: InstalledVersion;
  ok: boolean;
}

/**
 * Окно мода / шейдера в стиле JustLauncher: слева карточка, выбор версии файла и установка,
 * справа описание с Modrinth и галерея.
 */
export function ProjectModal({
  kind,
  hit,
  version,
  targets,
  busy,
  progress,
  onInstall,
  onClose,
  onCreateInstall,
  preferMc,
}: {
  kind: ContentType;
  hit: ModHit | null;
  /** фиксированная установка (вкладки установки) */
  version?: InstalledVersion;
  /** выбор установки (каталог); для сборок не нужен */
  targets?: Target[];
  busy: boolean;
  progress?: ReactNode;
  onInstall: (fileVersionId: string | undefined, targetId: string | undefined) => void;
  onClose: () => void;
  onCreateInstall?: () => void;
  /** предпочитаемая версия игры (фильтр каталога) — для выбора версии сборки и установки */
  preferMc?: string;
}) {
  const { t, tr, lang } = useI18n();
  const [p, setP] = useState<ModProject | null>(null);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [fileVer, setFileVer] = useState('');
  const [tab, setTab] = useState<'desc' | 'gallery'>('desc');
  const [shot, setShot] = useState<string | null>(null);
  const [targetId, setTargetId] = useState('');
  const pack = kind === 'modpack';
  const target = version || targets?.find((x) => x.v.id === targetId && x.ok)?.v;
  const noTarget = !pack && !target;

  // при открытии — первая подходящая установка
  useEffect(() => {
    if (!hit || version || !targets) return;
    setTargetId((cur) => (targets.some((x) => x.ok && x.v.id === cur) ? cur : (targets.find((x) => x.ok && x.v.mc === preferMc) || targets.find((x) => x.ok))?.v.id || ''));
  }, [hit, version, targets, preferMc]);

  useEffect(() => {
    if (!hit) return;
    let alive = true;
    setP(null);
    setError('');
    setTab('desc');
    setShot(null);
    api.content
      .project({ source: hit.source, type: kind, projectId: hit.id, versionId: pack ? undefined : target?.id })
      .then((r) => {
        if (!alive) return;
        if (!pack && !target) r = { ...r, versions: [] };
        setP(r);
        const fit = preferMc ? r.versions.filter((v) => (v.gameVersions || []).includes(preferMc)) : [];
        const pool = fit.length ? fit : r.versions;
        setFileVer((pool.find((v) => v.type === 'release') || pool[0])?.id || '');
      })
      .catch((e: Error) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [hit, kind, pack, target?.id, tick]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!hit) return;
    const h = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (shot) setShot(null);
      else onClose();
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [hit, shot, onClose]);

  const cf = (p?.source || hit?.source) === 'curseforge';
  const html = useMemo(() => (p?.body ? (p.source === 'curseforge' ? renderHtml(p.body, MOD_IMAGE_HOSTS) : renderMd(p.body, false, MOD_IMAGE_HOSTS)) : ''), [p?.body, p?.source]);
  const fmt = (n: number) => Intl.NumberFormat(lang, { notation: 'compact' }).format(n);
  const date = (s: string) => (s ? new Date(s).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const site = hit ? p?.url || hit.url || `https://modrinth.com/${kind}/${p?.slug || hit.slug}` : '';
  // CurseForge: автор запретил скачивание через лаунчеры — файл открывается на сайте
  const blockedFile = cf && p ? p.versions.find((v) => v.id === fileVer)?.blocked : false;
  const filePage = `${site.replace(/\/+$/, '')}/files/${fileVer}`;

  // ссылки из описания открываются в браузере, а не в окне лаунчера
  const onBodyClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) api.shell.openExternal(href);
  };

  if (!hit) return null;
  const icon = p?.icon || hit.icon;

  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={busy ? undefined : onClose}>
      <div className="pop panel no-drag flex h-[min(680px,88vh)] w-full max-w-[1080px] flex-col overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
        {/* заголовок */}
        <div className="strip flex h-11 shrink-0 items-center justify-between px-4">
          <h2 className="flex items-center gap-2 truncate text-[15px] text-white">
            {t(TITLE_KEY[kind])}
            <span className="h-2 w-2 bg-neo-accent shadow-[0_0_6px_#34f0b0]" />
          </h2>
          <button onClick={onClose} disabled={busy} className="no-drag flex h-7 w-7 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500 disabled:opacity-50">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>

        <div className="grid min-h-0 flex-1 grid-cols-[360px_minmax(0,1fr)]">
          {/* слева: карточка и установка */}
          <div className="flex min-h-0 flex-col border-e-2 border-[#0f1012]">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4">
              <div className="flex items-start gap-3">
                <ProjIcon src={icon} className="h-14 w-14" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1 text-[15px] font-semibold leading-tight text-white">{p?.title || hit.title}</div>
                    <button title={t(cf ? 'cf.openSite' : 'proj.openSite')} onClick={() => api.shell.openExternal(site)} className="no-drag flex h-6 w-6 shrink-0 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
                      <PixelIcon name="link" className="h-3 w-3" />
                    </button>
                  </div>
                  {hit.author && (
                    <div className="mt-1 flex items-center gap-1 text-[11.5px] text-slate-500">
                      <PixelIcon name="user" className="h-2.5 w-2.5" /> {hit.author}
                    </div>
                  )}
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <Badge tone="green">
                      <PixelIcon name="download" className="me-1 inline h-2.5 w-2.5" />
                      {fmt(p?.downloads ?? hit.downloads)}
                    </Badge>
                    {p && !cf && (
                      <Badge tone="rose">
                        <PixelIcon name="heart" className="me-1 inline h-2.5 w-2.5" />
                        {fmt(p.followers)}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              <p className="text-[12.5px] leading-relaxed text-slate-300">{p?.description || hit.description}</p>

              {p && p.categories.length > 0 && (
                <div className="flex flex-wrap gap-1">
                  {p.categories.map((c) => (
                    <span key={c} className="border-2 border-[#0f1012] bg-[#2f3033] px-1.5 py-0.5 text-[11px] text-slate-300">
                      {tagLabel(c, t)}
                    </span>
                  ))}
                </div>
              )}

              {p && (
                <div className="space-y-1 text-[12px]">
                  {p.license && (
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-500">{t('proj.license')}</span>
                      <span className="truncate text-slate-300">{p.license}</span>
                    </div>
                  )}
                  {p.updated && (
                    <div className="flex justify-between gap-3">
                      <span className="text-slate-500">{t('proj.updated')}</span>
                      <span className="text-slate-300">{date(p.updated)}</span>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-3 border-t-2 border-[#0f1012] pt-4">
                <div>
                  <div className="mb-1.5 text-[12px] font-semibold text-slate-200">{t('proj.target')}</div>
                  {version && (
                    <div className="flex h-10 items-center gap-2 border-2 border-[#404246] bg-[#151618] px-2.5">
                      <BlockIcon loader={version.loader} size={20} />
                      <span className="vid min-w-0 flex-1 truncate text-[13px] text-slate-100">{version.id}</span>
                      <LoaderBadge loader={version.loader} />
                    </div>
                  )}
                  {pack && (
                    <div className="flex items-start gap-2.5 border-2 border-[#404246] bg-[#151618] px-2.5 py-2 text-[12px] leading-relaxed text-slate-300">
                      <Sprite name="chest" size={20} className="mt-0.5" />
                      {t('cat.packNew')}
                    </div>
                  )}
                  {!version && !pack && targets && targets.some((x) => x.ok) && (
                    <Dropdown
                      value={targetId}
                      onChange={setTargetId}
                      disabled={busy}
                      options={targets.map((x) => ({
                        value: x.v.id,
                        disabled: !x.ok,
                        left: <BlockIcon loader={x.v.loader} size={20} />,
                        label: <span className="vid">{x.v.id}</span>,
                        sub: x.ok ? `Minecraft ${x.v.mc}` : `${t('cat.notFit')} · Minecraft ${x.v.mc}`,
                        right: <LoaderBadge loader={x.v.loader} />,
                      }))}
                    />
                  )}
                  {noTarget && targets && (
                    <div className="space-y-2">
                      <Plate tone="warn">{t('cat.noTarget')}</Plate>
                      {onCreateInstall && (
                        <Button size="sm" onClick={onCreateInstall}>
                          <PixelIcon name="plus" className="h-3 w-3" /> {t('cat.createInstall')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <div>
                  <div className="mb-1.5 text-[12px] font-semibold text-slate-200">{t('proj.fileVersion')}</div>
                  {!p && !error && <div className="h-10 animate-pulse bg-white/[0.05]" />}
                  {p && p.versions.length > 0 && (
                    <Dropdown
                      value={fileVer}
                      onChange={setFileVer}
                      disabled={busy}
                      options={p.versions.map((v) => ({
                        value: v.id,
                        label: <span className="vid">{v.number || v.name}</span>,
                        sub: (pack ? `${(v.gameVersions || []).slice(-3).reverse().join(', ')} · ${v.loaders.filter((l) => l !== 'minecraft').join(', ')} · ${date(v.date)}` : `${date(v.date)} · ${fmt(v.downloads)}`) + (v.blocked ? ` · ${t('cf.siteOnly')}` : ''),
                        right: <Badge tone={TYPE_TONE[v.type] || 'slate'}>{t(`ver.type.${v.type}` as 'ver.type.release')}</Badge>,
                      }))}
                    />
                  )}
                  {p && p.versions.length === 0 && target && <div className="border-2 border-orange-500/50 bg-orange-950/40 px-3 py-2 text-[12px] text-orange-100">{t('proj.noFiles', { mc: target.mc })}</div>}
                  {p && p.versions.length === 0 && noTarget && <div className="h-10 border-2 border-dashed border-[#404246]" />}
                </div>
                {blockedFile && <Plate tone="warn">{t('cf.blockedHint')}</Plate>}
                {progress}
              </div>
            </div>

            <div className="flex shrink-0 gap-2 border-t-2 border-[#0f1012] p-4">
              {blockedFile ? (
                <Button variant="primary" className="flex-1" onClick={() => api.shell.openExternal(filePage)}>
                  <PixelIcon name="link" className="h-3.5 w-3.5" /> {t('cf.openSite')}
                </Button>
              ) : (
                <Button variant="primary" className="flex-1" loading={busy} disabled={busy || !p || !p.versions.length} onClick={() => onInstall(fileVer || undefined, target?.id)}>
                  {!busy && <PixelIcon name="download" className="h-3.5 w-3.5" />} {t('common.install')}
                </Button>
              )}
              <Button onClick={onClose} disabled={busy}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>

          {/* справа: описание и галерея */}
          <div className="flex min-h-0 flex-col">
            <div className="shrink-0 border-b-2 border-[#0f1012] p-2">
              <PxTabs<'desc' | 'gallery'>
                value={tab}
                onChange={setTab}
                tabs={[
                  { id: 'desc', label: t('proj.description') },
                  { id: 'gallery', label: t('proj.gallery'), count: p?.gallery.length, disabled: !p?.gallery.length },
                ]}
              />
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-5">
              {error && (
                <Plate tone="error" action={<Button size="sm" onClick={() => setTick((n) => n + 1)}>{t('common.retry')}</Button>}>
                  {tr(error)}
                </Plate>
              )}
              {!p && !error && (
                <div className="space-y-3">
                  {Array.from({ length: 7 }).map((_, i) => (
                    <div key={i} className={cn('h-3 animate-pulse bg-white/[0.05]', i % 3 === 2 ? 'w-2/3' : 'w-full')} />
                  ))}
                </div>
              )}
              {p && tab === 'desc' && (html ? <div className="md selectable" dir="auto" onClick={onBodyClick} dangerouslySetInnerHTML={{ __html: html }} /> : <div className="py-10 text-center text-sm text-slate-500">{t('proj.noDescription')}</div>)}
              {p && tab === 'gallery' && (
                <div className="grid grid-cols-2 gap-3">
                  {p.gallery.map((g) => (
                    <button key={g.url} onClick={() => setShot(g.url)} className="no-drag group relative aspect-video overflow-hidden border-2 border-[#0f1012] bg-[#151618]">
                      <img src={g.url} alt={g.title} loading="lazy" className="h-full w-full object-cover transition group-hover:scale-[1.03]" draggable={false} />
                      {g.title && <span className="absolute inset-x-0 bottom-0 truncate bg-black/60 px-2 py-1 text-start text-[11px] text-slate-200">{g.title}</span>}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {shot && (
        <div className="fade fixed inset-0 z-[60] flex items-center justify-center bg-black/85 p-10" onMouseDown={(e) => { e.stopPropagation(); setShot(null); }}>
          <img src={shot} alt="" className="max-h-full max-w-full border-2 border-[#0f1012] shadow-[8px_8px_0_rgba(0,0,0,0.5)]" />
        </div>
      )}
    </div>
  );
}

/** Подпись тега Modrinth: перевод, если он есть, иначе слаг с заглавной буквы */
export function tagLabel(slug: string, t: (k: never) => string): string {
  // категории CurseForge приходят как «cf:слаг|Название»
  if (slug.startsWith('cf:')) {
    const [s, name] = slug.slice(3).split('|');
    const own = CF_TAG[s];
    if (own) return tagLabel(own, t);
    return name || s;
  }
  const key = `tag.${slug}`;
  const v = (t as unknown as (k: string) => string)(key);
  return v && v !== key ? v : slug.charAt(0).toUpperCase() + slug.slice(1).replace(/-/g, ' ');
}

/** Категории CurseForge, у которых есть близкий перевод среди тегов Modrinth */
const CF_TAG: Record<string, string> = {
  'world-gen': 'worldgen',
  technology: 'technology',
  tech: 'technology',
  magic: 'magic',
  storage: 'storage',
  'adventure-rpg': 'adventure',
  'adventure-and-rpg': 'adventure',
  'mc-food': 'food',
  'library-api': 'library',
  performance: 'optimization',
  'utility-qol': 'utility',
  'server-utility': 'management',
  'mini-game': 'minigame',
  multiplayer: 'multiplayer',
  quests: 'quests',
  'combat-pvp': 'combat',
  'small-light': 'lightweight',
  realistic: 'realistic',
  fantasy: 'fantasy',
  vanilla: 'vanilla-like',
  'photo-realistic': 'realistic',
  'mod-support': 'modded',
  traditional: 'vanilla-like',
  cosmetic: 'decoration',
  'armor-weapons-tools': 'equipment',
  'map-information': 'utility',
};
