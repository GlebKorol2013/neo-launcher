import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Check, Loader2 } from 'lucide-react';
import { cn } from '../utils/cn';
import type { Loader } from '../lib/types';
import { useI18n } from '../lib/i18n';
import { PixelIcon, Sprite, type PixelIconName, type SpriteName } from './pixel';

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'ghost' | 'soft' | 'danger' | 'warn' | 'violet';
  size?: 'sm' | 'md' | 'lg' | 'icon';
  loading?: boolean;
};

/** Пиксельная кнопка: светлая фаска сверху-слева, тёмная снизу-справа */
export function Button({ variant = 'soft', size = 'md', loading, className, children, disabled, ...rest }: BtnProps) {
  const sizes = { sm: 'h-8 px-3 text-[15px] gap-1.5', md: 'h-10 px-4 text-[15px] gap-2', lg: 'h-14 px-8 text-[20px] gap-2.5', icon: 'h-8 w-8 p-0' };
  return (
    <button
      {...rest}
      disabled={disabled || loading}
      className={cn(
        'pxb no-drag inline-flex shrink-0 items-center justify-center whitespace-nowrap font-semibold select-none disabled:pointer-events-none disabled:opacity-45',
        `pxb-${variant}`,
        sizes[size],
        className
      )}
    >
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

/** Квадратная кнопка-иконка без рамки (тулбары) */
export function IconBtn({ icon, title, onClick, active, className, disabled, badge }: { icon: PixelIconName; title: string; onClick?: () => void; active?: boolean; className?: string; disabled?: boolean; badge?: ReactNode }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={onClick}
      className={cn('no-drag relative flex h-7 w-7 items-center justify-center text-slate-400 transition hover:bg-white/[0.08] hover:text-white disabled:opacity-40', active && 'bg-white/[0.08] text-neo-accent', className)}
    >
      <PixelIcon name={icon} className="h-3.5 w-3.5" />
      {badge}
    </button>
  );
}

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('panel', className)}>{children}</div>;
}

/** Мелкий заголовок секции пиксельным шрифтом */
export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-3 flex items-center justify-between gap-2">
      <h3 className="font-pixel text-[15px] uppercase text-slate-400">{children}</h3>
      {right}
    </div>
  );
}

/** Полоса-заголовок, как в настройках JustLauncher */
export function Strip({ children, icon, sprite, right, className }: { children: ReactNode; icon?: PixelIconName; sprite?: SpriteName; right?: ReactNode; className?: string }) {
  return (
    <div className={cn('strip flex h-10 items-center gap-2.5 px-4 text-[15px] text-slate-100', className)}>
      {sprite && <Sprite name={sprite} size={18} />}
      {icon && <PixelIcon name={icon} className="h-3.5 w-3.5 text-neo-accent" />}
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {right}
    </div>
  );
}

