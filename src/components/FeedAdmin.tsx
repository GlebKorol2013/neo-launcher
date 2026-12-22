import { useState } from 'react';
import verifiedPng from '../assets/verified.png';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useI18n, type Key } from '../lib/i18n';
import type { FeedBadge, FeedNotice, FeedPost, FeedSanction, FeedUser } from '../lib/types';
import { Button, Toggle } from './ui';
import { PixelIcon } from './pixel';
import { cn } from '../utils/cn';

/** «навсегда» на сервере — 9e15 */
export const FOREVER = 9e15;
const H = 3600000;
const D = 24 * H;

/** Синяя галочка подтверждённого аккаунта (иконка пользователя 16×16, как есть) */
export function Verified({ title, size = 16 }: { title: string; size?: number }) {
  return <img src={verifiedPng} alt="" title={title} width={size} height={size} className="pixelated shrink-0" style={{ imageRendering: 'pixelated' }} draggable={false} />;
}

/** Значки у ника: синяя галочка, «Модератор» (плашка из первой версии Ленты), «Тестер» */
export function UserBadges({ user, size = 16 }: { user: Pick<FeedUser, 'official' | 'badges'>; size?: number }) {
  const { t } = useI18n();
  const small = size < 16;
  return (
    <>
      {user.official && <Verified title={t('feed.official')} size={size} />}
      {user.badges?.includes('moderator') && (
        <span title={t('feed.badge.moderatorHint')} className={cn('shrink-0 border-2 border-rose-500/60 px-1.5 font-bold leading-[14px] text-rose-300', small ? 'text-[9px]' : 'text-[10px]')}>
          {t('feed.mod')}
        </span>
      )}
      {user.badges?.includes('tester') && (
        <span title={t('feed.badge.testerHint')} className={cn('shrink-0 border-2 border-violet-500/60 px-1.5 font-bold uppercase leading-[14px] text-violet-300', small ? 'text-[9px]' : 'text-[10px]')}>
          {t('feed.badge.tester')}
        </span>
      )}
    </>
  );
}

/** «навсегда» / «до 21.12.2026, 18:00» */
export function useUntil() {
  const { t, lang } = useI18n();
  return (until: number) => (until >= FOREVER ? t('feed.forever') : t('feed.untilDate', { date: new Intl.DateTimeFormat(lang, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(until)) }));
}

/** владельца трогать нельзя; модератор не трогает модераторов */
export const canPunish = (target: Pick<FeedUser, 'official' | 'badges'>, admin: boolean) => !target.official && (admin || !target.badges?.includes('moderator'));

function ModalShell({ title, onClose, children, busy }: { title: string; onClose: () => void; children: React.ReactNode; busy?: boolean }) {
  const { t } = useI18n();
  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={() => !busy && onClose()}>
      <div className="pop panel no-drag w-full max-w-[420px] overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-12 items-center justify-between ps-4 pe-2">
          <h2 className="truncate font-pixel text-[15px] uppercase tracking-wider text-white">{title}</h2>
          <button onClick={onClose} disabled={busy} title={t('common.close')} className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500 disabled:opacity-50">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>
        <div className="space-y-3.5 p-4">{children}</div>
      </div>
    </div>
  );
}

const fieldCls = 'no-drag h-10 w-full border-2 border-[#404246] bg-[#151618] px-3 text-[13px] text-slate-100 outline-none placeholder:text-slate-500 shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70';

