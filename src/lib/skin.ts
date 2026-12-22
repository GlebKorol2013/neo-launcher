import type { SkinModel } from './types';
import { tk } from './i18n';
import { ALEX_RGBA, STEVE_RGBA } from './default-skins';

export const SKIN_SIZE = 64;

export function createCanvas(w = 64, h = 64): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

export function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(tk('err.image.load')));
    img.src = src;
  });
}

/** Зеркальное копирование конечности (для старых скинов 64×32) */
function mirrorLimb(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sx: number, sy: number, dx: number, dy: number) {
  // грани конечности 4×12×4: top(4,0) bottom(8,0) right(0,4) front(4,4) left(8,4) back(12,4)
  const faces: [number, number, number, number, number, number][] = [
    // sx, sy, w, h, dx, dy  (относительно начала конечности), с заменой right<->left
    [4, 0, 4, 4, 4, 0],
    [8, 0, 4, 4, 8, 0],
    [0, 4, 4, 12, 8, 4],
    [4, 4, 4, 12, 4, 4],
    [8, 4, 4, 12, 0, 4],
    [12, 4, 4, 12, 12, 4],
  ];
  for (const [fx, fy, w, h, tx, ty] of faces) {
    ctx.save();
    ctx.translate(dx + tx + w, dy + ty);
    ctx.scale(-1, 1);
    ctx.drawImage(src, sx + fx, sy + fy, w, h, 0, 0, w, h);
    ctx.restore();
  }
}

/** Приводит любое изображение скина к холсту 64×64 */
export function normalizeToCanvas(img: CanvasImageSource, w: number, h: number): HTMLCanvasElement {
  const c = createCanvas(64, 64);
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  if (h === 32) {
    ctx.drawImage(img, 0, 0);
    mirrorLimb(ctx, c, 0, 16, 16, 48); // правая нога -> левая
    mirrorLimb(ctx, c, 40, 16, 32, 48); // правая рука -> левая
  } else {
    ctx.drawImage(img, 0, 0, w, h, 0, 0, 64, 64);
  }
  return c;
}

export async function dataUrlToSkinCanvas(dataUrl: string): Promise<HTMLCanvasElement> {
  const img = await loadImage(dataUrl);
  return normalizeToCanvas(img, img.naturalWidth, img.naturalHeight);
}

/** Стандартный скин: оригинальные текстуры Steve (classic) и Alex (slim) */
export function paintDefaultSkin(canvas: HTMLCanvasElement, model: SkinModel = 'classic') {
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const raw = atob(model === 'slim' ? ALEX_RGBA : STEVE_RGBA);
  const data = new Uint8ClampedArray(raw.length);
  for (let i = 0; i < raw.length; i++) data[i] = raw.charCodeAt(i);
  ctx.putImageData(new ImageData(data, 64, 64), 0, 0);
}

export function floodFill(ctx: CanvasRenderingContext2D, sx: number, sy: number, color: [number, number, number, number]) {
  const img = ctx.getImageData(0, 0, 64, 64);
  const d = img.data;
  const idx = (x: number, y: number) => (y * 64 + x) * 4;
  const i0 = idx(sx, sy);
  const target = [d[i0], d[i0 + 1], d[i0 + 2], d[i0 + 3]];
  if (target.every((v, i) => v === color[i])) return;
  const same = (i: number) => d[i] === target[0] && d[i + 1] === target[1] && d[i + 2] === target[2] && d[i + 3] === target[3];
  const stack = [[sx, sy]];
  while (stack.length) {
    const [x, y] = stack.pop()!;
    if (x < 0 || y < 0 || x > 63 || y > 63) continue;
    const i = idx(x, y);
    if (!same(i)) continue;
    d[i] = color[0];
    d[i + 1] = color[1];
    d[i + 2] = color[2];
    d[i + 3] = color[3];
    stack.push([x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]);
  }
  ctx.putImageData(img, 0, 0);
}

export function hexToRgba(hex: string, alpha = 255): [number, number, number, number] {
  const h = hex.replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.padEnd(6, '0');
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16), alpha];
}

export function rgbToHex(r: number, g: number, b: number) {
  return '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
}

