import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useI18n } from '../lib/i18n';
import { useNav } from '../lib/nav';
import type { Friend, FriendsData } from '../lib/types';
import { Button, Empty, PageTitle } from '../components/ui';
import { PixelIcon, Sprite } from '../components/pixel';
import { UserIcon } from '../components/usericons';
import { UserBadges } from '../components/FeedAdmin';
import { Head, useAgo } from './FeedPage';
import { CoopPanel, useJoinFriend } from '../components/Coop';
import { PackCardView, PackInstallModal } from '../components/ShareModals';
import { ChatPanel } from '../components/ChatPanel';
import { cn } from '../utils/cn';

const box = 'border-2 border-[#0f1012] bg-[#242528] shadow-[inset_2px_2px_0_rgba(255,255,255,0.04)]';
const field = 'no-drag h-10 w-full border-2 border-[#404246] bg-[#151618] px-3 text-[13px] text-slate-100 outline-none placeholder:text-slate-500 shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70';

type Tab = 'all' | 'online' | 'requests';

/** «Друзья»: добавить по нику, заявки, кто в сети и во что играет */
export function FriendsPage() {
  const app = useApp();
  const nav = useNav();
  const { t, err } = useI18n();
  const ago = useAgo();
  const [data, setData] = useState<FriendsData | null>(null);
  const [error, setError] = useState('');
  const [noProfile, setNoProfile] = useState(false);
  const [tab, setTab] = useState<Tab>('all');
  const [nick, setNick] = useState('');
  const [busy, setBusy] = useState('');
  const [packCode, setPackCode] = useState<string | null>(null);
  const [chatId, setChatId] = useState<string | null>(null);
  const join = useJoinFriend();

  const apply = (r: FriendsData) => {
    setData({
      friends: Array.isArray(r.friends) ? r.friends : [],
      incoming: Array.isArray(r.incoming) ? r.incoming : [],
      outgoing: Array.isArray(r.outgoing) ? r.outgoing : [],
      packs: Array.isArray(r.packs) ? r.packs : [],
    });
    setError('');
  };
  const load = useCallback(async () => {
    try {
      apply(await api.feed.call<FriendsData>({ op: 'friends' }));
      setNoProfile(false);
    } catch (e) {
      const m = String((e as Error)?.message || '');
      if (m.includes('feed.e.no_profile')) setNoProfile(true);
      else setError(err(e));
    }
  }, [err]);
  useEffect(() => {
    load();
    // обновляем раз в 2 минуты и только когда окно на экране (свёрнутое окно сервер не нагружает)
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 120000);
    const onShow = () => document.visibilityState === 'visible' && load();
    document.addEventListener('visibilitychange', onShow);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onShow);
    };
  }, [load]);

  const act = async (key: string, body: { op: string; [k: string]: unknown }, ok?: string) => {
    setBusy(key);
    try {
      const r = await api.feed.call<FriendsData>(body);
      apply(r);
      if (ok) app.notify(ok, 'success');
      api.friends.ping().catch(() => {});
      return r;
    } catch (e) {
      app.notify(err(e), 'error');
      return null;
    } finally {
      setBusy('');
    }
  };
  const add = async () => {
    const name = nick.trim().replace(/^@/, '');
    if (!name) return;
    const before = data?.friends.length || 0;
    const r = await act('add', { op: 'friend_add', name });
    if (!r) return;
    setNick('');
    // если он уже звал нас — сразу дружба
    app.notify(Array.isArray(r.friends) && r.friends.length > before ? t('fr.nowFriends', { name }) : t('fr.sent', { name }), 'success');
  };

  const openUser = (u: Friend) => nav.go({ page: 'feed', user: u.id });
  const status = (f: Friend) =>
    f.ring ? (
      <span className="animate-pulse text-neo-accent">{t('chat.call.incoming')}</span>
    ) : f.playing ? (
      <span className="text-neo-accent">
        {t('fr.playing', { inst: f.playing.inst + (f.playing.mc && !f.playing.inst.includes(f.playing.mc) ? ` · ${f.playing.mc}` : '') })}
        {f.playing.join && <span className="ms-1.5 text-cyan-300">· {f.playing.coop ? t('coop.inCoop') : f.playing.join}</span>}
      </span>
    ) : f.online ? (
      <span className="text-emerald-300">{t('fr.online')}</span>
    ) : (
      <span className="text-slate-500">{f.seen ? t('fr.seen', { ago: ago(f.seen) }) : t('fr.offline')}</span>
    );

  const row = (f: Friend, right: React.ReactNode, sub: React.ReactNode) => (
    <div key={f.id} className={cn(box, 'flex items-center gap-3 px-3 py-2.5')}>
      <button onClick={() => openUser(f)} className="no-drag relative shrink-0">
        <Head src={f.head} av={f.av} size={40} className="border-2 border-[#0f1012]" />
        {f.online !== undefined && <span className={cn('absolute -bottom-0.5 -end-0.5 h-3 w-3 border-2 border-[#242528]', f.playing ? 'bg-neo-accent' : f.online ? 'bg-emerald-400' : 'bg-slate-600')} />}
      </button>
      <div className="min-w-0 flex-1">
        <button onClick={() => openUser(f)} className="no-drag flex max-w-full items-center gap-1.5 truncate text-[14px] font-bold text-white hover:underline">
          {f.name}
          <UserBadges user={f} size={14} />
        </button>
        <div className="truncate text-[12px]">{sub}</div>
      </div>
      <div className="flex shrink-0 gap-1.5">{right}</div>
    </div>
  );

  const friends = data?.friends || [];
  const chatFriend = chatId ? friends.find((f) => f.id === chatId) : null;
  const shown = tab === 'online' ? friends.filter((f) => f.online) : friends;
  const inc = data?.incoming.length || 0;
  const tabs: { id: Tab; label: string }[] = [
    { id: 'all', label: t('fr.tab.all', { n: friends.length }) },
    { id: 'online', label: t('fr.tab.online', { n: friends.filter((f) => f.online).length }) },
    { id: 'requests', label: t('fr.tab.requests', { n: inc }) },
  ];

  return (
    <div className="fade h-full overflow-y-auto">
      <div className="mx-auto max-w-[820px] p-5">
        <PageTitle sub={t('fr.subtitle')}>{t('nav.friends')}</PageTitle>
        {noProfile ? (
          <div className={box}>
            <Empty
              icon={<Sprite name="heads" size={32} />}
              title={t('fr.noProfile')}
              text={t('fr.noProfileText')}
              action={
                <Button variant="primary" onClick={() => nav.go('feed')}>{t('fr.toFeed')}</Button>
              }
            />
          </div>
        ) : chatFriend ? (
          <ChatPanel
            friend={chatFriend}
            onBack={() => {
              setChatId(null);
              load();
            }}
          />
        ) : (
          <div className="space-y-3">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
              className={cn(box, 'p-3')}
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="font-pixel text-[13px] text-slate-200">{t('fr.add')}</span>
                <button type="button" onClick={() => setPackCode('')} className="no-drag flex h-7 items-center gap-1.5 border-2 border-[#404246] bg-[#2f3033] px-2 text-[11.5px] text-slate-200 hover:border-neo-accent/60" data-pack-code-btn>
                  <PixelIcon name="cube" className="h-3 w-3" /> {t('share.installByCode')}
                </button>
              </div>
              <div className="flex gap-2">
                <input value={nick} maxLength={24} onChange={(e) => setNick(e.target.value)} placeholder={t('fr.addPh')} className={field} />
                <Button type="submit" variant="primary" className="h-10 shrink-0" loading={busy === 'add'} disabled={!nick.trim()}>
                  <PixelIcon name="plus" className="h-3 w-3" /> {t('fr.addBtn')}
                </Button>
              </div>
              <div className="mt-1.5 text-[11px] text-slate-500">{t('fr.addHint')}</div>
            </form>

            <div className="grid grid-cols-3 gap-2">
              {tabs.map((tb) => (
                <button
                  key={tb.id}
                  onClick={() => setTab(tb.id)}
                  className={cn(
                    'no-drag font-pixel relative h-9 border-2 border-[#0f1012] text-[13px] uppercase tracking-wide transition',
                    tab === tb.id ? 'border-t-neo-accent bg-[#3a3b3f] text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.08)]' : 'bg-[#2a2b2e] text-slate-400 hover:text-slate-100',
                  )}
                >
                  {tb.label}
                  {tb.id === 'requests' && inc > 0 && <span className="absolute end-2 top-1/2 h-2 w-2 -translate-y-1/2 animate-pulse bg-rose-500" />}
                </button>
              ))}
            </div>

            {tab !== 'requests' && <CoopPanel />}

            {tab !== 'requests' && !!data?.packs?.length && (
              <div className="space-y-2" data-pack-inbox>
                <div className="px-1 font-pixel text-[12px] uppercase text-slate-500">
                  <PixelIcon name="cube" className="me-1 inline h-3 w-3" /> {t('share.fromFriends', { n: data.packs.length })}
                </div>
                {data.packs.map((pk) => (
                  <PackCardView
                    key={pk.id}
                    pack={pk}
                    sub={t('share.by', { name: pk.from?.name || '' })}
                    onInstall={() => setPackCode(pk.code)}
                    onDismiss={() => void act('d' + pk.id, { op: 'pack_dismiss', id: pk.id })}
                  />
                ))}
              </div>
            )}

            {error && !data ? (
              <div className={box}>
                <Empty icon={<Sprite name="heads" size={32} />} title={t('fr.error')} text={error} action={<Button onClick={load}>{t('common.retry')}</Button>} />
              </div>
            ) : !data ? (
              Array.from({ length: 3 }).map((_, i) => <div key={i} className={cn(box, 'h-16 animate-pulse')} />)
            ) : tab === 'requests' ? (
              <>
                <div className="px-1 font-pixel text-[12px] uppercase text-slate-500">↓ {t('fr.incoming', { n: data.incoming.length })}</div>
                {data.incoming.length === 0 && <div className="px-1 text-[12px] text-slate-500">{t('fr.noIncoming')}</div>}
                {data.incoming.map((f) =>
                  row(
                    f,
                    <>
                      <Button variant="primary" className="h-8" loading={busy === 'y' + f.id} onClick={() => act('y' + f.id, { op: 'friend_answer', user: f.id, accept: true }, t('fr.nowFriends', { name: f.name }))}>
                        <UserIcon name="ok" size={16} /> {t('fr.accept')}
                      </Button>
                      <Button className="h-8" loading={busy === 'n' + f.id} onClick={() => act('n' + f.id, { op: 'friend_answer', user: f.id, accept: false })}>
                        <UserIcon name="x" size={16} /> {t('fr.decline')}
                      </Button>
                    </>,
                    <span className="text-slate-500">{t('fr.wantsFriend', { ago: ago(f.ts || 0) })}</span>,
                  ),
                )}
                <div className="px-1 pt-2 font-pixel text-[12px] uppercase text-slate-500">↑ {t('fr.outgoing', { n: data.outgoing.length })}</div>
                {data.outgoing.length === 0 && <div className="px-1 text-[12px] text-slate-500">{t('fr.noOutgoing')}</div>}
                {data.outgoing.map((f) =>
                  row(
                    f,
                    <Button className="h-8" loading={busy === 'c' + f.id} onClick={() => act('c' + f.id, { op: 'friend_cancel', user: f.id })}>
                      {t('fr.cancel')}
                    </Button>,
                    <span className="text-slate-500">{t('fr.waiting', { ago: ago(f.ts || 0) })}</span>,
                  ),
                )}
              </>
            ) : shown.length === 0 ? (
              <div className={box}>
                <Empty icon={<Sprite name="heads" size={32} />} title={tab === 'online' ? t('fr.noneOnline') : t('fr.none')} text={tab === 'online' ? t('fr.noneOnlineText') : t('fr.noneText')} />
              </div>
            ) : (
              shown.map((f) =>
                row(
                  f,
                  <>
                  {f.playing?.join && (
                    <Button
                      variant="primary"
                      className="h-8"
                      data-join={f.id}
                      title={f.playing.coop ? t('coop.joinCoopHint') : f.playing.join}
                      loading={join.busy === f.id}
                      disabled={!!join.busy || app.game.state === 'preparing' || app.game.state === 'running'}
                      onClick={() => join.run(f)}
                    >
                      {join.busy !== f.id && <PixelIcon name="play" className="h-3 w-3" />} {t('coop.join')}
                    </Button>
                  )}
                  <button
                    title={t('chat.open')}
                    data-chat={f.id}
                    onClick={() => setChatId(f.id)}
                    className={cn(
                      'no-drag relative flex h-8 w-8 items-center justify-center border-2',
                      f.unread || f.ring ? 'border-neo-accent/70 text-neo-accent' : 'border-[#404246] text-slate-400 hover:border-neo-accent/60 hover:text-neo-accent',
                      f.ring && 'animate-pulse',
                    )}
                  >
                    <PixelIcon name="chat" className="h-3.5 w-3.5" />
                    {!!f.unread && (
                      <span className="absolute -end-1.5 -top-1.5 min-w-[16px] border-2 border-[#0f1012] bg-rose-600 px-0.5 text-center font-pixel text-[10px] leading-[12px] text-white">
                        {f.unread > 9 ? '9+' : f.unread}
                      </span>
                    )}
                  </button>
                  <button
                    title={t('fr.remove')}
                    onClick={async () => {
                      if (await app.confirm(t('fr.removeAsk', { name: f.name }))) act('r' + f.id, { op: 'friend_remove', user: f.id });
                    }}
                    className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#404246] text-slate-500 hover:border-rose-500/60 hover:text-rose-300"
                  >
                    <PixelIcon name="x" className="h-3 w-3" />
                  </button>
                  </>,
                  status(f),
                ),
              )
            )}
          </div>
        )}
      </div>
      <PackInstallModal open={packCode !== null} code={packCode} onClose={() => setPackCode(null)} />
    </div>
  );
}
