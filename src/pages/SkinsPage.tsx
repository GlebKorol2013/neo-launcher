import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, Download, Eraser, FilePlus2, Grid3x3, Layers, PaintBucket, Pencil, Pipette, Redo2, Save, Trash2, Undo2, Upload, UserCheck, Search, Rotate3d, Wand2 } from 'lucide-react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Button, Card, Field, SectionTitle, inputCls, Badge } from '../components/ui';
import { Dropdown } from '../components/Dropdown';
import { Face, SkinViewer, useAccountSkin } from '../components/SkinViewer';
import { createCanvas, dataUrlToSkinCanvas, floodFill, hexToRgba, isOverlayPixel, loadImage, normalizeToCanvas, paintDefaultSkin, renderCapeFront, renderFront, rgbToHex, stripOpaqueOverlay } from '../lib/skin';
import type { Account, Cape, SkinEntry, SkinModel } from '../lib/types';
import { tk, useI18n, type Key } from '../lib/i18n';
import { cn } from '../utils/cn';

type Tool = 'pencil' | 'eraser' | 'fill' | 'picker';
type LayerView = 'both' | 'base' | 'overlay';

const PALETTE = [
  '#000000', '#2b2b2b', '#555555', '#8a8a8a', '#c8c8c8', '#ffffff',
  '#f1c7a5', '#d9a07a', '#c9936f', '#a8714f', '#7a4b32', '#4a3322',
  '#e11d48', '#f97316', '#facc15', '#84cc16', '#22c55e', '#14b8a6',
  '#22d3ee', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899',
];

const SCALE = 8;

/** С чего открыть редактор */
interface EditorStart {
  entry?: SkinEntry;
  dataUrl?: string;
  model?: SkinModel;
  name?: string;
  targetId?: string;
}

const MAX_NAME = 40;

/** Чтение файла PNG/JPEG и приведение к холсту 64×64 (JPEG → PNG через canvas) */
async function readSkinFile(f: File): Promise<{ canvas: HTMLCanvasElement; name: string; jpegCleaned: boolean }> {
  const isPng = f.type === 'image/png' || /\.png$/i.test(f.name);
  const isJpeg = f.type === 'image/jpeg' || /\.jpe?g$/i.test(f.name);
  if (!isPng && !isJpeg) throw new Error(tk('skin.err.type'));
  const url = await new Promise<string>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(String(fr.result));
    fr.onerror = () => rej(new Error(tk('skin.err.read')));
    fr.readAsDataURL(f);
  });
  const img = await loadImage(url);
  if (img.naturalWidth !== 64 || (img.naturalHeight !== 64 && img.naturalHeight !== 32))
    throw new Error(tk('skin.err.size', { w: img.naturalWidth, h: img.naturalHeight }));
  const canvas = normalizeToCanvas(img, img.naturalWidth, img.naturalHeight);
  const jpegCleaned = isJpeg ? stripOpaqueOverlay(canvas) : false;
  const name = f.name.replace(/\.(png|jpe?g)$/i, '').slice(0, MAX_NAME);
  return { canvas, name, jpegCleaned };
}

