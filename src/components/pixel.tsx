import { useEffect, useId, useState, type CSSProperties, type ReactElement } from 'react';
import type { Loader } from '../lib/types';
import { cn } from '../utils/cn';
import { SPRITES, type SpriteName } from './sprites';
export type { SpriteName } from './sprites';

/* Пиксельные иконки 10×10: «#» — основной цвет, «o» — полупрозрачный. Рисуются прямоугольниками SVG. */
const ICONS = {
  home: ['....##....', '...####...', '..######..', '.########.', '##########', '.##....##.', '.##.##.##.', '.##.##.##.', '.##.##.##.', '.########.'],
  box: ['..........', '.########.', '.#oooooo#.', '.########.', '.#..##..#.', '.#..##..#.', '.#......#.', '.#......#.', '.########.', '..........'],
  puzzle: ['....##....', '...####...', '.########.', '.########.', '###.####..', '##..#####.', '###.######', '.########.', '.########.', '..........'],
  sun: ['....##....', '.#..##..#.', '..######..', '..#oooo#..', '####oo####', '####oo####', '..#oooo#..', '..######..', '.#..##..#.', '....##....'],
  shirt: ['..##..##..', '.###oo###.', '####oo####', '####..####', '##.####.##', '...####...', '...####...', '...####...', '...####...', '...####...'],
  terminal: ['##########', '#oooooooo#', '##########', '#........#', '#.#......#', '#..#.....#', '#.#..###.#', '#........#', '##########', '..........'],
  user: ['...####...', '...####...', '...####...', '...####...', '..........', '.########.', '##########', '##########', '##########', '..........'],
  users: ['.###......', '.###.###..', '.###.###..', '.....###..', '#####.....', '#####.####', '#####.####', '......####', '......####', '..........'],
  gear: ['....##....', '.#.####.#.', '..######..', '.###..###.', '####..####', '####..####', '.###..###.', '..######..', '.#.####.#.', '....##....'],
  folder: ['..........', '####......', '#oo#####..', '##########', '#........#', '#........#', '#........#', '#........#', '##########', '..........'],
  download: ['....##....', '....##....', '....##....', '..######..', '...####...', '....##....', '..........', '#........#', '##########', '..........'],
  play: ['.#........', '.###......', '.#####....', '.#######..', '.########.', '.#######..', '.#####....', '.###......', '.#........', '..........'],
  stop: ['..........', '.########.', '.########.', '.########.', '.########.', '.########.', '.########.', '.########.', '.########.', '..........'],
  arrowL: ['..........', '...#......', '..##......', '.#########', '##########', '.#########', '..##......', '...#......', '..........', '..........'],
  arrowR: ['..........', '......#...', '......##..', '#########.', '##########', '#########.', '......##..', '......#...', '..........', '..........'],
  chevron: ['..........', '..........', '..........', '.##....##.', '..##..##..', '...####...', '....##....', '..........', '..........', '..........'],
  chevronR: ['..........', '...#......', '...##.....', '....##....', '.....##...', '....##....', '...##.....', '...#......', '..........', '..........'],
  plus: ['..........', '....##....', '....##....', '....##....', '##########', '##########', '....##....', '....##....', '....##....', '..........'],
  trash: ['...####...', '##########', '..........', '.########.', '.#.#..#.#.', '.#.#..#.#.', '.#.#..#.#.', '.#.#..#.#.', '.########.', '..........'],
  search: ['.####.....', '##..##....', '#....#....', '#....#....', '##..##....', '.#####....', '.....##...', '......##..', '.......##.', '........##'],
  check: ['.........#', '........##', '.......##.', '#.....##..', '##...##...', '.##.##....', '..###.....', '...#......', '..........', '..........'],
  x: ['##......##', '.##....##.', '..##..##..', '...####...', '...####...', '..##..##..', '.##....##.', '##......##', '..........', '..........'],
  copy: ['..######..', '..#oooo#..', '######o#..', '#....#o#..', '#....#o#..', '#....###..', '#....#....', '######....', '..........', '..........'],
  file: ['.######...', '.#....##..', '.#.....#..', '.#.###.#..', '.#.....#..', '.#.###.#..', '.#.....#..', '.#######..', '..........', '..........'],
  signal: ['..........', '........##', '........##', '.....##.##', '.....##.##', '..##.##.##', '..##.##.##', '#.##.##.##', '#.##.##.##', '..........'],
  cup: ['..#..#....', '.#..#.....', '..#..#....', '..........', '########..', '#######.##', '#######..#', '#######.##', '.#####....', '##########'],
  info: ['....##....', '....##....', '..........', '...###....', '....##....', '....##....', '....##....', '...####...', '..........', '..........'],
  disk: ['##########', '#oooooooo#', '#.##...#.#', '##########', '#oooooooo#', '#.##...#.#', '##########', '..........', '..........', '..........'],
  cube: ['....##....', '..##oo##..', '##oooooo##', '#.##oo##.#', '#...##...#', '#...##...#', '#...##...#', '.##.##.##.', '...####...', '..........'],
  bell: ['....##....', '...####...', '..######..', '..######..', '..######..', '.########.', '##########', '..........', '....##....', '..........'],
  wrench: ['......###.', '.....##..#', '.....#...#', '....###.##', '...###.##.', '..###.....', '.###......', '###.......', '##........', '..........'],
  edit: ['.......##.', '......####', '.....####.', '....####..', '...####...', '..####....', '.####.....', '###.......', '##........', '..........'],
  refresh: ['..######..', '.##....##.', '##......#.', '#.....####', '#......##.', '.##.......', '#####....#', '.#......##', '.##....##.', '..######..'],
  link: ['....######', '......####', '.....##.##', '....##..##', '...##.....', '######....', '#....#....', '#....#....', '######....', '..........'],
  heart: ['.##...##..', '####.####.', '#########.', '#########.', '.#######..', '..#####...', '...###....', '....#.....', '..........', '..........'],
  sort: ['..#.......', '.###......', '#####.....', '..#.......', '..#....#..', '..#....#..', '.......#..', '.....#####', '......###.', '.......#..'],
  list: ['..........', '##.#######', '##.#######', '..........', '##.#######', '##.#######', '..........', '##.#######', '##.#######', '..........'],
  grid: ['####.####.', '####.####.', '####.####.', '####.####.', '..........', '####.####.', '####.####.', '####.####.', '####.####.', '..........'],
  tag: ['#####.....', '#ooo##....', '#o#oo##...', '#ooooo##..', '##ooooo##.', '.##ooooo##', '..##oooo#.', '...##oo#..', '....####..', '..........'],
  server: ['##########', '#oooooo#o#', '##########', '..........', '##########', '#oooooo#o#', '##########', '..........', '##########', '#oooooo#o#'],
  shield: ['##########', '#oooooooo#', '#oooooooo#', '#oooooooo#', '#oooooooo#', '.#oooooo#.', '.#oooooo#.', '..#oooo#..', '...#oo#...', '....##....'],
} as const;

