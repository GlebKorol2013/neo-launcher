import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Button, Modal, ProgressBar } from './ui';
import { PixelIcon, ProjIcon } from './pixel';
import { useI18n } from '../lib/i18n';
import type { Friend, PackCard, SharePreview } from '../lib/types';

const CODE_CLEAN = /[^A-Z0-9]/g;
export const cleanCode = (s: string) => String(s || '').toUpperCase().replace(CODE_CLEAN, '');

/** краткая карточка сборки — в посте и у друзей: «Установить» в один клик */
export function PackCardView({ pack, onInstall, sub, onDismiss }: { pack: PackCard; onInstall: () => void; sub?: string; onDismiss?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="flex items-center gap-3 border-2 border-[#0f1012] bg-[#151618] px-3 py-2" data-pack-card={pack.code}>
      <PixelIcon name="cube" className="h-5 w-5 shrink-0 text-neo-accent" />
      <div className="min-w-0 flex-1">
        <div className="truncate text-[12.5px] font-bold text-white">{pack.name}</div>
        <div className="truncate text-[11px] text-slate-500">
          {pack.mc} · {pack.loader.toUpperCase()} · {t('share.filesN', { n: pack.n })}
          {sub && <span className="text-slate-400"> · {sub}</span>}
        </div>
      </div>
      <Button size="sm" variant="primary" className="shrink-0" onClick={onInstall}>
        <PixelIcon name="download" className="h-3 w-3" /> {t('share.install')}
      </Button>
      {onDismiss && (
        <button title={t('share.dismiss')} onClick={onDismiss} className="no-drag flex h-7 w-7 shrink-0 items-center justify-center text-slate-500 hover:text-rose-300">
          <PixelIcon name="x" className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}

/** превью сборки перед установкой: только Modrinth по SHA-1; то, чего там нет, — отдельно */
export function PackPreview({ pv, overrides }: { pv: SharePreview; overrides?: number }) {
  const { t } = useI18n();
  return (
    <div className="space-y-2" data-pack-preview>
      <div className="flex items-center gap-3 border-2 border-[#0f1012] bg-[#151618] px-3 py-2">
        <PixelIcon name="cube" className="h-5 w-5 shrink-0 text-neo-accent" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-bold text-white">{pv.pack.name}</div>
          <div className="truncate text-[11px] text-slate-500">
            {pv.pack.mc} · {pv.pack.loader.toUpperCase()}
            {pv.pack.lv && <span className="text-slate-400"> · {pv.pack.lv}</span>}
            {' · '}
            {t('share.filesN', { n: pv.items.length })}
            {overrides ? ` · ${t('share.overridesN', { n: overrides })}` : ''}
          </div>
        </div>
      </div>
      <div className="max-h-[220px] overflow-y-auto border-2 border-[#0f1012] bg-black/20">
        {pv.items.map((i) => (
          <div key={i.p} className="flex items-center gap-2.5 border-b-2 border-[#0f1012]/60 px-2.5 py-1.5 last:border-b-0">
            <ProjIcon src={i.icon} className="h-6 w-6 shrink-0" mark={0.6} />
            <span className="min-w-0 flex-1 truncate text-[12px] text-slate-200">{i.title}</span>
            <span className="shrink-0 font-mono text-[10px] text-slate-600" dir="ltr">{i.p.split('/')[0]}</span>
          </div>
        ))}
      </div>
      {pv.missing.length > 0 && (
        <div className="border-2 border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11.5px] text-amber-200">
          <div className="font-bold">{t('share.missing', { n: pv.missing.length })}</div>
          <div className="mt-0.5 truncate text-amber-200/80" dir="ltr">{pv.missing.slice(0, 6).join(', ')}{pv.missing.length > 6 ? '…' : ''}</div>
          <div className="mt-0.5 text-amber-200/60">{t('share.missingHint')}</div>
        </div>
      )}
      <div className="text-[10.5px] text-slate-600">{t('share.source')}</div>
    </div>
  );
}

/** «Поделиться сборкой»: список файлов с Modrinth → код, файл .mrpack, другу, в пост */
export function ShareModal({ open, onClose, versionId }: { open: boolean; onClose: () => void; versionId: string }) {
  const app = useApp();
  const { t, err } = useI18n();
  const [pv, setPv] = useState<SharePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState(0);
  const [friends, setFriends] = useState<Friend[] | null>(null);
  const [sending, setSending] = useState('');
  const [card, setCard] = useState<PackCard | null>(null);
  const [codeErr, setCodeErr] = useState('');
  useEffect(() => api.share.onProgress((p) => setPct(p.percent)), []);
  useEffect(() => {
    if (!open) return;
    setPv(null);
    setCard(null);
    setCodeErr('');
    setPct(0);
    setFriends(null);
    let live = true;
    setBusy(true);
    api.share
      .export(versionId)
      .then(async (r) => {
        if (!live) return;
        setPv(r);
        // код выдаёт сервер Ленты: одинаковый список → тот же код (лимит не тратится)
        try {
          const c = await api.feed.call<PackCard & { code: string }>({ op: 'pack_put', pack: r.pack });
          live && setCard({ code: c.code, name: c.name, mc: c.mc, loader: c.loader, n: c.n });
        } catch (e) {
          live && setCodeErr(err(e));
        }
      })
      .catch((e) => {
        if (live) {
          app.notify(err(e), 'error');
          onClose();
        }
      })
      .finally(() => live && setBusy(false));
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, versionId]);
  const code = card?.code || '';
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      app.notify(t('share.copied'), 'success');
    } catch {
      app.notify(code, 'info');
    }
  };
  const saveFile = async () => {
    if (!pv) return;
    try {
      const r = await api.share.saveFile(pv.pack);
      if (r) app.notify(t('share.saved', { name: r.file.split(/[\\/]/).pop() || r.file }), 'success');
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };
  const loadFriends = async () => {
    if (friends) return;
    try {
      const r = await api.feed.call<{ friends: Friend[] }>({ op: 'friends' });
      setFriends(Array.isArray(r.friends) ? r.friends : []);
    } catch (e) {
      app.notify(err(e), 'error');
      setFriends([]);
    }
  };
  const send = async (f: Friend) => {
    if (!pv) return;
    setSending(f.id);
    try {
      await api.feed.call({ op: 'pack_send', user: f.id, code });
      app.notify(t('share.sent', { name: f.name }), 'success');
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      setSending('');
    }
  };
  const toPost = async () => {
    if (!pv) return;
    try {
      await api.feed.call({ op: 'post', text: t('share.postText', { name: pv.pack.name, n: pv.pack.files.length, code }), pack: code });
      app.notify(t('share.posted'), 'success');
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={t('share.title')} wide>
      {busy || !pv ? (
        <div className="space-y-3 py-2" data-share-busy>
          <div className="text-[12.5px] text-slate-300">{t('share.exporting')}</div>
          <ProgressBar value={pct * 100} />
          <div className="text-[10.5px] text-slate-600">{t('share.exportHint')}</div>
        </div>
      ) : (
        <div className="space-y-3" data-share-ready>
          <PackPreview pv={pv} />
          <div className="border-2 border-[#0f1012] bg-black/20 p-3" data-share-code>
            <div className="mb-1 font-pixel text-[12px] uppercase text-slate-400">{t('share.code')}</div>
            {codeErr ? (
              <div className="border-2 border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[12px] text-amber-200">{codeErr}</div>
            ) : (
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate border-2 border-[#404246] bg-[#101112] px-2.5 py-2 font-mono text-[16px] tracking-[0.2em] text-neo-accent" dir="ltr">
                  {code || '\u00b7 \u00b7 \u00b7 \u00b7 \u00b7 \u00b7 \u00b7 \u00b7'}
                </code>
                <Button size="sm" disabled={!code} onClick={copy}>
                  <PixelIcon name="copy" className="h-3 w-3" /> {t('common.copy')}
                </Button>
              </div>
            )}
            <div className="mt-1.5 text-[11px] text-slate-500">{t('share.codeHint')}</div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button onClick={saveFile}>
              <PixelIcon name="disk" className="h-3.5 w-3.5" /> {t('share.saveFile')}
            </Button>
            <Button onClick={() => void loadFriends()}>
              <PixelIcon name="users" className="h-3.5 w-3.5" /> {t('share.sendFriend')}
            </Button>
            <Button variant="primary" className="col-span-2" disabled={!code} onClick={toPost}>
              <PixelIcon name="upload" className="h-3.5 w-3.5" /> {t('share.toPost')}
            </Button>
          </div>
          {friends !== null && (
            <div className="border-2 border-[#0f1012] bg-black/20 p-2" data-share-friends>
              {friends.length === 0 ? (
                <div className="px-1 py-1.5 text-[12px] text-slate-500">{t('share.noFriends')}</div>
              ) : (
                friends.map((f) => (
                  <div key={f.id} className="flex items-center gap-2 border-b-2 border-[#0f1012]/60 px-1.5 py-1.5 last:border-b-0">
                    <span className="min-w-0 flex-1 truncate text-[12.5px] text-slate-200">{f.name}</span>
                    <Button size="sm" loading={sending === f.id} disabled={!!sending || !code} onClick={() => send(f)}>
                      <PixelIcon name="upload" className="h-3 w-3" /> {t('share.sendFriend')}
                    </Button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/**
 * Установка сборки по коду или из файла .mrpack: превью с Modrinth → новая установка с теми же модами.
 * open=false — закрыто; code!=null — сразу показать сборку по коду.
 */
export function PackInstallModal({ open, code, onClose, onInstalled }: { open: boolean; code: string | null; onClose: () => void; onInstalled?: (id: string) => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const [input, setInput] = useState('');
  const [pv, setPv] = useState<SharePreview | null>(null);
  const [overrides, setOverrides] = useState(0);
  const [fromFile, setFromFile] = useState(false);
  const [busy, setBusy] = useState<'' | 'load' | 'install'>('');
  const [pct, setPct] = useState(0);
  const [fail, setFail] = useState('');
  const busyRef = useRef(false);
  useEffect(() => api.share.onProgress((p) => setPct(p.percent)), []);
  useEffect(() => {
    if (!open) return;
    setInput('');
    setPv(null);
    setOverrides(0);
    setFromFile(false);
    setFail('');
    setPct(0);
    if (code) void load(cleanCode(code));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, code]);
  const load = useCallback(
    async (raw: string) => {
      const c = cleanCode(raw);
      if (!c) return;
      setBusy('load');
      setFail('');
      setPv(null);
      try {
        const r = await api.feed.call<{ pack: SharePreview['pack'] }>({ op: 'pack_get', code: c });
        setFromFile(false);
        setPv(await api.share.preview(r.pack));
      } catch (e) {
        setFail(err(e));
      } finally {
        setBusy('');
      }
    },
    [err],
  );
  const pickFile = async () => {
    setBusy('load');
    setFail('');
    try {
      const r = await api.share.pickFile();
      if (!r) return;
      setFromFile(true);
      setOverrides(r.overrides || 0);
      setPv(r);
    } catch (e) {
      setFail(err(e));
    } finally {
      setBusy('');
    }
  };
  const install = async () => {
    if (!pv || busyRef.current) return;
    busyRef.current = true;
    setBusy('install');
    setPct(0);
    try {
      const r = fromFile ? await api.share.installFile() : await api.share.install(pv.pack);
      app.notify(r.skipped > 0 ? t('share.skipped', { n: r.skipped }) : t('share.done'), r.skipped > 0 ? 'info' : 'success');
      onInstalled?.(r.id);
      onClose();
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      busyRef.current = false;
      setBusy('');
    }
  };
  return (
    <Modal open={open} onClose={onClose} title={t('share.installTitle')}>
      {!pv ? (
        <div className="space-y-3">
          <div className="flex gap-2">
            <input
              value={input}
              maxLength={24}
              onChange={(e) => setInput(e.target.value.toUpperCase())}
              onKeyDown={(e) => e.key === 'Enter' && input.trim() && void load(input)}
              placeholder={t('share.codePh')}
              className="no-drag h-10 w-full border-2 border-[#404246] bg-[#151618] px-3 font-mono text-[14px] tracking-[0.2em] uppercase text-slate-100 outline-none placeholder:tracking-normal placeholder:text-slate-500 focus:border-neo-accent/70"
              dir="ltr"
              data-pack-code
            />
            <Button variant="primary" className="h-10 shrink-0" loading={busy === 'load'} disabled={!input.trim()} onClick={() => void load(input)}>
              {t('share.load')}
            </Button>
          </div>
          <div className="text-center text-[11px] text-slate-500">{t('share.codeHint')}</div>
          <div className="flex items-center justify-center">
            <Button size="sm" loading={busy === 'load'} onClick={pickFile}>
              <PixelIcon name="folder" className="h-3 w-3" /> {t('share.byFile')}
            </Button>
          </div>
          {fail && <div className="border-2 border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200">{fail}</div>}
        </div>
      ) : (
        <div className="space-y-3">
          <PackPreview pv={pv} overrides={overrides} />
          {busy === 'install' ? (
            <ProgressBar value={pct * 100} />
          ) : (
            <div className="flex gap-2">
              <Button className="flex-1" onClick={() => (fromFile ? void pickFile() : setPv(null))}>
                {t('common.cancel')}
              </Button>
              <Button variant="primary" className="flex-1" onClick={install}>
                <PixelIcon name="download" className="h-3 w-3" /> {t('share.install')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
