/*
 * «Новости Minecraft» на главной: обновления игры (патчноуты релизов и снапшотов) и новости Java Edition.
 * Источник — launchercontent.mojang.com (как в официальном лаунчере), загружает главный процесс.
 */
import { useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useNav } from '../lib/nav';
import { useI18n } from '../lib/i18n';
import { NEWS_IMAGE_HOSTS, renderHtml } from '../lib/markdown';
import type { NewsItem, PatchNote } from '../lib/types';
import { Badge, Button, Modal, Plate, PxTabs, Strip } from './ui';
import { PixelIcon } from './pixel';
import { cn } from '../utils/cn';

type Tab = 'patch' | 'news';
const PAGE = 6;
const FRESH_DAYS = 4;

interface Data {
  patch: PatchNote[];
  news: NewsItem[];
  offline?: boolean;
}
// между переходами по разделам не грузим заново
let cache: Data | null = null;

export function NewsPanel() {
  const { t, tr } = useI18n();
  const [tab, setTab] = useState<Tab>('patch');
  const [data, setData] = useState<Data | null>(cache);
  const [loading, setLoading] = useState(!cache);
  const [error, setError] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [open, setOpen] = useState<PatchNote | null>(null);

  const load = async (force = false) => {
    setLoading(true);
    setError('');
    try {
      const d = await api.news.list(force);
      cache = d;
      setData(d);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!cache) void load(false);
  }, []);

  useEffect(() => setShown(PAGE), [tab]);

  const list = tab === 'patch' ? data?.patch || [] : data?.news || [];

  return (
    <div className="panel">
      <Strip
        icon="bell"
        right={
          <Button size="sm" variant="ghost" onClick={() => void load(true)} disabled={loading}>
            <PixelIcon name="refresh" className={cn('h-3 w-3', loading && 'animate-spin')} /> {t('common.refresh')}
          </Button>
        }
      >
        {t('news.title')}
      </Strip>
      <div className="p-4">
        <PxTabs<Tab>
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'patch', label: t('news.updates') },
            { id: 'news', label: t('news.news') },
          ]}
        />
        {data?.offline && <p className="mt-3 text-[11px] text-amber-300">{t('news.offline')}</p>}
        {error && !data && (
          <div className="mt-3">
            <Plate tone="error" action={<Button size="sm" onClick={() => void load(true)}>{t('common.retry')}</Button>}>
              {t('news.error')}: {tr(error)}
            </Plate>
          </div>
        )}
        {loading && !data && (
          <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-3">
            {Array.from({ length: 3 }, (_, i) => (
              <div key={i} className="h-[210px] animate-pulse bg-white/[0.04]" />
            ))}
          </div>
        )}
        {data && list.length === 0 && <p className="py-6 text-center text-[12px] text-slate-500">{t('news.empty')}</p>}
        {list.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-3 xl:grid-cols-3">
            {tab === 'patch'
              ? (list as PatchNote[]).slice(0, shown).map((n) => <PatchCard key={n.id} n={n} onOpen={() => setOpen(n)} />)
              : (list as NewsItem[]).slice(0, shown).map((n) => <NewsCard key={n.id} n={n} />)}
          </div>
        )}
        {list.length > shown && (
          <div className="mt-3 flex justify-center">
            <Button size="sm" onClick={() => setShown((s) => s + PAGE)}>
              {t('news.more')}
            </Button>
          </div>
        )}
      </div>
      <PatchModal n={open} onClose={() => setOpen(null)} />
    </div>
  );
}

const fresh = (d: string) => Date.now() - Date.parse(d) < FRESH_DAYS * 86400000;

function Card({ image, onClick, children, badge }: { image: string; onClick: () => void; children: React.ReactNode; badge?: React.ReactNode }) {
  const [bad, setBad] = useState(false);
  return (
    <button onClick={onClick} className="panel no-drag group flex flex-col overflow-hidden text-start transition hover:-translate-y-0.5 hover:border-neo-accent/60 hover:shadow-[0_0_14px_rgba(52,240,176,0.14)]">
      <div className="relative h-[120px] w-full overflow-hidden border-b-2 border-[#0f1012] bg-[#151618]">
        {image && !bad ? (
          <img src={image} alt="" loading="lazy" draggable={false} onError={() => setBad(true)} className="h-full w-full object-cover opacity-85 transition duration-300 group-hover:scale-[1.04] group-hover:opacity-100" />
        ) : (
          <div className="flex h-full items-center justify-center">
            <PixelIcon name="cube" className="h-8 w-8 text-slate-600" />
          </div>
        )}
        {badge && <span className="absolute start-2 top-2 flex gap-1">{badge}</span>}
      </div>
      <div className="flex min-h-0 flex-1 flex-col p-3">{children}</div>
    </button>
  );
}