export type PixelIconName = keyof typeof ICONS;

export function PixelIcon({ name, className, style, title }: { name: PixelIconName; className?: string; style?: CSSProperties; title?: string }) {
  const rows = ICONS[name];
  const rects: ReactElement[] = [];
  rows.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      const c = row[x];
      if (c === '#') rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} />);
      else if (c === 'o') rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} opacity={0.45} />);
    }
  });
  return (
    <svg viewBox="0 0 10 10" className={cn('h-4 w-4 shrink-0', className)} style={style} fill="currentColor" shapeRendering="crispEdges" aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      {rects}
    </svg>
  );
}

/* Цвета верхней грани блока по загрузчику: ваниль — трава, остальные — неоновые оттенки */
const TOPS: Record<Loader, [string, string]> = {
  vanilla: ['#62c43c', '#4a9e2d'],
  fabric: ['#e7c66b', '#c9a347'],
  forge: ['#fb8a3c', '#d9661a'],
  neoforge: ['#f0435a', '#c42a40'],
  optifine: ['#38bdf8', '#1e8fc4'],
  quilt: ['#a78bfa', '#7c5ce0'],
};

/** Пиксельный изометрический блок — иконка установки */
export function BlockIcon({ loader = 'vanilla', size = 32, className }: { loader?: Loader; size?: number; className?: string }) {
  const [top, band] = TOPS[loader] || TOPS.vanilla;
  // пропорции куба как у логотипа: ширина 24, высота 27 — без «приплюснутости»
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} className={cn('shrink-0', className)} aria-hidden>
      <polygon points="4,9 16,15.5 16,29.5 4,23" fill="#7a4f2a" />
      <polygon points="16,15.5 28,9 28,23 16,29.5" fill="#5e3b1f" />
      <polygon points="6.4,18.6 8,19.47 8,21.07 6.4,20.2" fill="#5f3b1e" />
      <polygon points="10.4,22.6 12,23.47 12,25.07 10.4,24.2" fill="#94643a" />
      <polygon points="19.6,23.4 21.2,22.53 21.2,24.13 19.6,25" fill="#734a28" />
      <polygon points="24,18.33 25.6,17.47 25.6,19.07 24,19.93" fill="#4a2e17" />
      <polygon points="4,9 16,15.5 16,19.5 14,18.42 14,17.62 12,16.53 12,18.33 10,17.25 10,14.85 8,13.77 8,15.57 6,14.48 6,13.08 4,12" fill={band} />
      <polygon points="16,15.5 28,9 28,13.6 26,14.68 26,12.88 24,13.97 24,15.37 22,16.45 22,14.85 20,15.93 20,18.13 18,19.22 18,17.82 16,18.9" fill={band} opacity="0.85" />
      <polygon points="16,2.5 28,9 16,15.5 4,9" fill={top} />
      <polygon points="16,5.6 19.2,7.35 16,9.1 12.8,7.35" fill="#ffffff" opacity="0.14" />
      <polygon points="9.5,9 11,8.2 12.5,9 11,9.8" fill="#000" opacity="0.12" />
      <polygon points="19.5,11 21,10.2 22.5,11 21,11.8" fill="#000" opacity="0.1" />
    </svg>
  );
}