/** Меню «Забанить» / «Запретить публикации»: срок (у модератора — до 7 дней) и причина */
export function SanctionModal({ user, kind, admin, onClose, onDone }: { user: Pick<FeedUser, 'id' | 'name'>; kind: 'ban' | 'mute'; admin: boolean; onClose: () => void; onDone: (card: FeedUser | null, dur: number) => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const opts: { ms: number; label: Key }[] = [
    { ms: H, label: 'feed.dur.1h' },
    { ms: D, label: 'feed.dur.1d' },
    { ms: 3 * D, label: 'feed.dur.3d' },
    { ms: 7 * D, label: 'feed.dur.7d' },
    ...(admin ? ([{ ms: 30 * D, label: 'feed.dur.30d' }, { ms: 0, label: 'feed.dur.forever' }] as { ms: number; label: Key }[]) : []),
  ];
  const [dur, setDur] = useState(D);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.feed.call<{ user: FeedUser | null }>({ op: 'sanction', user: user.id, kind, dur, reason: reason.trim() });
      app.notify(t(kind === 'ban' ? 'feed.banned.done' : 'feed.muted.done', { name: user.name }), 'success');
      onDone(r.user, dur);
      onClose();
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ModalShell title={t(kind === 'ban' ? 'feed.banTitle' : 'feed.muteTitle', { name: user.name })} onClose={onClose} busy={busy}>
      <div className="text-[12px] leading-relaxed text-slate-400">{t(kind === 'ban' ? 'feed.banHint' : 'feed.muteHint')}</div>
      <div>
        <div className="mb-1.5 font-pixel text-[13px] text-slate-200">{t('feed.duration')}</div>
        <div className="grid grid-cols-3 gap-1.5">
          {opts.map((o) => (
            <button
              key={o.ms}
              type="button"
              onClick={() => setDur(o.ms)}
              className={cn('no-drag h-9 border-2 text-[12px] font-semibold', dur === o.ms ? (o.ms === 0 ? 'border-rose-500 bg-rose-500/15 text-rose-200' : 'border-neo-accent bg-neo-accent/10 text-white') : 'border-[#0f1012] bg-[#2a2b2e] text-slate-300 hover:text-white')}
            >
              {t(o.label)}
            </button>
          ))}
        </div>
        {!admin && <div className="mt-1.5 text-[11px] text-slate-500">{t('feed.modLimit')}</div>}
      </div>
      <div>
        <div className="mb-1.5 font-pixel text-[13px] text-slate-200">{t('feed.reason')}</div>
        <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={t('feed.reasonPh')} className={fieldCls} />
      </div>
      <div className="flex gap-2 pt-1">
        <Button variant="danger" className="flex-1" loading={busy} onClick={go}>
          {t(kind === 'ban' ? 'feed.banDo' : 'feed.muteDo')}
        </Button>
        <Button className="flex-1" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
      </div>
    </ModalShell>
  );
}

const QUICK: Key[] = ['feed.why.spam', 'feed.why.insult', 'feed.why.nsfw', 'feed.why.offtopic'];

/** Удалить чужой пост или статью с причиной (автор получит уведомление) */
export function RemoveModal({ post, onClose, onDone }: { post: FeedPost; onClose: () => void; onDone: () => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await api.feed.call({ op: 'remove', id: post.id, reason: reason.trim() });
      app.notify(t('feed.removed'), 'success');
      onDone();
      onClose();
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ModalShell title={t(post.article ? 'feed.removeArticle' : 'feed.removePost')} onClose={onClose} busy={busy}>
      <div className="border-2 border-[#0f1012] bg-black/20 px-3 py-2 text-[12px] text-slate-300">
        <span className="font-bold text-slate-100">{post.author.name}:</span> <span className="line-clamp-2">{post.title || post.text || '🖼'}</span>
      </div>
      <div>
        <div className="mb-1.5 font-pixel text-[13px] text-slate-200">{t('feed.reason')}</div>
        <div className="mb-2 flex flex-wrap gap-1.5">
          {QUICK.map((k) => (
            <button key={k} type="button" onClick={() => setReason(t(k))} className={cn('no-drag border-2 px-2 py-0.5 text-[11px]', reason === t(k) ? 'border-neo-accent text-white' : 'border-[#404246] text-slate-400 hover:text-white')}>
              {t(k)}
            </button>
          ))}
        </div>
        <input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={t('feed.reasonPh')} className={fieldCls} />
        <div className="mt-1.5 text-[11px] text-slate-500">{t('feed.removeHint')}</div>
      </div>
      <div className="flex gap-2 pt-1">
        <Button variant="danger" className="flex-1" loading={busy} onClick={go}>
          <PixelIcon name="trash" className="h-3.5 w-3.5" /> {t('feed.delete')}
        </Button>
        <Button className="flex-1" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
      </div>
    </ModalShell>
  );
}

