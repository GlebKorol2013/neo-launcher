import { useEffect, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { useNav } from '../lib/nav';
import { Button, Modal, Plate, ProgressBar } from './ui';
import { PixelIcon } from './pixel';
import type { CrashFix, PackCheck } from '../lib/types';
import { useI18n } from '../lib/i18n';

const list = (a: string[], n = 3) => (a.length > n ? `${a.slice(0, n).join(', ')} +${a.length - n}` : a.join(', '));

/** Подпись кнопки исправления */
export function useFixLabel() {
  const { t } = useI18n();
  return (f: CrashFix): string => {
    switch (f.kind) {
      case 'installMods':
        return t('fix.install', { mods: list(f.names) });
      case 'disableMods':
        return f.dup ? t('fix.disableDup', { mods: list(f.names) }) : t('fix.disable', { mods: list(f.names) });
      case 'ram':
        return t('fix.ram', { gb: (f.mb / 1024).toFixed(f.mb % 1024 ? 1 : 0) });
      case 'javaAuto':
        return t('fix.javaAuto');
      case 'relogin':
        return t('fix.relogin');
      case 'openMods':
        return t('fix.openMods');
    }
  };
}

/** Кнопки «исправить в один клик». onFixed — после успешного исправления (например, «Запустить снова») */
export function FixButtons({ versionId, fixes, onFixed, onNavigate }: { versionId: string; fixes: CrashFix[]; onFixed?: () => void; onNavigate?: () => void }) {
  const app = useApp();
  const { go } = useNav();
  const { t } = useI18n();
  const label = useFixLabel();
  const [busy, setBusy] = useState(-1);
  const [done, setDone] = useState<number[]>([]);
  const [pct, setPct] = useState(0);

  useEffect(() => api.game.onFixProgress((p) => p.versionId === versionId && setPct(p.percent)), [versionId]);

  const run = async (f: CrashFix, i: number) => {
    if (f.kind === 'relogin') {
      onNavigate?.();
      go('accounts');
      return;
    }
    if (f.kind === 'openMods') {
      onNavigate?.();
      go({ page: 'instance', id: versionId, tab: 'mods' });
      return;
    }
    setBusy(i);
    setPct(0);
    try {
      const r = await api.game.fix({ versionId, fix: f });
      if (f.kind === 'ram' || f.kind === 'javaAuto') await app.saveSettings({});
      if (r.failed && r.failed.length) app.notify(t('fix.partly', { mods: r.failed.join(', ') }), 'error');
      else app.notify(t('fix.done'), 'success');
      setDone((d) => [...d, i]);
      onFixed?.();
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(-1);
    }
  };

  if (!fixes.length) return null;
  return (
    <div className="space-y-2" data-fixes>
      {fixes.map((f, i) => (
        <div key={i} className="flex items-center gap-2">
          <Button
            size="sm"
            variant={f.kind === 'openMods' || f.kind === 'relogin' ? 'soft' : 'primary'}
            loading={busy === i}
            disabled={(busy >= 0 && busy !== i) || done.includes(i)}
            onClick={() => run(f, i)}
            className="max-w-full"
          >
            {done.includes(i) ? <PixelIcon name="check" className="h-3 w-3" /> : busy !== i && <PixelIcon name={f.kind === 'installMods' ? 'download' : f.kind === 'openMods' ? 'folder' : 'check'} className="h-3 w-3" />}
            <span className="truncate">{label(f)}</span>
          </Button>
          {busy === i && f.kind === 'installMods' && <ProgressBar value={pct * 100} className="w-24" />}
        </div>
      ))}
    </div>
  );
}

/** «Проверить сборку» во вкладке модов: недостающие зависимости, дубли, моды не для этого загрузчика */
export function PackCheckButton({ versionId, onChanged }: { versionId: string; onChanged: () => void }) {
  const app = useApp();
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<PackCheck | null>(null);

  const check = async () => {
    setBusy(true);
    try {
      setRes(await api.mods.check(versionId));
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Button size="sm" className="w-full" loading={busy} onClick={check} data-pack-check>
        {!busy && <PixelIcon name="search" className="h-3 w-3" />} {t('pack.check')}
      </Button>
      <Modal open={!!res} onClose={() => setRes(null)} title={t('pack.title')} wide>
        {res && (
          <div className="space-y-3" data-pack-result>
            {res.issues.length === 0 ? (
              <Plate tone="info">{t('pack.ok', { n: res.mods })}</Plate>
            ) : (
              <>
                <p className="text-[13px] text-slate-300">{t('pack.found', { n: res.issues.length, mods: res.mods })}</p>
                <ul className="space-y-1.5 text-[12.5px] leading-relaxed text-slate-300">
                  {res.issues.map((x, i) => (
                    <li key={i} className="border-s-2 border-amber-400/60 bg-amber-950/20 px-2.5 py-1.5">
                      {x.kind === 'missing' && t('pack.missing', { id: x.id || '', by: list(x.by || []) })}
                      {x.kind === 'duplicate' && t('pack.duplicate', { name: x.name || x.id || '', n: (x.files || []).length })}
                      {x.kind === 'wrongLoader' && t('pack.wrongLoader', { loader: x.loader || '', mods: list(x.names || [], 5) })}
                    </li>
                  ))}
                </ul>
                <FixButtons versionId={versionId} fixes={res.fixes} onFixed={onChanged} />
                <p className="text-[11px] text-slate-500">{t('pack.note')}</p>
              </>
            )}
            <div className="flex justify-end">
              <Button variant="primary" onClick={() => setRes(null)}>{t('common.ok')}</Button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
}