/** Логотип Neo — неоновый куб травы (тот же рисунок, что build/logo.svg и иконка приложения).
 *  gray — серая версия: заглушка, когда иконка мода/сборки не загрузилась. */
export function NeoMark({ size = 20, glow = true, gray = false, className }: { size?: number | string; glow?: boolean; gray?: boolean; className?: string }) {
  const id = 'nm' + useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg viewBox="0 0 32 32" width={size} height={size} aria-hidden className={cn('shrink-0', glow && !gray && 'drop-shadow-[0_0_5px_rgba(52,240,176,0.45)]', className)}>
      {gray ? (
        <>
          <defs>
          <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#cfd6e2"/><stop offset="1" stopColor="#98a3b6"/></linearGradient>
          <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#5a6273"/><stop offset="1" stopColor="#454c5a"/></linearGradient>
          <linearGradient id={`${id}r`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#3d4350"/><stop offset="1" stopColor="#2e333d"/></linearGradient>
          </defs>
          <polygon points="4,9 16,15.5 16,29.5 4,23" fill={`url(#${id}l)`}/>
          <polygon points="16,15.5 28,9 28,23 16,29.5" fill={`url(#${id}r)`}/>
          <polygon points="6.5,17.6 8.1,18.47 8.1,20.07 6.5,19.2" fill="#8d97a8"/>
          <polygon points="10.4,22.2 12,23.07 12,24.67 10.4,23.8" fill="#8d97a8" opacity="0.75"/>
          <polygon points="7.2,23 8.4,23.65 8.4,24.85 7.2,24.2" fill="#8d97a8" opacity="0.5"/>
          <polygon points="19.6,22.8 21.2,21.93 21.2,23.53 19.6,24.4" fill="#7a8394"/>
          <polygon points="23.8,17.2 25.4,16.33 25.4,17.93 23.8,18.8" fill="#7a8394" opacity="0.8"/>
          <polygon points="24.6,22.6 25.8,21.95 25.8,23.15 24.6,23.8" fill="#5d6677" opacity="0.55"/>
          <polygon points="4,9 16,15.5 16,19.7 14,18.62 14,17.82 12,16.73 12,18.73 10,17.65 10,15.05 8,13.97 8,15.77 6,14.68 6,13.28 4,12.2" fill="#808a9c"/>
          <polygon points="16,15.5 28,9 28,13.8 26,14.88 26,13.08 24,14.17 24,15.57 22,16.65 22,15.05 20,16.13 20,18.33 18,19.42 18,18.02 16,19.1" fill="#6b7486"/>
          <polygon points="16,2.5 28,9 16,15.5 4,9" fill={`url(#${id}t)`}/>
          <polygon points="16,5.6 19.2,7.35 16,9.1 12.8,7.35" fill="#ffffff" opacity="0.22"/>
          <polyline points="4,9 16,2.5 28,9" fill="none" stroke="#e2e8f0" strokeWidth=".9" strokeLinejoin="round" opacity="0.9"/>
          <line x1="16" y1="15.5" x2="16" y2="29.5" stroke="#a3adbd" strokeWidth=".7" opacity="0.55"/>
          <polyline points="4,23 16,29.5 28,23" fill="none" stroke="#5d6677" strokeWidth="1" strokeLinejoin="round"/>
          <polyline points="4,9 4,23" fill="none" stroke="#8d97a8" strokeWidth=".7" opacity="0.6"/>
          <polyline points="28,9 28,23" fill="none" stroke="#7a8394" strokeWidth=".7" opacity="0.7"/>
        </>
      ) : (
        <>
          <defs>
          <linearGradient id={`${id}t`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9dffdc"/><stop offset="1" stopColor="#34f0b0"/></linearGradient>
          <linearGradient id={`${id}l`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#0f8fa8"/><stop offset="1" stopColor="#0b4f6e"/></linearGradient>
          <linearGradient id={`${id}r`} x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#1d3f8a"/><stop offset="1" stopColor="#2a1a66"/></linearGradient>
          </defs>
          <polygon points="4,9 16,15.5 16,29.5 4,23" fill={`url(#${id}l)`}/>
          <polygon points="16,15.5 28,9 28,23 16,29.5" fill={`url(#${id}r)`}/>
          <polygon points="6.5,17.6 8.1,18.47 8.1,20.07 6.5,19.2" fill="#22d3ee"/>
          <polygon points="10.4,22.2 12,23.07 12,24.67 10.4,23.8" fill="#22d3ee" opacity="0.75"/>
          <polygon points="7.2,23 8.4,23.65 8.4,24.85 7.2,24.2" fill="#22d3ee" opacity="0.5"/>
          <polygon points="19.6,22.8 21.2,21.93 21.2,23.53 19.6,24.4" fill="#8b5cf6"/>
          <polygon points="23.8,17.2 25.4,16.33 25.4,17.93 23.8,18.8" fill="#8b5cf6" opacity="0.8"/>
          <polygon points="24.6,22.6 25.8,21.95 25.8,23.15 24.6,23.8" fill="#a78bfa" opacity="0.55"/>
          <polygon points="4,9 16,15.5 16,19.7 14,18.62 14,17.82 12,16.73 12,18.73 10,17.65 10,15.05 8,13.97 8,15.77 6,14.68 6,13.28 4,12.2" fill="#22c98e"/>
          <polygon points="16,15.5 28,9 28,13.8 26,14.88 26,13.08 24,14.17 24,15.57 22,16.65 22,15.05 20,16.13 20,18.33 18,19.42 18,18.02 16,19.1" fill="#14a277"/>
          <polygon points="16,2.5 28,9 16,15.5 4,9" fill={`url(#${id}t)`}/>
          <polygon points="16,5.6 19.2,7.35 16,9.1 12.8,7.35" fill="#ffffff" opacity="0.22"/>
          <polyline points="4,9 16,2.5 28,9" fill="none" stroke="#d9fff1" strokeWidth=".9" strokeLinejoin="round" opacity="0.9"/>
          <line x1="16" y1="15.5" x2="16" y2="29.5" stroke="#67e8f9" strokeWidth=".7" opacity="0.55"/>
          <polyline points="4,23 16,29.5 28,23" fill="none" stroke="#a78bfa" strokeWidth="1" strokeLinejoin="round"/>
          <polyline points="4,9 4,23" fill="none" stroke="#22d3ee" strokeWidth=".7" opacity="0.6"/>
          <polyline points="28,9 28,23" fill="none" stroke="#8b5cf6" strokeWidth=".7" opacity="0.7"/>
        </>
      )}
    </svg>
  );
}

/** Иконка проекта (мод, сборка, шейдер…). Нет картинки или она не загрузилась — серый логотип Neo без фона. */
export function ProjIcon({ src, className, mark = 0.7 }: { src?: string | null; className?: string; mark?: number }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  if (src && !bad) return <img src={src} alt="" loading="lazy" className={cn('shrink-0 border-2 border-[#0f1012] bg-black/30 object-cover', className)} draggable={false} onError={() => setBad(true)} />;
  return (
    <span className={cn('flex shrink-0 items-center justify-center', className)}>
      <NeoMark gray glow={false} size={`${mark * 100}%`} className="opacity-80" />
    </span>
  );
}

/** Цветной пиксельный спрайт 16×16 (предметы в стиле Minecraft) */
export function Sprite({ name, size = 20, className, title }: { name: SpriteName; size?: number; className?: string; title?: string }) {
  const rects = SPRITES[name] as readonly (readonly [number, number, number, string])[];
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} className={cn('shrink-0', className)} shapeRendering="crispEdges" aria-hidden={title ? undefined : true}>
      {title && <title>{title}</title>}
      {rects.map(([x, y, w, c], i) => (
        <rect key={i} x={x} y={y} width={w + 0.02} height={1.02} fill={c} />
      ))}
    </svg>
  );
}

/** Иконка загрузчика: ваниль — блок травы, остальные — спрайты */
export function LoaderSprite({ loader, size = 16 }: { loader: string; size?: number }) {
  if (loader === 'fabric' || loader === 'forge' || loader === 'neoforge' || loader === 'quilt' || loader === 'iris' || loader === 'optifine') return <Sprite name={loader} size={size} />;
  return <BlockIcon loader="vanilla" size={size} />;
}
