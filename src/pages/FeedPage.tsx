import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import bannerImg from '../assets/banner-sm.jpg';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { useI18n } from '../lib/i18n';
import type { FeedComment, FeedMe, FeedNotice, FeedPost, FeedSanction, FeedUser, PackCard, SharedPack } from '../lib/types';
import { Button, Checkbox, Empty } from '../components/ui';
import { PixelIcon, Sprite, type PixelIconName } from '../components/pixel';
import { Face, useAccountSkin } from '../components/SkinViewer';
import { cn } from '../utils/cn';
import { BadgesModal, BanScreen, canPunish, FOREVER, MuteBar, NoticesModal, RemoveModal, SanctionModal, UserBadges, useUntil } from '../components/FeedAdmin';
import { PackCardView, PackInstallModal } from '../components/ShareModals';
import { REACT_EMOJI, UserIcon } from '../components/usericons';

/* ---------- Лента: посты, статьи, лайки, комментарии, подписки (как в JustLauncher) ---------- */

type Filter = { tab: 'rec' | 'subs' | 'articles' } | { tab: 'tag'; tag: string } | { tab: 'search'; q: string } | { tab: 'user'; user: string } | { tab: 'post'; id: number };
type Range = '7d' | '30d' | 'all';
interface Side {
  popular: { id: number; title: string; likes: number; author: FeedUser }[];
  tags: string[];
  who: FeedUser[];
}

const box = 'border-2 border-[#0f1012] bg-[#242528] shadow-[inset_2px_2px_0_rgba(255,255,255,0.04)]';
const field = 'no-drag w-full border-2 border-[#404246] bg-[#151618] px-3 text-[13px] text-slate-100 outline-none placeholder:text-slate-500 shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70';
const NICK_RE = /^[\p{L}\p{N}_.-]{3,20}$/u;

/** «5 минут назад» на языке интерфейса */
export function useAgo() {
  const { lang } = useI18n();
  return useCallback(
    (ts: number) => {
      const s = Math.round((ts - Date.now()) / 1000);
      const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' });
      const a = Math.abs(s);
      if (a < 45) return rtf.format(0, 'second');
      if (a < 3600) return rtf.format(Math.round(s / 60), 'minute');
      if (a < 86400) return rtf.format(Math.round(s / 3600), 'hour');
      if (a < 86400 * 30) return rtf.format(Math.round(s / 86400), 'day');
      return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(ts));
    },
    [lang],
  );
}

/** аватар автора: своё фото (av), иначе голова скина 8×8, иначе голова Стива */
export function Head({ src, av, size = 32, className }: { src?: string; av?: { id: string; parts: number }; size?: number; className?: string }) {
  const { src: photo } = useFeedImage(av);
  if (photo) return <img src={photo} alt="" draggable={false} width={size} height={size} style={{ width: size, height: size }} className={cn('shrink-0 bg-black/30 object-cover', className)} />;
  if (!src) return <Face size={size} className={cn('!rounded-none shrink-0', className)} />;
  return <img src={src} alt="" draggable={false} width={size} height={size} style={{ imageRendering: 'pixelated', width: size, height: size }} className={cn('shrink-0 bg-black/30', className)} />;
}

/** пост с сервера → безопасный вид (старый/другой сервер может не прислать какие-то поля) */
function normPost(p: FeedPost | null | undefined): FeedPost | null {
  if (!p || typeof p !== 'object' || typeof p.id !== 'number') return null;
  const a = p.author && typeof p.author === 'object' ? p.author : { id: '', name: '?', head: '', official: false };
  return {
    ...p,
    author: { ...a, id: String(a.id || ''), name: String(a.name || '?'), head: typeof a.head === 'string' ? a.head : '' },
    text: typeof p.text === 'string' ? p.text : '',
    title: typeof p.title === 'string' ? p.title : '',
    tags: Array.isArray(p.tags) ? p.tags.filter((x) => typeof x === 'string') : [],
    likes: Number(p.likes) || 0,
    comments: Number(p.comments) || 0,
    views: Number(p.views) || 0,
    ts: Number(p.ts) || Date.now(),
    img: p.img && typeof p.img.id === 'string' ? p.img : undefined,
    pack: p.pack && typeof p.pack === 'object' && typeof p.pack.code === 'string' ? p.pack : undefined,
  };
}
const normPosts = (l: unknown): FeedPost[] => (Array.isArray(l) ? l.map((x) => normPost(x as FeedPost)).filter((x): x is FeedPost => !!x) : []);

/** картинка ленты (пост или обложка профиля): грузится кусками через лаунчер */
function useFeedImage(img?: { id: string; parts: number }) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const id = img?.id || '';
  const parts = img?.parts || 0;
  useEffect(() => {
    setSrc('');
    setFailed(false);
    if (!id) return;
    let alive = true;
    api.feed
      .image({ id, parts })
      .then((d) => alive && setSrc(d))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, parts]);
  return { src, failed };
}

/** голова из скина текущего аккаунта → PNG 8×8 (для профиля в ленте) */
async function headFromSkin(url: string): Promise<string> {
  const c = document.createElement('canvas');
  c.width = 8;
  c.height = 8;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  if (!url) return '';
  const img = new Image();
  img.src = url;
  await img.decode();
  ctx.drawImage(img, 8, 8, 8, 8, 0, 0, 8, 8);
  ctx.drawImage(img, 40, 8, 8, 8, 0, 0, 8, 8);
  return c.toDataURL('image/png');
}

