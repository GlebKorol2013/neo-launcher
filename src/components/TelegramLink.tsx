import { useCallback, useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, Modal, Plate, Strip, Toggle } from './ui';
import type { FeedMe, FeedTg, TgError } from '../lib/types';
import type { Page } from '../App';
import { useI18n, type Key } from '../lib/i18n';

/** бумажный самолётик Telegram (пиксельный) */
export function TgIcon({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" className={className} shapeRendering="crispEdges" aria-hidden>
      <path fill="currentColor" d="M14 2h1v2h-1v3h-1v3h-1v3h-1v1h-1v-1H9v-1H8v-1H7v1H6v1H5v-3h1V9h1V8h1V7h1V6h1V5H9v1H8v1H7v1H6v1H4V8H2V7H1V6h2V5h3V4h3V3h3V2h2z" />
    </svg>
  );
}

const ERR: Record<TgError, Key> = {
  no_tg: 'tg.e.no_tg',
  no_mc: 'tg.e.no_mc',
  no_profile: 'tg.e.no_profile',
  expired: 'tg.e.expired',
  tg_taken: 'tg.e.tg_taken',
  no_link: 'tg.e.no_link',
  same_pc: 'tg.e.same_pc',
  limit: 'tg.e.limit',
};

type Wait = { mode: 'link' | 'restore'; code: string; bot: string; url: string };

/**
 * Telegram ↔ профиль Ленты (с привязанным аккаунтом Microsoft):
 * уведомления от бота и перенос профиля на другой ПК. Сервер хранит только «профиль ↔ id в Telegram».
 */
