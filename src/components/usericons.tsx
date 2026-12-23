import sharePng from '../assets/ui/share.png';
import okPng from '../assets/ui/ok.png';
import xPng from '../assets/ui/x.png';
import grinPng from '../assets/emoji/grin.png';
import heartPng from '../assets/emoji/heart.png';
import angryPng from '../assets/emoji/angry.png';
import mehPng from '../assets/emoji/meh.png';
import thinkPng from '../assets/emoji/think.png';
import cryPng from '../assets/emoji/cry.png';
import lovePng from '../assets/emoji/love.png';
import smilePng from '../assets/emoji/smile.png';
import { cn } from '../utils/cn';

/** Иконки и эмодзи, нарисованные пользователем (32×32 — рендер как есть) */
export const UI_ICONS: Record<string, string> = { share: sharePng, ok: okPng, x: xPng };
export type UiIconName = keyof typeof UI_ICONS;

/** Порядок эмодзи в панели реакций чата (данные сервера ссылаются на эти имена) */
export const REACT_EMOJI: Record<string, string> = {
  smile: smilePng,
  grin: grinPng,
  heart: heartPng,
  love: lovePng,
  think: thinkPng,
  meh: mehPng,
  angry: angryPng,
  cry: cryPng,
};
export type ReactEmojiName = keyof typeof REACT_EMOJI;

export function UserIcon({ name, size = 16, className, title }: { name: string; size?: number; className?: string; title?: string }) {
  const src = UI_ICONS[name] || REACT_EMOJI[name];
  if (!src) return null;
  return <img src={src} alt="" title={title} width={size} height={size} className={cn('shrink-0', className)} style={{ imageRendering: 'pixelated' }} draggable={false} />;
}