/** картинка для поста: не шире 1280, JPEG, не больше ~400 КБ */
async function shrinkImage(file: File): Promise<{ dataUrl: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let w = img.naturalWidth;
    let h = img.naturalHeight;
    const k = Math.min(1, 1280 / w, 1280 / h);
    w = Math.max(1, Math.round(w * k));
    h = Math.max(1, Math.round(h * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, w, h);
    for (const q of [0.85, 0.75, 0.65, 0.55, 0.45]) {
      const d = c.toDataURL('image/jpeg', q);
      if (d.length * 0.75 < 400 * 1024) return { dataUrl: d, w, h };
    }
    throw new Error('⟦feed.e.img_size⟧');
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** текст поста: #хештеги кликабельны */
function RichText({ text, onTag }: { text: string; onTag: (t: string) => void }) {
  const parts: ReactNode[] = [];
  // хэштеги (#тема) и эмодзи-токены (:smile:) в одном проходе
  const re = /(^|[^\p{L}\p{N}_#])#([\p{L}\p{N}_]{2,30})|:[a-z]+:/gu;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m[2] !== undefined) {
      const at = m.index + m[1].length;
      if (at > last) parts.push(text.slice(last, at));
      const tag = m[2];
      parts.push(
        <button key={'t' + at} onClick={() => onTag(tag.toLowerCase())} className="no-drag text-neo-cyan hover:underline">
          #{tag}
        </button>,
      );
      last = at + tag.length + 1;
    } else {
      // эмодзи: токен «:имя:» → картинка пака; неизвестное имя остаётся текстом
      if (m.index > last) parts.push(text.slice(last, m.index));
      const png = REACT_EMOJI[m[0].slice(1, -1)];
      parts.push(
        png ? (
          <img key={'e' + m.index} src={png} alt={m[0]} width={20} height={20} className="mx-0.5" style={{ imageRendering: 'pixelated', display: 'inline-block', verticalAlign: '-5px' }} draggable={false} />
        ) : (
          m[0]
        ),
      );
      last = m.index + m[0].length;
    }
  }
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

function Act({ icon, n, on, title, onClick, danger }: { icon: PixelIconName; n?: number; on?: boolean; title: string; onClick?: () => void; danger?: boolean }) {
  return (
    <button
      title={title}
      onClick={onClick}
      className={cn('no-drag flex h-7 items-center gap-1.5 px-2 text-[12px] transition', on ? 'text-rose-400' : danger ? 'text-slate-500 hover:text-rose-400' : 'text-slate-500 hover:text-slate-200', !onClick && 'cursor-default')}
    >
      <PixelIcon name={icon} className="h-3.5 w-3.5" />
      {n !== undefined && <span className="tabular-nums">{n}</span>}
    </button>
  );
}

/* ---------- пост ---------- */
function PostCard({ post, me, admin, mod, onChange, onTag, onUser, pinned, onPin, onInstallPack }: { post: FeedPost; me: FeedUser | null; admin: boolean; mod: boolean; onChange: (p: FeedPost | null, byAuthor?: boolean) => void; onTag: (t: string) => void; onUser: (id: string) => void; pinned?: boolean; onPin?: (on: boolean) => void; onInstallPack?: (p: PackCard) => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const ago = useAgo();
  const { src: img, failed: imgErr } = useFeedImage(post.img);
  const [open, setOpen] = useState(false);
  const [comments, setComments] = useState<FeedComment[] | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState<string | null>(null);
  const [banning, setBanning] = useState(false);
  const [removing, setRemoving] = useState(false);

  const fail = (e: unknown) => app.notify(err(e), 'error');
  const like = async () => {
    if (!me) return app.notify(t('feed.e.no_profile'), 'info');
    const on = !post.liked;
    onChange({ ...post, liked: on, likes: post.likes + (on ? 1 : -1) });
    try {
      const r = await api.feed.call<{ likes: number }>({ op: 'like', id: post.id, on });
      onChange({ ...post, liked: on, likes: r.likes });
    } catch (e) {
      onChange(post);
      fail(e);
    }
  };
  const loadComments = async () => {
    setOpen((o) => !o);
    if (comments) return;
    try {
      const r = await api.feed.call<{ comments: FeedComment[] }>({ op: 'comments', id: post.id });
      setComments(r.comments);
    } catch (e) {
      fail(e);
    }
  };
  const send = async () => {
    const text = draft.trim();
    if (!text) return;
    setBusy(true);
    try {
      const r = await api.feed.call<{ comment: FeedComment }>({ op: 'comment', id: post.id, text });
      setComments((c) => [...(c || []), r.comment]);
      setDraft('');
      onChange({ ...post, comments: post.comments + 1 });
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const delComment = async (c: FeedComment) => {
    try {
      await api.feed.call({ op: 'uncomment', id: c.id });
      setComments((l) => (l || []).filter((x) => x.id !== c.id));
      onChange({ ...post, comments: Math.max(0, post.comments - 1) });
    } catch (e) {
      fail(e);
    }
  };
  const remove = async () => {
    if (!(await app.confirm(t('feed.deleteAsk')))) return;
    try {
      await api.feed.call({ op: 'delete', id: post.id });
      onChange(null);
    } catch (e) {
      fail(e);
    }
  };
  const report = async () => {
    if (!me) return app.notify(t('feed.e.no_profile'), 'info');
    try {
      await api.feed.call({ op: 'report', id: post.id });
      app.notify(t('feed.reported'), 'success');
    } catch (e) {
      fail(e);
    }
  };
  const moderate = async (body: Record<string, unknown>) => {
    try {
      await api.feed.call({ op: 'moderate', ...body });
      app.notify(t('feed.done'), 'success');
      if ('post' in body) onChange({ ...post, hidden: !!body.hide || undefined });
      if ('user' in body) onChange({ ...post, hidden: !!body.ban || undefined }, true);
    } catch (e) {
      fail(e);
    }
  };
  const readMore = async () => {
    try {
      const r = await api.feed.call<{ post: FeedPost }>({ op: 'get', id: post.id });
      setFull(r.post.text);
    } catch (e) {
      fail(e);
    }
  };
  const copy = async () => {
    await navigator.clipboard.writeText([post.title, full ?? post.text].filter(Boolean).join('\n\n'));
    app.notify(t('feed.copied'), 'success');
  };

  return (
    <article className={cn(box, post.hidden && 'opacity-60', pinned && 'border-t-neo-accent/70')}>
      {banning && <SanctionModal user={post.author} kind="ban" admin={admin} onClose={() => setBanning(false)} onDone={(_, dur) => dur === 0 && onChange({ ...post, hidden: true }, true)} />}
      {removing && <RemoveModal post={post} onClose={() => setRemoving(false)} onDone={() => onChange(null)} />}
      {pinned && (
        <div className="flex items-center gap-1.5 border-b-2 border-[#0f1012] bg-[#2a2b2e] px-4 py-1.5 text-[11px] text-slate-400">
          <PixelIcon name="pin" className="h-3 w-3 text-neo-accent" /> {t('feed.pinned')}
        </div>
      )}
      <div className="px-4 pt-4">
        <div className="flex items-center gap-3">
          <button onClick={() => onUser(post.author.id)} className="no-drag border-2 border-[#0f1012]">
            <Head src={post.author.head} av={post.author.av} size={32} />
          </button>
          <div className="min-w-0">
            <button onClick={() => onUser(post.author.id)} className="no-drag flex items-center gap-1.5 text-[13px] font-bold text-white hover:underline">
              {post.author.name}
              <UserBadges user={post.author} />
            </button>
            <div className="text-[11px] text-slate-500">
              {ago(post.ts)}
              {post.read && <span> · {t('feed.readMin', { n: post.read })}</span>}
              {post.hidden && <span className="ms-2 text-amber-400">· {t('feed.hidden')}</span>}
            </div>
          </div>
        </div>
        {post.title && <h3 className="mt-3 text-[16px] font-bold text-white">{post.title}</h3>}
        {(full ?? post.text) && (
          <div className="selectable mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-slate-200">
            <RichText text={full ?? post.text} onTag={onTag} />
            {post.more && full === null && '…'}
          </div>
        )}
        {post.more && full === null && (
          <button onClick={readMore} className="no-drag mt-1 text-[12px] font-semibold text-neo-accent hover:underline">
            {t('feed.readMore')}
          </button>
        )}
        {!post.title && post.tags.length > 0 && !post.text.includes('#') && (
          <div className="mt-2 flex flex-wrap gap-2 text-[12px]">
            {post.tags.map((tg) => (
              <button key={tg} onClick={() => onTag(tg)} className="no-drag text-neo-cyan hover:underline">
                #{tg}
              </button>
            ))}
          </div>
        )}
      </div>
      {post.img && (
        <div className="mt-3 px-4">
          <div className="flex items-center justify-center border-2 border-[#0f1012] bg-black/30" style={{ aspectRatio: `${post.img.w || 16} / ${post.img.h || 9}`, maxHeight: 520 }}>
            {img ? <img src={img} alt="" className="h-full w-full object-contain" draggable={false} /> : imgErr ? <PixelIcon name="image" className="h-6 w-6 text-slate-600" /> : <div className="h-full w-full animate-pulse bg-white/[0.03]" />}
          </div>
        </div>
      )}
      {post.pack && (
        <div className="mt-3 px-4">
          <PackCardView pack={post.pack} onInstall={() => onInstallPack?.(post.pack!)} />
        </div>
      )}
      <div className="mt-3 flex items-center gap-1 border-t-2 border-[#0f1012] px-2 py-1">
        <Act icon="heart" n={post.likes} on={post.liked} title={t('feed.like')} onClick={like} />
        <Act icon="chat" n={post.comments} title={t('feed.comments')} onClick={loadComments} />
        <Act icon="copy" title={t('feed.copy')} onClick={copy} />
        <Act icon="eye" n={post.views} title={t('feed.views')} />
        <span className="flex-1" />
        {admin && !post.mine && <Act icon="shield" title={post.hidden ? t('feed.unhide') : t('feed.hide')} onClick={() => moderate({ post: post.id, hide: !post.hidden })} />}
        {mod && !post.mine && canPunish(post.author, admin) && <Act icon="x" title={t('feed.banMenu')} danger onClick={() => setBanning(true)} />}
        {post.mine && onPin && <Act icon="pin" on={false} title={pinned ? t('feed.unpin') : t('feed.pin')} onClick={() => onPin(!pinned)} />}
        {post.mine && <Act icon="trash" title={t('feed.delete')} danger onClick={remove} />}
        {!post.mine && admin && <Act icon="trash" title={t(post.article ? 'feed.removeArticle' : 'feed.removePost')} danger onClick={() => setRemoving(true)} />}
        {!post.mine && <Act icon="flag" title={t('feed.report')} danger onClick={report} />}
      </div>
      {open && (
        <div className="border-t-2 border-[#0f1012] bg-[#1e1f22] px-4 py-3">
          {comments === null ? (
            <div className="h-6 animate-pulse bg-white/[0.04]" />
          ) : (
            <div className="space-y-3">
              {comments.map((c) => (
                <div key={c.id} className="group flex gap-2.5">
                  <button onClick={() => onUser(c.author.id)} className="no-drag mt-0.5">
                    <Head src={c.author.head} av={c.author.av} size={22} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[12px]">
                      <span className="inline-flex items-center gap-1 font-bold text-slate-200">{c.author.name}<UserBadges user={c.author} size={14} /></span>
                      <span className="text-slate-500">{ago(c.ts)}</span>
                      {(c.mine || admin) && (
                        <button onClick={() => delComment(c)} title={t('feed.delete')} className="no-drag hidden text-slate-500 hover:text-rose-400 group-hover:block">
                          <PixelIcon name="trash" className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    <div className="selectable whitespace-pre-wrap break-words text-[13px] text-slate-300">{c.text}</div>
                  </div>
                </div>
              ))}
              {comments.length === 0 && <div className="text-[12px] text-slate-500">{t('feed.noComments')}</div>}
            </div>
          )}
          {me && (
            <div className="mt-3 flex gap-2">
              <input value={draft} maxLength={600} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && send()} placeholder={t('feed.commentPh')} className={cn(field, 'h-9')} />
              <Button size="sm" variant="primary" className="h-9" loading={busy} disabled={!draft.trim()} onClick={send}>
                {t('feed.send')}
              </Button>
            </div>
          )}
        </div>
      )}
    </article>
  );
}

/* ---------- новый пост / выбор ника ---------- */
function Composer({ me, myHead, onPosted, onJoined }: { me: FeedUser | null; myHead: string; onPosted: (p: FeedPost) => void; onJoined: (u: FeedUser) => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const [text, setText] = useState('');
  const [title, setTitle] = useState('');
  const [article, setArticle] = useState(false);
  const [pic, setPic] = useState<{ dataUrl: string; w: number; h: number } | null>(null);
  const [focus, setFocus] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pack, setPack] = useState<PackCard | null>(null);
  const [packCode, setPackCode] = useState('');
  const [packBusy, setPackBusy] = useState(false);
  const [packField, setPackField] = useState(false);
  const [nick, setNick] = useState('');
  const [phase, setPhase] = useState('');
  const [up, setUp] = useState({ done: 0, total: 0 });
  const [emo, setEmo] = useState(false);
  const pubSeq = useRef(0);
  const cancelPub = useRef<((e?: Error) => void) | null>(null);
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(
    () => () => {
      cancelPub.current?.();
    },
    [],
  );
  useEffect(() => {
    if (!busy) return;
    return api.feed.onUploadProgress((p) => setUp({ done: Number(p?.done) || 0, total: Number(p?.total) || 0 }));
  }, [busy]);
  const fileRef = useRef<HTMLInputElement>(null);
  /** эмодзи в пост/статью: токен «:имя:» на место курсора (в конце — вплотную к тексту, как в чате) */
  const insertEmoji = (name: string) => {
    const token = `:${name}:`;
    const el = taRef.current;
    const start = el && el.selectionStart !== null ? el.selectionStart : text.length;
    const end = el && el.selectionEnd !== null ? el.selectionEnd : text.length;
    const atEnd = start >= text.length && end >= text.length;
    const next = atEnd ? text.replace(/\s+$/, '') + token : text.slice(0, start) + token + text.slice(end);
    const pos = atEnd ? next.length : start + token.length;
    setText(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };
  const accountName = app.account?.name || '';
  const attachPack = async () => {
    const code = packCode.trim().replace(/[^A-Z0-9]/g, '');
    if (!code) return;
    setPackBusy(true);
    try {
      const r = await api.feed.call<{ code: string; pack: SharedPack }>({ op: 'pack_get', code });
      const pk = r.pack;
      setPack({ code: r.code, name: pk.name, mc: pk.mc, loader: pk.loader, n: pk.files.length });
      setPackCode('');
      setPackField(false);
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      setPackBusy(false);
    }
  };
  useEffect(() => {
    if (!nick && accountName) setNick(accountName.replace(/[^\p{L}\p{N}_.-]/gu, '').slice(0, 20));
  }, [accountName, nick]);

  if (!me)
    return (
      <div className={cn(box, 'p-4')}>
        <div className="mb-3 flex items-center gap-3">
          <Head src={myHead} size={32} className="border-2 border-[#0f1012]" />
          <div>
            <div className="text-[13px] font-bold text-white">{t('feed.join')}</div>
            <div className="text-[11px] text-slate-500">{t('feed.joinHint')}</div>
          </div>
        </div>
        <div className="flex gap-2">
          <input value={nick} maxLength={20} onChange={(e) => setNick(e.target.value)} placeholder={t('feed.nick')} className={cn(field, 'h-10')} />
          <Button
            variant="primary"
            loading={busy}
            disabled={!NICK_RE.test(nick)}
            onClick={async () => {
              setBusy(true);
              try {
                const r = await api.feed.call<{ me: FeedUser }>({ op: 'profile', name: nick, head: myHead });
                onJoined(r.me);
              } catch (e) {
                app.notify(err(e), 'error');
              } finally {
                setBusy(false);
              }
            }}
          >
            {t('feed.joinBtn')}
          </Button>
        </div>
        {nick && !NICK_RE.test(nick) && <div className="mt-1.5 text-[11px] text-amber-400">{t('feed.e.bad_name')}</div>}
      </div>
    );

  const open = focus || text || pic || article || !!pack;
  /* публикация не может висеть вечно: 2,5 минуты — и отмена (черновик остаётся),
     «Отмена» обрывает ожидание сразу, прогресс картинки виден прямо на кнопке */
  const SLOW = Object.assign(new Error('slow'), { quiet: true, slow: true });
  const QUIET = Object.assign(new Error('cancelled'), { quiet: true });
  const publish = async () => {
    if (busy) return;
    const seq = ++pubSeq.current;
    let timer = 0;
    setBusy(true);
    setPhase(pic ? 'upload' : 'post');
    setUp({ done: 0, total: 0 });
    try {
      const run = async () => {
        let upload = '';
        if (pic) upload = (await api.feed.upload(pic)).upload;
        setPhase('post');
        return api.feed.call<{ post: FeedPost }>({ op: 'post', text, title: article ? title : '', article, upload: upload || undefined, pack: pack?.code });
      };
      const p = run();
      void p.catch(() => {}); // гонку может отменить таймаут или «Отмена» — без этого позднее отклонение упало бы в консоль
      const slow = new Promise<never>((_, rej) => { timer = window.setTimeout(() => rej(SLOW), 150000); });
      const cancel = new Promise<never>((_, rej) => { cancelPub.current = (e) => rej(e || QUIET); });
      const r = await Promise.race([p, slow, cancel]);
      if (!r.post) throw new Error('⟦feed.failed|{"reason":"no post in response"}⟧');
      if (pic && r.post.img) void api.feed.remember({ id: r.post.img.id, dataUrl: pic.dataUrl }).catch(() => {});
      onPosted(r.post);
      setText('');
      setTitle('');
      setArticle(false);
      setPic(null);
      setPack(null);
      setPackCode('');
      setFocus(false);
    } catch (e) {
      if ((e as { quiet?: boolean })?.quiet) {
        if ((e as { slow?: boolean })?.slow) app.notify(t('feed.e.slow'), 'error');
      } else {
        app.notify(err(e), 'error');
      }
    } finally {
      clearTimeout(timer);
      if (seq === pubSeq.current) {
        setBusy(false);
        setPhase('');
        cancelPub.current = null;
      }
    }
  };
  return (
    <div className={cn(box, 'p-3')}>
      <div className="flex items-start gap-3">
        <Head src={me.head || myHead} av={me.av} size={36} className="border-2 border-[#0f1012]" />
        <div className="min-w-0 flex-1 space-y-2">
          {article && <input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder={t('feed.titlePh')} className={cn(field, 'h-9 font-bold')} />}
          {open ? (
            <textarea ref={taRef} autoFocus value={text} maxLength={article ? 8000 : 2000} onChange={(e) => setText(e.target.value)} placeholder={t('feed.whatsNew')} rows={article ? 7 : 3} className={cn(field, 'resize-y py-2 leading-relaxed')} />
          ) : (
            <input onFocus={() => setFocus(true)} placeholder={t('feed.whatsNew')} className={cn(field, 'h-9')} />
          )}
          {pic && (
            <div className="relative inline-block border-2 border-[#0f1012]">
              <img src={pic.dataUrl} alt="" className="max-h-40" />
              <button onClick={() => setPic(null)} title={t('feed.delete')} className="no-drag absolute end-1 top-1 bg-black/70 p-1 text-white hover:text-rose-400">
                <PixelIcon name="x" className="h-3 w-3" />
              </button>
            </div>
          )}
          {pack && (
            <div className="flex items-center gap-2 border-2 border-[#0f1012] bg-[#151618] px-2.5 py-1.5" data-pack-attach>
              <PixelIcon name="cube" className="h-3.5 w-3.5 text-neo-accent" />
              <span className="min-w-0 flex-1 truncate text-[12px] text-slate-200">{t('share.attached', { name: pack.name })}</span>
              <button onClick={() => setPack(null)} title={t('feed.delete')} className="no-drag text-slate-500 hover:text-rose-300">
                <PixelIcon name="x" className="h-3 w-3" />
              </button>
            </div>
          )}
          {open && packField && (
            <div className="flex gap-2" data-attach-row>
              <input
                value={packCode}
                maxLength={24}
                onChange={(e) => setPackCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void attachPack();
                  }
                }}
                placeholder={t('share.codePh')}
                className={cn(field, 'h-8 font-mono tracking-[0.2em] uppercase')}
                dir="ltr"
                data-attach-code
              />
              <Button size="sm" className="h-8 shrink-0" loading={packBusy} disabled={!packCode.trim()} onClick={() => void attachPack()}>
                {t('share.load')}
              </Button>
            </div>
          )}
          {open && (
            <div className="flex flex-wrap items-center gap-3">
              <button onClick={() => fileRef.current?.click()} className="no-drag flex h-8 items-center gap-1.5 border-2 border-[#404246] bg-[#2f3033] px-2.5 text-[12px] text-slate-200 hover:border-neo-accent/60">
                <PixelIcon name="image" className="h-3.5 w-3.5" /> {t('feed.addImage')}
              </button>
              <div className="relative">
                <button onClick={() => setEmo(!emo)} className={cn('no-drag flex h-8 items-center gap-1.5 border-2 px-2.5 text-[12px]', emo ? 'border-neo-accent/60 text-neo-accent' : 'border-[#404246] bg-[#2f3033] text-slate-200 hover:border-neo-accent/60')} data-feed-emoji-btn>
                  <UserIcon name="smile" size={14} /> {t('feed.emoji')}
                </button>
                {emo && (
                  <>
                    <div className="fixed inset-0 z-30" onClick={() => setEmo(false)} />
                    <div className="absolute bottom-10 left-0 z-40 grid max-h-[200px] w-[312px] grid-cols-8 gap-0.5 overflow-y-auto border-2 border-[#0f1012] bg-[#191a1c] p-1.5 shadow-[0_6px_16px_rgba(0,0,0,0.55)]" data-feed-emoji-panel>
                      {Object.entries(REACT_EMOJI).map(([name, png]) => (
                        <button key={name} type="button" title={name} onClick={() => insertEmoji(name)} className="no-drag p-0.5 transition hover:scale-110 hover:bg-white/10">
                          <img src={png} alt="" width={32} height={32} style={{ imageRendering: 'pixelated' }} draggable={false} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              <button onClick={() => setPackField((v) => !v)} className={cn('no-drag flex h-8 items-center gap-1.5 border-2 px-2.5 text-[12px]', packField || pack ? 'border-neo-accent/60 text-neo-accent' : 'border-[#404246] bg-[#2f3033] text-slate-200 hover:border-neo-accent/60')}>
                <PixelIcon name="cube" className="h-3.5 w-3.5" /> {t('share.attach')}
              </button>
              <Checkbox checked={article} onChange={setArticle} label={<span className="text-[12px]">{t('feed.article')}</span>} />
              <span className="text-[11px] text-slate-500">{t('feed.tagsHint')}</span>
              <span className="flex-1" />
              <Button size="sm" variant="ghost" onClick={() => { cancelPub.current?.(); setText(''); setTitle(''); setArticle(false); setPic(null); setPack(null); setPackCode(''); setFocus(false); }}>
                {t('common.cancel')}
              </Button>
              <Button size="sm" variant="primary" loading={busy} disabled={(!text.trim() && !pic && !pack) || (article && !title.trim())} onClick={publish}>
                {busy ? (phase === 'upload' ? (up.total ? `${t('feed.uploading')} ${up.done}/${up.total}` : t('feed.uploading')) : t('feed.publishing')) : t('feed.publish')}
              </Button>
            </div>
          )}
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            className="hidden"
            onChange={async (e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (!f) return;
              try {
                setPic(await shrinkImage(f));
                setFocus(true);
              } catch (er) {
                app.notify(err(er), 'error');
              }
            }}
          />
        </div>
      </div>
    </div>
  );
}

/* ---------- профиль игрока (как в JustLauncher) ---------- */
function ProfileHeader({ user, me, admin, mod, onBack, onFollow, onEdit, onBanned, onLink }: { user: FeedUser; me: FeedUser | null; admin: boolean; mod: boolean; onBack: () => void; onFollow: () => void; onEdit: () => void; onBanned: () => void; onLink: () => void }) {
  const app = useApp();
  const { t, err, lang } = useI18n();
  const { src: banner } = useFeedImage(user.banner);
  const [menu, setMenu] = useState(false);
  const [dialog, setDialog] = useState<'ban' | 'mute' | 'badges' | null>(null);
  const until = useUntil();
  const mine = !!me && me.id === user.id;
  const sc = user.sanctions;
  const punish = mod && !mine && canPunish(user, admin);
  const lift = async (kind: 'ban' | 'mute') => {
    setMenu(false);
    try {
      await api.feed.call({ op: 'unsanction', user: user.id, kind });
      app.notify(t(kind === 'ban' ? 'feed.unbanned' : 'feed.unmuted', { name: user.name }), 'success');
      onBanned();
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };
  const item = 'no-drag flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] hover:bg-white/5';
  const joined = user.created ? new Intl.DateTimeFormat(lang, { day: '2-digit', month: '2-digit', year: 'numeric' }).format(new Date(user.created)) : '';
  return (
    <div className={cn(box, 'relative z-10')}>
      {(dialog === 'ban' || dialog === 'mute') && <SanctionModal user={user} kind={dialog} admin={admin} onClose={() => setDialog(null)} onDone={() => onBanned()} />}
      {dialog === 'badges' && <BadgesModal user={user} onClose={() => setDialog(null)} onDone={() => onBanned()} />}
      <div className="relative h-[170px] border-b-2 border-[#0f1012]">
        <img src={banner || bannerImg} alt="" draggable={false} className="h-full w-full object-cover" />
        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-black/10" />
        <button onClick={onBack} className="no-drag absolute start-3 top-3 flex items-center gap-1.5 border-2 border-[#0f1012] bg-black/55 px-2 py-1 text-[11px] text-slate-200 hover:text-white">
          <PixelIcon name="arrowL" className="h-3 w-3" /> {t('feed.back')}
        </button>
        <div className="absolute inset-x-4 bottom-3 flex items-end gap-4">
          <div className="border-2 border-[#0f1012] bg-[#1a1c1e] p-1 shadow-[4px_4px_0_rgba(0,0,0,0.45)]">
            <Head src={user.head} av={user.av} size={80} />
          </div>
          <div className="min-w-0 flex-1 pb-1">
            <div className="flex items-center gap-2">
              <h2 className="truncate font-pixel text-[20px] uppercase tracking-wide text-white drop-shadow-[2px_2px_0_rgba(0,0,0,0.6)]">{user.name}</h2>
              <UserBadges user={user} size={20} />
              {user.banned && <span className="border-2 border-rose-500/60 bg-black/50 px-1.5 text-[10px] font-bold text-rose-300">{t('feed.bannedBadge')}</span>}
            </div>
            {joined && (
              <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-300">
                <PixelIcon name="calendar" className="h-3 w-3" /> {t('feed.joined', { date: joined })}
              </div>
            )}
          </div>
          <div className="relative flex shrink-0 items-center gap-2 pb-1">
            {mine ? (
              <Button size="sm" onClick={onEdit}>
                <PixelIcon name="edit" className="h-3 w-3" /> {t('feed.editProfile')}
              </Button>
            ) : (
              <Button size="sm" variant={user.followed ? 'soft' : 'primary'} onClick={onFollow}>
                {user.followed ? t('feed.following') : t('feed.follow')}
              </Button>
            )}
            <button onClick={() => setMenu((m) => !m)} title={t('feed.menu')} className="pxb pxb-soft no-drag flex h-8 w-8 items-center justify-center">
              <PixelIcon name="dots" className="h-3.5 w-3.5" />
            </button>
            {menu && (
              <div className="pop absolute end-0 top-10 z-20 min-w-[200px] border-2 border-[#0f1012] bg-[#2a2b2e] py-1 shadow-[4px_4px_0_rgba(0,0,0,0.5)]">
                <button
                  className="no-drag flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-slate-200 hover:bg-white/5"
                  onClick={async () => {
                    setMenu(false);
                    await navigator.clipboard.writeText(user.name);
                    app.notify(t('feed.copied'), 'success');
                  }}
                >
                  <PixelIcon name="copy" className="h-3 w-3" /> {t('feed.copyNick')}
                </button>
                {mine && (
                  <button
                    className="no-drag flex w-full items-center gap-2 px-3 py-1.5 text-start text-[12px] text-slate-200 hover:bg-white/5"
                    onClick={() => {
                      setMenu(false);
                      onLink();
                    }}
                  >
                    <PixelIcon name="link" className="h-3 w-3" /> {me?.mc ? t('feed.relink', { name: me.mc.name }) : t('feed.link')}
                  </button>
                )}
                {punish && (
                  <>
                    <div className="my-1 border-t border-white/10" />
                    {sc?.ban ? (
                      (admin || sc.ban.until < FOREVER) && (
                        <button className={cn(item, 'text-emerald-300')} onClick={() => lift('ban')}>
                          <PixelIcon name="check" className="h-3 w-3" /> {t('feed.unban')}
                        </button>
                      )
                    ) : (
                      <button className={cn(item, 'text-rose-300')} onClick={() => { setMenu(false); setDialog('ban'); }}>
                        <PixelIcon name="x" className="h-3 w-3" /> {t('feed.banMenu')}
                      </button>
                    )}
                    {sc?.mute ? (
                      (admin || sc.mute.until < FOREVER) && (
                        <button className={cn(item, 'text-emerald-300')} onClick={() => lift('mute')}>
                          <PixelIcon name="check" className="h-3 w-3" /> {t('feed.unmute')}
                        </button>
                      )
                    ) : (
                      <button className={cn(item, 'text-amber-300')} onClick={() => { setMenu(false); setDialog('mute'); }}>
                        <PixelIcon name="chat" className="h-3 w-3" /> {t('feed.muteMenu')}
                      </button>
                    )}
                  </>
                )}
                {admin && !mine && (
                  <button className={cn(item, 'text-violet-300')} onClick={() => { setMenu(false); setDialog('badges'); }}>
                    <PixelIcon name="tag" className="h-3 w-3" /> {t('feed.badgesMenu')}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
      {mod && (sc?.ban || sc?.mute) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 border-b-2 border-[#0f1012] bg-rose-950/20 px-4 py-2 text-[11.5px]">
          {sc?.ban && <span className="text-rose-300">{t('feed.sc.ban', { until: until(sc.ban.until) })}{sc.ban.reason ? ` · ${sc.ban.reason}` : ''}</span>}
          {sc?.mute && <span className="text-amber-300">{t('feed.sc.mute', { until: until(sc.mute.until) })}{sc.mute.reason ? ` · ${sc.mute.reason}` : ''}</span>}
        </div>
      )}
      {user.bio && <div className="selectable whitespace-pre-wrap break-words px-4 py-3 text-[13px] text-slate-300">{user.bio}</div>}
    </div>
  );
}

/** картинка из файла (для выбора кадра) */
async function loadImage(file: File): Promise<HTMLImageElement> {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('⟦feed.e.img_type⟧');
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  try {
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw new Error('⟦feed.e.img_type⟧');
  }
  return img;
}

/** кадр → JPEG нужного размера, не больше maxBytes */
function renderCrop(img: HTMLImageElement, sx: number, sy: number, sw: number, sh: number, w: number, h: number, maxBytes: number) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  for (const q of [0.88, 0.8, 0.72, 0.64, 0.55, 0.45, 0.35]) {
    const d = c.toDataURL('image/jpeg', q);
    if (d.length * 0.75 < maxBytes) return { dataUrl: d, w, h };
  }
  throw new Error('⟦feed.e.img_size⟧');
}

/** выбор кадра (как в JustLauncher): фото двигается мышью, колесо/ползунок — масштаб */
function CropModal({ img, aspect, outW, outH, maxBytes, round, onDone, onClose }: { img: HTMLImageElement; aspect: number; outW: number; outH: number; maxBytes: number; round?: boolean; onDone: (r: { dataUrl: string; w: number; h: number }) => void; onClose: () => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const vw = aspect >= 1.5 ? 480 : 300;
  const vh = Math.round(vw / aspect);
  const iw = img.naturalWidth;
  const ih = img.naturalHeight;
  const base = Math.max(vw / iw, vh / ih); // фото закрывает весь кадр
  const [zoom, setZoom] = useState(1);
  const sc = base * zoom;
  const clamp = (x: number, y: number, s = sc) => ({ x: Math.min(0, Math.max(vw - iw * s, x)), y: Math.min(0, Math.max(vh - ih * s, y)) });
  const [pos, setPos] = useState(() => clamp((vw - iw * base) / 2, (vh - ih * base) / 2, base));
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null);
  const zoomTo = (z: number) => {
    const nz = Math.min(4, Math.max(1, z));
    const ns = base * nz;
    // масштаб от центра кадра
    const cx = (vw / 2 - pos.x) / sc;
    const cy = (vh / 2 - pos.y) / sc;
    setZoom(nz);
    setPos(clamp(vw / 2 - cx * ns, vh / 2 - cy * ns, ns));
  };
  const done = () => {
    try {
      onDone(renderCrop(img, -pos.x / sc, -pos.y / sc, vw / sc, vh / sc, outW, outH, maxBytes));
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };
  const small = iw < outW || ih < outH;
  return (
    <div className="fade fixed inset-0 z-[70] flex items-center justify-center bg-black/60 p-6" onMouseDown={(e) => { e.stopPropagation(); onClose(); }}>
      <div className="pop panel no-drag w-fit max-w-full overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.55)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-11 items-center justify-between ps-4 pe-2">
          <h3 className="font-pixel text-[14px] uppercase tracking-wider text-white">{t('feed.cropTitle')}</h3>
          <button onClick={onClose} title={t('common.close')} className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>
        <div className="space-y-3 p-4">
          <div
            className="relative cursor-grab touch-none select-none overflow-hidden border-2 border-[#0f1012] bg-black active:cursor-grabbing"
            style={{ width: vw, height: vh }}
            onPointerDown={(e) => {
              (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
              drag.current = { px: e.clientX, py: e.clientY, x: pos.x, y: pos.y };
            }}
            onPointerMove={(e) => {
              const d = drag.current;
              if (d) setPos(clamp(d.x + e.clientX - d.px, d.y + e.clientY - d.py));
            }}
            onPointerUp={() => (drag.current = null)}
            onWheel={(e) => zoomTo(zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1))}
          >
            <img src={img.src} alt="" draggable={false} className="pointer-events-none absolute max-w-none" style={{ left: pos.x, top: pos.y, width: iw * sc, height: ih * sc }} />
            {round && <div className="pointer-events-none absolute inset-0 shadow-[inset_0_0_0_2px_rgba(52,240,176,0.8)]" />}
            <div className="pointer-events-none absolute inset-0 grid grid-cols-3 grid-rows-3">
              {Array.from({ length: 9 }, (_, i) => (
                <div key={i} className="border border-white/10" />
              ))}
            </div>
          </div>
          <div className="flex items-center gap-3">
            <PixelIcon name="search" className="h-3.5 w-3.5 text-slate-400" />
            <input type="range" min={1} max={4} step={0.01} value={zoom} onChange={(e) => zoomTo(Number(e.target.value))} className="flex-1 accent-[#34f0b0]" />
          </div>
          <div className="text-[11px] text-slate-500">{t('feed.cropHint')}</div>
          {small && <div className="text-[11px] text-amber-400">{t('feed.cropSmall', { w: outW, h: outH })}</div>}
          <div className="flex gap-2">
            <Button variant="primary" onClick={done}>
              {t('feed.cropDone')}
            </Button>
            <Button onClick={onClose}>{t('common.cancel')}</Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** редактирование профиля (как в JustLauncher): аватар, фон профиля, описание, ник */
function EditProfileModal({ user, myHead, onClose, onSaved }: { user: FeedUser; myHead: string; onClose: () => void; onSaved: (me: FeedUser, card: FeedUser) => void }) {
  const app = useApp();
  const { t, err } = useI18n();
  const [name, setName] = useState(user.name);
  const [bio, setBio] = useState(user.bio || '');
  const [ava, setAva] = useState<{ dataUrl: string; w: number; h: number } | null>(null);
  const [dropAva, setDropAva] = useState(false);
  const [ban, setBan] = useState<{ dataUrl: string; w: number; h: number } | null>(null);
  const [dropBan, setDropBan] = useState(false);
  const [crop, setCrop] = useState<{ kind: 'avatar' | 'banner'; img: HTMLImageElement } | null>(null);
  const [busy, setBusy] = useState(false);
  const avaRef = useRef<HTMLInputElement>(null);
  const banRef = useRef<HTMLInputElement>(null);
  const { src: curAva } = useFeedImage(dropAva ? undefined : user.av);
  const { src: curBan } = useFeedImage(dropBan ? undefined : user.banner);
  const avaShown = ava?.dataUrl || curAva;
  const banShown = ban?.dataUrl || curBan;
  const pick = async (kind: 'avatar' | 'banner', f?: File) => {
    if (!f) return;
    try {
      setCrop({ kind, img: await loadImage(f) });
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };
  const save = async () => {
    setBusy(true);
    try {
      const body: Record<string, unknown> = { op: 'editprofile', name: name.trim(), bio };
      if (ava) body.avatar = (await api.feed.upload(ava)).upload;
      else if (dropAva) body.avatar = '';
      if (ban) body.banner = (await api.feed.upload(ban)).upload;
      else if (dropBan) body.banner = '';
      const r = await api.feed.call<{ me: FeedUser; user: FeedUser }>(body as { op: string });
      if (ava && r.user?.av) await api.feed.remember({ id: r.user.av.id, dataUrl: ava.dataUrl }).catch(() => {});
      if (ban && r.user?.banner) await api.feed.remember({ id: r.user.banner.id, dataUrl: ban.dataUrl }).catch(() => {});
      if (r.me && r.user) onSaved(r.me, r.user);
      app.notify(t('feed.profileSaved'), 'success');
      onClose();
    } catch (e) {
      app.notify(err(e), 'error');
    } finally {
      setBusy(false);
    }
  };
  const label = 'mb-2 block text-[14px] font-bold text-slate-100';
  return (
    <div className="fade fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-6" onMouseDown={() => !busy && !crop && onClose()}>
      <div className="pop panel no-drag flex max-h-[88vh] w-full max-w-[600px] flex-col overflow-hidden shadow-[8px_8px_0_rgba(0,0,0,0.5)]" onMouseDown={(e) => e.stopPropagation()}>
        <div className="strip flex h-12 shrink-0 items-center justify-between ps-4 pe-2">
          <h2 className="truncate font-pixel text-[15px] uppercase tracking-wider text-white">{t('feed.editTitle')}</h2>
          <button onClick={onClose} disabled={busy} title={t('common.close')} className="no-drag flex h-8 w-8 items-center justify-center border-2 border-[#0f1012] bg-rose-600 text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.25),inset_-2px_-2px_0_rgba(0,0,0,0.3)] hover:bg-rose-500 disabled:opacity-50">
            <PixelIcon name="x" className="h-3 w-3" />
          </button>
        </div>
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5">
          <section>
            <span className={label}>{t('feed.avatar')}</span>
            <div className="flex items-center gap-4">
              <button type="button" onClick={() => avaRef.current?.click()} title={t('feed.avatarPick')} className="group relative h-[112px] w-[112px] shrink-0 overflow-hidden border-2 border-[#0f1012] bg-black/30 shadow-[3px_3px_0_rgba(0,0,0,0.4)]">
                {avaShown ? <img src={avaShown} alt="" draggable={false} className="h-full w-full object-cover" /> : <Head src={user.head || myHead} size={108} />}
                <span className="absolute inset-0 flex items-center justify-center bg-black/55 opacity-0 transition-opacity group-hover:opacity-100">
                  <PixelIcon name="upload" className="h-6 w-6 text-white" />
                </span>
              </button>
              <div className="min-w-0 space-y-1">
                <div className="text-[13px] font-semibold text-slate-100">{t('feed.avatarPick')}</div>
                <div className="text-[12px] text-slate-500">{t('feed.avatarHint')}</div>
                {avaShown && (
                  <button type="button" onClick={() => { setAva(null); setDropAva(true); }} className="no-drag text-[12px] text-rose-300 hover:underline">
                    {t('feed.avatarRemove')}
                  </button>
                )}
              </div>
            </div>
          </section>
          <section>
            <span className={label}>{t('feed.bannerTitle')}</span>
            {banShown ? (
              <div className="relative aspect-[3/1] w-full overflow-hidden border-2 border-[#0f1012]">
                <img src={banShown} alt="" draggable={false} className="h-full w-full object-cover" />
                <div className="absolute bottom-2 end-2 flex gap-2">
                  <Button size="sm" onClick={() => banRef.current?.click()}>
                    <PixelIcon name="upload" className="h-3 w-3" /> {t('feed.bannerReplace')}
                  </Button>
                  <Button size="sm" onClick={() => { setBan(null); setDropBan(true); }}>
                    <PixelIcon name="trash" className="h-3 w-3" />
                  </Button>
                </div>
              </div>
            ) : (
              <button type="button" onClick={() => banRef.current?.click()} className="no-drag flex aspect-[3/1] w-full flex-col items-center justify-center gap-2 border-2 border-dashed border-[#4a4c51] bg-black/15 text-slate-400 transition-colors hover:border-neo-accent/60 hover:text-slate-200">
                <PixelIcon name="upload" className="h-6 w-6" />
                <span className="text-[13px] font-semibold">{t('feed.bannerUpload')}</span>
              </button>
            )}
            <div className="mt-2 text-[12px] text-slate-500">{t('feed.bannerHint')}</div>
          </section>
          <section>
            <span className={label}>{t('feed.bioTitle')}</span>
            <textarea value={bio} maxLength={160} rows={4} onChange={(e) => setBio(e.target.value)} placeholder={t('feed.bioPh2')} className={cn(field, 'resize-none py-2 leading-relaxed')} />
            <div className="mt-1 text-end text-[11px] text-slate-500">{bio.length}/160</div>
          </section>
          <section>
            <span className={label}>{t('feed.nick')}</span>
            <input value={name} maxLength={20} onChange={(e) => setName(e.target.value)} className={cn(field, 'h-10')} />
            {!NICK_RE.test(name.trim()) && <div className="mt-1 text-[11px] text-amber-400">{t('feed.e.bad_name')}</div>}
          </section>
        </div>
        <div className="flex shrink-0 gap-2 border-t-2 border-[#0f1012] bg-[#202124] px-5 py-3">
          <Button variant="primary" loading={busy} disabled={!NICK_RE.test(name.trim())} onClick={save}>
            {t('feed.save')}
          </Button>
          <Button onClick={onClose} disabled={busy}>
            {t('common.cancel')}
          </Button>
        </div>
        <input ref={avaRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pick('avatar', f); }} />
        <input ref={banRef} type="file" accept="image/png,image/jpeg,image/webp,image/gif" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pick('banner', f); }} />
      </div>
      {crop && (
        <CropModal
          img={crop.img}
          aspect={crop.kind === 'avatar' ? 1 : 3}
          outW={crop.kind === 'avatar' ? 256 : 1500}
          outH={crop.kind === 'avatar' ? 256 : 500}
          maxBytes={crop.kind === 'avatar' ? 44 * 1024 : 400 * 1024}
          round={crop.kind === 'avatar'}
          onClose={() => setCrop(null)}
          onDone={(r) => {
            if (crop.kind === 'avatar') {
              setAva(r);
              setDropAva(false);
            } else {
              setBan(r);
              setDropBan(false);
            }
            setCrop(null);
          }}
        />
      )}
    </div>
  );
}

/** статистика профиля 2×2 (как в JustLauncher) */
function ProfileStats({ user }: { user: FeedUser }) {
  const { t } = useI18n();
  const cells: [string, number][] = [
    [t('feed.st.posts'), user.posts ?? 0],
    [t('feed.st.followers'), user.followers ?? 0],
    [t('feed.st.following'), user.following ?? 0],
    [t('feed.st.likes'), user.likes ?? 0],
  ];
  return (
    <div className={box}>
      <div className="border-b-2 border-[#0f1012] bg-[#2a2b2e] px-3 py-2 text-[13px] font-bold text-slate-100">{t('feed.stats')}</div>
      <div className="grid grid-cols-2">
        {cells.map(([label, n], i) => (
          <div key={label} className={cn('px-3 py-2.5', i % 2 === 0 && 'border-e-2 border-[#0f1012]', i < 2 && 'border-b-2 border-[#0f1012]')}>
            <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
            <div className="font-pixel text-[18px] text-white">{n}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- правая колонка ---------- */
function SideBox({ title, icon, right, children }: { title: string; icon: ReactNode; right?: ReactNode; children: ReactNode }) {
  return (
    <div className={box}>
      <div className="flex items-center gap-2 border-b-2 border-[#0f1012] bg-[#2a2b2e] px-3 py-2">
        <span className="text-neo-accent">{icon}</span>
        <span className="text-[13px] font-bold text-slate-100">{title}</span>
        <span className="flex-1" />
        {right}
      </div>
      <div className="p-3">{children}</div>
    </div>
  );
}

export function FeedPage({ user }: { user?: string } = {}) {
  const app = useApp();
  const { t, err } = useI18n();
  const [filter, setFilter] = useState<Filter>(user ? { tab: 'user', user } : { tab: 'rec' });
  const [posts, setPosts] = useState<FeedPost[]>([]);
  const [page, setPage] = useState(0);
  const [next, setNext] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [me, setMe] = useState<FeedUser | null>(null);
  const [admin, setAdmin] = useState(false);
  const [mod, setMod] = useState(false);
  const [ban, setBan] = useState<FeedSanction | null>(null);
  const [mute, setMute] = useState<FeedSanction | null>(null);
  const [notices, setNotices] = useState<FeedNotice[]>([]);
  const [userCard, setUserCard] = useState<FeedUser | null>(null);
  const [editing, setEditing] = useState(false);
  const [installPack, setInstallPack] = useState<PackCard | null>(null);
  const [side, setSide] = useState<Side | null>(null);
  const [range, setRange] = useState<Range>('7d');
  const [q, setQ] = useState('');
  const [myHead, setMyHead] = useState('');
  const skinUrl = useAccountSkin(app.account, app.skins).url;
  const seq = useRef(0);

  useEffect(() => {
    let alive = true;
    headFromSkin(skinUrl)
      .then((h) => alive && setMyHead(h))
      .catch(() => alive && setMyHead(''));
    return () => {
      alive = false;
    };
  }, [skinUrl]);

  const loadMe = useCallback(async () => {
    try {
      const r = await api.feed.call<FeedMe>({ op: 'me' });
      setMe(r.me);
      setAdmin(!!r.admin);
      setMod(!!r.mod || !!r.admin);
      setBan(r.ban || null);
      setMute(r.mute || null);
      setNotices(Array.isArray(r.notices) ? r.notices : []);
    } catch {
      /* лента покажет ошибку сама */
    }
  }, []);
  useEffect(() => {
    loadMe();
  }, [loadMe, app.settings.feedAdminKey]);

  // синяя галочка привязана к аккаунту Microsoft: тихо привязываем текущий аккаунт к профилю ленты (один раз за запуск)
  const linkTried = useRef('');
  const acc = app.account;
  const linkAccount = useCallback(
    async (manual: boolean) => {
      if (!acc || acc.type !== 'microsoft') {
        if (manual) app.notify(t('feed.e.link_ms'), 'error');
        return;
      }
      try {
        const r = await api.feed.link(acc.id);
        if (r.me) setMe(r.me);
        if (manual) app.notify(t('feed.linked', { name: r.me?.mc?.name || acc.name }), 'success');
      } catch (e) {
        if (manual) app.notify(err(e), 'error');
      }
    },
    [acc, app, t, err],
  );
  useEffect(() => {
    if (!me || !acc || acc.type !== 'microsoft') return;
    if (me.mc?.id === acc.uuid.replace(/-/g, '')) return;
    if (linkTried.current === `${me.id}|${acc.id}`) return;
    linkTried.current = `${me.id}|${acc.id}`;
    linkAccount(false);
  }, [me, acc, linkAccount]);

  // голова в профиле — как у текущего скина
  useEffect(() => {
    if (me && myHead && me.head !== myHead) api.feed.call<{ me: FeedUser }>({ op: 'profile', name: me.name, head: myHead }).then((r) => setMe(r.me)).catch(() => {});
  }, [me, myHead]);

  const load = useCallback(
    async (p: number) => {
      const id = ++seq.current;
      setLoading(true);
      if (p === 0) setError('');
      try {
        if (filter.tab === 'post') {
          // один пост (из «Популярного»)
          const r = await api.feed.call<{ post: FeedPost }>({ op: 'get', id: filter.id });
          if (id !== seq.current) return;
          setPosts(normPosts([r.post]));
          setNext(false);
          setPage(0);
          setUserCard(null);
          return;
        }
        const body: Record<string, unknown> = { op: 'list', tab: filter.tab, page: p };
        if (filter.tab === 'tag') body.tag = filter.tag;
        if (filter.tab === 'search') body.q = filter.q;
        if (filter.tab === 'user') body.user = filter.user;
        const r = await api.feed.call<{ posts: FeedPost[]; next: boolean; user?: FeedUser | null }>(body as { op: string });
        if (id !== seq.current) return;
        const got = normPosts(r.posts);
        setPosts((old) => (p === 0 ? got : [...old, ...got.filter((x) => !old.some((o) => o.id === x.id))]));
        setNext(r.next);
        setPage(p);
        if (p === 0) setUserCard(r.user ? { ...r.user, pinned: normPost(r.user.pinned) || undefined, popular: Array.isArray(r.user.popular) ? r.user.popular : [] } : null);
      } catch (e) {
        if (id === seq.current) setError(err(e));
        // забанили / запретили прямо сейчас — обновляем своё состояние
        if (/feed\.e\.(banned|muted)/.test(String((e as Error)?.message))) loadMe();
      } finally {
        if (id === seq.current) setLoading(false);
      }
    },
    [filter, err, loadMe],
  );
  useEffect(() => {
    load(0);
  }, [load]);

  const loadSide = useCallback(async () => {
    try {
      const r = await api.feed.call<Partial<Side>>({ op: 'side', range });
      setSide({ ...r, popular: Array.isArray(r.popular) ? r.popular : [], tags: Array.isArray(r.tags) ? r.tags : [], who: Array.isArray(r.who) ? r.who : [] } as Side);
    } catch {
      /* без правой колонки */
    }
  }, [range]);
  useEffect(() => {
    loadSide();
  }, [loadSide]);

  const follow = async (u: FeedUser) => {
    if (!me) return app.notify(t('feed.e.no_profile'), 'info');
    try {
      const r = await api.feed.call<{ followed: boolean; followers: number }>({ op: 'follow', user: u.id, on: !u.followed });
      setSide((s) => (s ? { ...s, who: s.who.map((w) => (w.id === u.id ? { ...w, followed: r.followed, followers: r.followers } : w)) } : s));
      setUserCard((c) => (c && c.id === u.id ? { ...c, followed: r.followed, followers: r.followers } : c));
      if (filter.tab === 'subs') load(0);
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };

  const pin = async (post: FeedPost, on: boolean) => {
    try {
      await api.feed.call({ op: 'pin', id: post.id, on });
      app.notify(on ? t('feed.pinnedDone') : t('feed.unpinnedDone'), 'success');
      if (filter.tab === 'user') load(0);
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };
  const openPost = (id: number) => setFilter({ tab: 'post', id });
  const onTag = (tag: string) => setFilter({ tab: 'tag', tag });
  const onUser = (user: string) => setFilter({ tab: 'user', user });
  const tabs: { id: 'rec' | 'subs' | 'articles'; label: string }[] = [
    { id: 'rec', label: t('feed.tab.rec') },
    { id: 'subs', label: t('feed.tab.subs') },
    { id: 'articles', label: t('feed.tab.articles') },
  ];
  const base = filter.tab === 'rec' || filter.tab === 'subs' || filter.tab === 'articles';

  const closeNotices = () => {
    setNotices([]);
    api.feed.call({ op: 'notices_seen' }).catch(() => {});
  };
  if (ban)
    return (
      <>
        <BanScreen ban={ban} />
        {notices.length > 0 && <NoticesModal notices={notices} onClose={closeNotices} />}
      </>
    );

  return (
    <div className="flex h-full min-h-0 gap-4 overflow-hidden p-4">
      {notices.length > 0 && <NoticesModal notices={notices} onClose={closeNotices} />}
      <div className="min-w-0 flex-1 overflow-y-auto pe-1">
        <div className="mx-auto max-w-[760px] space-y-3 pb-6">
          <div className="grid grid-cols-3 gap-2">
            {tabs.map((tb) => (
              <button
                key={tb.id}
                onClick={() => setFilter({ tab: tb.id })}
                className={cn(
                  'no-drag font-pixel h-9 border-2 border-[#0f1012] text-[13px] uppercase tracking-wide transition',
                  filter.tab === tb.id ? 'border-t-neo-accent bg-[#3a3b3f] text-white shadow-[inset_2px_2px_0_rgba(255,255,255,0.08)]' : 'bg-[#2a2b2e] text-slate-400 hover:text-slate-100',
                )}
              >
                {tb.label}
              </button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const s = q.trim();
              if (!s) return setFilter({ tab: 'rec' });
              setFilter(s.startsWith('#') ? { tab: 'tag', tag: s.slice(1).toLowerCase() } : { tab: 'search', q: s });
            }}
            className="relative"
          >
            <PixelIcon name="search" className="pointer-events-none absolute start-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('feed.search')} className={cn(field, 'h-10 ps-9')} />
          </form>

          {filter.tab === 'user' && userCard ? (
            <>
              <ProfileHeader
                user={userCard}
                me={me}
                admin={admin}
                mod={mod}
                onBack={() => { setFilter({ tab: 'rec' }); setQ(''); }}
                onFollow={() => follow(userCard)}
                onEdit={() => setEditing(true)}
                onBanned={() => load(0)}
                onLink={() => linkAccount(true)}
              />
              {userCard.pinned && (
                <PostCard
                  post={userCard.pinned}
                  me={me}
                  admin={admin}
                  mod={mod}
                  onInstallPack={setInstallPack}
                  pinned
                  onPin={(on) => pin(userCard.pinned!, on)}
                  onTag={onTag}
                  onUser={onUser}
                  onChange={(np) => (np ? setUserCard((c) => (c ? { ...c, pinned: np } : c)) : load(0))}
                />
              )}
            </>
          ) : (
            !base && (
              <div className={cn(box, 'flex items-center gap-3 px-4 py-3')}>
                <button onClick={() => { setFilter({ tab: 'rec' }); setQ(''); }} className="no-drag flex items-center gap-1.5 text-[12px] text-slate-400 hover:text-white">
                  <PixelIcon name="arrowL" className="h-3 w-3" /> {t('feed.back')}
                </button>
                {filter.tab === 'tag' && <span className="font-bold text-neo-cyan">#{filter.tag}</span>}
                {filter.tab === 'search' && <span className="text-[13px] text-slate-200">{t('feed.searchTitle', { q: filter.q })}</span>}
              </div>
            )
          )}

          {base && filter.tab !== 'subs' && mute && <MuteBar mute={mute} />}
          {base && filter.tab !== 'subs' && !mute && <Composer me={me} myHead={myHead} onJoined={(u) => { setMe(u); loadSide(); api.friends.ping().catch(() => {}); }} onPosted={(p) => { const np = normPost(p); if (np) setPosts((l) => [np, ...l.filter((x) => x.id !== np.id)]); loadSide(); }} />}

          {error && posts.length === 0 ? (
            <div className={box}>
              <Empty icon={<Sprite name="board" size={32} />} title={t('feed.error')} text={error} action={<Button onClick={() => load(0)}>{t('common.retry')}</Button>} />
            </div>
          ) : !loading && posts.length === 0 ? (
            <div className={box}>
              <Empty icon={<Sprite name="board" size={32} />} title={filter.tab === 'subs' ? t('feed.emptySubs') : t('feed.empty')} text={filter.tab === 'subs' ? t('feed.emptySubsText') : t('feed.emptyText')} />
            </div>
          ) : (
            posts.filter((p) => !(filter.tab === 'user' && userCard?.pinned?.id === p.id)).map((p) => (
              <PostCard
                key={p.id}
                post={p}
                me={me}
                admin={admin}
                mod={mod}
                onInstallPack={setInstallPack}
                onPin={filter.tab === 'user' && p.mine ? (on) => pin(p, on) : undefined}
                onTag={onTag}
                onUser={onUser}
                onChange={(np, byAuthor) => {
                  setPosts((l) => (np ? l.map((x) => (x.id === p.id ? normPost(np) || x : byAuthor && x.author.id === np.author?.id ? { ...x, hidden: np.hidden } : x)) : l.filter((x) => x.id !== p.id)));
                  if (!np || !!np.hidden !== !!p.hidden) loadSide();
                }}
              />
            ))
          )}
          {loading && Array.from({ length: posts.length ? 1 : 3 }).map((_, i) => <div key={i} className={cn(box, 'h-32 animate-pulse')} />)}
          {!loading && next && (
            <div className="flex justify-center">
              <Button onClick={() => load(page + 1)}>{t('feed.more')}</Button>
            </div>
          )}
        </div>
      </div>

      <aside className="hidden w-[300px] shrink-0 space-y-3 overflow-y-auto lg:block">
        {filter.tab === 'user' && userCard ? (
          <>
            <ProfileStats user={userCard} />
            <SideBox title={t('feed.popular')} icon={<PixelIcon name="heart" className="h-3.5 w-3.5" />}>
              {userCard.popular?.length ? (
                <div className="space-y-2.5">
                  {userCard.popular.map((p, i) => (
                    <button key={p.id} onClick={() => openPost(p.id)} className="no-drag flex w-full items-start gap-2.5 text-start">
                      <span className="w-4 shrink-0 font-pixel text-[13px] text-slate-500">{i + 1}</span>
                      <div className="min-w-0">
                        <div className="line-clamp-1 text-[12px] font-semibold text-slate-100 hover:underline">{p.title}</div>
                        <div className="text-[11px] text-slate-500">{t('feed.likesViews', { l: p.likes, v: p.views })}</div>
                      </div>
                    </button>
                  ))}
                </div>
              ) : (
                <div className="text-[12px] text-slate-500">{t('feed.empty')}</div>
              )}
            </SideBox>
          </>
        ) : (
        <>
        {me && (
          <div className={cn(box, 'flex items-center gap-3 p-3')}>
            <Head src={me.head || myHead} av={me.av} size={36} className="border-2 border-[#0f1012]" />
            <div className="min-w-0 flex-1">
              <button onClick={() => onUser(me.id)} className="no-drag flex max-w-full items-center gap-1.5 truncate text-[14px] font-bold text-white hover:underline">
                {me.name}
                <UserBadges user={me} />
              </button>
              <div className="text-[11px] text-slate-500">{t('feed.followersN', { n: me.followers ?? 0 })}</div>
            </div>
          </div>
        )}
        <SideBox
          title={t('feed.popular')}
          icon={<PixelIcon name="heart" className="h-3.5 w-3.5" />}
          right={
            <span className="flex">
              {(['7d', '30d', 'all'] as Range[]).map((r) => (
                <button key={r} onClick={() => setRange(r)} className={cn('no-drag px-1.5 text-[11px] font-bold', range === r ? 'bg-neo-accent text-black' : 'text-slate-500 hover:text-slate-200')}>
                  {t(r === '7d' ? 'feed.r7' : r === '30d' ? 'feed.r30' : 'feed.rAll')}
                </button>
              ))}
            </span>
          }
        >
          {side?.popular.length ? (
            <div className="space-y-3">
              {side.popular.map((p) => (
                <button key={p.id} onClick={() => openPost(p.id)} className="no-drag flex w-full items-start gap-2.5 text-start">
                  <Head src={p.author.head} av={p.author.av} size={22} className="mt-0.5" />
                  <div className="min-w-0">
                    <div className="line-clamp-2 text-[12px] font-semibold text-slate-100">{p.title}</div>
                    <div className="text-[11px] text-slate-500">
                      <span className="text-neo-cyan">{p.author.name}</span> · ♥ {p.likes}
                    </div>
                  </div>
                </button>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-slate-500">{side ? t('feed.empty') : '…'}</div>
          )}
        </SideBox>
        <SideBox title={t('feed.tags')} icon={<span className="font-bold">#</span>}>
          {side?.tags.length ? (
            <div className="flex flex-wrap gap-x-2 gap-y-1">
              {side.tags.map((tg) => (
                <button key={tg} onClick={() => onTag(tg)} className="no-drag text-[12px] text-neo-cyan hover:underline">
                  #{tg}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-slate-500">{side ? t('feed.empty') : '…'}</div>
          )}
        </SideBox>
        <SideBox title={t('feed.who')} icon={<PixelIcon name="user" className="h-3.5 w-3.5" />}>
          {side?.who.length ? (
            <div className="space-y-3">
              {side.who.map((u) => (
                <div key={u.id} className="flex items-center gap-2.5">
                  <button onClick={() => onUser(u.id)} className="no-drag">
                    <Head src={u.head} av={u.av} size={28} />
                  </button>
                  <div className="min-w-0 flex-1">
                    <button onClick={() => onUser(u.id)} className="no-drag flex items-center gap-1 truncate text-[12px] font-bold text-slate-100 hover:underline">
                      {u.name}
                      <UserBadges user={u} size={14} />
                    </button>
                    <div className="text-[11px] text-slate-500">{t('feed.followersN', { n: u.followers ?? 0 })}</div>
                  </div>
                  <button
                    onClick={() => follow(u)}
                    className={cn('no-drag h-7 border-2 px-2.5 text-[11px] font-bold', u.followed ? 'border-[#404246] text-slate-400 hover:text-white' : 'border-neo-accent/70 text-neo-accent hover:bg-neo-accent/10')}
                  >
                    {u.followed ? t('feed.following') : t('feed.follow')}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="text-[12px] text-slate-500">{side ? t('feed.empty') : '…'}</div>
          )}
        </SideBox>
        </>
        )}
      </aside>
      <PackInstallModal open={!!installPack} code={installPack?.code || null} onClose={() => setInstallPack(null)} />
      {editing && me && (
        <EditProfileModal
          user={userCard && userCard.id === me.id ? userCard : me}
          myHead={myHead}
          onClose={() => setEditing(false)}
          onSaved={(m, card) => {
            setMe(m);
            setUserCard((c) => (c && c.id === card.id ? card : c));
            loadSide();
          }}
        />
      )}
    </div>
  );
}
