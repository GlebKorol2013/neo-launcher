import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '../utils/cn';
import { useI18n } from '../lib/i18n';
import { PixelIcon } from './pixel';

export interface Option<T extends string> {
  value: T;
  label: ReactNode;
  sub?: ReactNode;
  left?: ReactNode;
  right?: ReactNode;
  disabled?: boolean;
}

interface Props<T extends string> {
  value: T | '';
  onChange: (v: T) => void;
  options: Option<T>[];
  placeholder?: string;
  className?: string;
  disabled?: boolean;
  up?: boolean;
  /** компактная высота (h-9) для панелей фильтров */
  compact?: boolean;
}

export function Dropdown<T extends string>({ value, onChange, options, placeholder, className, disabled, up, compact }: Props<T>) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [menuPos, setMenuPos] = useState<{ left: number; top: number; width: number; maxHeight: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node) && !(e.target as Element)?.closest?.('[data-neo-dropdown-menu]')) setOpen(false);
    };
    const reposition = () => {
      const el = ref.current?.querySelector('button');
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const roomBelow = window.innerHeight - rect.bottom - 12;
      const roomAbove = rect.top - 12;
      const maxHeight = Math.max(100, Math.min(288, up ? roomAbove : (roomBelow >= 180 || roomBelow >= roomAbove ? roomBelow : roomAbove)));
      const top = up || (roomBelow < 180 && roomAbove > roomBelow) ? Math.max(8, rect.top - maxHeight - 6) : rect.bottom + 6;
      setMenuPos({ left: rect.left, top, width: rect.width, maxHeight });
    };
    reposition();
    window.addEventListener('mousedown', h);
    window.addEventListener('resize', reposition);
    window.addEventListener('scroll', reposition, true);
    return () => { window.removeEventListener('mousedown', h); window.removeEventListener('resize', reposition); window.removeEventListener('scroll', reposition, true); };
  }, [open, up]);

  const cur = options.find((o) => o.value === value);
  return (
    <div ref={ref} className={cn('no-drag relative', open && 'z-50', className)}>
      <button
        type="button"
        disabled={disabled}
        onClick={(e) => {
          if (!open) {
            const rect = e.currentTarget.getBoundingClientRect();
            const roomBelow = window.innerHeight - rect.bottom - 12;
            const roomAbove = rect.top - 12;
            const maxHeight = Math.max(100, Math.min(288, up ? roomAbove : (roomBelow >= 180 || roomBelow >= roomAbove ? roomBelow : roomAbove)));
            const top = up || (roomBelow < 180 && roomAbove > roomBelow) ? Math.max(8, rect.top - maxHeight - 6) : rect.bottom + 6;
            setMenuPos({ left: rect.left, top, width: rect.width, maxHeight });
          }
          setOpen((o) => !o);
        }}
        className={cn('flex w-full items-center gap-3 border-2 border-[#404246] bg-[#151618] px-3 text-start shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] transition hover:border-[#3a4360] disabled:opacity-50', compact ? 'h-9 px-2.5' : 'h-11')}
      >
        {cur?.left}
        <span className="min-w-0 flex-1">
          {cur ? (
            <>
              <span className="block truncate text-sm text-slate-100">{cur.label}</span>
              {cur.sub && <span className="block truncate text-[11px] text-slate-500">{cur.sub}</span>}
            </>
          ) : (
            <span className="text-sm text-slate-500">{placeholder ?? t('dd.choose')}</span>
          )}
        </span>
        <PixelIcon name="chevron" className={cn('h-3 w-3 shrink-0 text-slate-400 transition', open && 'rotate-180')} />
      </button>
      {open && menuPos && createPortal(
        <div data-neo-dropdown-menu style={{ position: 'fixed', left: menuPos.left, top: menuPos.top, width: menuPos.width, maxHeight: menuPos.maxHeight, zIndex: 10000 }} className="pop overflow-y-auto border-2 border-[#0f1012] bg-[#242528] p-1 shadow-[6px_6px_0_rgba(0,0,0,0.5)]">
          {options.length === 0 && <div className="px-3 py-3 text-xs text-slate-500">{t('dd.empty')}</div>}
          {options.map((o) => (
            <button key={o.value} type="button" disabled={o.disabled} onClick={() => { onChange(o.value); setOpen(false); }} className={cn('flex w-full items-center gap-3 px-2.5 py-2 text-start transition hover:bg-white/[0.07] disabled:pointer-events-none disabled:opacity-40', o.value === value && 'bg-neo-accent/10 shadow-[inset_3px_0_0_#34f0b0]')}>
              {o.left}
              <span className="min-w-0 flex-1"><span className="block truncate text-sm text-slate-100">{o.label}</span>{o.sub && <span className="block truncate text-[11px] text-slate-500">{o.sub}</span>}</span>
              {o.right}{o.value === value && <PixelIcon name="check" className="h-3 w-3 text-neo-accent" />}
            </button>
          ))}
        </div>, document.body
      )}
    </div>
  );
}
