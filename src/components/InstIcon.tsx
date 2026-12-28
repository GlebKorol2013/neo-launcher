import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../lib/api';
import type { InstalledVersion, Loader } from '../lib/types';
import { useI18n } from '../lib/i18n';
import { cn } from '../utils/cn';
import { BlockIcon, PixelIcon, ProjIcon, Sprite } from './pixel';
import { SPRITES, type SpriteName } from './sprites';
import creeper from '../assets/inst-icons/creeper.png';
import zombie from '../assets/inst-icons/zombie.png';
import sheep from '../assets/inst-icons/sheep.png';
import goldenApple from '../assets/inst-icons/golden_apple.png';

/** Иконки помощника для своих сборок (рисунки пользователя 16×16 — как есть) */
export const NEO_ICONS: Record<string, string> = { creeper, zombie, sheep, golden_apple: goldenApple };
export const NEO_ICON_IDS = Object.keys(NEO_ICONS);

const BLOCKS: Loader[] = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge', 'optifine'];

/** Все встроенные иконки библиотеки по порядку */
export const BUILTIN_ICONS: string[] = [...BLOCKS.map((b) => `block:${b}`), ...NEO_ICON_IDS.map((n) => `neo:${n}`)];

export const instTitle = (v: Pick<InstalledVersion, 'id' | 'title'> | null | undefined) => (v ? v.title || v.id : '');

/** Одна иконка по её коду (без установки) */
export function IconView({ icon, size = 32, loader, className }: { icon?: string; size?: number; loader?: Loader; className?: string }) {
  const [kind, rawName] = icon ? [icon.slice(0, icon.indexOf(':')), icon.slice(icon.indexOf(':') + 1)] : ['', ''];
  // старые установки звали овцу «cow» (рисунок лежал под чужим именем) — узнаём её по-новому
  const name = kind === 'neo' && rawName === 'cow' ? 'sheep' : rawName;
  const px = { width: size, height: size, imageRendering: 'pixelated' as const };
  if (kind === 'neo' && NEO_ICONS[name]) return <img src={NEO_ICONS[name]} alt="" draggable={false} style={px} className={cn('shrink-0', className)} />;
  if (kind === 'file' && name) return <img src={`neo-media://icon/${encodeURIComponent(name)}`} alt="" draggable={false} style={px} className={cn('shrink-0 object-cover', className)} />;
  if (kind === 'sprite' && name && name in SPRITES) return <Sprite name={name as SpriteName} size={size} className={className} />;
  if (kind === 'block' && BLOCKS.includes(name as Loader)) return <BlockIcon loader={name as Loader} size={size} className={className} />;
  return <BlockIcon loader={loader} size={size} className={className} />;
}

/** Иконка установки: своя → иконка сборки → блок загрузчика */
export function InstIcon({ v, size = 32, className }: { v?: InstalledVersion | null; size?: number; className?: string }) {
  if (v?.icon) return <IconView icon={v.icon} size={size} loader={v.loader} className={className} />;
  if (v?.pack?.icon) return <ProjIcon src={v.pack.icon} className={cn('!border', className)} mark={1} />;
  return <BlockIcon loader={v?.loader} size={size} className={className} />;
}