export function TelegramLink({ go }: { go: (p: Page) => void }) {
  const app = useApp();
  const { t } = useI18n();
  const [data, setData] = useState<FeedMe | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<'' | 'link' | 'restore' | 'logout' | 'unlink'>('');
  const [wait, setWait] = useState<Wait | null>(null);
  const [unlinkOpen, setUnlinkOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const alive = useRef(true);

  const load = useCallback(async () => {
    try {
      const r = await api.feed.call<FeedMe>({ op: 'me' });
      if (alive.current) {
        setData(r);
        setFailed(false);
      }
    } catch {
      if (alive.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    alive.current = true;
    load();
    return () => {
      alive.current = false;
    };
  }, [load]);

  const me = data?.me || null;
  const tg: FeedTg | null = data?.tg || null;
  const acc = app.account;
  const msReady = !!me?.mc || acc?.type === 'microsoft';

  const showErr = (e: TgError | string) => app.notify(t(ERR[e as TgError] || 'tg.e.expired'), 'error');

  const start = async (mode: 'link' | 'restore') => {
    setBusy(mode);
    try {
      // для уведомлений нужен профиль с аккаунтом Microsoft: привязываем выбранный аккаунт сами
      if (mode === 'link' && !me?.mc) {
        if (!acc || acc.type !== 'microsoft') {
          showErr('no_mc');
          return;
        }
        const r = await api.feed.link(acc.id);
        if (!r.me?.mc) {
          showErr('no_mc');
          return;
        }
      }
      const r = await api.feed.tgStart(mode);
      if (r.error || !r.code) {
        showErr(r.error || 'expired');
        return;
      }
      setCopied(false);
      setWait({ mode, code: r.code, bot: r.bot || '', url: r.url || '' });
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  // ждём, пока бот получит код (до 10 минут)
  useEffect(() => {
    if (!wait) return;
    let stop = false;
    const began = Date.now();
    const tick = async () => {
      if (stop) return;
      try {
        const r = await api.feed.tgPoll(wait.code);
        if (stop) return;
        if (r.error) {
          setWait(null);
          showErr(r.error);
          return;
        }
        if (r.linked) {
          setWait(null);
          app.notify(t('tg.linkedToast', { tg: r.tg?.name || 'Telegram' }), 'success');
          load();
          return;
        }
        if (r.moved) {
          setWait(null);
          app.notify(t('tg.movedToast', { name: r.me?.name || '' }), 'success');
          api.friends.ping().catch(() => {});
          load();
          return;
        }
      } catch {
        /* сеть моргнула — спросим ещё раз */
      }
      if (Date.now() - began > 10 * 60000) {
        setWait(null);
        showErr('expired');
        return;
      }
      setTimeout(tick, 2500);
    };
    const first = setTimeout(tick, 2500);
    return () => {
      stop = true;
      clearTimeout(first);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wait]);

  const setNotify = async (patch: Partial<FeedTg>) => {
    if (!tg) return;
    const next = { ...tg, ...patch };
    setData((d) => (d ? { ...d, tg: next } : d));
    try {
      await api.feed.call({ op: 'tg_notify', friends: next.friends, comments: next.comments });
    } catch (e) {
      app.notify((e as Error).message, 'error');
      load();
    }
  };

  const unlink = async () => {
    setUnlinkOpen(false);
    setBusy('unlink');
    try {
      await api.feed.call({ op: 'tg_unlink' });
      app.notify(t('tg.unlinkedToast'), 'success');
      await load();
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setBusy('');
    }
  };

  const logout = async () => {
    setBusy('logout');
    await api.feed.tgLogout().catch(() => {});
    app.notify(t('tg.loggedOutToast'), 'success');
    await load();
    setBusy('');
  };

  const copy = () => {
    if (!wait) return;
    void navigator.clipboard?.writeText(wait.code).then(() => setCopied(true));
  };

  return (
    <div className="panel" data-tg-panel>
      <Strip right={tg ? <Badge tone="green">{t('tg.linkedBadge')}</Badge> : undefined}>
        <span className="inline-flex items-center gap-2 text-[#2aabee]">
          <TgIcon className="h-3.5 w-3.5" />
          <span className="text-slate-200">Telegram</span>
        </span>
      </Strip>
      <div className="space-y-3 p-4">
        {!data && !failed && <div className="text-[13px] text-slate-500">{t('common.loading')}</div>}
        {failed && (
          <Plate tone="error" action={<Button size="sm" onClick={load}>{t('common.retry')}</Button>}>
            {t('tg.loadFailed')}
          </Plate>
        )}

        {data && data.restored && me && (
          <Plate tone="info" action={<Button size="sm" variant="ghost" loading={busy === 'logout'} onClick={logout}>{t('tg.logout')}</Button>}>
            {t('tg.restoredText', { name: me.name })}
          </Plate>
        )}

        {data && !me && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="flex-1 text-[13px] leading-relaxed text-slate-300">{t('tg.noProfile')}</p>
            <Button size="sm" variant="primary" onClick={() => go('feed')}>{t('fr.toFeed')}</Button>
            <Button size="sm" loading={busy === 'restore'} onClick={() => start('restore')}>
              <TgIcon className="h-3.5 w-3.5" /> {t('tg.restore')}
            </Button>
          </div>
        )}

        {data && me && !tg && (
          <>
            <p className="text-[13px] leading-relaxed text-slate-300">{t('tg.intro')}</p>
            <ul className="grid gap-1 text-[12px] text-slate-400">
              <li>• {t('tg.f.friends')}</li>
              <li>• {t('tg.f.comments')}</li>
              <li>• {t('tg.f.mod')}</li>
              <li>• {t('tg.f.move')}</li>
            </ul>
            {!msReady && <Plate>{t('tg.needMs')}</Plate>}
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" disabled={!msReady} loading={busy === 'link'} onClick={() => start('link')}>
                {busy !== 'link' && <TgIcon className="h-3.5 w-3.5" />} {t('tg.link')}
              </Button>
              {!data.restored && (
                <Button variant="ghost" loading={busy === 'restore'} onClick={() => start('restore')}>
                  {t('tg.restore')}
                </Button>
              )}
            </div>
            <p className="text-[11px] text-slate-500">{t('tg.privacy')}</p>
          </>
        )}

        {data && me && tg && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 text-[13px] text-slate-300">
                {t('tg.linkedTo', { tg: tg.name || 'Telegram', name: me.name })}
              </div>
              {!data.restored && (
                <Button size="sm" variant="ghost" loading={busy === 'restore'} onClick={() => start('restore')}>
                  {t('tg.restore')}
                </Button>
              )}
              <Button size="sm" variant="danger" loading={busy === 'unlink'} onClick={() => setUnlinkOpen(true)}>
                {t('tg.unlink')}
              </Button>
            </div>
            <div className="grid gap-2 border-t border-[#3c3e42] pt-3">
              <Toggle checked={tg.friends} onChange={(v) => setNotify({ friends: v })} label={t('tg.n.friends')} />
              <Toggle checked={tg.comments} onChange={(v) => setNotify({ comments: v })} label={t('tg.n.comments')} hint={t('tg.n.commentsHint')} />
              <p className="text-[11px] text-slate-500">{t('tg.n.mod')}</p>
            </div>
            <p className="text-[11px] leading-relaxed text-slate-500">{t('tg.moveHint')}</p>
          </>
        )}
      </div>

      <Modal open={!!wait} onClose={() => setWait(null)} title={wait?.mode === 'link' ? t('tg.link') : t('tg.restore')}>
        {wait && (
          <div className="space-y-4" data-tg-wait>
            <p className="text-[13px] leading-relaxed text-slate-300">{wait.mode === 'link' ? t('tg.waitLink') : t('tg.waitRestore')}</p>
            <div className="flex items-center justify-center gap-3 border border-[#3c3e42] bg-[#1a1c1e] py-4">
              <span dir="ltr" className="selectable font-pixel text-[30px] tracking-[0.25em] text-neo-accent" data-tg-code>
                {wait.code}
              </span>
              <Button size="sm" variant="ghost" onClick={copy}>{copied ? t('tg.copied') : t('tg.copy')}</Button>
            </div>
            <p className="text-[12px] leading-relaxed text-slate-400">
              {t('tg.manual', { bot: wait.bot ? `@${wait.bot}` : t('tg.theBot') })}
            </p>
            <div className="flex items-center gap-3 text-[12px] text-slate-500">
              <span className="inline-block h-2 w-2 animate-pulse bg-neo-accent" />
              <span className="flex-1">{t('tg.waiting')}</span>
              {wait.url && (
                <button className="underline decoration-dotted hover:text-slate-300" onClick={() => api.feed.tgOpen(wait.url)}>
                  {t('tg.openWeb')}
                </button>
              )}
            </div>
            <div className="flex justify-end">
              <Button variant="ghost" onClick={() => setWait(null)}>{t('common.cancel')}</Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal open={unlinkOpen} onClose={() => setUnlinkOpen(false)} title={t('tg.unlinkTitle')}>
        <p className="text-sm leading-relaxed text-slate-300">{t('tg.unlinkText')}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setUnlinkOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={unlink}>{t('tg.unlink')}</Button>
        </div>
      </Modal>
    </div>
  );
}
