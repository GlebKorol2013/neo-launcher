/*
 * Иконка помощника — одна на весь лаунчер (меню, чат, окно вылета).
 * Иконка — src/assets/assistant-icon.png (32×32, нарисована автором): показывается как есть, без переделки,
 * пиксели не размываются. Нет файла — запасной пиксельный робот ниже.
 */
import { cn } from '../utils/cn';

const custom = Object.values(import.meta.glob('../assets/assistant-icon.{png,gif,webp,svg}', { eager: true, query: '?url', import: 'default' }))[0] as string | undefined;

/* 16×16, по строке на ряд пикселей; «.» — прозрачно */
const AGENT = [
  '.......aa.......',
  '.......kk.......',
  '...oooooooooo...',
  '..oLLLLLLLLLLo..',
  '..oLssssssssLo..',
  '..oLsEEssEEsLo..',
  '..oLsEEssEEsLo..',
  '..oLssssssssLo..',
  '..oLLLLLLLLLLo..',
  '...oooooooooo...',
  '..oo.oGGGGo.oo..',
  '.oLo.oGgGGo.oLo.',
  '.ooo.oGGGGo.ooo.',
  '.....oooooo.....',
  '.....oD..Do.....',
  '.....oo..oo.....',
];
const COLORS: Record<string, string> = {
  o: '#16181b', // контур
  L: '#c9cfd6', // светлый металл
  G: '#8e979f', // корпус
  D: '#5c636b', // ноги
  g: '#34f0b0', // огонёк на груди
  s: '#1d2a33', // экран-лицо
  E: '#5ce8ff', // глаза
  k: '#5c636b', // антенна
  a: '#34f0b0', // огонёк антенны
};

function AgentSvg({ size, className }: { size: number; className?: string }) {
  const rects: React.ReactElement[] = [];
  AGENT.forEach((row, y) =>
    [...row].forEach((ch, x) => {
      const fill = COLORS[ch];
      if (fill) rects.push(<rect key={`${x}-${y}`} x={x} y={y} width={1.02} height={1.02} fill={fill} />);
    })
  );
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" shapeRendering="crispEdges" aria-hidden className={cn('shrink-0', className)}>
      {rects}
    </svg>
  );
}

export function AssistantIcon({ size = 24, className }: { size?: number; className?: string }) {
  if (custom) return <img src={custom} width={size} height={size} alt="" draggable={false} className={cn('shrink-0 object-contain [image-rendering:pixelated]', className)} />;
  return <AgentSvg size={size} className={className} />;
}