function PatchCard({ n, onOpen }: { n: PatchNote; onOpen: () => void }) {
  const { t, lang } = useI18n();
  return (
    <Card
      image={n.image}
      onClick={onOpen}
      badge={
        <>
          <Badge tone={n.type === 'release' ? 'green' : 'amber'}>{t(n.type === 'release' ? 'news.release' : 'news.snapshot')}</Badge>
          {fresh(n.date) && <Badge tone="violet">{t('news.new')}</Badge>}
        </>
      }
    >
      <span className="vid truncate text-[13px] font-semibold text-white group-hover:text-neo-accent">{n.version}</span>
      <span className="mt-0.5 text-[10.5px] text-slate-500">{n.date ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(n.date)) : ''}</span>
      <span className="mt-1.5 line-clamp-3 text-[11.5px] leading-snug text-slate-400" dir="ltr">
        {n.text}
      </span>
    </Card>
  );
}

function NewsCard({ n }: { n: NewsItem }) {
  const { lang } = useI18n();
  return (
    <Card image={n.image} onClick={() => n.link && void api.shell.openExternal(n.link)} badge={fresh(n.date) ? <NewBadge /> : undefined}>
      <span className="line-clamp-2 text-[13px] font-semibold leading-snug text-white group-hover:text-neo-accent" dir="ltr">
        {n.title}
      </span>
      <span className="mt-0.5 text-[10.5px] text-slate-500">{n.date ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(n.date)) : ''}</span>
      <span className="mt-1.5 line-clamp-2 text-[11.5px] leading-snug text-slate-400" dir="ltr">
        {n.text}
      </span>
      {n.link && (
        <span className="mt-auto inline-flex items-center gap-1 pt-2 text-[10.5px] text-cyan-300/80">
          <PixelIcon name="link" className="h-2.5 w-2.5" /> minecraft.net
        </span>
      )}
    </Card>
  );
}

function NewBadge() {
  const { t } = useI18n();
  return <Badge tone="violet">{t('news.new')}</Badge>;
}

/* ---------- окно патчноута: полный текст и установка этой версии ---------- */
function PatchModal({ n, onClose }: { n: PatchNote | null; onClose: () => void }) {
  const app = useApp();
  const { go } = useNav();
  const { t, tr, lang } = useI18n();
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!n) return;
    let alive = true;
    setBody('');
    setError('');
    setLoading(true);
    api.news
      .patchNotes(n.content)
      .then((r) => alive && setBody(r.body))
      .catch((e: Error) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [n]);

  const html = useMemo(() => (body ? renderHtml(body, NEWS_IMAGE_HOSTS) : ''), [body]);
  if (!n) return null;
  const inCatalog = !!app.catalog?.vanilla.versions.some((v) => v.id === n.version);
  const installed = app.installed.some((v) => v.id === n.version);
  const key = `vanilla:${n.version}`;
  const prog = app.installs[key];
  const busy = !!prog && prog.state !== 'done' && prog.state !== 'error';

  return (
    <Modal open={!!n} onClose={onClose} title={n.title} wide>
      <div className="flex gap-4">
        {n.image && <img src={n.image} alt="" className="h-28 w-28 shrink-0 border-2 border-[#0f1012] object-cover" draggable={false} />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={n.type === 'release' ? 'green' : 'amber'}>{t(n.type === 'release' ? 'news.release' : 'news.snapshot')}</Badge>
            <span className="text-[12px] text-slate-400">{n.date ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(n.date)) : ''}</span>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {installed ? (
              <Button
                variant="primary"
                onClick={() => {
                  onClose();
                  go({ page: 'instance', id: n.version });
                }}
              >
                <PixelIcon name="box" className="h-3 w-3" /> {t('news.openInstall')}
              </Button>
            ) : inCatalog ? (
              <Button variant="primary" loading={busy} disabled={busy} onClick={() => app.installVersion({ key, kind: 'vanilla', mc: n.version })}>
                {!busy && <PixelIcon name="download" className="h-3 w-3" />} {busy ? tr(prog.text) || t('news.installing') : t('news.install', { v: n.version })}
              </Button>
            ) : null}
          </div>
        </div>
      </div>
      <div className="mt-4 max-h-[52vh] overflow-y-auto border-t-2 border-[#0f1012] pe-1 pt-3">
        {loading && (
          <div className="flex items-center gap-2 py-6 text-[13px] text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> {t('common.loading')}
          </div>
        )}
        {error && <Plate tone="error">{tr(error)}</Plate>}
        {html && (
          <div
            className="md selectable text-[13px]"
            dir="ltr"
            onClick={(e) => {
              const a = (e.target as HTMLElement).closest('a');
              if (!a) return;
              e.preventDefault();
              const href = a.getAttribute('href') || '';
              if (/^https:\/\//i.test(href)) void api.shell.openExternal(href);
            }}
            dangerouslySetInnerHTML={{ __html: html }}
          />
        )}
      </div>
    </Modal>
  );
}
