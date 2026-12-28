import sharePng from '../assets/ui/share.png';
import okPng from '../assets/ui/ok.png';
import xPng from '../assets/ui/x.png';
import smilePng from '../assets/emoji/smile.png';
import grinPng from '../assets/emoji/grin.png';
import heartPng from '../assets/emoji/heart.png';
import lovePng from '../assets/emoji/love.png';
import thinkPng from '../assets/emoji/think.png';
import mehPng from '../assets/emoji/meh.png';
import angryPng from '../assets/emoji/angry.png';
import cryPng from '../assets/emoji/cry.png';
import blushPng from '../assets/emoji/blush.png';
import pleadPng from '../assets/emoji/plead.png';
import neutralPng from '../assets/emoji/neutral.png';
import clapPng from '../assets/emoji/clap.png';
import poopPng from '../assets/emoji/poop.png';
import screamPng from '../assets/emoji/scream.png';
import tonguePng from '../assets/emoji/tongue.png';
import salutePng from '../assets/emoji/salute.png';
import sweatPng from '../assets/emoji/sweat.png';
import orangePng from '../assets/emoji/orange.png';
import softPng from '../assets/emoji/soft.png';
import worriedPng from '../assets/emoji/worried.png';
import sobPng from '../assets/emoji/sob.png';
import nervousPng from '../assets/emoji/nervous.png';
import grimacePng from '../assets/emoji/grimace.png';
import partyPng from '../assets/emoji/party.png';
import pointPng from '../assets/emoji/point.png';
import joyPng from '../assets/emoji/joy.png';
import pinchPng from '../assets/emoji/pinch.png';
import thumbsupPng from '../assets/emoji/thumbsup.png';
import meatPng from '../assets/emoji/meat.png';
import thumbsdownPng from '../assets/emoji/thumbsdown.png';
import expressionlessPng from '../assets/emoji/expressionless.png';
import laughPng from '../assets/emoji/laugh.png';
import wavePng from '../assets/emoji/wave.png';
import dizzyPng from '../assets/emoji/dizzy.png';
import starPng from '../assets/emoji/star.png';
import lipsPng from '../assets/emoji/lips.png';
import eyebrowPng from '../assets/emoji/eyebrow.png';
import sparklesPng from '../assets/emoji/sparkles.png';
import shyPng from '../assets/emoji/shy.png';
import smirkPng from '../assets/emoji/smirk.png';
import tearPng from '../assets/emoji/tear.png';
import bawlPng from '../assets/emoji/bawl.png';
import facepalmPng from '../assets/emoji/facepalm.png';
import coolPng from '../assets/emoji/cool.png';
import hurtPng from '../assets/emoji/hurt.png';
import devilPng from '../assets/emoji/devil.png';
import prayPng from '../assets/emoji/pray.png';
import ponderPng from '../assets/emoji/ponder.png';
import surprisedPng from '../assets/emoji/surprised.png';
import coldPng from '../assets/emoji/cold.png';
import sillyPng from '../assets/emoji/silly.png';
import firePng from '../assets/emoji/fire.png';
import sneezePng from '../assets/emoji/sneeze.png';
import shockPng from '../assets/emoji/shock.png';
import yellowPng from '../assets/emoji/yellow.png';
import { cn } from '../utils/cn';

/** Иконки, нарисованные пользователем (32×32 — рендер как есть) */
export const UI_ICONS: Record<string, string> = { share: sharePng, ok: okPng, x: xPng };
export type UiIconName = keyof typeof UI_ICONS;

/** Эмодзи пака (рисунки пользователя 32×32). Порядок = порядок в панели.
    Первые 8 — прежние имена реакций, теперь указывают на эмодзи пака (старые сообщения остаются читаемыми). */
export const REACT_EMOJI: Record<string, string> = {
  smile: smilePng,
  grin: grinPng,
  heart: heartPng,
  love: lovePng,
  think: thinkPng,
  meh: mehPng,
  angry: angryPng,
  cry: cryPng,
  blush: blushPng,
  plead: pleadPng,
  neutral: neutralPng,
  clap: clapPng,
  poop: poopPng,
  scream: screamPng,
  tongue: tonguePng,
  salute: salutePng,
  sweat: sweatPng,
  orange: orangePng,
  soft: softPng,
  worried: worriedPng,
  sob: sobPng,
  nervous: nervousPng,
  grimace: grimacePng,
  party: partyPng,
  point: pointPng,
  joy: joyPng,
  pinch: pinchPng,
  thumbsup: thumbsupPng,
  meat: meatPng,
  thumbsdown: thumbsdownPng,
  expressionless: expressionlessPng,
  laugh: laughPng,
  wave: wavePng,
  dizzy: dizzyPng,
  star: starPng,
  lips: lipsPng,
  eyebrow: eyebrowPng,
  sparkles: sparklesPng,
  shy: shyPng,
  smirk: smirkPng,
  tear: tearPng,
  bawl: bawlPng,
  facepalm: facepalmPng,
  cool: coolPng,
  hurt: hurtPng,
  devil: devilPng,
  pray: prayPng,
  ponder: ponderPng,
  surprised: surprisedPng,
  cold: coldPng,
  silly: sillyPng,
  fire: firePng,
  sneeze: sneezePng,
  shock: shockPng,
  yellow: yellowPng,
};
export type ReactEmojiName = keyof typeof REACT_EMOJI;

/** подборка для быстрой панели реакций у сообщений (остальные — в панели вставки у поля) */
export const PICKER_EMOJI: string[] = ['heart', 'fire', 'joy', 'grin', 'sob', 'angry', 'cool', 'think'];

export function UserIcon({ name, size = 16, className, title }: { name: string; size?: number; className?: string; title?: string }) {
  const src = UI_ICONS[name] || REACT_EMOJI[name];
  if (!src) return null;
  return <img src={src} alt="" title={title} width={size} height={size} className={cn('shrink-0', className)} style={{ imageRendering: 'pixelated' }} draggable={false} />;
}
