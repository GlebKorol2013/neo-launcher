import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useI18n } from '../lib/i18n';
import type { ChatMsg } from '../lib/types';
import { Button, Modal } from './ui';
import { PixelIcon } from './pixel';
import { UserIcon, REACT_EMOJI, PICKER_EMOJI } from './usericons';
import { Head } from '../pages/FeedPage';
import { cn } from '../utils/cn';

/** лимит сервера для картинок/аудио в чате */
const MAX_AUDIO = 4 * 1024 * 1024;

type CallState = 'idle' | 'calling' | 'incoming' | 'active';

/** время сообщения 14:03 */
const clock = (ts: number, lang: string) => new Date(ts).toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' });
/** 75 сек → 1:15 */
const fmtSec = (s: number) => `${Math.floor(s / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

/** текст с токенами эмодзи «:smile:» — токены показываются картинками пользователя, остальное как есть */
function EmojiText({ text }: { text: string }) {
  const parts = text.split(/(:[a-z]+:)/g);
  return (
    <>
      {parts.map((p, i) => {
        const m = /^:([a-z]+):$/.exec(p);
        if (m && REACT_EMOJI[m[1]]) {
          // инлайн-стиль вместо одних классов: ничто из глобального CSS не сможет вытолкнуть эмодзи из строки текста
          return <img key={i} src={REACT_EMOJI[m[1]]} alt="" width={32} height={32} className="mx-0.5" style={{ imageRendering: 'pixelated', display: 'inline-block', verticalAlign: '-10px' }} draggable={false} />;
        }
        return <span key={i}>{p}</span>;
      })}
    </>
  );
}


/** сгруппировать реакции сообщения: [{e, n, mine}] — порядок как в REACT_EMOJI */
function groupReacts(arr: { e: string; mine: boolean }[]) {
  const order = Object.keys(REACT_EMOJI);
  const map = new Map<string, { e: string; n: number; mine: boolean }>();
  for (const x of arr) {
    const g = map.get(x.e) || { e: x.e, n: 0, mine: false };
    g.n += 1;
    if (x.mine) g.mine = true;
    map.set(x.e, g);
  }
  return [...map.values()].sort((a, b) => (order.includes(a.e) ? order.indexOf(a.e) : 99) - (order.includes(b.e) ? order.indexOf(b.e) : 99));
}


/** картинка/аудио чата: грузится кусками через лаунчер */
function useChatMedia(id?: string, parts?: number) {
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setSrc('');
    setFailed(false);
    if (!id || !parts) return;
    let alive = true;
    api.chat
      .media({ id, parts })
      .then((d) => alive && setSrc(d))
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, parts]);
  return { src, failed };
}

function ChatImage({ m, onOpen }: { m: ChatMsg; onOpen: () => void }) {
  const { t } = useI18n();
  const { src, failed } = useChatMedia(m.mid, m.parts);
  const [bad, setBad] = useState(false);
  if (failed || (src && bad)) return <div className="px-1.5 py-1 text-[12px] text-rose-300">{t('chat.mediaErr')}</div>;
  if (!src) return <div className="h-24 w-40 animate-pulse bg-[#1a1c1e]" />;
  // как в Telegram: пузырь обнимает картинку с маленьким отступом, но огромные по разрешению
  // показываются уменьшенными (дальше — по клику на весь экран)
  return (
    <img
      src={src}
      alt=""
      onError={() => setBad(true)}
      onClick={onOpen}
      className="block max-h-56 max-w-full cursor-pointer bg-[#0f1012] object-contain"
    />
  );
}

function VoiceBubble({ m }: { m: ChatMsg }) {
  const { src, failed } = useChatMedia(m.mid, m.parts);
  const [bad, setBad] = useState(false);
  if (failed || (src && bad)) return <FailText />;
  if (!src) return <div className="h-9 w-44 animate-pulse bg-[#1a1c1e]" />;
  return (
    <div className="flex items-center gap-2">
      <audio src={src} controls preload="metadata" onError={() => setBad(true)} className="h-9 w-44 max-w-full" />
      {!!m.dur && <span dir="ltr" className="shrink-0 font-pixel text-[10px] text-slate-400">{fmtSec(m.dur)}</span>}
    </div>
  );
}

function AudioBubble({ m }: { m: ChatMsg }) {
  const { src, failed } = useChatMedia(m.mid, m.parts);
  const [bad, setBad] = useState(false);
  if (failed || (src && bad)) return <FailText />;
  if (!src) return <div className="h-9 w-56 animate-pulse bg-[#1a1c1e]" />;
  return (
    <div className="max-w-[280px]">
      <div className="mb-1 truncate text-[12px] text-slate-300">
        <PixelIcon name="file" className="me-1 inline h-3 w-3 align-[-2px]" /> {m.name || 'audio'}
      </div>
      <audio src={src} controls preload="metadata" onError={() => setBad(true)} className="h-9 w-56 max-w-full" />
    </div>
  );
}

function FailText() {
  const { t } = useI18n();
  return <div className="text-[12px] text-rose-300">{t('chat.mediaErr')}</div>;
}

/** картинка для чата: не шире 1280, JPEG, не больше ~400 КБ (лимит сервера — 420 КБ) */
async function shrinkImage(file: File): Promise<{ dataUrl: string; w: number; h: number }> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    try {
      await img.decode();
    } catch {
      // битый файл или формат, который браузер не понимает (например, HEIC с айфона)
      throw new Error('⟦feed.e.img_type⟧');
    }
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

/** файл → data:URL */
const fileDataUrl = (f: Blob) =>
  new Promise<string>((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(new Error('read'));
    r.readAsDataURL(f);
  });

/**
 * Чат с другом (как в Steam): текст, картинки, голосовые, аудиофайлы и звонок.
 * Обновление — опрос сервера раз в 3,5 с; звонок — WebRTC, сигналы через chat_signal.
 */
export function ChatPanel({ friend, onBack }: { friend: { id: string; name: string; head?: string; av?: { id: string; parts: number }; online?: boolean; seen?: number; playing?: { inst: string; mc: string } | null }; onBack: () => void }) {
  const app = useApp();
  const { t, err, lang } = useI18n();
  const [msgs, setMsgs] = useState<ChatMsg[]>([]);
  const [total, setTotal] = useState(0);
  const [typing, setTyping] = useState(false);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [busyMedia, setBusyMedia] = useState('');
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [lightbox, setLightbox] = useState<ChatMsg | null>(null);
  const [call, setCall] = useState<CallState>('idle');
  const [callSec, setCallSec] = useState(0);
  const [muted, setMuted] = useState(false);
  const [rec, setRec] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [nearBottom, setNearBottom] = useState(true);
  const [picker, setPicker] = useState(0); // id сообщения с открытой панелью реакций
  const [emojiOpen, setEmojiOpen] = useState(false); // панель эмодзи у поля ввода

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const sigRef = useRef(0); // последний обработанный signal (звонок)
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localRef = useRef<MediaStream | null>(null);
  const remoteRef = useRef<HTMLAudioElement | null>(null);
  const callRef = useRef<CallState>('idle');
  const offerRef = useRef<RTCSessionDescriptionInit | null>(null);
  const iceRef = useRef<RTCIceCandidateInit[]>([]);
  const reactBusy = useRef(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const remoteSetRef = useRef(false);
  const secTimer = useRef<number | null>(null);
  const noAnswer = useRef<number | null>(null);
  const recRef = useRef<{ mr: MediaRecorder; start: number; timer: number; chunks: Blob[] } | null>(null);
  const lastTyping = useRef(0);
  const imgInput = useRef<HTMLInputElement | null>(null);
  const audioInput = useRef<HTMLInputElement | null>(null);
  const callState = useCallback((s: CallState) => {
    callRef.current = s;
    setCall(s);
    if (s !== 'active' && secTimer.current) {
      window.clearInterval(secTimer.current);
      secTimer.current = null;
    }
    if (s === 'active') {
      setCallSec(0);
      secTimer.current = window.setInterval(() => setCallSec((x) => x + 1), 1000);
    }
    if (s === 'calling') {
      // он может быть офлайн — сами кладём трубку через 45 секунд
      if (noAnswer.current) window.clearTimeout(noAnswer.current);
      noAnswer.current = window.setTimeout(() => {
        if (callRef.current === 'calling') {
          teardown();
          app.notify(t('chat.call.noAnswer'), 'info');
        }
      }, 45000);
    }
    if (s === 'idle' && noAnswer.current) {
      window.clearTimeout(noAnswer.current);
      noAnswer.current = null;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** служебное сообщение звонка */
  const signalSend = useCallback(
    (body: Record<string, unknown>) => {
      api.chat.signal({ user: friend.id, body: JSON.stringify(body) }).catch(() => app.notify(t('chat.call.fail'), 'error'));
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [friend.id],
  );

  /** закрыть звонок: микрофон, соединение, таймеры */
  const teardown = useCallback(() => {
    try {
      pcRef.current?.close();
    } catch {
      /* уже закрыт */
    }
    pcRef.current = null;
    localRef.current?.getTracks().forEach((tr) => tr.stop());
    localRef.current = null;
    if (remoteRef.current) remoteRef.current.srcObject = null;
    remoteSetRef.current = false;
    iceRef.current = [];
    offerRef.current = null;
    callState('idle');
    setMuted(false);
  }, [callState]);

  const makePc = useCallback(async () => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }] });
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    localRef.current = stream;
    for (const tr of stream.getAudioTracks()) pc.addTrack(tr, stream);
    pc.onicecandidate = (e) => e.candidate && signalSend({ t: 'ice', c: e.candidate.toJSON() });
    pc.ontrack = (e) => {
      const el = remoteRef.current;
      if (el) {
        el.srcObject = e.streams[0];
        void el.play().catch(() => {});
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        teardown();
        app.notify(t('chat.call.fail'), 'error');
      }
    };
    pcRef.current = pc;
    return pc;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalSend, teardown]);

  /** оживить один signal: offer/answer/ice/bye */
  const handleSignal = useCallback(
    async (m: ChatMsg) => {
      if (m.id <= sigRef.current) return;
      sigRef.current = m.id;
      let b: { t?: string; sdp?: string; c?: RTCIceCandidateInit } = {};
      try {
        b = JSON.parse(m.body || '{}');
      } catch {
        return;
      }
      if (b.t === 'offer') {
        if (callRef.current === 'idle') {
          offerRef.current = { type: 'offer', sdp: b.sdp };
          callState('incoming');
        } else if (callRef.current === 'calling') {
          // оба нажали одновременно — уступаем: он звонит нам, мы сбрасываем свой вызов
          teardown();
          signalSend({ t: 'bye' });
        }
      } else if (b.t === 'answer' && callRef.current === 'calling' && pcRef.current) {
        try {
          await pcRef.current.setRemoteDescription({ type: 'answer', sdp: b.sdp });
          remoteSetRef.current = true;
          for (const c of iceRef.current.splice(0)) await pcRef.current.addIceCandidate(c).catch(() => {});
          callState('active');
        } catch {
          teardown();
          app.notify(t('chat.call.fail'), 'error');
        }
      } else if (b.t === 'ice' && b.c) {
        if (pcRef.current && remoteSetRef.current) await pcRef.current.addIceCandidate(b.c).catch(() => {});
        else iceRef.current.push(b.c);
      } else if (b.t === 'bye' && callRef.current !== 'idle') {
        const was = callRef.current;
        teardown();
        if (was === 'incoming') {
          // не успели ответить — просто тишина
        } else app.notify(was === 'calling' ? t('chat.call.declined') : t('chat.call.ended'), 'info');
      }
      // eslint-disable-next-line react-hooks/exhaustive-deps
    },
    [callState, teardown, signalSend],
  );

  /** принять звонок */
  const accept = useCallback(async () => {
    const off = offerRef.current;
    if (!off) return;
    offerRef.current = null;
    try {
      const pc = await makePc();
      await pc.setRemoteDescription(off);
      remoteSetRef.current = true;
      const ans = await pc.createAnswer();
      await pc.setLocalDescription(ans);
      signalSend({ t: 'answer', sdp: ans.sdp });
      for (const c of iceRef.current.splice(0)) await pc.addIceCandidate(c).catch(() => {});
      callState('active');
    } catch {
      teardown();
      app.notify(t('chat.call.fail'), 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [makePc, signalSend, teardown, callState]);

  /** позвонить */
  const startCall = useCallback(async () => {
    if (callRef.current !== 'idle') return;
    try {
      const pc = await makePc();
      const off = await pc.createOffer();
      await pc.setLocalDescription(off);
      callState('calling');
      signalSend({ t: 'offer', sdp: off.sdp });
    } catch {
      teardown();
      app.notify(t('chat.call.fail'), 'error');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [makePc, signalSend, teardown, callState]);

  const toggleMute = () => {
    const next = !muted;
    localRef.current?.getAudioTracks().forEach((tr) => (tr.enabled = !next));
    setMuted(next);
  };
  const hangup = () => {
    signalSend({ t: 'bye' });
    teardown();
  };

  const merge = useCallback((incoming: ChatMsg[]) => {
    if (!incoming.length) return;
    setMsgs((prev) => {
      const map = new Map(prev.map((m) => [m.id, m]));
      for (const m of incoming) map.set(m.id, m);
      return [...map.values()].sort((a, b) => a.id - b.id);
    });
  }, []);

  // открытие диалога: сброс
  useEffect(() => {
    setMsgs([]);
    setTotal(0);
    setTyping(false);
    setFailed(false);
    sigRef.current = 0;
  }, [friend.id]);

  // опрос: раз в 3,5 с (и сразу), только когда окно видно
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await api.chat.get({ user: friend.id });
        if (stop) return;
        setFailed(false);
        setTotal(r.total);
        setTyping(!!r.typing);
        merge(r.msgs);
        for (const m of r.msgs) if (m.kind === 'signal') await handleSignal(m);
      } catch {
        if (!stop) setFailed(true);
      }
    };
    const first = async () => {
      // первый ответ: старые сигналы звонков не считаем свежими
      try {
        const r = await api.chat.get({ user: friend.id });
        if (stop) return;
        setFailed(false);
        setTotal(r.total);
        setTyping(!!r.typing);
        setMsgs(r.msgs);
        sigRef.current = r.msgs.reduce((mx, m) => (m.kind === 'signal' && m.id > mx ? m.id : mx), 0);
      } catch {
        if (!stop) setFailed(true);
      }
    };
    void first();
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible') void tick();
    }, 3500);
    return () => {
      stop = true;
      window.clearInterval(id);
    };
  }, [friend.id, merge, handleSignal]);

  // при выходе из чата — завершить звонок и запись
  useEffect(
    () => () => {
      if (callRef.current !== 'idle') signalSend({ t: 'bye' });
      teardown();
      const st = recRef.current;
      if (st) {
        window.clearInterval(st.timer);
        try {
          st.mr.state !== 'inactive' && st.mr.stop();
        } catch {
          /* уже остановлен */
        }
        recRef.current = null;
      }
    },
    [signalSend, teardown],
  );

  // автопрокрутка вниз
  useEffect(() => {
    const el = scrollRef.current;
    if (el && nearBottom) el.scrollTop = el.scrollHeight;
  }, [msgs.length, nearBottom]);

  const loadOlder = async () => {
    const min = msgs.reduce((mx, m) => (m.id < mx ? m.id : mx), msgs[0]?.id || 0);
    if (!min) return;
    setLoadingOlder(true);
    try {
      const r = await api.chat.get({ user: friend.id, before: min });
      merge(r.msgs);
    } catch (e) {
      app.notify(err(e), 'error');
    }
    setLoadingOlder(false);
  };

  const send = async () => {
    const v = text.trim();
    if (!v) return;
    setText('');
    setSending(true);
    try {
      const r = await api.chat.send({ user: friend.id, text: v });
      setNearBottom(true);
      merge([r.msg]);
    } catch (e) {
      app.notify(err(e), 'error');
      setText(v);
    }
    setSending(false);
  };

  const del = async (m: ChatMsg) => {
    if (!(await app.confirm(t('chat.delAsk')))) return;
    try {
      await api.chat.del({ user: friend.id, id: m.id });
      setMsgs((p) => p.map((x) => (x.id === m.id ? { ...x, kind: 'del' as const } : x)));
    } catch (e) {
      app.notify(err(e), 'error');
    }
  };

  /* эмодзи в поле ввода: вставляет токен «:имя:» на место курсора (рендерится картинкой, как в Telegram) */
  const insertEmoji = (name: string) => {
    const token = `:${name}:`;
    const el = inputRef.current;
    const start = el && el.selectionStart !== null ? el.selectionStart : text.length;
    const end = el && el.selectionEnd !== null ? el.selectionEnd : text.length;
    // эмодзи встаёт вплотную к буквам: при вставке в конец отрезаем хвостовые пробелы/переводы строк
    const atEnd = start >= text.length && end >= text.length;
    const next = atEnd ? text.replace(/\s+$/, '') + token : text.slice(0, start) + token + text.slice(end);
    const pos = (atEnd ? next.length : start + token.length);
    onType(next);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };

  /* реакции на сообщения: тап по эмодзи добавляет/снимает свою (как в Telegram) */
  const react = async (m: ChatMsg, e: string) => {
    if (reactBusy.current) return;
    reactBusy.current = true;
    setPicker(0);
    const before = m.reacts || [];
    const mineHad = before.some((x) => x.e === e && x.mine);
    const optimistic = mineHad ? before.filter((x) => !(x.e === e && x.mine)) : [...before, { e, mine: true }];
    const apply = (rr: { e: string; mine: boolean }[] | undefined) =>
      setMsgs((prev) => prev.map((x) => (x.id === m.id ? { ...x, reacts: rr && rr.length ? rr : undefined } : x)));
    apply(optimistic);
    try {
      const r = await api.feed.call<{ ok: boolean; id: number; emoji: string; mine: boolean; n: number }>({ op: 'chat_react', user: friend.id, id: m.id, emoji: e });
      const rebuilt: { e: string; mine: boolean }[] = before.filter((x) => x.e !== e);
      for (let i = 0; i < (r.n || 0) - (r.mine ? 1 : 0); i++) rebuilt.push({ e, mine: false });
      if (r.mine) rebuilt.push({ e, mine: true });
      apply(rebuilt);
    } catch (e2) {
      apply(before);
      app.notify(err(e2), 'error');
    } finally {
      reactBusy.current = false;
    }
  };

  const onType = (v: string) => {
    setText(v);
    const now = Date.now();
    if (v && now - lastTyping.current > 4000) {
      lastTyping.current = now;
      api.chat.typing({ user: friend.id }).catch(() => {});
    }
  };

  /* ---------- медиа ---------- */

  const sendVoice = async (chunks: Blob[], dur: number) => {
    setBusyMedia('voice');
    try {
      const blob = new Blob(chunks, { type: chunks[0]?.type || 'audio/webm' });
      if (blob.size > MAX_AUDIO) throw new Error('⟦chat.tooBig⟧');
      const dataUrl = await fileDataUrl(blob);
      const up = await api.chat.uploadMedia({ dataUrl, kind: 'voice', dur });
      const r = await api.chat.send({ user: friend.id, kind: 'voice', mid: up.upload, dur });
      setNearBottom(true);
      merge([r.msg]);
    } catch (e) {
      app.notify(err(e), 'error');
    }
    setBusyMedia('');
  };

  const startRec = async () => {
    if (recRef.current || busyMedia) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mime = ['audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const st = { mr, start: Date.now(), timer: 0, chunks: [] as Blob[] };
      mr.ondataavailable = (e) => {
        if (e.data.size) st.chunks.push(e.data);
      };
      mr.onstop = () => {
        window.clearInterval(st.timer);
        stream.getTracks().forEach((tr) => tr.stop());
        const dur = Math.round((Date.now() - st.start) / 1000);
        const chunks = st.chunks;
        recRef.current = null;
        setRec(false);
        setRecSec(0);
        if (dur >= 1) void sendVoice(chunks, Math.min(dur, 3600));
      };
      mr.start(250);
      recRef.current = st;
      setRec(true);
      st.timer = window.setInterval(() => {
        const s = Math.round((Date.now() - st.start) / 1000);
        setRecSec(s);
        if (s >= 300) {
          try {
            if (st.mr.state !== 'inactive') st.mr.stop();
          } catch {
            /* уже остановлен */
          }
        }
      }, 500);
    } catch {
      app.notify(t('chat.micErr'), 'error');
    }
  };
  const stopRec = () => {
    const st = recRef.current;
    if (!st) return;
    try {
      if (st.mr.state !== 'inactive') st.mr.stop();
    } catch {
      /* уже остановлен */
    }
  };

  const pickImg = async (f?: File | null) => {
    imgInput.current && (imgInput.current.value = '');
    if (!f) return;
    setBusyMedia('img');
    try {
      // любые картинки, которые понимает браузер (gif — первый кадр); что не декодируется — понятная ошибка
      if (!/^image\//.test(f.type || '')) throw new Error('⟦feed.e.img_type⟧');
      const d = await shrinkImage(f);
      const up = await api.chat.uploadMedia({ dataUrl: d.dataUrl, kind: 'img', w: d.w, h: d.h });
      const r = await api.chat.send({ user: friend.id, kind: 'img', mid: up.upload });
      // своя картинка — сразу в локальный кэш: открывается мгновенно, без скачивания с сервера
      void api.feed.remember({ id: r.msg.mid || '', dataUrl: d.dataUrl }).catch(() => {});
      setNearBottom(true);
      merge([r.msg]);
    } catch (e) {
      app.notify(err(e), 'error');
    }
    setBusyMedia('');
  };

  const pickAudio = async (f?: File | null) => {
    audioInput.current && (audioInput.current.value = '');
    if (!f) return;
    setBusyMedia('audio');
    try {
      if (f.size > MAX_AUDIO) throw new Error('⟦chat.tooBig⟧');
      const dataUrl = await fileDataUrl(f);
      const up = await api.chat.uploadMedia({ dataUrl, kind: 'audio', name: f.name });
      const r = await api.chat.send({ user: friend.id, kind: 'audio', mid: up.upload, name: f.name });
      setNearBottom(true);
      merge([r.msg]);
    } catch (e) {
      app.notify(err(e), 'error');
    }
    setBusyMedia('');
  };

  /* ---------- вид ---------- */

  const visible = msgs.filter((m) => m.kind !== 'signal');
  const status = typing ? (
    <span className="text-neo-accent">{t('chat.typing')}</span>
  ) : friend.playing ? (
    <span className="text-neo-accent">{friend.playing.inst}</span>
  ) : friend.online ? (
    <span className="text-emerald-300">{t('fr.online')}</span>
  ) : (
    <span className="text-slate-500">{t('fr.offline')}</span>
  );

  return (
    <div className={cn('flex h-[min(72vh,660px)] flex-col border-2 border-[#0f1012] bg-[#1a1c1e] shadow-[inset_2px_2px_0_rgba(255,255,255,0.04)]')} data-chat-panel>
      {/* шапка */}
      <div className="flex items-center gap-2.5 border-b-2 border-[#0f1012] bg-[#2f3033] px-3 py-2">
        <Button size="sm" variant="ghost" onClick={onBack}>
          <PixelIcon name="arrowL" className="h-3 w-3" /> {t('chat.back')}
        </Button>
        <Head src={friend.head} av={friend.av} size={34} className="border-2 border-[#0f1012]" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-bold text-white">{friend.name}</div>
          <div className="truncate text-[11.5px]">{status}</div>
        </div>
        {call === 'idle' && (
          <Button size="sm" variant="primary" title={t('chat.call')} onClick={startCall}>
            <PixelIcon name="signal" className="h-3 w-3" /> {t('chat.call')}
          </Button>
        )}
      </div>

      {/* звонок: вызов / входящий / разговор */}
      {call !== 'idle' && (
        <div className="flex items-center gap-2 border-b-2 border-[#0f1012] bg-[#14332a] px-3 py-2" data-call-banner>
          <PixelIcon name="signal" className={cn('h-4 w-4 text-neo-accent', call !== 'active' && 'animate-pulse')} />
          <span dir="ltr" className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-neo-accent">
            {call === 'incoming' ? t('chat.call.incoming') : call === 'calling' ? t('chat.call.calling') : `${t('chat.call.inCall')} ${fmtSec(callSec)}`}
          </span>
          {call === 'incoming' ? (
            <>
              <Button size="sm" variant="primary" onClick={accept}>
                {t('chat.call.accept')}
              </Button>
              <Button size="sm" variant="danger" onClick={hangup}>
                <UserIcon name="x" size={16} /> {t('chat.call.decline')}
              </Button>
            </>
          ) : (
            <>
              <Button size="sm" variant={muted ? 'danger' : 'ghost'} onClick={toggleMute} title={muted ? t('chat.call.muteOff') : t('chat.call.muteOn')}>
                {muted ? t('chat.call.muteOff') : t('chat.call.muteOn')}
              </Button>
              <Button size="sm" variant="danger" onClick={hangup}>
                {t('chat.call.end')}
              </Button>
            </>
          )}
        </div>
      )}
      <audio ref={remoteRef} autoPlay className="hidden" />

      {/* сообщения */}
      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          setNearBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 140);
        }}
        className="min-h-0 flex-1 space-y-1.5 overflow-y-auto px-3 py-3"
        data-chat-msgs
      >
        {msgs.length < total && (
          <div className="flex justify-center pb-1">
            <Button size="sm" variant="ghost" loading={loadingOlder} onClick={loadOlder}>
              {t('chat.loadMore')}
            </Button>
          </div>
        )}
        {failed ? (
          <div className="flex h-full items-center justify-center text-[12.5px] text-slate-500">{t('fr.error')}</div>
        ) : visible.length === 0 ? (
          <div className="flex h-full items-center justify-center px-6 text-center text-[12.5px] text-slate-500">{t('chat.empty')}</div>
        ) : (
          visible.map((m) => (
            <div key={m.id} className={cn('group relative flex flex-col', m.mine ? 'items-end' : 'items-start')} data-chat-row={m.id}>
              {picker === m.id && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setPicker(0)} />
                  <div className={cn('absolute -top-1.5 z-40 flex gap-0.5 border-2 border-[#0f1012] bg-[#191a1c] p-1 shadow-[0_6px_16px_rgba(0,0,0,0.55)]', m.mine ? 'right-2' : 'left-2')} data-chat-picker>
                    {PICKER_EMOJI.map((name) => (
                      <button key={name} title={name} onClick={() => void react(m, name)} className="no-drag p-0.5 transition hover:scale-110 hover:bg-white/10">
                        <img src={REACT_EMOJI[name]} alt="" width={32} height={32} style={{ imageRendering: 'pixelated' }} draggable={false} />
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="relative max-w-[85%]">
                {/* лимит ширины — на обёртке: пузырь не должен сжиматься под содержимое,
                    иначе короткое «Лол + эмодзи» не влезает в ширину самого себя и эмодзи падает на вторую строку */}
                <div className={cn('border-2 border-[#0f1012]', m.kind === 'img' ? 'max-w-[280px] p-1' : 'max-w-full px-2.5 py-1.5', m.mine ? 'bg-[#1f3d33]' : 'bg-[#2f3033]')}>
                  {m.kind === 'text' && (
                    <div className="selectable whitespace-pre-wrap break-words text-[13px] text-slate-100">
                      <EmojiText text={m.text || ''} />
                    </div>
                  )}
                  {m.kind === 'img' && <ChatImage m={m} onOpen={() => setLightbox(m)} />}
                  {m.kind === 'voice' && <VoiceBubble m={m} />}
                  {m.kind === 'audio' && <AudioBubble m={m} />}
                  {m.kind === 'del' && <div className="text-[12px] italic text-slate-500">{t('chat.deleted')}</div>}
                </div>
                {m.kind !== 'signal' && m.kind !== 'del' && (
                  <button
                    title={t('chat.react')}
                    data-chat-react={m.id}
                    onClick={() => setPicker(picker === m.id ? 0 : m.id)}
                    className={cn(
                      'no-drag absolute top-1/2 -translate-y-1/2 opacity-0 transition focus-within:opacity-100 group-hover:opacity-100',
                      picker === m.id && 'opacity-100',
                      m.mine ? 'right-full mr-1.5' : 'left-full ml-1.5',
                    )}
                  >
                    <UserIcon name="smile" size={16} className="opacity-70 hover:opacity-100" />
                  </button>
                )}
              </div>
              <div className="mt-0.5 flex max-w-full flex-wrap items-center gap-1.5 px-0.5">
                {groupReacts(m.reacts || []).map((g) => (
                  <button
                    key={g.e}
                    data-chat-react-chip={m.id + ':' + g.e}
                    title={t('chat.react')}
                    onClick={() => void react(m, g.e)}
                    // плашка реакции intentionally не цвета пузыря сообщения — иначе сливается и выглядит «эмодзи под текстом»
                    className={cn('no-drag flex items-center gap-1 border-2 px-1 py-0.5', g.mine ? 'border-[#34f0b0]/70 bg-[#0d2521]' : 'border-[#0f1012] bg-[#191a1c]')}
                  >
                    <img src={REACT_EMOJI[g.e] || REACT_EMOJI.smile} alt="" width={16} height={16} style={{ imageRendering: 'pixelated' }} draggable={false} />
                    <span className="font-pixel text-[10px] text-slate-200">{g.n}</span>
                  </button>
                ))}
                <span className="font-pixel text-[9.5px] text-slate-500">{clock(m.ts, lang)}</span>
                {m.mine && m.kind !== 'del' && (
                  <button title={t('common.delete')} onClick={() => del(m)} className="no-drag text-slate-600 opacity-0 transition group-hover:opacity-100 hover:text-rose-400">
                    <PixelIcon name="trash" className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>

      {/* запись голосового */}
      {rec ? (
        <div className="flex items-center gap-2 border-t-2 border-[#0f1012] bg-[#3a1b1e] px-3 py-2.5" data-recording>
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-rose-500" />
          <span dir="ltr" className="font-pixel text-[12px] text-rose-200">{fmtSec(recSec)}</span>
          <span className="min-w-0 flex-1 truncate text-[11.5px] text-slate-400">{t('chat.recHint')}</span>
          <Button size="sm" variant="danger" onClick={stopRec}>
            {t('chat.call.end')}
          </Button>
        </div>
      ) : (
        /* поле ввода */
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void send();
          }}
          className="relative border-t-2 border-[#0f1012] bg-[#242528] px-2.5 py-2.5"
        >
          {/* видно, что файл уходит, — «не понятно, прикрепилось или нет» больше не бывает */}
          {(busyMedia === 'img' || busyMedia === 'audio' || busyMedia === 'voice') && (
            <div className="pb-1.5 text-[11.5px] font-semibold text-neo-accent" data-chat-uploading>
              {t(busyMedia === 'img' ? 'chat.upImg' : 'chat.upAudio')}
            </div>
          )}
          <div className="flex items-end gap-1.5">
            <button
              type="button"
              title={t('chat.img')}
              disabled={!!busyMedia}
              onClick={() => imgInput.current?.click()}
              className="no-drag flex h-10 w-9 shrink-0 items-center justify-center border-2 border-[#404246] text-slate-300 hover:border-neo-accent/60 hover:text-neo-accent disabled:opacity-40"
            >
              <PixelIcon name={busyMedia === 'img' ? 'refresh' : 'image'} className="h-4 w-4" />
            </button>
            <button
              type="button"
              title={t('chat.audio')}
              disabled={!!busyMedia}
              onClick={() => audioInput.current?.click()}
              className="no-drag flex h-10 w-9 shrink-0 items-center justify-center border-2 border-[#404246] text-slate-300 hover:border-neo-accent/60 hover:text-neo-accent disabled:opacity-40"
            >
              <PixelIcon name={busyMedia === 'audio' ? 'refresh' : 'file'} className="h-4 w-4" />
            </button>
            <button
              type="button"
              title={t('chat.mic')}
              disabled={!!busyMedia}
              onPointerDown={(e) => {
                e.currentTarget.setPointerCapture(e.pointerId);
                void startRec();
              }}
              onPointerUp={stopRec}
              onPointerCancel={stopRec}
              className="no-drag flex h-10 w-9 shrink-0 items-center justify-center border-2 border-[#404246] text-slate-300 hover:border-neo-accent/60 hover:text-neo-accent active:border-rose-500/70 active:text-rose-400 disabled:opacity-40"
              data-mic-btn
            >
              <PixelIcon name="mic" className="h-4 w-4" />
            </button>
            <input
              ref={inputRef}
              value={text}
              onChange={(e) => onType(e.target.value)}
              placeholder={t('chat.ph')}
              maxLength={2000}
              className="no-drag h-10 min-w-0 flex-1 border-2 border-[#404246] bg-[#151618] px-3 text-[13px] text-slate-100 outline-none placeholder:text-slate-500 shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus:border-neo-accent/70"
              data-chat-input
            />
            <button
              type="button"
              title={t('chat.emoji')}
              onClick={() => setEmojiOpen(!emojiOpen)}
              className={cn(
                'no-drag flex h-10 w-9 shrink-0 items-center justify-center border-2 hover:border-neo-accent/60',
                emojiOpen ? 'border-neo-accent/70 bg-neo-accent/10' : 'border-[#404246] bg-[#151618]',
              )}
              data-chat-emoji
            >
              <UserIcon name="smile" size={16} />
            </button>
            <Button type="submit" variant="primary" className="h-10 shrink-0" loading={sending} disabled={!text.trim()}>
              <PixelIcon name="arrowR" className="h-3 w-3" />
            </Button>
            {emojiOpen && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setEmojiOpen(false)} />
                <div
                  className="absolute bottom-12 right-2 z-40 grid max-h-[232px] w-[312px] grid-cols-8 gap-0.5 overflow-y-auto border-2 border-[#0f1012] bg-[#191a1c] p-1.5 shadow-[0_6px_16px_rgba(0,0,0,0.55)]"
                  data-chat-emoji-panel
                >
                  {Object.entries(REACT_EMOJI).map(([name, png]) => (
                    <button key={name} type="button" title={name} onClick={() => insertEmoji(name)} className="no-drag p-0.5 transition hover:scale-110 hover:bg-white/10">
                      <img src={png} alt="" width={32} height={32} style={{ imageRendering: 'pixelated' }} draggable={false} />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </form>
      )}

      <input ref={imgInput} type="file" accept="image/*" className="hidden" onChange={(e) => void pickImg(e.target.files?.[0])} />
      <input ref={audioInput} type="file" accept="audio/*" className="hidden" onChange={(e) => void pickAudio(e.target.files?.[0])} />

      {/* картинка на весь экран */}
      <Modal open={lightbox !== null} onClose={() => setLightbox(null)} title={t('chat.img')} wide>
        {lightbox && <ChatImage m={lightbox} onOpen={() => {}} />}
      </Modal>
    </div>
  );
}
