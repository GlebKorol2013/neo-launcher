import { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useI18n } from '../lib/i18n';
import { resolveCreate, type CreateLoader } from '../lib/assistant-actions';
import type { Friend, InstalledVersion } from '../lib/types';
import { Button } from './ui';
import { PixelIcon } from './pixel';
import { cn } from '../utils/cn';

const LOADERS: CreateLoader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const COOP_LOADERS = ['fabric', 'quilt', 'forge', 'neoforge'];
/** мод-туннель e4mc: хост открывает мир для сети, друзьям мод не нужен */
const E4MC = 'e4mc';
const hasE4mc = (files: { file: string; enabled: boolean }[]) => files.some((f) => f.enabled && /e4mc/i.test(f.file));

/** установка для подключения к другу: та же сборка (по названию) → та же версия и загрузчик → новая */
export function pickInstall(list: InstalledVersion[], p: NonNullable<Friend['playing']>): InstalledVersion | null {
  const loader = p.loader || 'vanilla';
  const mine = list.filter((v) => v.mc === p.mc);
  return (
    mine.find((v) => (v.title || v.id) === p.inst && (v.loader === loader || loader === 'vanilla')) ||
    mine.find((v) => v.loader === loader && !v.pack) ||
    mine.find((v) => v.loader === loader) ||
    // на ванильный сервер и в кооператив e4mc пускает и клиент с модами
    (loader === 'vanilla' ? mine.find((v) => v.loader === 'vanilla') || mine.find((v) => !v.pack) || null : null)
  );
}

export function useJoinFriend() {
  const app = useApp();
  const { t } = useI18n();
  const [busy, setBusy] = useState('');
  const run = async (f: Friend) => {
    const p = f.playing;
    if (!p?.join || busy) return;
    if (!app.account) return app.notify(t('toast.needAccount'), 'error');
    setBusy(f.id);
    try {
      let id = pickInstall(app.installed, p)?.id;
      if (!id) {
        const loader = (LOADERS as string[]).includes(p.loader || '') ? (p.loader as CreateLoader) : 'vanilla';
        const req = resolveCreate(app.catalog, loader, p.mc);
        if (typeof req === 'string') throw new Error(t('coop.noVersion', { mc: p.mc }));
        app.notify(t('coop.installing', { mc: p.mc }), 'info');
        id = await api.install.start({ key: `join:${Date.now().toString(36)}`, ...req });
        await app.refreshInstalled();
      }
      await app.launch(id, p.join);
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };
  return { busy, run };
}

/** «Совместная игра»: включить e4mc в установке и пустить друзей в свой мир */
export function CoopPanel() {
  const app = useApp();
  const { t } = useI18n();
  const box = 'border-2 border-[#0f1012] bg-[#242528] shadow-[inset_2px_2px_0_rgba(255,255,255,0.04)]';
  const modded = useMemo(() => app.installed.filter((v) => COOP_LOADERS.includes(v.loader)), [app.installed]);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState('');
  const [ready, setReady] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const id = sel && modded.some((v) => v.id === sel) ? sel : modded.find((v) => v.id === app.version?.id)?.id || modded[0]?.id || '';

  useEffect(() => {
    if (!open || !id) return;
    let alive = true;
    setReady(null);
    api.mods
      .list(id)
      .then((files) => alive && setReady(hasE4mc(files)))
      .catch(() => alive && setReady(false));
    return () => {
      alive = false;
    };
  }, [open, id]);

  const enable = async () => {
    setBusy(true);
    try {
      await api.mods.install({ versionId: id, projectId: E4MC });
      setReady(true);
      app.notify(t('coop.enabled'), 'success');
    } catch (e) {
      app.notify(t('coop.enableFail', { reason: (e as Error).message }), 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={cn(box, 'p-3')} data-coop>
      <button onClick={() => setOpen((o) => !o)} className="no-drag flex w-full items-center gap-2 text-start">
        <PixelIcon name="users" className="h-4 w-4 text-cyan-300" />
        <span className="font-pixel text-[13px] text-slate-200">{t('coop.title')}</span>
        <span className="min-w-0 flex-1 truncate text-[11.5px] text-slate-500">{t('coop.sub')}</span>
        <PixelIcon name={open ? 'chevron' : 'chevronR'} className="h-3 w-3 text-slate-500" />
      </button>
      {open && (
        <div className="mt-3 space-y-3 text-[12.5px] leading-relaxed text-slate-300">
          {modded.length === 0 ? (
            <div className="border-s-2 border-amber-400/60 bg-amber-950/20 px-2.5 py-2 text-amber-100">{t('coop.needLoader')}</div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <select value={id} onChange={(e) => setSel(e.target.value)} className="no-drag h-9 min-w-0 flex-1 border-2 border-[#404246] bg-[#151618] px-2 text-[13px] text-slate-100 outline-none">
                  {modded.map((v) => (
                    <option key={v.id} value={v.id}>
                      {(v.title || v.id) + ` · ${v.mc} ${v.loader}`}
                    </option>
                  ))}
                </select>
                {ready ? (
                  <span className="inline-flex h-9 items-center gap-1.5 px-2 text-neo-accent" data-coop-ready>
                    <PixelIcon name="check" className="h-3 w-3" /> {t('coop.ready')}
                  </span>
                ) : (
                  <Button variant="primary" className="h-9" loading={busy || ready === null} disabled={busy || ready === null} onClick={enable}>
                    {!busy && ready !== null && <PixelIcon name="download" className="h-3 w-3" />} {t('coop.enable')}
                  </Button>
                )}
              </div>
              <ol className="list-decimal space-y-0.5 ps-5 text-slate-400">
                <li>{t('coop.step1')}</li>
                <li>{t('coop.step2')}</li>
                <li>{t('coop.step3')}</li>
              </ol>
              <p className="text-[11px] text-slate-500">{t('coop.note')}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