/** Заголовок страницы */
export function PageTitle({ children, sub, right }: { children: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="mb-4 flex items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="font-pixel text-[30px] font-semibold uppercase leading-none text-white">{children}</h1>
        {sub && <p className="mt-2 text-[13px] text-slate-400">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

/** Пиксельные табы */
export function PxTabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: T; label: ReactNode; count?: number; disabled?: boolean }[]; value: T; onChange: (v: T) => void; className?: string }) {
  return (
    <div className={cn('flex gap-1', className)}>
      {tabs.map((t) => (
        <button
          key={t.id}
          type="button"
          disabled={t.disabled}
          data-active={value === t.id}
          onClick={() => onChange(t.id)}
          className="pxtab no-drag flex h-9 min-w-0 flex-1 items-center justify-center gap-1.5 px-3 text-[15px] disabled:opacity-40"
        >
          <span className="truncate">{t.label}</span>
          {t.count !== undefined && t.count > 0 && <span className="bg-black/40 px-1 text-[10px] text-slate-300">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Пунктирная кнопка «+ Добавить …» */
export function DashedButton({ children, onClick, className }: { children: ReactNode; onClick: () => void; className?: string }) {
  return (
    <button type="button" onClick={onClick} className={cn('dashed no-drag flex h-11 w-full items-center justify-center gap-2 text-[13px] font-medium text-slate-300 transition hover:text-white', className)}>
      <PixelIcon name="plus" className="h-3 w-3 text-neo-accent" />
      {children}
    </button>
  );
}

/** Плашка-предупреждение (оранжевая) или подсказка (фиолетовая) */
export function Plate({ tone = 'warn', children, action }: { tone?: 'warn' | 'info' | 'error'; children: ReactNode; action?: ReactNode }) {
  const tones = {
    warn: 'border-orange-500/60 bg-orange-950/50 text-orange-100',
    info: 'border-violet-500/50 bg-violet-950/40 text-violet-100',
    error: 'border-rose-500/50 bg-rose-950/50 text-rose-100',
  };
  const ic = { warn: 'bg-orange-500 text-black', info: 'bg-violet-500 text-white', error: 'bg-rose-500 text-white' };
  return (
    <div className={cn('flex items-center gap-3 border-2 border-s-4 px-3 py-2 text-[13px]', tones[tone])}>
      <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center font-pixel text-[12px] font-semibold', ic[tone])}>{tone === 'info' ? 'i' : '!'}</span>
      <div className="min-w-0 flex-1 whitespace-pre-line break-words">{children}</div>
      {action}
    </div>
  );
}

export const LOADER_META: Record<Loader, { label: string; cls: string }> = {
  vanilla: { label: 'Vanilla', cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  fabric: { label: 'Fabric', cls: 'bg-amber-400/15 text-amber-200 border-amber-400/40' },
  forge: { label: 'Forge', cls: 'bg-orange-500/15 text-orange-300 border-orange-500/40' },
  neoforge: { label: 'NeoForge', cls: 'bg-rose-500/15 text-rose-300 border-rose-500/40' },
  optifine: { label: 'OptiFine', cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40' },
  quilt: { label: 'Quilt', cls: 'bg-violet-500/15 text-violet-300 border-violet-500/40' },
};

export function LoaderBadge({ loader }: { loader: Loader }) {
  const m = LOADER_META[loader] || LOADER_META.vanilla;
  return <span className={cn('inline-flex shrink-0 items-center border px-1.5 py-px font-pixel text-[12px] uppercase tracking-wider', m.cls)}>{m.label}</span>;
}

export function Badge({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'green' | 'amber' | 'violet' | 'rose' }) {
  const tones = {
    slate: 'bg-white/[0.06] text-slate-300 border-white/15',
    green: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
    amber: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
    violet: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
    rose: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  };
  return <span className={cn('inline-flex shrink-0 items-center gap-1 border px-1.5 py-px font-pixel text-[12px] uppercase tracking-wider', tones[tone])}>{children}</span>;
}

export function ProgressBar({ value, indeterminate, className }: { value: number; indeterminate?: boolean; className?: string }) {
  return (
    <div className={cn('px-progress relative h-3 w-full overflow-hidden', className)}>
      <div className="fill h-full transition-[width] duration-200" style={{ width: `${indeterminate ? 100 : Math.max(2, value)}%` }} />
      <div className="shimmer absolute inset-0" />
    </div>
  );
}

/** Пиксельный переключатель из двух квадратов */
export function PxSwitch({ checked }: { checked: boolean }) {
  return (
    <span dir="ltr" className="flex h-5 shrink-0 border-2 border-[#0f1012]">
      <span className={cn('flex h-full w-4 items-center justify-center', checked ? 'bg-[#46484c]' : 'bg-slate-400 shadow-[inset_-2px_-2px_0_rgba(0,0,0,0.3)]')}>{!checked && <span className="h-1.5 w-0.5 bg-[#0f1012]" />}</span>
      <span className={cn('flex h-full w-4 items-center justify-center', checked ? 'bg-neo-accent shadow-[inset_-2px_-2px_0_rgba(0,0,0,0.25),0_0_8px_rgba(52,240,176,0.6)]' : 'bg-[#2c2d31]')}>{checked && <span className="h-1.5 w-0.5 bg-[#04130e]" />}</span>
    </span>
  );
}

export function Toggle({ checked, onChange, label, hint }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className="no-drag flex w-full items-start gap-3 py-2 text-start">
      <span className="mt-0.5">
        <PxSwitch checked={checked} />
      </span>
      <span className="min-w-0">
        <span className="block text-[13px] font-medium text-slate-100">{label}</span>
        {hint && <span className="mt-0.5 block text-xs leading-snug text-slate-500">{hint}</span>}
      </span>
    </button>
  );
}

/** Квадратный пиксельный чекбокс */
export function Checkbox({ checked, onChange, label, className }: { checked: boolean; onChange: (v: boolean) => void; label?: ReactNode; className?: string }) {
  return (
    <button type="button" onClick={() => onChange(!checked)} className={cn('no-drag inline-flex items-center gap-2 text-xs text-slate-300 hover:text-white', className)}>
      <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center border-2 border-[#0f1012]', checked ? 'bg-neo-accent text-[#04130e]' : 'bg-[#151618] shadow-[inset_2px_2px_0_rgba(0,0,0,0.4)]')}>
        {checked && <PixelIcon name="check" className="h-2.5 w-2.5" />}
      </span>
      {label}
    </button>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-slate-200">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11.5px] leading-snug text-slate-500">{hint}</span>}
    </label>
  );
}

export const inputCls =
  'no-drag h-10 w-full border-2 border-[#404246] bg-[#151618] px-3 text-sm text-slate-100 placeholder:text-slate-600 outline-none shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] transition focus:border-neo-accent/70';

/** Поле поиска с пиксельной лупой */
export function SearchInput({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) {
  return (
    <div className={cn('relative', className)}>
      <PixelIcon name="search" className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
      <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={cn(inputCls, 'ps-9')} />
    </div>
  );
}

export function Modal({ open, onClose, title, children, wide }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    if (!open) return;
    const h = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={onClose}>
      <div className={cn('pop panel no-drag max-h-[85vh] w-full overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]', wide ? 'max-w-3xl' : 'max-w-md')} onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-11 items-center justify-between px-4">
          <h2 className="truncate text-[13px] text-white">{title}</h2>
          <button onClick={onClose} className="no-drag flex h-7 w-7 items-center justify-center text-slate-400 hover:bg-white/10 hover:text-white">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>
        <div className="max-h-[calc(85vh-44px)] overflow-y-auto p-5">{children}</div>
      </div>
    </div>
  );
}

export function Empty({ icon, title, text, action }: { icon: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
      <div className="flex h-16 w-16 items-center justify-center border-2 border-[#0f1012] bg-[#2f3033] text-slate-500 shadow-[inset_3px_3px_0_rgba(255,255,255,0.06),inset_-3px_-3px_0_rgba(0,0,0,0.35)]">{icon}</div>
      <div className="font-pixel text-[15px] text-slate-200">{title}</div>
      {text && <div className="max-w-sm text-xs leading-relaxed text-slate-500">{text}</div>}
      {action}
    </div>
  );
}

export function Toasts({ toasts, onClose }: { toasts: { id: number; kind: string; text: string }[]; onClose: (id: number) => void }) {
  const { tr } = useI18n();
  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-[60] flex w-80 flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          onClick={() => onClose(t.id)}
          className={cn(
            'pop pointer-events-auto flex cursor-pointer items-start gap-2.5 border-2 border-s-4 px-3.5 py-3 text-xs shadow-[4px_4px_0_rgba(0,0,0,0.5)]',
            t.kind === 'error' ? 'border-rose-500/70 bg-[#2a0f17] text-rose-100' : t.kind === 'success' ? 'border-emerald-400/70 bg-[#0b231b] text-emerald-50' : 'border-[#3a4360] bg-[#242528] text-slate-100'
          )}
        >
          {t.kind === 'success' && <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-300" />}
          <span className="whitespace-pre-line break-words leading-snug">{tr(t.text)}</span>
        </div>
      ))}
    </div>
  );
}

/** Ползунок памяти: метки стоят ровно под соответствующими значениями (с учётом ширины бегунка 14 px) */
export function RamSlider({ value, min, max, step, marks, onChange, format, className }: { value: number; min: number; max: number; step: number; marks: number[]; onChange: (v: number) => void; format: (mb: number) => string; className?: string }) {
  const pos = (v: number) => (Math.min(max, Math.max(min, v)) - min) / (max - min);
  const at = (v: number) => `calc(${pos(v)} * (100% - 14px) + 7px)`;
  return (
    <div className={cn('relative', className)}>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="relative z-10 block w-full" />
      <div className="relative mt-1 h-5" dir="ltr">
        {marks.map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => onChange(m)}
            style={{ left: at(m) }}
            className={cn('no-drag absolute top-0 flex -translate-x-1/2 flex-col items-center gap-0.5 whitespace-nowrap text-[11px] tabular-nums transition hover:text-slate-200', value === m ? 'text-neo-accent' : 'text-slate-500')}
          >
            <span className={cn('h-1.5 w-0.5', value === m ? 'bg-neo-accent' : 'bg-slate-600')} />
            {format(m)}
          </button>
        ))}
      </div>
    </div>
  );
}
