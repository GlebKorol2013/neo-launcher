import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createCanvas, dataUrlToSkinCanvas, loadImage, paintDefaultSkin } from '../lib/skin';
import type { Account, SkinEntry, SkinModel } from '../lib/types';
import { api } from '../lib/api';
import { cn } from '../utils/cn';
import { useI18n } from '../lib/i18n';

/** Геометрия «коробки» Minecraft с правильной UV-раскладкой скина */
function boxGeo(w: number, h: number, d: number, u: number, v: number, inflate = 0) {
  const g = new THREE.BoxGeometry(w + inflate * 2, h + inflate * 2, d + inflate * 2);
  const uv = g.attributes.uv as THREE.BufferAttribute;
  // порядок граней BoxGeometry: +x, -x, +y, -y, +z, -z
  const rects: [number, number, number, number][] = [
    [u + d + w, v + d, d, h], // +x — левая сторона персонажа
    [u, v + d, d, h], // -x — правая сторона
    [u + d, v, w, d], // верх
    [u + d + w, v, w, d], // низ
    [u + d, v + d, w, h], // перед
    [u + d + w + d, v + d, w, h], // зад
  ];
  rects.forEach(([x, y, rw, rh], i) => {
    const u0 = x / 64;
    const u1 = (x + rw) / 64;
    const v0 = 1 - y / 64;
    const v1 = 1 - (y + rh) / 64;
    uv.setXY(i * 4 + 0, u0, v0);
    uv.setXY(i * 4 + 1, u1, v0);
    uv.setXY(i * 4 + 2, u0, v1);
    uv.setXY(i * 4 + 3, u1, v1);
  });
  uv.needsUpdate = true;
  return g;
}

interface Parts {
  root: THREE.Group;
  head: THREE.Group;
  rArm: THREE.Group;
  lArm: THREE.Group;
  rLeg: THREE.Group;
  lLeg: THREE.Group;
}

function buildPlayer(tex: THREE.Texture, slim: boolean): Parts {
  const baseMat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.05 });
  const overMat = new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.05, side: THREE.DoubleSide });
  const root = new THREE.Group();
  const armW = slim ? 3 : 4;
  const part = (w: number, h: number, d: number, u: number, v: number, ou: number, ov: number, pivot: [number, number, number], offY: number, infl: number) => {
    const g = new THREE.Group();
    g.position.set(...pivot);
    const base = new THREE.Mesh(boxGeo(w, h, d, u, v), baseMat);
    const over = new THREE.Mesh(boxGeo(w, h, d, ou, ov, infl), overMat);
    base.position.y = offY;
    over.position.y = offY;
    g.add(base, over);
    root.add(g);
    return g;
  };
  const head = part(8, 8, 8, 0, 0, 32, 0, [0, 24, 0], 4, 0.5);
  part(8, 12, 4, 16, 16, 16, 32, [0, 24, 0], -6, 0.25);
  const rArm = part(armW, 12, 4, 40, 16, 40, 32, [-(4 + armW / 2), 24, 0], -6, 0.25);
  const lArm = part(armW, 12, 4, 32, 48, 48, 48, [4 + armW / 2, 24, 0], -6, 0.25);
  const rLeg = part(4, 12, 4, 0, 16, 0, 32, [-2, 12, 0], -6, 0.25);
  const lLeg = part(4, 12, 4, 16, 48, 0, 48, [2, 12, 0], -6, 0.25);
  root.position.y = -16;
  return { root, head, rArm, lArm, rLeg, lLeg };
}

interface Props {
  canvas?: HTMLCanvasElement | null;
  dataUrl?: string;
  model: SkinModel;
  tick?: number;
  className?: string;
  autoRotate?: boolean;
  animate?: boolean;
  initialYaw?: number;
}