/** Пиксель относится к слою «оверлей» (шляпа, куртка, рукава, штаны) */
export function isOverlayPixel(x: number, y: number) {
  return (y < 16 && x >= 32) || (y >= 32 && y < 48 && x < 56) || (y >= 48 && (x < 16 || x >= 48));
}

/** Пиксель вообще принадлежит какой-либо части скина */
export function isUsedPixel(x: number, y: number) {
  if (y < 16) return x < 64;
  if (y < 32) return x < 56;
  if (y < 48) return x < 56;
  return x < 64;
}

/**
 * JPEG не поддерживает прозрачность: второй слой (шляпа, куртка и т. п.)
 * становится сплошным фоном. Убираем из слоя-оверлея пиксели цвета фона
 * (самый частый цвет оверлея, если он занимает заметную долю).
 * Возвращает true, если что-то было очищено.
 */
export function stripOpaqueOverlay(canvas: HTMLCanvasElement): boolean {
  const ctx = canvas.getContext('2d')!;
  const img = ctx.getImageData(0, 0, 64, 64);
  const d = img.data;
  const counts = new Map<number, number>();
  let total = 0;
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      if (!isOverlayPixel(x, y)) continue;
      const i = (y * 64 + x) * 4;
      // квантуем, чтобы артефакты сжатия JPEG не дробили цвет фона
      const key = ((d[i] >> 4) << 8) | ((d[i + 1] >> 4) << 4) | (d[i + 2] >> 4);
      counts.set(key, (counts.get(key) || 0) + 1);
      total++;
    }
  let bgKey = -1;
  let best = 0;
  counts.forEach((n, k) => {
    if (n > best) {
      best = n;
      bgKey = k;
    }
  });
  if (bgKey < 0 || best < total * 0.3) return false;
  const br = ((bgKey >> 8) & 15) * 16 + 8;
  const bg = ((bgKey >> 4) & 15) * 16 + 8;
  const bb = (bgKey & 15) * 16 + 8;
  let changed = false;
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) {
      if (!isOverlayPixel(x, y)) continue;
      const i = (y * 64 + x) * 4;
      if (Math.abs(d[i] - br) + Math.abs(d[i + 1] - bg) + Math.abs(d[i + 2] - bb) <= 60) {
        d[i + 3] = 0;
        changed = true;
      }
    }
  if (changed) ctx.putImageData(img, 0, 0);
  return changed;
}

/** Плоский вид персонажа спереди (16×32 px) — для карточек библиотеки */
export function renderFront(skin: HTMLCanvasElement, model: SkinModel): HTMLCanvasElement {
  const out = createCanvas(16, 32);
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const arm = model === 'slim' ? 3 : 4;
  const part = (sx: number, sy: number, w: number, h: number, dx: number, dy: number) => ctx.drawImage(skin, sx, sy, w, h, dx, dy, w, h);
  // базовый слой
  part(8, 8, 8, 8, 4, 0); // голова
  part(20, 20, 8, 12, 4, 8); // тело
  part(44, 20, arm, 12, 4 - arm, 8); // правая рука (слева на экране)
  part(36, 52, arm, 12, 12, 8); // левая рука
  part(4, 20, 4, 12, 4, 20); // правая нога
  part(20, 52, 4, 12, 8, 20); // левая нога
  // второй слой
  part(40, 8, 8, 8, 4, 0);
  part(20, 36, 8, 12, 4, 8);
  part(44, 36, arm, 12, 4 - arm, 8);
  part(52, 52, arm, 12, 12, 8);
  part(4, 36, 4, 12, 4, 20);
  part(4, 52, 4, 12, 8, 20);
  return out;
}

/** Лицевая сторона плаща (10×16 px) из текстуры 64×32 (или кратной) */
export function renderCapeFront(img: HTMLImageElement): HTMLCanvasElement {
  const out = createCanvas(10, 16);
  const ctx = out.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const k = img.naturalWidth / 64 || 1;
  ctx.drawImage(img, 1 * k, 1 * k, 10 * k, 16 * k, 0, 0, 10, 16);
  return out;
}