function SkinEditor({ start, onBack }: { start: EditorStart; onBack: () => void }) {
  const app = useApp();
  const { t } = useI18n();
  const { skins, accounts, account, notify } = app;
  const accSkin = useAccountSkin(account, skins);

  const skinCanvas = useMemo(() => {
    const c = createCanvas();
    paintDefaultSkin(c);
    return c;
  }, []);
  const checker = useMemo(() => {
    const c = createCanvas(64 * SCALE, 64 * SCALE);
    const x = c.getContext('2d')!;
    for (let py = 0; py < 64; py++)
      for (let px = 0; px < 64; px++) {
        x.fillStyle = (px + py) % 2 ? '#1a1e2a' : '#242528';
        x.fillRect(px * SCALE, py * SCALE, SCALE, SCALE);
      }
    return c;
  }, []);

  const displayRef = useRef<HTMLCanvasElement>(null);
  const undoRef = useRef<ImageData[]>([]);
  const redoRef = useRef<ImageData[]>([]);
  const strokeRef = useRef<{ x: number; y: number } | null>(null);

  const [tick, setTick] = useState(0);
  const [tool, setTool] = useState<Tool>('pencil');
  const [color, setColor] = useState('#16b3b3');
  const [recent, setRecent] = useState<string[]>([]);
  const [brush, setBrush] = useState(1);
  const [layer, setLayer] = useState<LayerView>('both');
  const [grid, setGrid] = useState(true);
  const [hover, setHover] = useState<{ x: number; y: number } | null>(null);
  const [name, setName] = useState(start.entry?.name || start.name || t('skin.defaultName'));
  const [model, setModel] = useState<SkinModel>('classic');
  const [editingId, setEditingId] = useState('');
  const [nick, setNick] = useState('');
  const [busy, setBusy] = useState('');
  const [target, setTarget] = useState(start.targetId || '');
  const [animate, setAnimate] = useState(false);
  const [histVer, setHistVer] = useState(0);
  const fileRef = useRef<HTMLInputElement>(null);

  const bump = useCallback(() => setTick((t) => t + 1), []);

  /* ---------- отрисовка ---------- */
  useEffect(() => {
    const c = displayRef.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(checker, 0, 0);
    ctx.drawImage(skinCanvas, 0, 0, 64 * SCALE, 64 * SCALE);
    if (layer !== 'both') {
      ctx.fillStyle = 'rgba(26,28,30,0.78)';
      for (let y = 0; y < 64; y++)
        for (let x = 0; x < 64; x++) {
          const ov = isOverlayPixel(x, y);
          if ((layer === 'base' && ov) || (layer === 'overlay' && !ov)) ctx.fillRect(x * SCALE, y * SCALE, SCALE, SCALE);
        }
    }
    if (grid) {
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        ctx.moveTo(i * SCALE + 0.5, 0);
        ctx.lineTo(i * SCALE + 0.5, 64 * SCALE);
        ctx.moveTo(0, i * SCALE + 0.5);
        ctx.lineTo(64 * SCALE, i * SCALE + 0.5);
      }
      ctx.stroke();
      ctx.strokeStyle = 'rgba(52,240,176,0.18)';
      ctx.beginPath();
      for (let i = 0; i <= 64; i += 8) {
        ctx.moveTo(i * SCALE + 0.5, 0);
        ctx.lineTo(i * SCALE + 0.5, 64 * SCALE);
        ctx.moveTo(0, i * SCALE + 0.5);
        ctx.lineTo(64 * SCALE, i * SCALE + 0.5);
      }
      ctx.stroke();
    }
    if (hover) {
      const n = tool === 'pencil' || tool === 'eraser' ? brush : 1;
      const off = Math.floor(n / 2);
      ctx.strokeStyle = '#34f0b0';
      ctx.lineWidth = 2;
      ctx.strokeRect((hover.x - off) * SCALE + 1, (hover.y - off) * SCALE + 1, n * SCALE - 2, n * SCALE - 2);
    }
  }, [tick, layer, grid, hover, brush, tool, checker, skinCanvas]);

  /* ---------- история ---------- */
  const snapshot = () => skinCanvas.getContext('2d')!.getImageData(0, 0, 64, 64);
  const pushHistory = () => {
    undoRef.current.push(snapshot());
    if (undoRef.current.length > 60) undoRef.current.shift();
    redoRef.current = [];
    setHistVer((v) => v + 1);
  };
  const undo = useCallback(() => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(skinCanvas.getContext('2d')!.getImageData(0, 0, 64, 64));
    skinCanvas.getContext('2d')!.putImageData(prev, 0, 0);
    setHistVer((v) => v + 1);
    bump();
  }, [skinCanvas, bump]);
  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current.push(skinCanvas.getContext('2d')!.getImageData(0, 0, 64, 64));
    skinCanvas.getContext('2d')!.putImageData(next, 0, 0);
    setHistVer((v) => v + 1);
    bump();
  }, [skinCanvas, bump]);

  /* ---------- рисование ---------- */
  const pos = (e: React.PointerEvent) => {
    const r = displayRef.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(63, Math.floor(((e.clientX - r.left) / r.width) * 64))),
      y: Math.max(0, Math.min(63, Math.floor(((e.clientY - r.top) / r.height) * 64))),
    };
  };

  const dab = (x: number, y: number) => {
    const ctx = skinCanvas.getContext('2d')!;
    const off = Math.floor(brush / 2);
    for (let dy = 0; dy < brush; dy++)
      for (let dx = 0; dx < brush; dx++) {
        const px = x + dx - off;
        const py = y + dy - off;
        if (px < 0 || py < 0 || px > 63 || py > 63) continue;
        if (tool === 'eraser') ctx.clearRect(px, py, 1, 1);
        else {
          ctx.clearRect(px, py, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(px, py, 1, 1);
        }
      }
  };

  const line = (x0: number, y0: number, x1: number, y1: number) => {
    const dx = Math.abs(x1 - x0);
    const dy = -Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      dab(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) {
        err += dy;
        x0 += sx;
      }
      if (e2 <= dx) {
        err += dx;
        y0 += sy;
      }
    }
  };

  const remember = (c: string) => setRecent((r) => [c, ...r.filter((x) => x !== c)].slice(0, 10));

  const pick = (x: number, y: number) => {
    const d = skinCanvas.getContext('2d')!.getImageData(x, y, 1, 1).data;
    if (d[3] === 0) return false;
    setColor(rgbToHex(d[0], d[1], d[2]));
    return true;
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    const { x, y } = pos(e);
    displayRef.current!.setPointerCapture(e.pointerId);
    if (tool === 'picker' || e.altKey || e.button === 2) {
      if (pick(x, y) && tool === 'picker') setTool('pencil');
      return;
    }
    pushHistory();
    if (tool === 'fill') {
      floodFill(skinCanvas.getContext('2d')!, x, y, hexToRgba(color));
      remember(color);
      bump();
      return;
    }
    strokeRef.current = { x, y };
    dab(x, y);
    if (tool === 'pencil') remember(color);
    bump();
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y } = pos(e);
    setHover((h) => (h && h.x === x && h.y === y ? h : { x, y }));
    const s = strokeRef.current;
    if (s) {
      line(s.x, s.y, x, y);
      strokeRef.current = { x, y };
      bump();
    }
  };
  const onUp = () => {
    strokeRef.current = null;
  };

  /* горячие клавиши */
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.shiftKey ? redo() : undo();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (!e.ctrlKey && !e.metaKey) {
        const k = e.key.toLowerCase();
        if (k === 'b') setTool('pencil');
        if (k === 'e') setTool('eraser');
        if (k === 'g') setTool('fill');
        if (k === 'i') setTool('picker');
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [undo, redo]);

  /* ---------- загрузка в холст ---------- */
  const putCanvas = (src: HTMLCanvasElement, keepHistory = false) => {
    if (!keepHistory) {
      undoRef.current = [];
      redoRef.current = [];
    } else pushHistory();
    const ctx = skinCanvas.getContext('2d')!;
    ctx.clearRect(0, 0, 64, 64);
    ctx.drawImage(src, 0, 0);
    setHistVer((v) => v + 1);
    bump();
  };

  const newSkin = () => {
    const c = createCanvas();
    paintDefaultSkin(c);
    putCanvas(c, true);
    setEditingId('');
    setName(t('skin.defaultName'));
    setModel('classic');
  };

  const loadEntry = async (s: SkinEntry) => {
    putCanvas(await dataUrlToSkinCanvas(s.dataUrl));
    setEditingId(s.id);
    setName(s.name);
    setModel(s.model);
  };

  /* открыть редактор с выбранным скином */
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        if (start.entry) {
          const c = await dataUrlToSkinCanvas(start.entry.dataUrl);
          if (!alive) return;
          putCanvas(c);
          setEditingId(start.entry.id);
          setName(start.entry.name);
          setModel(start.entry.model);
        } else if (start.dataUrl) {
          const c = await dataUrlToSkinCanvas(start.dataUrl);
          if (!alive) return;
          putCanvas(c);
          if (start.model) setModel(start.model);
        }
      } catch (e) {
        notify((e as Error).message, 'error');
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const importFile = async (f: File) => {
    try {
      const r = await readSkinFile(f);
      putCanvas(r.canvas, true);
      setName(r.name || t('skin.imported'));
      setEditingId('');
      notify(tk(r.jpegCleaned ? 'skin.importedJpeg' : 'skin.importedOk'), 'success');
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  };

  const loadByNick = async () => {
    if (!nick.trim()) return;
    setBusy('nick');
    try {
      const r = await api.skins.fetchByName(nick.trim());
      putCanvas(await dataUrlToSkinCanvas(r.dataUrl), true);
      setModel(r.model);
      setName(r.name);
      setEditingId('');
      notify(tk('skin.byNickOk', { name: r.name }), 'success');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const takeAccountSkin = async () => {
    if (!accSkin.url) return;
    putCanvas(await dataUrlToSkinCanvas(accSkin.url), true);
    setModel(accSkin.model);
    setName(account?.name || t('skin.accountSkin'));
    setEditingId('');
  };

  const exportPng = () => {
    const a = document.createElement('a');
    a.href = skinCanvas.toDataURL('image/png');
    a.download = (name || 'skin').replace(/[\\/:*?"<>|]+/g, '_') + '.png';
    a.click();
  };

  const save = async (): Promise<SkinEntry | null> => {
    setBusy('save');
    try {
      const s = await api.skins.save({ id: editingId || undefined, name: name.trim() || t('skin.defaultName'), model, dataUrl: skinCanvas.toDataURL('image/png') });
      setEditingId(s.id);
      app.setSkins(await api.skins.list());
      notify(tk('skin.saved'), 'success');
      return s;
    } catch (e) {
      notify((e as Error).message, 'error');
      return null;
    } finally {
      setBusy('');
    }
  };

  const targetAcc = accounts.find((a) => a.id === target) || account;
  const apply = async () => {
    if (!targetAcc) return notify(tk('skin.noTarget'), 'error');
    setBusy('apply');
    try {
      if (targetAcc.type === 'offline') {
        const s = await save();
        if (!s) return;
        app.setAccounts(await api.accounts.setSkin(targetAcc.id, s.id));
        notify(tk('skin.appliedOffline', { name: targetAcc.name }), 'success');
      } else {
        app.setAccounts(await api.skins.uploadMicrosoft({ accountId: targetAcc.id, dataUrl: skinCanvas.toDataURL('image/png'), model }));
        notify(tk('skin.appliedMs'), 'success');
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const removeEntry = async (id: string) => {
    app.setSkins(await api.skins.remove(id));
    app.refreshAccounts();
    if (id === editingId) setEditingId('');
  };

  const tools: { id: Tool; icon: typeof Pencil; label: Key; key: string }[] = [
    { id: 'pencil', icon: Pencil, label: 'skin.tool.pencil', key: 'B' },
    { id: 'eraser', icon: Eraser, label: 'skin.tool.eraser', key: 'E' },
    { id: 'fill', icon: PaintBucket, label: 'skin.tool.fill', key: 'G' },
    { id: 'picker', icon: Pipette, label: 'skin.tool.picker', key: 'I' },
  ];

  void histVer;
  return (
    <div className="fade grid h-full grid-cols-[250px_minmax(0,1fr)_340px] gap-4 overflow-hidden p-5">
      {/* левая колонка */}
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pe-1">
        <Button size="sm" variant="ghost" className="justify-start" onClick={onBack}>
          <ArrowLeft className="h-3.5 w-3.5 rtl:rotate-180" /> {t('skin.backToLibrary')}
        </Button>
        <Card className="p-3.5">
          <SectionTitle>{t('skin.tools')}</SectionTitle>
          <div className="grid grid-cols-4 gap-1.5">
            {tools.map((x) => (
              <button
                key={x.id}
                title={`${t(x.label)} (${x.key})`}
                onClick={() => setTool(x.id)}
                className={cn('no-drag flex h-11 items-center justify-center rounded-lg border transition', tool === x.id ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200' : 'border-white/[0.07] text-slate-400 hover:bg-white/[0.06] hover:text-white')}
              >
                <x.icon className="h-[18px] w-[18px]" />
              </button>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between text-xs text-slate-400">
            <span>{t('skin.brush')}</span>
            <div className="flex gap-1">
              {[1, 2, 3].map((n) => (
                <button key={n} onClick={() => setBrush(n)} className={cn('no-drag h-7 w-7 rounded-md border text-xs', brush === n ? 'border-emerald-400/50 bg-emerald-400/15 text-emerald-200' : 'border-white/10 hover:bg-white/5')}>
                  {n}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-3 flex gap-1.5">
            <Button size="sm" variant="soft" className="flex-1" onClick={undo} disabled={!undoRef.current.length} title={t('skin.undo') + ' (Ctrl+Z)'}>
              <Undo2 className="h-3.5 w-3.5" />
            </Button>
            <Button size="sm" variant="soft" className="flex-1" onClick={redo} disabled={!redoRef.current.length} title={t('skin.redo') + ' (Ctrl+Y)'}>
              <Redo2 className="h-3.5 w-3.5" />
            </Button>
          </div>
        </Card>

        <Card className="p-3.5">
          <SectionTitle>{t('skin.color')}</SectionTitle>
          <div className="flex items-center gap-2.5">
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="h-10 w-12 shrink-0" />
            <input
              value={color}
              onChange={(e) => /^#[0-9a-fA-F]{0,6}$/.test(e.target.value) && setColor(e.target.value)}
              dir="ltr"
              className={cn(inputCls, 'h-10 font-mono uppercase')}
              maxLength={7}
            />
          </div>
          <div className="mt-3 grid grid-cols-6 gap-1.5">
            {PALETTE.map((c) => (
              <button key={c} onClick={() => setColor(c)} style={{ background: c }} className={cn('no-drag aspect-square rounded-md border transition hover:scale-110', color.toLowerCase() === c ? 'border-white ring-1 ring-white' : 'border-white/15')} />
            ))}
          </div>
          {recent.length > 0 && (
            <>
              <div className="mb-1.5 mt-3 text-[10px] uppercase tracking-wider text-slate-500">{t('skin.recent')}</div>
              <div className="flex flex-wrap gap-1.5">
                {recent.map((c) => (
                  <button key={c} onClick={() => setColor(c)} style={{ background: c }} className="no-drag h-6 w-6 rounded-md border border-white/15 hover:scale-110" />
                ))}
              </div>
            </>
          )}
        </Card>

        <Card className="p-3.5">
          <SectionTitle
            right={
              <button onClick={newSkin} className="no-drag flex items-center gap-1 text-[11px] text-slate-400 hover:text-white">
                <FilePlus2 className="h-3.5 w-3.5" /> {t('skin.new')}
              </button>
            }
          >
            {t('skin.library')}
          </SectionTitle>
          {skins.length === 0 ? (
            <p className="text-xs text-slate-500">{t('skin.libraryEmptyShort')}</p>
          ) : (
            <div className="grid grid-cols-3 gap-2">
              {skins.map((s) => (
                <div key={s.id} className="group relative">
                  <button onClick={() => loadEntry(s)} title={s.name} className={cn('no-drag block w-full rounded-lg border p-1.5 transition hover:bg-white/[0.06]', editingId === s.id ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-white/[0.07]')}>
                    <Face dataUrl={s.dataUrl} size={52} className="mx-auto" />
                    <div className="mt-1 truncate text-center text-[10px] text-slate-400">{s.name}</div>
                  </button>
                  <button onClick={() => removeEntry(s.id)} title={t('common.delete')} className="no-drag absolute -end-1 -top-1 hidden h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-white group-hover:flex">
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* центр — холст */}
      <div className="flex min-h-0 min-w-0 flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border border-white/[0.08] bg-black/20 p-0.5">
            {(
              [
                ['both', 'skin.layer.both'],
                ['base', 'skin.layer.base'],
                ['overlay', 'skin.layer.overlay'],
              ] as [LayerView, Key][]
            ).map(([id, label]) => (
              <button key={id} onClick={() => setLayer(id)} className={cn('no-drag rounded-md px-2.5 py-1.5 text-xs font-medium transition', layer === id ? 'bg-white/[0.12] text-white' : 'text-slate-400 hover:text-white')}>
                {id === 'both' && <Layers className="me-1 inline h-3 w-3" />}
                {t(label)}
              </button>
            ))}
          </div>
          <Button size="sm" variant={grid ? 'soft' : 'ghost'} onClick={() => setGrid((g) => !g)}>
            <Grid3x3 className="h-3.5 w-3.5" /> {t('skin.grid')}
          </Button>
          <div className="ms-auto font-mono text-[11px] text-slate-500">{hover ? `x ${hover.x} · y ${hover.y}${isOverlayPixel(hover.x, hover.y) ? ' · ' + t('skin.overlayLower') : ''}` : t('skin.pickerHint')}</div>
        </div>
        <div className="flex min-h-0 flex-1 items-center justify-center rounded-2xl border border-white/[0.07] bg-black/25 p-3">
          <canvas
            ref={displayRef}
            width={64 * SCALE}
            height={64 * SCALE}
            onPointerDown={onDown}
            onPointerMove={onMove}
            onPointerUp={onUp}
            onPointerLeave={() => setHover(null)}
            onContextMenu={(e) => e.preventDefault()}
            dir="ltr"
            className="pixelated no-drag touch-none rounded-lg"
            style={{ width: 'min(100%, calc(100vh - 220px))', aspectRatio: '1', cursor: tool === 'picker' ? 'copy' : 'crosshair' }}
          />
        </div>
      </div>

      {/* правая колонка */}
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pe-1">
        <Card className="relative h-[300px] shrink-0 overflow-hidden p-0">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(139,92,246,0.18),transparent_65%)]" />
          <SkinViewer canvas={skinCanvas} tick={tick} model={model} animate={animate} className="h-full w-full" />
          <button onClick={() => setAnimate((a) => !a)} className="no-drag absolute end-2.5 top-2.5 flex items-center gap-1 rounded-lg bg-black/40 px-2 py-1 text-[11px] text-slate-300 backdrop-blur hover:text-white">
            <Rotate3d className="h-3 w-3" /> {animate ? t('skin.stand') : t('skin.animation')}
          </button>
        </Card>

        <Card className="space-y-3 p-3.5">
          <Field label={t('ver.name')}>
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={MAX_NAME} className={inputCls} />
          </Field>
          <div>
            <div className="mb-1.5 text-xs font-medium text-slate-400">{t('skin.armModel')}</div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['classic', 'Classic', 'Steve · 4 px'],
                  ['slim', 'Slim', 'Alex · 3 px'],
                ] as [SkinModel, string, string][]
              ).map(([id, l, s]) => (
                <button key={id} onClick={() => setModel(id)} className={cn('no-drag rounded-lg border px-3 py-2 text-start transition', model === id ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-white/[0.08] hover:bg-white/[0.05]')}>
                  <div className="text-sm text-slate-100">{l}</div>
                  <div className="text-[10px] text-slate-500">{s}</div>
                </button>
              ))}
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> {t('skin.import')}
            </Button>
            <Button size="sm" onClick={exportPng}>
              <Download className="h-3.5 w-3.5" /> {t('skin.download')}
            </Button>
          </div>
          <input ref={fileRef} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) importFile(f); e.target.value = ''; }} />
          <div className="flex gap-1.5">
            <input value={nick} onChange={(e) => setNick(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && loadByNick()} placeholder={t('skin.byNickPh')} className={cn(inputCls, 'h-9 text-xs')} />
            <Button size="sm" onClick={loadByNick} loading={busy === 'nick'} disabled={!nick.trim()}>
              {busy !== 'nick' && <Search className="h-3.5 w-3.5" />}
            </Button>
          </div>
          {accSkin.url && (
            <Button size="sm" variant="ghost" className="w-full" onClick={takeAccountSkin}>
              {t('skin.loadAccountSkin', { name: account?.name || '' })}
            </Button>
          )}
        </Card>

        <Card className="space-y-3 p-3.5">
          <Button variant="soft" className="w-full" onClick={save} loading={busy === 'save'}>
            {busy !== 'save' && <Save className="h-4 w-4" />} {editingId ? t('skin.updateInLibrary') : t('skin.saveToLibrary')}
          </Button>
          <div className="border-t border-white/[0.06] pt-3">
            <div className="mb-1.5 text-xs font-medium text-slate-400">{t('skin.applyTo')}</div>
            <Dropdown
              up
              value={targetAcc?.id || ''}
              onChange={setTarget}
              placeholder={t('play.noProfiles')}
              options={accounts.map((a) => ({ value: a.id, label: a.name, sub: a.type === 'microsoft' ? t('skin.sub.ms') : t('skin.sub.offline'), right: a.type === 'microsoft' ? <Badge tone="violet">MS</Badge> : <Badge>{t('acc.offlineBadge')}</Badge> }))}
            />
            <Button variant="primary" className="mt-2.5 w-full" onClick={apply} loading={busy === 'apply'} disabled={!targetAcc}>
              {busy !== 'apply' && <UserCheck className="h-4 w-4" />} {t('skin.apply')}
            </Button>
            <p className="mt-2 text-[11px] leading-snug text-slate-500">
              {targetAcc?.type === 'microsoft'
                ? t('skin.note.ms')
                : t('skin.note.offline')}
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}

/* ======================================================================
 *  Вкладка «Скины»: персонаж выбранного профиля + библиотека скинов
 * ==================================================================== */

export function SkinsPage() {
  const [editor, setEditor] = useState<EditorStart | null>(null);
  if (editor) return <SkinEditor start={editor} onBack={() => setEditor(null)} />;
  return <SkinLibrary onEdit={setEditor} />;
}

/** Плоский вид персонажа спереди */
function BodyPreview({ dataUrl, model, className }: { dataUrl: string; model: SkinModel; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d')!;
      ctx.clearRect(0, 0, c.width, c.height);
      try {
        const skin = await dataUrlToSkinCanvas(dataUrl);
        if (!alive) return;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(renderFront(skin, model), 0, 0);
      } catch {
        /* битое изображение — оставляем пустым */
      }
    })();
    return () => {
      alive = false;
    };
  }, [dataUrl, model]);
  return <canvas ref={ref} width={16} height={32} className={cn('pixelated', className)} style={{ aspectRatio: '1 / 2' }} />;
}

/** Миниатюра плаща (лицевая сторона текстуры с серверов Mojang) */
function CapeThumb({ url }: { url: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const data = await api.skins.fetchUrl(url);
        const img = await loadImage(data);
        const c = ref.current;
        if (!alive || !c) return;
        const ctx = c.getContext('2d')!;
        ctx.imageSmoothingEnabled = false;
        ctx.clearRect(0, 0, 10, 16);
        ctx.drawImage(renderCapeFront(img), 0, 0);
      } catch {
        /* нет сети — остаётся пустая рамка */
      }
    })();
    return () => {
      alive = false;
    };
  }, [url]);
  return <canvas ref={ref} width={10} height={16} className="pixelated h-12 w-[30px] rounded-sm bg-black/30" />;
}

function SkinLibrary({ onEdit }: { onEdit: (s: EditorStart) => void }) {
  const app = useApp();
  const { t, tr } = useI18n();
  const { skins, accounts, account, notify } = app;
  const [targetId, setTargetId] = useState('');
  const target: Account | null = accounts.find((a) => a.id === targetId) || account;
  const current = useAccountSkin(target, skins);
  const [busy, setBusy] = useState('');
  const [nick, setNick] = useState('');
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [animate, setAnimate] = useState(true);
  const fileRef = useRef<HTMLInputElement>(null);

  /* плащи — только для аккаунтов Microsoft, реальный список из профиля Minecraft */
  const [capes, setCapes] = useState<Cape[] | null>(null);
  const [capesErr, setCapesErr] = useState('');
  const [activeCape, setActiveCape] = useState('');
  const capesLoad = useRef(0);
  const loadCapes = useCallback(async () => {
    const req = ++capesLoad.current;
    setCapes(null);
    setCapesErr('');
    if (!target || target.type !== 'microsoft' || target.expired) return;
    try {
      const r = await api.skins.capes(target.id);
      if (req !== capesLoad.current) return; // пришёл ответ для другого аккаунта
      setCapes(r.capes);
      setActiveCape(r.activeId || '');
    } catch (e) {
      if (req === capesLoad.current) setCapesErr((e as Error).message);
    }
  }, [target]);
  useEffect(() => {
    loadCapes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.id, target?.expired]);

  const capeReq = useRef(0);
  const chooseCape = async (capeId: string) => {
    if (!target || capeId === activeCape || busy) return;
    const prev = activeCape;
    const req = ++capeReq.current;
    setBusy('cape:' + capeId);
    setActiveCape(capeId); // сразу показываем выбор; при ошибке вернём прежний
    try {
      const r = await api.skins.setCape(target.id, capeId);
      if (req !== capeReq.current) return;
      setCapes(r.capes);
      setActiveCape(r.activeId || '');
      if (r.pending) notify(tk('skin.capePending'), 'info');
      else notify(tk(capeId ? 'skin.capeSet' : 'skin.capeHidden'), 'success');
    } catch (e) {
      if (req !== capeReq.current) return;
      setActiveCape(prev);
      notify((e as Error).message, 'error');
    } finally {
      if (req === capeReq.current) setBusy('');
    }
  };

  /** «Выбрать» — применить скин к профилю Minecraft */
  const choose = async (s: SkinEntry) => {
    if (!target) return notify(tk('skin.noTarget'), 'error');
    setBusy('use:' + s.id);
    try {
      if (target.type === 'offline') {
        app.setAccounts(await api.accounts.setSkin(target.id, s.id));
        notify(tk('skin.appliedOffline', { name: target.name }), 'success');
      } else {
        app.setAccounts(await api.skins.uploadMicrosoft({ accountId: target.id, dataUrl: s.dataUrl, model: s.model }));
        notify(tk('skin.appliedMs'), 'success');
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  /** Смена модели рук у текущего скина профиля */
  const changeModel = async (m: SkinModel) => {
    if (!target || m === current.model) return;
    setBusy('model');
    try {
      if (target.type === 'microsoft') {
        if (!current.url) throw new Error(tk('skin.err.noCurrent'));
        app.setAccounts(await api.skins.uploadMicrosoft({ accountId: target.id, dataUrl: current.url, model: m }));
        notify(tk('skin.modelChanged'), 'success');
      } else {
        const entry = skins.find((s) => s.id === target.skinId);
        if (!entry) throw new Error(tk('skin.err.noCurrent'));
        await api.skins.save({ id: entry.id, name: entry.name, model: m, dataUrl: entry.dataUrl });
        app.setSkins(await api.skins.list());
        notify(tk('skin.modelChanged'), 'success');
      }
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const importFiles = async (files: FileList) => {
    let last: SkinEntry | null = null;
    for (const f of Array.from(files)) {
      try {
        const r = await readSkinFile(f);
        last = await api.skins.save({ name: r.name || t('skin.imported'), model: 'classic', dataUrl: r.canvas.toDataURL('image/png') });
        notify(tk(r.jpegCleaned ? 'skin.importedJpeg' : 'skin.importedToLibrary', { name: last.name }), 'success');
      } catch (e) {
        notify(tk('skin.err.file', { file: f.name, reason: (e as Error).message }), 'error');
      }
    }
    if (last) app.setSkins(await api.skins.list());
  };

  const addByNick = async () => {
    if (!nick.trim()) return;
    setBusy('nick');
    try {
      const r = await api.skins.fetchByName(nick.trim());
      const canvas = await dataUrlToSkinCanvas(r.dataUrl);
      await api.skins.save({ name: r.name.slice(0, MAX_NAME), model: r.model, dataUrl: canvas.toDataURL('image/png') });
      app.setSkins(await api.skins.list());
      setNick('');
      notify(tk('skin.byNickSaved', { name: r.name }), 'success');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const rename = async () => {
    if (!renaming) return;
    const s = skins.find((x) => x.id === renaming.id);
    const name = renaming.name.trim().slice(0, MAX_NAME);
    setRenaming(null);
    if (!s || !name || name === s.name) return;
    try {
      await api.skins.save({ id: s.id, name, model: s.model, dataUrl: s.dataUrl });
      app.setSkins(await api.skins.list());
    } catch (e) {
      notify((e as Error).message, 'error');
    }
  };

  const remove = async (id: string) => {
    app.setSkins(await api.skins.remove(id));
    app.refreshAccounts();
  };

  const saveCurrent = async () => {
    if (!current.url || !target) return;
    setBusy('saveCurrent');
    try {
      await api.skins.save({ name: target.name.slice(0, MAX_NAME), model: current.model, dataUrl: current.url });
      app.setSkins(await api.skins.list());
      notify(tk('skin.saved'), 'success');
    } catch (e) {
      notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const openEditor = () => {
    const entry = target?.type === 'offline' ? skins.find((s) => s.id === target.skinId) : undefined;
    if (entry) onEdit({ entry, targetId: target?.id });
    else if (current.url) onEdit({ dataUrl: current.url, model: current.model, name: target?.name, targetId: target?.id });
    else onEdit({ targetId: target?.id });
  };

  const isActive = (s: SkinEntry) => target?.type === 'offline' && target.skinId === s.id;

  return (
    <div className="fade grid h-full grid-cols-[320px_minmax(0,1fr)] gap-5 overflow-hidden p-6">
      {/* слева — выбранный персонаж */}
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto pe-1">
        <Card className="p-3.5">
          <div className="mb-1.5 text-xs font-medium text-slate-400">{t('play.profile')}</div>
          <Dropdown
            value={target?.id || ''}
            onChange={setTargetId}
            placeholder={t('play.noProfiles')}
            options={accounts.map((a) => ({ value: a.id, label: a.name, sub: a.type === 'microsoft' ? 'Microsoft' : t('acc.offline'), right: a.type === 'microsoft' ? <Badge tone="violet">MS</Badge> : <Badge>{t('acc.offlineBadge')}</Badge> }))}
          />
        </Card>

        <Card className="relative h-[320px] shrink-0 overflow-hidden p-0">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_35%,rgba(139,92,246,0.18),transparent_65%)]" />
          <SkinViewer dataUrl={current.url || undefined} model={current.model} animate={animate} autoRotate={false} className="h-full w-full" />
          <button onClick={() => setAnimate((a) => !a)} className="no-drag absolute end-2.5 top-2.5 flex items-center gap-1 rounded-lg bg-black/40 px-2 py-1 text-[11px] text-slate-300 backdrop-blur hover:text-white">
            <Rotate3d className="h-3 w-3" /> {animate ? t('skin.stand') : t('skin.animation')}
          </button>
          <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 to-transparent px-3 pb-2.5 pt-6">
            <div className="truncate text-sm font-semibold text-white">{target?.name || t('side.noProfile')}</div>
            <div className="text-[11px] text-slate-400">{current.url ? (current.model === 'slim' ? 'Slim' : 'Classic') : t('skin.defaultSkinLabel')}</div>
          </div>
        </Card>

        <Button variant="primary" className="w-full" onClick={openEditor}>
          <Wand2 className="h-4 w-4" /> {t('skin.editor')}
        </Button>

        {target && (
          <Card className="space-y-3 p-3.5">
            <div>
              <div className="mb-1.5 text-xs font-medium text-slate-400">{t('skin.armModel')}</div>
              <div className="grid grid-cols-2 gap-1.5">
                {(['classic', 'slim'] as SkinModel[]).map((m) => (
                  <button
                    key={m}
                    disabled={busy === 'model' || !current.url || target.expired}
                    onClick={() => changeModel(m)}
                    className={cn('no-drag rounded-lg border px-3 py-2 text-start transition disabled:opacity-50', current.model === m && current.url ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-white/[0.08] hover:bg-white/[0.05]')}
                  >
                    <div className="text-sm text-slate-100">{m === 'slim' ? 'Slim' : 'Classic'}</div>
                    <div className="text-[10px] text-slate-500">{m === 'slim' ? 'Alex · 3 px' : 'Steve · 4 px'}</div>
                  </button>
                ))}
              </div>
              {!current.url && <p className="mt-1.5 text-[11px] text-slate-500">{t('skin.modelNeedsSkin')}</p>}
            </div>

            {current.url && target.type === 'microsoft' && (
              <Button size="sm" variant="ghost" className="w-full" loading={busy === 'saveCurrent'} onClick={saveCurrent}>
                {busy !== 'saveCurrent' && <Save className="h-3.5 w-3.5" />} {t('skin.saveCurrent')}
              </Button>
            )}

            <div className="border-t border-white/[0.06] pt-3">
              <div className="mb-1.5 text-xs font-medium text-slate-400">{t('skin.capes')}</div>
              {target.type !== 'microsoft' ? (
                <p className="text-[11px] leading-snug text-slate-500">{t('skin.capesMsOnly')}</p>
              ) : target.expired ? (
                <p className="text-[11px] leading-snug text-amber-300">{t('skin.capesExpired')}</p>
              ) : capesErr ? (
                <div className="space-y-2">
                  <p className="whitespace-pre-line break-words text-[11px] leading-snug text-rose-300">{tr(capesErr)}</p>
                  <Button size="sm" onClick={loadCapes}>{t('common.retry')}</Button>
                </div>
              ) : capes === null ? (
                <div className="h-14 animate-pulse rounded-lg bg-white/[0.04]" />
              ) : capes.length === 0 ? (
                <p className="text-[11px] leading-snug text-slate-500">{t('skin.capesNone')}</p>
              ) : (
                <div className="grid grid-cols-4 gap-1.5">
                  <button
                    onClick={() => chooseCape('')}
                    disabled={!!busy}
                    title={t('skin.capeNone')}
                    className={cn('no-drag flex flex-col items-center gap-1 rounded-lg border p-1.5 transition', !activeCape ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-white/[0.08] hover:bg-white/[0.05]')}
                  >
                    <div className="flex h-12 w-[30px] items-center justify-center rounded-sm border border-dashed border-white/15 text-slate-500">∅</div>
                    <span className="w-full truncate text-center text-[9px] text-slate-400">{t('skin.capeNone')}</span>
                  </button>
                  {capes.map((c) => (
                    <button
                      key={c.id}
                      onClick={() => chooseCape(c.id)}
                      disabled={!!busy}
                      title={c.alias}
                      className={cn('no-drag relative flex flex-col items-center gap-1 rounded-lg border p-1.5 transition', activeCape === c.id ? 'border-emerald-400/50 bg-emerald-400/10' : 'border-white/[0.08] hover:bg-white/[0.05]')}
                    >
                      <CapeThumb url={c.url} />
                      <span className="w-full truncate text-center text-[9px] text-slate-400">{c.alias || c.id.slice(0, 6)}</span>
                      {busy === 'cape:' + c.id && <span className="absolute inset-0 animate-pulse rounded-lg bg-white/10" />}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </Card>
        )}
      </div>

      {/* справа — библиотека */}
      <div className="flex min-h-0 flex-col">
        <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="font-pixel text-[30px] font-semibold uppercase leading-none text-white">{t('nav.skins')}</h1>
            <p className="mt-1 text-sm text-slate-400">{t('skin.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex gap-1.5">
              <input value={nick} onChange={(e) => setNick(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && addByNick()} placeholder={t('skin.byNickPh')} className={cn(inputCls, 'h-8 w-44 text-xs')} />
              <Button size="sm" onClick={addByNick} loading={busy === 'nick'} disabled={!nick.trim()} title={t('skin.byNickPh')}>
                {busy !== 'nick' && <Search className="h-3.5 w-3.5" />}
              </Button>
            </div>
            <Button size="sm" onClick={() => fileRef.current?.click()}>
              <Upload className="h-3.5 w-3.5" /> {t('skin.import')}
            </Button>
            <Button size="sm" variant="soft" onClick={() => onEdit({ targetId: target?.id })}>
              <FilePlus2 className="h-3.5 w-3.5" /> {t('skin.newSkin')}
            </Button>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg,.png,.jpg,.jpeg" multiple hidden onChange={(e) => { if (e.target.files?.length) importFiles(e.target.files); e.target.value = ''; }} />
          </div>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto pe-1">
          {skins.length === 0 ? (
            <Card className="flex flex-col items-center justify-center gap-3 p-10 text-center">
              <Upload className="h-8 w-8 text-slate-500" />
              <div className="text-sm font-medium text-slate-200">{t('skin.libraryEmpty')}</div>
              <div className="max-w-md text-xs leading-relaxed text-slate-500">{t('skin.libraryEmptyText')}</div>
            </Card>
          ) : (
            <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-3">
              {skins.map((s) => (
                <Card key={s.id} className={cn('group relative overflow-hidden p-0 transition', isActive(s) && 'border-emerald-400/40')}>
                  <div className="relative flex h-48 items-center justify-center bg-[radial-gradient(circle_at_50%_40%,rgba(52,240,176,0.08),transparent_70%)]">
                    <BodyPreview dataUrl={s.dataUrl} model={s.model} className="h-40" />
                    {isActive(s) && (
                      <span className="absolute start-2 top-2">
                        <Badge tone="green"><Check className="h-3 w-3" /> {t('skin.inUse')}</Badge>
                      </span>
                    )}
                    <button onClick={() => remove(s.id)} title={t('common.delete')} className="no-drag absolute end-2 top-2 hidden h-6 w-6 items-center justify-center rounded-full bg-rose-500/90 text-white group-hover:flex">
                      <Trash2 className="h-3 w-3" />
                    </button>
                    {/* при наведении: «Выбрать» и «Изменить» */}
                    <div className="absolute inset-x-0 bottom-0 flex translate-y-2 flex-col gap-1.5 bg-gradient-to-t from-black/80 via-black/60 to-transparent pointer-events-none p-2.5 pt-8 opacity-0 transition group-focus-within:pointer-events-auto group-hover:pointer-events-auto group-focus-within:translate-y-0 group-focus-within:opacity-100 group-hover:translate-y-0 group-hover:opacity-100">
                      <Button size="sm" variant="primary" className="w-full" loading={busy === 'use:' + s.id} disabled={!target || (!!busy && busy !== 'use:' + s.id) || !!target?.expired} onClick={() => choose(s)}>
                        {busy !== 'use:' + s.id && <UserCheck className="h-3.5 w-3.5" />} {t('common.select')}
                      </Button>
                      <Button size="sm" className="w-full" onClick={() => onEdit({ entry: s, targetId: target?.id })}>
                        <Pencil className="h-3.5 w-3.5" /> {t('skin.edit')}
                      </Button>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 border-t border-white/[0.06] px-2.5 py-2">
                    {renaming?.id === s.id ? (
                      <input
                        autoFocus
                        value={renaming.name}
                        maxLength={MAX_NAME}
                        onChange={(e) => setRenaming({ id: s.id, name: e.target.value })}
                        onBlur={rename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') rename();
                          if (e.key === 'Escape') setRenaming(null);
                        }}
                        className={cn(inputCls, 'h-7 px-2 text-xs')}
                      />
                    ) : (
                      <>
                        <button className="no-drag min-w-0 flex-1 truncate text-start text-xs font-medium text-slate-200 hover:text-white" title={t('skin.rename')} onClick={() => setRenaming({ id: s.id, name: s.name })}>
                          {s.name}
                        </button>
                        <span className="shrink-0 text-[10px] text-slate-500">{s.model === 'slim' ? 'Slim' : 'Classic'}</span>
                      </>
                    )}
                  </div>
                </Card>
              ))}
            </div>
          )}
          <p className="mt-4 text-[11px] leading-relaxed text-slate-500">{target?.type === 'microsoft' ? t('skin.note.ms') : t('skin.note.offline')}</p>
        </div>
      </div>
    </div>
  );
}