export function SkinViewer({ canvas, dataUrl, model, tick = 0, className, autoRotate = false, animate = false, initialYaw = -0.55 }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const ctl = useRef<{ draw: () => void; setSource: (c: HTMLCanvasElement) => void; setModel: (m: SkinModel) => void; flags: { autoRotate: boolean; animate: boolean } } | null>(null);
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      setFailed(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    el.appendChild(renderer.domElement);
    renderer.domElement.style.cssText = 'width:100%;height:100%;display:block;touch-action:none;cursor:grab';

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(28, 1, 1, 400);
    camera.position.set(0, 2, 100);
    camera.lookAt(0, 0, 0);
    scene.add(new THREE.AmbientLight(0xffffff, 1.5));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(-20, 40, 60);
    scene.add(dir);

    const texCanvas = createCanvas();
    const texture = new THREE.CanvasTexture(texCanvas);
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.colorSpace = THREE.SRGBColorSpace;

    let source: HTMLCanvasElement | null = null;
    let parts: Parts | null = null;
    let modelNow: SkinModel = 'classic';
    const pivot = new THREE.Group();
    pivot.rotation.y = initialYaw;
    scene.add(pivot);

    const rebuild = (m: SkinModel) => {
      modelNow = m;
      if (parts) {
        pivot.remove(parts.root);
        parts.root.traverse((o) => {
          if (o instanceof THREE.Mesh) o.geometry.dispose();
        });
      }
      parts = buildPlayer(texture, m === 'slim');
      pivot.add(parts.root);
    };
    rebuild('classic');

    const draw = () => {
      const ctx = texCanvas.getContext('2d')!;
      ctx.clearRect(0, 0, 64, 64);
      if (source) ctx.drawImage(source, 0, 0);
      texture.needsUpdate = true;
    };

    const flags = { autoRotate, animate };
    ctl.current = {
      draw,
      setSource: (c) => {
        source = c;
        draw();
      },
      setModel: (m) => m !== modelNow && rebuild(m),
      flags,
    };

    // управление мышью
    let dragging = false;
    let lx = 0;
    let ly = 0;
    const dom = renderer.domElement;
    const down = (e: PointerEvent) => {
      dragging = true;
      lx = e.clientX;
      ly = e.clientY;
      dom.setPointerCapture(e.pointerId);
      dom.style.cursor = 'grabbing';
    };
    const move = (e: PointerEvent) => {
      if (!dragging) return;
      pivot.rotation.y += (e.clientX - lx) * 0.012;
      pivot.rotation.x = Math.max(-0.7, Math.min(0.7, pivot.rotation.x + (e.clientY - ly) * 0.008));
      lx = e.clientX;
      ly = e.clientY;
    };
    const up = () => {
      dragging = false;
      dom.style.cursor = 'grab';
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      camera.position.z = Math.max(55, Math.min(170, camera.position.z + e.deltaY * 0.06));
    };
    dom.addEventListener('pointerdown', down);
    dom.addEventListener('pointermove', move);
    dom.addEventListener('pointerup', up);
    dom.addEventListener('pointercancel', up);
    dom.addEventListener('wheel', wheel, { passive: false });

    const resize = () => {
      const w = el.clientWidth || 1;
      const h = el.clientHeight || 1;
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();

    let raf = 0;
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      if (!dragging && flags.autoRotate) pivot.rotation.y += 0.009;
      if (parts) {
        if (flags.animate) {
          const a = Math.sin(t / 280) * 0.65;
          parts.rArm.rotation.x = a;
          parts.lArm.rotation.x = -a;
          parts.rLeg.rotation.x = -a;
          parts.lLeg.rotation.x = a;
          parts.head.rotation.y = Math.sin(t / 900) * 0.3;
        } else {
          parts.rArm.rotation.x = parts.lArm.rotation.x = parts.rLeg.rotation.x = parts.lLeg.rotation.x = parts.head.rotation.y = 0;
        }
      }
      renderer.render(scene, camera);
    };
    raf = requestAnimationFrame(loop);

    // стартовая текстура — шаблон
    const tmp = createCanvas();
    paintDefaultSkin(tmp);
    ctl.current.setSource(tmp);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      dom.removeEventListener('pointerdown', down);
      dom.removeEventListener('pointermove', move);
      dom.removeEventListener('pointerup', up);
      dom.removeEventListener('pointercancel', up);
      dom.removeEventListener('wheel', wheel);
      if (parts) parts.root.traverse((o) => o instanceof THREE.Mesh && o.geometry.dispose());
      texture.dispose();
      renderer.dispose();
      if (dom.parentNode === el) el.removeChild(dom);
      ctl.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    ctl.current?.setModel(model);
  }, [model]);

  useEffect(() => {
    if (ctl.current) {
      ctl.current.flags.autoRotate = autoRotate;
      ctl.current.flags.animate = animate;
    }
  }, [autoRotate, animate]);

  useEffect(() => {
    if (canvas && ctl.current) {
      ctl.current.setSource(canvas);
    }
  }, [canvas]);

  useEffect(() => {
    ctl.current?.draw();
  }, [tick]);

  useEffect(() => {
    if (canvas) return;
    let alive = true;
    (async () => {
      try {
        if (!dataUrl) {
          const c = createCanvas();
          paintDefaultSkin(c);
          ctl.current?.setSource(c);
          return;
        }
        const c = await dataUrlToSkinCanvas(dataUrl);
        if (alive) ctl.current?.setSource(c);
      } catch {
        /* оставляем прежнюю текстуру */
      }
    })();
    return () => {
      alive = false;
    };
  }, [dataUrl, canvas]);

  if (failed) {
    return <div className={cn('flex items-center justify-center text-xs text-slate-500', className)}>{t('skin.noWebgl')}</div>;
  }
  return <div ref={host} className={cn('relative', className)} />;
}

