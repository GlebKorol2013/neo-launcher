import { useApp } from '../lib/store';
import { useI18n } from '../lib/i18n';
import { useNav } from '../lib/nav';
import { cn } from '../utils/cn';
import { PixelIcon } from './pixel';

/**
 * Пиксельная кнопка «ИГРАТЬ» — одна и та же логика на главной, в списке установок и в карточке установки.
 * versionId — запуск конкретной установки; без него — выбранной.
 */
export function PlayButton({ versionId, size = 'md', className }: { versionId?: string; size?: 'md' | 'xl'; className?: string }) {
  const app = useApp();
  const { go } = useNav();
  const { t } = useI18n();
  const { game, installed, accounts } = app;
  const target = versionId || app.version?.id;
  const busy = game.state === 'preparing';
  const running = game.state === 'running';
  const mine = !versionId || game.versionId === versionId;
  const xl = size === 'xl';
  const base = cn('pxb no-drag relative inline-flex items-center justify-center gap-2.5 overflow-hidden font-semibold uppercase select-none disabled:pointer-events-none', xl ? 'pxb-play h-14 min-w-[220px] px-8 text-[30px] tracking-[0.06em]' : 'h-10 min-w-[132px] px-5 text-[20px] tracking-[0.04em]', className);

  if (running && mine) {
    return (
      <button className={cn(base, 'pxb-danger')} onClick={() => app.killGame()}>
        <PixelIcon name="stop" className={xl ? 'h-4 w-4' : 'h-3 w-3'} /> {t('play.stopShort')}
      </button>
    );
  }
  if (busy && mine) {
    const pct = game.percent ?? 0;
    return (
      <button className={cn(base, 'pxb-soft')} disabled>
        <span className="absolute inset-y-0 start-0 bg-neo-accent/25 transition-[width]" style={{ width: `${pct}%` }} />
        <span className="relative">{pct}%</span>
      </button>
    );
  }
  const noVersions = !installed.length;
  const noAcc = !accounts.length;
  return (
    <button
      className={cn(base, 'pxb-primary')}
      disabled={(busy || running) && !mine ? true : !target && !noVersions}
      onClick={() => (noVersions ? go('install') : noAcc ? go('accounts') : app.launch(target))}
    >
      {!noVersions && !noAcc && <PixelIcon name="play" className={xl ? 'h-4 w-4' : 'h-3 w-3'} />}
      <span className="truncate">{noVersions ? t('play.installVersion') : noAcc ? t('side.createProfile') : t('nav.play')}</span>
    </button>
  );
}
