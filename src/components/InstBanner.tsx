import { useEffect, useRef, useState } from 'react';
import type { InstalledVersion } from '../lib/types';
import { cn } from '../utils/cn';

/**
 * Баннер установки: свой (картинка или видео) или стандартный.
 * Видео всегда без звука и по кругу; play='hover' — играет только при наведении на группу (маленькие карточки).
 */
export function InstBanner({ v, fallback, className, play = 'always' }: { v?: InstalledVersion | null; fallback: string; className?: string; play?: 'always' | 'hover' }) {
  const b = v?.banner;
  const [broken, setBroken] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => setBroken(false), [b?.url]);

  useEffect(() => {
    const el = ref.current;
    if (!el || play !== 'hover') return;
    const group = el.closest('.group') || el.parentElement;
    if (!group) return;
    const on = () => void el.play().catch(() => {});
    const off = () => el.pause();
    group.addEventListener('mouseenter', on);
    group.addEventListener('mouseleave', off);
    return () => {
      group.removeEventListener('mouseenter', on);
      group.removeEventListener('mouseleave', off);
    };
  }, [play, b?.url]);

  const cls = cn('h-full w-full object-cover', className);
  if (b && !broken && b.kind === 'video')
    return <video ref={ref} key={b.url} src={b.url} className={cls} autoPlay={play === 'always'} muted loop playsInline disableRemotePlayback disablePictureInPicture controls={false} preload={play === 'always' ? 'auto' : 'metadata'} onError={() => setBroken(true)} draggable={false} />;
  if (b && !broken) return <img key={b.url} src={b.url} alt="" className={cls} onError={() => setBroken(true)} draggable={false} />;
  return <img src={fallback} alt="" className={cls} draggable={false} />;
}