/* ---------- миниатюра лица ---------- */
export function Face({ dataUrl, size = 40, className }: { dataUrl?: string; size?: number; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d')!;
      ctx.imageSmoothingEnabled = false;
      ctx.clearRect(0, 0, 8, 8);
      let src: CanvasImageSource;
      if (dataUrl) {
        try {
          src = await loadImage(dataUrl);
        } catch {
          return;
        }
      } else {
        const t = createCanvas();
        paintDefaultSkin(t);
        src = t;
      }
      if (!alive) return;
      ctx.drawImage(src, 8, 8, 8, 8, 0, 0, 8, 8);
      ctx.drawImage(src, 40, 8, 8, 8, 0, 0, 8, 8);
    })();
    return () => {
      alive = false;
    };
  }, [dataUrl]);
  return <canvas ref={ref} width={8} height={8} style={{ width: size, height: size }} className={cn('pixelated rounded-lg bg-black/30', className)} />;
}

/* ---------- получение скина аккаунта ---------- */
const urlCache = new Map<string, string>();

export function useAccountSkin(account: Account | null, skins: SkinEntry[]) {
  const [url, setUrl] = useState('');
  const offlineSkin = account?.type === 'offline' ? skins.find((s) => s.id === account.skinId) : undefined;
  useEffect(() => {
    let alive = true;
    if (!account) {
      setUrl('');
      return;
    }
    if (account.type === 'offline') {
      setUrl(offlineSkin?.dataUrl || '');
      return;
    }
    if (!account.skinUrl) {
      setUrl('');
      return;
    }
    const cached = urlCache.get(account.skinUrl);
    if (cached) {
      setUrl(cached);
      return;
    }
    api.skins
      .fetchUrl(account.skinUrl)
      .then((d) => {
        urlCache.set(account.skinUrl, d);
        if (alive) setUrl(d);
      })
      .catch(() => alive && setUrl(''));
    return () => {
      alive = false;
    };
  }, [account, offlineSkin]);
  const model: SkinModel = account?.type === 'offline' ? offlineSkin?.model || 'classic' : account?.model || 'classic';
  return { url, model };
}