/** Выдать или забрать значки (только владелец) */
export function BadgesModal({ user, onClose, onDone }: { user: FeedUser; onClose: () => void; onDone: (card: FeedUser | null) => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const [list, setList] = useState<FeedBadge[]>(user.badges || []);
  const [busy, setBusy] = useState(false);
  const flip = (b: FeedBadge, on: boolean) => setList((l) => (on ? [...l.filter((x) => x !== b), b] : l.filter((x) => x !== b)));
  const go = async () => {
    setBusy(true);
    try {
      const r = await api.feed.call<{ user: FeedUser | null }>({ op: 'badges', user: user.id, badges: list });
      app.notify(t('feed.badgesSaved'), 'success');
      onDone(r.user);
      onClose();
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  return (
    <ModalShell title={t('feed.badgesTitle', { name: user.name })} onClose={onClose} busy={busy}>
      <div className="flex items-center gap-2 border-2 border-[#0f1012] bg-black/20 px-3 py-2 text-[13px] font-bold text-slate-100">
        {user.name} <UserBadges user={{ official: user.official, badges: list }} />
      </div>
      <Toggle checked={list.includes('moderator')} onChange={(v) => flip('moderator', v)} label={t('feed.badge.moderator')} hint={t('feed.badge.moderatorHint')} />
      <Toggle checked={list.includes('tester')} onChange={(v) => flip('tester', v)} label={t('feed.badge.tester')} hint={t('feed.badge.testerHint')} />
      <div className="flex gap-2 pt-1">
        <Button variant="primary" className="flex-1" loading={busy} onClick={go}>
          {t('common.save')}
        </Button>
        <Button className="flex-1" onClick={onClose} disabled={busy}>
          {t('common.cancel')}
        </Button>
      </div>
    </ModalShell>
  );
}

/** Уведомления от администрации: пост удалён, бан, запрет, новый значок */
export function NoticesModal({ notices, onClose }: { notices: FeedNotice[]; onClose: () => void }) {
  const { t } = useI18n();
  const until = useUntil();
  const line = (n: FeedNotice) => {
    switch (n.kind) {
      case 'deleted_post':
        return t('feed.n.deletedPost', { text: n.text });
      case 'deleted_article':
        return t('feed.n.deletedArticle', { text: n.text });
      case 'ban':
        return t('feed.n.ban', { until: until(n.until) });
      case 'mute':
        return t('feed.n.mute', { until: until(n.until) });
      case 'unban':
        return t('feed.n.unban');
      case 'unmute':
        return t('feed.n.unmute');
      case 'badge':
        return t('feed.n.badge', { badge: t(n.text === 'moderator' ? 'feed.badge.moderator' : 'feed.badge.tester') });
      default:
        return '';
    }
  };
  const tone = (n: FeedNotice) => (n.kind === 'badge' || n.kind === 'unban' || n.kind === 'unmute' ? 'border-neo-accent/40' : 'border-rose-500/40');
  return (
    <ModalShell title={t('feed.noticesTitle')} onClose={onClose}>
      <div className="max-h-[50vh] space-y-2 overflow-y-auto">
        {notices.map((n) => (
          <div key={n.id} className={cn('border-2 bg-black/20 px-3 py-2', tone(n))}>
            <div className="text-[13px] text-slate-100">{line(n)}</div>
            {n.reason && <div className="mt-1 text-[12px] text-slate-400">{t('feed.reasonIs', { reason: n.reason })}</div>}
          </div>
        ))}
      </div>
      <Button variant="primary" className="w-full" onClick={onClose}>
        {t('feed.gotIt')}
      </Button>
    </ModalShell>
  );
}

/** Экран вместо Ленты в бане */
export function BanScreen({ ban }: { ban: FeedSanction }) {
  const { t } = useI18n();
  const until = useUntil();
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="panel max-w-md border-rose-500/40 p-6 text-center">
        <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center border-2 border-[#0f1012] bg-rose-600/20 text-rose-300">
          <PixelIcon name="shield" className="h-7 w-7" />
        </div>
        <div className="font-pixel text-[18px] uppercase text-white">{t('feed.banScreen')}</div>
        <div className="mt-2 text-[13px] text-rose-200">{until(ban.until)}</div>
        {ban.reason && <div className="mt-2 text-[12px] text-slate-400">{t('feed.reasonIs', { reason: ban.reason })}</div>}
        <div className="mt-4 text-[11.5px] leading-relaxed text-slate-500">{t('feed.banScreenHint')}</div>
      </div>
    </div>
  );
}

/** Плашка «публикации запрещены» вместо поля для поста */
export function MuteBar({ mute }: { mute: FeedSanction }) {
  const { t } = useI18n();
  const until = useUntil();
  return (
    <div className="flex items-start gap-3 border-2 border-amber-500/40 bg-amber-950/30 px-4 py-3">
      <PixelIcon name="shield" className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
      <div className="min-w-0">
        <div className="text-[13px] font-semibold text-amber-100">{t('feed.muteBar', { until: until(mute.until) })}</div>
        {mute.reason && <div className="mt-0.5 text-[12px] text-amber-200/70">{t('feed.reasonIs', { reason: mute.reason })}</div>}
      </div>
    </div>
  );
}