/** Сетка библиотеки иконок: «+» — своя картинка, правый клик — управление */
export function IconGrid({ value, loader, onPick }: { value: string; loader?: Loader; onPick: (icon: string) => void }) {
  const { t } = useI18n();
  const [files, setFiles] = useState<string[]>([]);
  const [menu, setMenu] = useState<{ x: number; y: number; icon: string } | null>(null);
  useEffect(() => {
    api.icons.list().then(setFiles).catch(() => {});
  }, []);
  useEffect(() => {
    if (!menu) return;
    const h = () => setMenu(null);
    window.addEventListener('mousedown', h);
    window.addEventListener('blur', h);
    return () => {
      window.removeEventListener('mousedown', h);
      window.removeEventListener('blur', h);
    };
  }, [menu]);
  const add = async () => {
    try {
      const name = await api.icons.add();
      if (!name) return;
      setFiles(await api.icons.list());
      onPick(`file:${name}`);
    } catch {
      /* отмена / не картинка */
    }
  };
  const remove = async (icon: string) => {
    setMenu(null);
    const l = await api.icons.remove(icon.slice(5)).catch(() => null);
    if (l) setFiles(l);
    if (value === icon) onPick('');
  };
  const all = [...files.map((f) => `file:${f}`), ...BUILTIN_ICONS];
  const cur = value || `block:${loader || 'vanilla'}`;
  const cell = 'no-drag flex aspect-square items-center justify-center border-2 transition';
  return (
    <div className="border-2 border-[#0f1012] bg-[#151618]">
      <div className="grid max-h-[212px] grid-cols-7 gap-1 overflow-y-auto p-1.5">
        <button type="button" title={t('inst.icon.add')} onClick={add} className={cn(cell, 'dashed border-dashed border-[#4a4c52] text-slate-300 hover:border-neo-accent hover:text-neo-accent')}>
          <PixelIcon name="plus" className="h-4 w-4" />
        </button>
        {all.map((ic) => (
          <button
            key={ic}
            type="button"
            onClick={() => onPick(ic)}
            onContextMenu={(e) => {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, icon: ic });
            }}
            className={cn(cell, cur === ic ? 'border-neo-accent bg-neo-accent/10 shadow-[0_0_8px_rgba(52,240,176,0.35)]' : 'border-transparent bg-white/[0.03] hover:border-[#4a4c52] hover:bg-white/[0.07]')}
          >
            <IconView icon={ic} size={34} />
          </button>
        ))}
      </div>
      <div className="border-t-2 border-[#0f1012] px-2 py-1.5 text-center text-[11px] text-slate-400">{t('inst.icon.hint')}</div>
      {menu &&
        createPortal(
          <div data-neo-dropdown-menu className="pop panel fixed z-[80] min-w-[190px] py-1 shadow-[6px_6px_0_rgba(0,0,0,0.5)]" style={{ left: Math.min(menu.x, window.innerWidth - 200), top: Math.min(menu.y, window.innerHeight - 90) }} onMouseDown={(e) => e.stopPropagation()}>
            <button type="button" onClick={() => { onPick(menu.icon); setMenu(null); }} className="no-drag flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-slate-200 hover:bg-white/[0.07]">
              <PixelIcon name="check" className="h-3 w-3 text-neo-accent" /> {t('inst.icon.use')}
            </button>
            {menu.icon.startsWith('file:') ? (
              <button type="button" onClick={() => remove(menu.icon)} className="no-drag flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-rose-300 hover:bg-rose-500/10">
                <PixelIcon name="trash" className="h-3 w-3" /> {t('inst.icon.remove')}
              </button>
            ) : (
              <div className="px-3 py-1.5 text-[11px] text-slate-500">{t('inst.icon.builtin')}</div>
            )}
          </div>,
          document.body
        )}
    </div>
  );
}

/** Большая иконка с кнопкой ▾ (как в JustLauncher); сетка открывается под ней */
export function IconPicker({ value, loader, open, onToggle, className }: { value: string; loader?: Loader; open: boolean; onToggle: (o: boolean) => void; className?: string }) {
  const { t } = useI18n();
  return (
    <div className={cn('flex w-max items-stretch border-2 border-[#0f1012] bg-[#242528] shadow-[4px_4px_0_rgba(0,0,0,0.45)]', className)}>
      <button type="button" title={t('inst.icon.pick')} onClick={() => onToggle(!open)} className="no-drag flex h-[72px] w-[76px] items-center justify-center hover:bg-white/[0.05]">
        <IconView icon={value} loader={loader} size={52} />
      </button>
      <button type="button" title={t('inst.icon.pick')} onClick={() => onToggle(!open)} className={cn('no-drag flex w-8 items-center justify-center border-s-2 border-[#0f1012] text-slate-300 hover:bg-white/[0.06] hover:text-neo-accent', open && 'text-neo-accent')}>
        <PixelIcon name="chevron" className={cn('h-3 w-3 transition', open && 'rotate-180')} />
      </button>
    </div>
  );
}
