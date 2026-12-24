import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useNav } from '../lib/nav';
import { useI18n, type Key } from '../lib/i18n';
import { renderMd } from '../lib/markdown';
import { ask, onPending, promptCtx, systemPromptText, takePending, type ChatItem, type ChatStep } from '../lib/assistant';
import { actionTool, cardTarget, fitsWant, installCard, LOADER_TITLE, runPlan, type ActionEnv, type AiAction } from '../lib/assistant-actions';
import { crashDigest, looksLikeCrash, type CrashDigest } from '../lib/crash-digest';
import type { AiMessage, AiPhase, AiQuota, AiStatus, CatalogHit, Loader } from '../lib/types';
import { Button, IconBtn, Plate, SearchInput } from '../components/ui';
import { BlockIcon, PixelIcon, ProjIcon, Sprite, type SpriteName } from '../components/pixel';
import { IconView } from '../components/InstIcon';
import { AssistantIcon } from '../components/AssistantIcon';
import { TYPE_SPRITE } from '../components/ProjectModal';
import { openInCatalog } from './CatalogPage';
import { cn } from '../utils/cn';

/* ================= чаты: хранятся в localStorage, живут вне страницы ================= */
/* (установка из чата продолжается и обновляет карточку, даже если уйти в другой раздел) */

interface Chat {
  id: string;
  title: string;
  updated: number;
  items: ChatItem[];
  history: AiMessage[];
}
interface Db {
  chats: Chat[];
  active: string;
}

const LS_CHATS = 'neo.assistant.chats';
const LS_OLD = 'neo.assistant.chat'; // 2.1.0-beta.1: один чат
const LS_CONFIRM = 'neo.assistant.confirm';
type AiMode = 'confirm' | 'auto' | 'read';
function readMode(): AiMode {
  const v = localStorage.getItem(LS_CONFIRM);
  return v === '0' ? 'auto' : v === 'ro' ? 'read' : 'confirm';
}
const MAX_CHATS = 50;

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const newChat = (): Chat => ({ id: uid(), title: '', updated: Date.now(), items: [], history: [] });

/** после перезапуска: недоделанные ответы и установки помечаем прерванными */
function revive(items: ChatItem[]): ChatItem[] {
  return items
    .filter((i) => !i.pending)
    .map((i) => (i.actions?.some((a) => a.state === 'running') ? { ...i, actions: i.actions.map((a) => (a.state === 'running' ? { ...a, state: 'error' as const, error: '⟦ai.act.interrupted⟧' } : a)) } : i));
}

function load(): Db {
  try {
    const j = JSON.parse(localStorage.getItem(LS_CHATS) || 'null');
    if (j && Array.isArray(j.chats) && j.chats.length) {
      const chats: Chat[] = j.chats.filter((c: Chat) => c && c.id && Array.isArray(c.items)).map((c: Chat) => ({ ...c, items: revive(c.items), history: Array.isArray(c.history) ? c.history : [] }));
      if (chats.length) return { chats, active: chats.some((c) => c.id === j.active) ? j.active : chats[0].id };
    }
    const old = JSON.parse(localStorage.getItem(LS_OLD) || 'null');
    if (old && Array.isArray(old.items) && old.items.length) {
      const items = revive(old.items);
      const first = items.find((i) => i.role === 'user');
      const c: Chat = { id: uid(), title: first ? first.text.slice(0, 60) : '', updated: Date.now(), items, history: Array.isArray(old.history) ? old.history : [] };
      return { chats: [c], active: c.id };
    }
  } catch {
    /* повреждено */
  }
  const c = newChat();
  return { chats: [c], active: c.id };
}

let db: Db = load();
/** идёт ответ: в каком чате и какой элемент */
let running: { chat: string; item: string } | null = null;
let abortFlag = false;
const subs = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function persist() {
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const chats = db.chats
        .filter((c) => c.items.length)
        .slice(0, MAX_CHATS)
        .map((c) => ({
          ...c,
          items: c.items.slice(-60),
          // результаты инструментов (логи) не храним: только вопросы, ответы и карточки
          history: c.history.filter((m) => m.role !== 'tool' && !(m.role === 'assistant' && m.tool_calls)).slice(-30),
        }));
      localStorage.setItem(LS_CHATS, JSON.stringify({ chats, active: db.active }));
      localStorage.removeItem(LS_OLD);
    } catch {
      /* переполнено */
    }
  }, 300);
}
function setDb(f: (d: Db) => Db) {
  db = f(db);
  persist();
  subs.forEach((s) => s());
}
const notify = () => subs.forEach((s) => s());
function useDb() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => db
  );
}
function patchChat(id: string, f: (c: Chat) => Chat) {
  setDb((d) => ({ ...d, chats: d.chats.map((c) => (c.id === id ? f(c) : c)) }));
}
function patchItem(chat: string, item: string, p: Partial<ChatItem>) {
  patchChat(chat, (c) => ({ ...c, items: c.items.map((x) => (x.id === item ? { ...x, ...p } : x)) }));
}

const SUGGEST: { key: Key; logs?: boolean; icon: SpriteName }[] = [
  { key: 'ai.s.pack', icon: 'diamond_ore' },
  { key: 'ai.s.install', icon: 'pick' },
  { key: 'ai.s.shaders', icon: 'sand' },
  { key: 'ai.s.crash', logs: true, icon: 'cmd' },
  { key: 'ai.s.fps', icon: 'book' },
  { key: 'ai.s.rp', icon: 'steve' },
];

/* ================= страница ================= */
export function AssistantPage() {
  const app = useApp();
  const { go } = useNav();
  const { t, tr, lang } = useI18n();
  const d = useDb();
  const chat = d.chats.find((c) => c.id === d.active) || d.chats[0];
  const items = chat.items;
  const busy = running ? running.item : null;
  const [input, setInput] = useState('');
  const [attach, setAttach] = useState(false);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<AiStatus | null>(null);
  // «С подтверждением» / «Без подтверждения» / «Только чтение»
  const [mode, setModeState] = useState<AiMode>(() => readMode());
  const confirm = mode !== 'auto';
  const [quota, setQuota] = useState<AiQuota | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const appRef = useRef(app);
  appRef.current = app;

  const setMode = (v: AiMode) => {
    setModeState(v);
    localStorage.setItem(LS_CONFIRM, v === 'auto' ? '0' : v === 'read' ? 'ro' : '1');
  };

  useEffect(() => {
    api.assistant.status().then(setStatus, () => setStatus({ mode: 'neo', ready: false, server: false }));
  }, [app.settings.aiMode, app.settings.aiUrl]);

  useEffect(() => {
    if (status?.mode !== 'neo') return;
    api.assistant.quota().then((q) => q && setQuota(q), () => {});
  }, [status?.mode]);

  // лимит исчерпан — раз в 5 минут и при возврате в окно спрашиваем сервер (после сброса ввод откроется сам)
  useEffect(() => {
    if (status?.mode !== 'neo' || quota?.remaining !== 0) return;
    const check = () => api.assistant.quota().then((q) => q && setQuota(q), () => {});
    const id = window.setInterval(check, 5 * 60 * 1000);
    window.addEventListener('focus', check);
    return () => {
      window.clearInterval(id);
      window.removeEventListener('focus', check);
    };
  }, [status?.mode, quota?.remaining]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items, chat.id]);

  const labels = useMemo(
    () => ({
      home: t('nav.home'),
      installs: t('nav.installs'),
      newInstall: t('ver.newInstall'),
      catalog: t('nav.catalog'),
      skins: t('nav.skins'),
      console: t('nav.console'),
      accounts: t('nav.accounts'),
      settings: t('nav.settings'),
      setGeneral: t('set.sec.general'),
      setJava: 'Java',
      setMinecraft: 'Minecraft',
      setNetwork: t('set.sec.network'),
      setData: t('set.sec.data'),
      assistant: t('nav.assistant'),
    }),
    [t]
  );

  /** окружение для установки из чата; живёт и после ухода со страницы */
  const makeEnv = useCallback((chatId: string, itemId: string, confirmMode: boolean, readonly = false): ActionEnv => {
    let inst = appRef.current.installed;
    return {
      confirm: confirmMode,
      readonly,
      catalog: appRef.current.catalog,
      installed: () => inst,
      refresh: async () => {
        inst = await api.installed.list();
        await appRef.current.refreshInstalled();
      },
      onChange: (actions: AiAction[]) => patchItem(chatId, itemId, { actions: actions.map((a) => ({ ...a })) }),
      settings: () => appRef.current.settings,
      saveSettings: (p) => appRef.current.saveSettings(p),
    };
  }, []);

  const send = useCallback(
    async (text: string, withLogs: boolean) => {
      const q = text.trim();
      if (!q || running) return;
      // вопросы на сегодня закончились — сервер всё равно откажет, не отправляем
      if (status?.mode !== 'custom' && quota?.remaining === 0) return;
      const chatId = db.active;
      const uId = uid();
      const aId = uid();
      patchChat(chatId, (c) => ({
        ...c,
        title: c.title || q.replace(/\s+/g, ' ').slice(0, 60),
        updated: Date.now(),
        items: [...c.items, { id: uId, role: 'user', text: q, logs: withLogs || undefined, at: Date.now() }, { id: aId, role: 'assistant', text: '', pending: true, steps: [], at: Date.now() }],
      }));
      setInput('');
      setAttach(false);
      running = { chat: chatId, item: aId };
      abortFlag = false;
      notify();
      const neo = status?.mode !== 'custom';
      try {
        let user = q;
        if (withLogs) {
          const [con, ctx] = await Promise.all([api.assistant.logs({ source: 'console', lines: 250 }), api.assistant.context().catch(() => ({}))]);
          user += `\n\n[The user attached the game console of the last launch]\n${JSON.stringify({ lastGame: (ctx as { lastGame?: unknown }).lastGame, console: con.text || con.note || '' })}`;
        }
        // вопрос про краш: лаунчер сам прикладывает краткую сводку (слабая модель иначе просит «пришлите логи»)
        let dg: CrashDigest | null = null;
        if (withLogs || looksLikeCrash(q)) {
          dg = await crashDigest(q, appRef.current.installed, appRef.current.settings).catch(() => null);
          if (dg) user += `\n\n${dg.text}`;
        }
        const [info, state] = await Promise.all([api.app.info().catch(() => null), api.assistant.context().catch(() => null)]);
        // сведения о лаунчере сразу в запросе: нейросети не нужен лишний шаг (а в России каждый шаг — это долго)
        const ctx = { ...promptCtx(lang, labels, info?.version || ''), ...(state ? { state: JSON.stringify(state) } : {}), ...(mode === 'read' ? { readonly: true } : {}) };
        const history = db.chats.find((c) => c.id === chatId)?.history || [];
        const r = await ask({
          id: aId,
          system: systemPromptText(ctx),
          ctx,
          history,
          user,
          onStep: (steps: ChatStep[], phase?: AiPhase) => patchItem(chatId, aId, { steps, phase }),
          aborted: () => abortFlag,
          env: makeEnv(chatId, aId, confirm, mode === 'read'),
        });
        // нейросеть объяснила причину, но не предложила исправление — карточку добавит лаунчер
        if (dg?.fixes.length && mode !== 'read' && !r.actions.some((a) => a.kind === 'fix')) {
          const env = makeEnv(chatId, aId, confirm);
          for (const f of dg.fixes) await actionTool('fix_problem', { ...f, reason: t(`ai.fix.why.${f.why}` as Key) }, { actions: r.actions, env, find: () => undefined }).catch(() => null);
        }
        patchChat(chatId, (c) => ({ ...c, history: r.history.slice(-40), updated: Date.now() }));
        patchItem(chatId, aId, { text: r.text || (r.actions.length ? '' : t('ai.emptyAnswer')), steps: r.steps, cards: r.cards, want: r.want, actions: r.actions.length ? r.actions.map((a) => ({ ...a })) : undefined, pending: false, phase: undefined });
        // окно спрятано (фон/игра) — сообщаем системным уведомлением
        if (document.hidden) void api.app.notify('Neo Launcher', t('ntf.assistant')).catch(() => {});
        // счётчик ведёт сервер (не сбрасывается при обновлении лаунчера)
        if (neo) {
          if (r.quota) setQuota(r.quota);
          else api.assistant.quota().then((q) => q && setQuota(q), () => {});
        }
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (abortFlag || /ai\.aborted|^aborted$/.test(msg)) patchItem(chatId, aId, { pending: false, phase: undefined, error: t('ai.stopped') });
        else patchItem(chatId, aId, { pending: false, phase: undefined, error: tr(msg) });
        if (neo && /ai\.limit/.test(msg)) setQuota((cur) => ({ limit: cur?.limit || 20, remaining: 0 }));
      } finally {
        running = null;
        notify();
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    },
    [lang, labels, t, tr, confirm, mode, status?.mode, quota, makeEnv]
  );

  // вопрос из окна вылета игры — в новом чате
  useEffect(() => {
    const take = () => {
      const p = takePending();
      if (!p) return;
      if (chat.items.length) {
        const c = newChat();
        setDb((x) => ({ chats: [c, ...x.chats], active: c.id }));
      }
      void send(p.text, p.logs);
    };
    take();
    return onPending(take);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [send]);

  const stop = () => {
    if (!running) return;
    abortFlag = true;
    void api.assistant.abort(running.item);
  };

  const createChat = () => {
    const empty = db.chats.find((c) => !c.items.length);
    if (empty) setDb((x) => ({ ...x, active: empty.id }));
    else {
      const c = newChat();
      setDb((x) => ({ chats: [c, ...x.chats].slice(0, MAX_CHATS), active: c.id }));
    }
    setQuery('');
    setTimeout(() => inputRef.current?.focus(), 0);
  };
  const openChat = (id: string) => setDb((x) => ({ ...x, active: id }));
  const removeChat = (id: string) => {
    if (running?.chat === id) stop();
    setDb((x) => {
      const chats = x.chats.filter((c) => c.id !== id);
      if (!chats.length) chats.push(newChat());
      return { chats, active: x.active === id ? chats[0].id : x.active };
    });
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(input, attach);
    }
  };

  const openCard = (h: CatalogHit) => {
    openInCatalog(h);
    go('catalog');
  };

  /* карточка установки: «Установить» / «Отмена» */
  const runCard = async (chatId: string, item: ChatItem) => {
    const actions = (item.actions || []).map((a) => ({ ...a }));
    const env = makeEnv(chatId, item.id, false);
    env.onChange(actions);
    await runPlan(actions, env);
    const fixed = actions.filter((a) => a.state === 'done' && a.kind === 'fix').length;
    const done = actions.filter((a) => a.state === 'done' && a.kind !== 'fix').length;
    const failed = actions.filter((a) => a.state === 'error').length;
    if (fixed) appRef.current.notify(t('ai.fix.toast', { n: fixed }), failed ? 'info' : 'success');
    if (done) appRef.current.notify(t('ai.act.toastDone', { n: done }), failed ? 'info' : 'success');
    if (failed) appRef.current.notify(t('ai.act.toastFailed', { n: failed }), 'error');
  };
  /** кнопка «Установить» на карточке проекта: ставит сразу (нажатие — и есть подтверждение) */
  const installFromCard = async (chatId: string, item: ChatItem, h: CatalogHit) => {
    const actions = (item.actions || []).map((a) => ({ ...a }));
    const env = makeEnv(chatId, item.id, false);
    const err = await installCard(h, actions, env, item.want).catch((e) => (e instanceof Error ? e.message : String(e)));
    if (err) {
      appRef.current.notify(err.startsWith('ai.') ? t(err as Key) : tr(err), 'error');
      return;
    }
    const a = actions.find((x) => x.project?.id === h.id && x.project?.source === h.source);
    if (a?.state === 'done') appRef.current.notify(t('ai.act.toastDone', { n: 1 }), 'success');
    else if (a?.state === 'error') appRef.current.notify(t('ai.act.toastFailed', { n: 1 }), 'error');
  };
  const cardInstall = (chatId: string, item: ChatItem) => (h: CatalogHit) => void installFromCard(chatId, item, h);
  const cardWhere = (item: ChatItem) => (h: CatalogHit) => (h.type === 'modpack' ? null : cardTarget(h, makeEnv('', '', false), item.want));

  const cancelCard = (chatId: string, item: ChatItem) => patchItem(chatId, item.id, { actions: (item.actions || []).map((a) => (a.state === 'planned' ? { ...a, state: 'cancelled' as const } : a)) });

  const notReady = status && !status.ready;
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = d.chats.filter((c) => c.items.length || c.id === d.active);
    if (!q) return list;
    return list.filter((c) => c.title.toLowerCase().includes(q) || c.items.some((i) => i.text.toLowerCase().includes(q)));
  }, [d.chats, d.active, query]);

  const limit = quota?.limit || 20;
  const remaining = quota ? quota.remaining : null;
  const noQuestions = status?.mode !== 'custom' && remaining === 0;
  const resetAt = useMemo(() => {
    const now = new Date();
    return new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)));
  }, [lang, noQuestions]);
  const locked = !!notReady || noQuestions;

  return (
    <div className="fade flex h-full min-h-0">
      {/* ---------- слева: чаты ---------- */}
      <aside className="flex w-[264px] shrink-0 flex-col border-e-2 border-[#0f1012] bg-neo-panel/50">
        <div className="flex items-center gap-2.5 border-b-2 border-[#0f1012] px-3 py-3">
          <AssistantIcon size={28} className="drop-shadow-[0_0_8px_rgba(111,227,255,0.45)]" />
          <div className="min-w-0 flex-1">
            <h1 className="font-pixel text-[18px] uppercase leading-none text-white">{t('nav.assistant')}</h1>
            <p className="mt-1 truncate text-[11px] text-slate-500">{t('ai.chats')}</p>
          </div>
          <Button variant="primary" size="sm" className="!h-8 !w-8 !px-0" onClick={createChat} title={t('ai.newChat')} aria-label={t('ai.newChat')}>
            <PixelIcon name="plus" className="h-3.5 w-3.5" />
          </Button>
        </div>
        <div className="p-2.5">
          <SearchInput value={query} onChange={setQuery} placeholder={t('ai.searchChats')} />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-2">
          {shown.length === 0 && <p className="px-4 py-6 text-center text-[12px] text-slate-500">{t('ai.noChatsFound')}</p>}
          {shown.map((c) => {
            const on = c.id === d.active;
            const live = running?.chat === c.id;
            return (
              <div key={c.id} className={cn('group relative flex items-stretch border-b border-[#2a2c30]', on ? 'bg-[#2f3033]' : 'hover:bg-white/[0.03]')}>
                {on && <span className="absolute inset-y-0 start-0 w-[3px] bg-neo-accent shadow-[0_0_8px_#34f0b0]" />}
                <button onClick={() => openChat(c.id)} className="no-drag flex min-w-0 flex-1 items-center gap-2.5 py-2.5 ps-3.5 pe-1 text-start">
                  <PixelIcon name={live ? 'refresh' : 'list'} className={cn('h-3 w-3 shrink-0', live ? 'animate-spin text-cyan-300' : on ? 'text-neo-accent' : 'text-slate-500')} />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block truncate text-[12.5px]', on ? 'text-white' : 'text-slate-300 group-hover:text-white')} dir="auto">
                      {c.title || t('ai.newChat')}
                    </span>
                    <span className="block truncate text-[10.5px] text-slate-500">{c.items.length ? new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(c.updated) : t('ai.emptyChat')}</span>
                  </span>
                </button>
                {c.items.length > 0 && <IconBtn icon="trash" title={t('ai.deleteChat')} onClick={() => removeChat(c.id)} className="my-auto me-1.5 opacity-0 hover:!text-rose-300 group-hover:opacity-100" />}
              </div>
            );
          })}
        </div>
      </aside>

      {/* ---------- справа: чат ---------- */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 items-center gap-3 border-b-2 border-[#0f1012] bg-neo-panel/60 px-5 py-3">
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-[15px] font-semibold text-white" dir="auto">
              {chat.title || t('ai.newChat')}
            </h2>
            <p className="mt-0.5 truncate text-[11.5px] text-slate-400">{t('ai.subtitle')}</p>
          </div>
          {status?.mode === 'custom' && <span className="border-2 border-[#3c3e42] px-2 py-0.5 text-[11px] text-slate-400">{t('ai.customBadge')}</span>}
        </div>

        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto flex max-w-[860px] flex-col gap-4 px-5 py-5">
            {notReady && (
              <Plate
                tone="warn"
                action={
                  <Button size="sm" onClick={() => go({ page: 'settings', section: 'network' })}>
                    {t('ai.openSettings')}
                  </Button>
                }
              >
                {t(status.mode === 'custom' ? 'ai.noCustom' : 'ai.noServer')}
              </Plate>
            )}

            {items.length === 0 && (
              <div className="flex flex-col items-center pt-8 text-center">
                <AssistantIcon size={88} className="animate-[allayfloat_3s_ease-in-out_infinite] drop-shadow-[0_0_18px_rgba(111,227,255,0.35)]" />
                <h2 className="mt-5 font-pixel text-[24px] uppercase text-white">{t('ai.hello')}</h2>
                <p className="mt-2 max-w-[540px] text-[13px] leading-relaxed text-slate-400">{t('ai.helloText')}</p>
                <div className="mt-6 grid w-full max-w-[680px] grid-cols-2 gap-2.5">
                  {SUGGEST.map((s) => (
                    <button
                      key={s.key}
                      disabled={!!busy || locked}
                      onClick={() => void send(t(s.key), !!s.logs)}
                      className="panel no-drag group flex items-center gap-3 p-3 text-start text-[13px] text-slate-200 transition hover:-translate-y-px hover:border-neo-accent/60 hover:text-white hover:shadow-[0_0_12px_rgba(52,240,176,0.15)] disabled:opacity-50"
                    >
                      <span className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#0f1012] bg-[#1d1f22] group-hover:border-neo-accent/50">
                        <Sprite name={s.icon} size={22} />
                      </span>
                      <span className="min-w-0 flex-1">{t(s.key)}</span>
                      <PixelIcon name="chevronR" className="h-2.5 w-2.5 text-slate-500 group-hover:text-neo-accent" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {items.map((m) =>
              m.role === 'user' ? (
                <UserMsg key={m.id} m={m} />
              ) : (
                <AssistantMsg key={m.id} m={m} onOpen={openCard} onInstall={cardInstall(chat.id, m)} where={cardWhere(m)} onRun={() => void runCard(chat.id, m)} onCancel={() => cancelCard(chat.id, m)} onOpenInstall={(id) => go({ page: 'instance', id })} onLaunch={(id) => void app.launch(id)} gameBusy={app.game.state === 'preparing' || app.game.state === 'running'} />
              )
            )}
          </div>
        </div>

        {/* ---------- ввод, режим установки, вопросы на сегодня ---------- */}
        <div className="shrink-0 border-t-2 border-[#0f1012] bg-neo-panel/60 px-5 pb-3 pt-3">
          <div className="mx-auto max-w-[860px]">
            {noQuestions && (
              <div className="mb-2 flex items-center gap-2 border-2 border-[#0f1012] bg-rose-500/10 px-3 py-2 text-[12.5px] text-rose-200">
                <PixelIcon name="x" className="h-3 w-3 shrink-0 text-rose-300" />
                {t('ai.limitReached', { time: resetAt })}
              </div>
            )}
            <div className="flex items-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col border-2 border-[#404246] bg-[#151618] shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus-within:border-neo-accent/70">
                <textarea
                  ref={inputRef}
                  value={input}
                  rows={Math.min(6, Math.max(1, input.split('\n').length))}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={onKey}
                  placeholder={noQuestions ? t('ai.limitReached', { time: resetAt }) : t('ai.placeholder')}
                  disabled={locked}
                  className="selectable max-h-40 min-h-[40px] w-full resize-none bg-transparent px-3 py-2.5 text-[13.5px] text-slate-100 outline-none placeholder:text-slate-500"
                />
                <div className="flex items-center gap-2 border-t border-[#2a2c30] px-2 py-1.5">
                  <button
                    type="button"
                    onClick={() => setAttach((a) => !a)}
                    title={t('ai.attachHint')}
                    className={cn('no-drag flex h-6 items-center gap-1.5 border px-2 text-[11.5px] transition', attach ? 'border-neo-accent/70 bg-neo-accent/10 text-neo-accent' : 'border-[#3c3e42] text-slate-400 hover:text-white')}
                  >
                    <PixelIcon name={attach ? 'check' : 'file'} className="h-2.5 w-2.5" />
                    {t('ai.attach')}
                    {attach && app.logs.length > 0 && <span className="text-slate-500">· {app.logs.length}</span>}
                  </button>
                  <span className="ms-auto truncate text-[10.5px] text-slate-500">{t('ai.disclaimer')}</span>
                </div>
              </div>
              {busy ? (
                <Button variant="danger" className="h-auto w-[74px] self-stretch flex-col !gap-1 !px-0 text-[12px]" onClick={stop}>
                  <PixelIcon name="stop" className="h-4 w-4" />
                  {t('ai.stop')}
                </Button>
              ) : (
                <Button variant="primary" className="h-auto w-[74px] self-stretch flex-col !gap-1 !px-0 text-[12px]" disabled={!input.trim() || locked} onClick={() => void send(input, attach)}>
                  <PixelIcon name="arrowR" className="h-4 w-4" />
                  {t('ai.send')}
                </Button>
              )}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2">
              <ModeSwitch mode={mode} onChange={setMode} />
              {status?.mode === 'custom' ? <span className="ms-auto text-[11px] text-slate-500">{t('ai.quotaCustom')}</span> : <QuotaBar remaining={remaining} limit={limit} />}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}

/* ---------- «С подтверждением» / «Без подтверждения» / «Только чтение» ---------- */
function ModeSwitch({ mode, onChange }: { mode: AiMode; onChange: (v: AiMode) => void }) {
  const { t } = useI18n();
  const PRESS = 'shadow-[inset_-2px_-2px_0_rgba(0,0,0,0.25),inset_2px_2px_0_rgba(255,255,255,0.35)]';
  const opt = (value: AiMode, icon: 'shield' | 'download' | 'eye', label: Key, hint: Key, on: string) => (
    <button
      type="button"
      onClick={() => onChange(value)}
      title={t(hint)}
      aria-pressed={mode === value}
      className={cn('no-drag flex h-7 items-center gap-1.5 px-2.5 text-[11.5px] font-semibold transition', mode === value ? `${on} ${PRESS}` : 'text-slate-400 hover:bg-white/[0.06] hover:text-white')}
    >
      <PixelIcon name={icon} className="h-3 w-3" />
      {t(label)}
    </button>
  );
  return (
    <div className="flex items-center gap-2">
      <span className="text-[11px] text-slate-500">{t('ai.mode')}</span>
      <div className="flex border-2 border-[#0f1012] bg-[#151618] p-[2px]">
        {opt('confirm', 'shield', 'ai.mode.confirm', 'ai.mode.confirmHint', 'bg-neo-accent text-[#0b1f17]')}
        {opt('auto', 'download', 'ai.mode.auto', 'ai.mode.autoHint', 'bg-amber-400 text-[#2a1d02]')}
        {opt('read', 'eye', 'ai.mode.read', 'ai.mode.readHint', 'bg-cyan-300 text-[#062029]')}
      </div>
    </div>
  );
}

/* ---------- «Осталось вопросов на сегодня» — по данным сервера ---------- */
function QuotaBar({ remaining, limit }: { remaining: number | null; limit: number }) {
  const { t, lang } = useI18n();
  const cells = Math.min(limit, 20);
  const known = remaining != null;
  const left = remaining ?? 0;
  const lit = known ? Math.round((left / Math.max(1, limit)) * cells) : 0;
  const tone = left === 0 ? 'bg-rose-400' : left <= Math.ceil(limit / 4) ? 'bg-amber-400' : 'bg-neo-accent';
  const now = new Date();
  const reset = new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)));
  return (
    <div className="ms-auto flex min-w-[240px] items-center gap-2.5" title={known ? t('ai.quotaReset', { time: reset }) : t('ai.quotaUnknown')}>
      <span className="text-[11px] text-slate-400">{t('ai.quota')}</span>
      <div className="flex gap-[2px] border-2 border-[#0f1012] bg-[#151618] p-[2px]">
        {Array.from({ length: cells }, (_, i) => (
          <span key={i} className={cn('h-2.5 w-[5px]', i < lit ? tone : 'bg-[#2a2c30]')} />
        ))}
      </div>
      <span className={cn('font-pixel text-[13px] tabular-nums', !known ? 'text-slate-500' : left === 0 ? 'text-rose-300' : 'text-white')}>
        {known ? left : '—'}/{limit}
      </span>
    </div>
  );
}

function UserMsg({ m }: { m: ChatItem }) {
  const { t } = useI18n();
  return (
    <div className="flex justify-end">
      <div className="max-w-[78%] border-2 border-[#0f1012] bg-[#2b3a36] px-3.5 py-2.5 shadow-[inset_2px_2px_0_rgba(255,255,255,0.05)]">
        <div className="selectable whitespace-pre-wrap break-words text-[13.5px] text-slate-100" dir="auto">
          {m.text}
        </div>
        {m.logs && (
          <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-neo-accent/90">
            <PixelIcon name="file" className="h-2.5 w-2.5" /> {t('ai.logsAttached')}
          </div>
        )}
      </div>
    </div>
  );
}

const STEP_ICON: Record<ChatStep['kind'], 'search' | 'file' | 'info' | 'grid'> = { search: 'search', logs: 'file', state: 'info', show: 'grid' };

function StepLine({ s }: { s: ChatStep }) {
  const { t } = useI18n();
  let text = '';
  if (s.kind === 'search') text = t(s.empty ? 'ai.step.searchEmpty' : 'ai.step.search', { q: s.detail || '' }) + (s.n ? ` · ${t('ai.step.found', { n: s.n })}` : '');
  else if (s.kind === 'logs') text = t(s.empty ? 'ai.step.logsEmpty' : 'ai.step.logs', { src: t(`ai.src.${s.detail || 'console'}` as Key) });
  else if (s.kind === 'state') text = t('ai.step.state');
  else text = t('ai.step.show');
  return (
    <div className="flex items-center gap-2 text-[11.5px] text-slate-500">
      <PixelIcon name={STEP_ICON[s.kind]} className="h-2.5 w-2.5 shrink-0" />
      <span className="truncate">{text}</span>
    </div>
  );
}

/** «Шагов: 3 · Показано вариантов: 6» — сворачивается, как в JustLauncher */
function StepsBar({ steps, shown, one, pending }: { steps: ChatStep[]; shown: number; one?: CatalogHit; pending: boolean }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const expanded = open || pending;
  return (
    <div className="mb-2 border-2 border-[#0f1012] bg-[#1e1f22]">
      <button type="button" onClick={() => setOpen((v) => !v)} className="no-drag flex w-full items-center gap-2 px-2.5 py-1.5 text-start text-[11.5px] text-slate-400 transition hover:bg-white/[0.04] hover:text-slate-200">
        <PixelIcon name={expanded ? 'chevron' : 'chevronR'} className="h-2.5 w-2.5 shrink-0" />
        <span>{t('ai.stepsN', { n: steps.length })}</span>
        {one ? (
          <>
            <span className="text-slate-600">·</span>
            <span className="truncate text-neo-accent/90">{one.title}</span>
            <span className="text-slate-600">·</span>
            <span className="shrink-0">{t('ai.dataFrom', { src: one.source === 'curseforge' ? 'CurseForge' : 'Modrinth' })}</span>
          </>
        ) : shown > 0 ? (
          <>
            <span className="text-slate-600">·</span>
            <span className="text-neo-accent/90">{t('ai.shownN', { n: shown })}</span>
          </>
        ) : null}
        {pending && <Loader2 className="ms-auto h-3 w-3 animate-spin text-cyan-300" />}
      </button>
      {expanded && (
        <div className="space-y-1 border-t-2 border-[#0f1012] px-2.5 py-2">
          {steps.map((s, i) => (
            <StepLine key={i} s={s} />
          ))}
        </div>
      )}
    </div>
  );
}

function CopyBtn({ text }: { text: string }) {
  const { t } = useI18n();
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(() => {
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        });
      }}
      className={cn('no-drag ms-auto inline-flex items-center gap-1 px-1.5 py-0.5 text-[10.5px] font-semibold uppercase tracking-wide transition', done ? 'text-neo-accent' : 'text-slate-500 hover:bg-white/[0.06] hover:text-white')}
    >
      <PixelIcon name={done ? 'check' : 'copy'} className="h-2.5 w-2.5" />
      {t(done ? 'ai.copied' : 'ai.copy')}
    </button>
  );
}

const GROUP_KEY: Record<string, Key> = { mod: 'ai.group.mod', modpack: 'ai.group.modpack', resourcepack: 'ai.group.resourcepack', shader: 'ai.group.shader' };

function AssistantMsg({ m, onOpen, onInstall, where, onRun, onCancel, onOpenInstall, onLaunch, gameBusy }: { m: ChatItem; onOpen: (h: CatalogHit) => void; onInstall: (h: CatalogHit) => void; where: (h: CatalogHit) => { id: string; title: string } | null; onRun: () => void; onCancel: () => void; onOpenInstall: (id: string) => void; onLaunch: (id?: string) => void; gameBusy: boolean }) {
  const { t, lang } = useI18n();
  // ответ помощника — картинки не грузятся (только ссылкой): иначе подсунутый ему текст мог бы вывести данные через адрес картинки
  const html = useMemo(() => (m.text ? renderMd(m.text, true, 'none') : ''), [m.text]);
  const onLinkClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) void api.shell.openExternal(href);
  };
  // карточки: подходящие запрошенной версии — первыми, по группам (моды, сборки…)
  const groups = useMemo(() => {
    const list = [...(m.cards || [])].sort((a, b) => Number(fitsWant(b, m.want) !== false) - Number(fitsWant(a, m.want) !== false));
    const out: { type: string; items: CatalogHit[] }[] = [];
    for (const h of list) {
      const g = out.find((x) => x.type === h.type);
      if (g) g.items.push(h);
      else out.push({ type: h.type, items: [h] });
    }
    return out;
  }, [m.cards, m.want]);
  const time = m.at ? new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(m.at) : '';
  return (
    <div className="flex gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#0f1012] bg-[#1d2b33]">
        <AssistantIcon size={26} />
      </div>
      <div className="min-w-0 flex-1">
        <div className="mb-1.5 flex h-5 items-center gap-1.5 text-[11.5px]">
          <span className="font-pixel text-[13px] text-cyan-200">{t('ai.agent')}</span>
          {time && <span className="text-slate-500">· {time}</span>}
          {!m.pending && m.text && <CopyBtn text={m.text} />}
        </div>
        {m.steps && m.steps.length > 0 && <StepsBar steps={m.steps} shown={m.cards?.length || 0} one={m.cards?.length === 1 ? m.cards[0] : undefined} pending={!!m.pending} />}
        {m.pending && (
          <div className="flex items-center gap-2 py-1 text-[13px] text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> {t(m.phase === 'search' ? 'ai.phase.search' : m.steps?.length ? 'ai.phase.review' : 'ai.thinking')}
          </div>
        )}
        {html && <div className="md selectable text-[13.5px]" dir="auto" onClick={onLinkClick} dangerouslySetInnerHTML={{ __html: html }} />}
        {m.error && <Plate tone="error">{m.error}</Plate>}
        {m.actions && m.actions.length > 0 && <ActionsCard actions={m.actions} answering={!!m.pending} onRun={onRun} onCancel={onCancel} onOpenInstall={onOpenInstall} onLaunch={onLaunch} gameBusy={gameBusy} />}
        {groups.map((g) => (
          <div key={g.type} className="mt-3 border-2 border-[#0f1012] bg-[#202124]">
            <div className="flex items-center gap-1.5 border-b-2 border-[#0f1012] bg-[#1a1b1e] px-2.5 py-1.5">
              <Sprite name={TYPE_SPRITE[g.type as keyof typeof TYPE_SPRITE] || 'pick'} size={12} />
              <span className="font-pixel text-[11px] uppercase tracking-wider text-slate-300">{t(GROUP_KEY[g.type] || 'ai.group.mod')}</span>
              <span className="text-[10.5px] text-slate-600">{g.items.length}</span>
            </div>
            <div className="divide-y-2 divide-[#17181a]">
              {g.items.map((h) => (
                <ProjectRow key={`${h.source}:${h.id}`} h={h} want={m.want} busy={!!m.pending} act={(m.actions || []).find((a) => a.project?.id === h.id && a.project?.source === h.source && a.state !== 'cancelled')} where={where} onOpen={() => onOpen(h)} onInstall={() => onInstall(h)} />
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------- карточка установки ---------- */
const KIND_KEY: Record<string, Key> = { mod: 'ai.act.mod', shader: 'ai.act.shader', resourcepack: 'ai.act.resourcepack' };

function ActionsCard({ actions, answering, onRun, onCancel, onOpenInstall, onLaunch, gameBusy }: { actions: AiAction[]; answering: boolean; onRun: () => void; onCancel: () => void; onOpenInstall: (id: string) => void; onLaunch: (id?: string) => void; gameBusy: boolean }) {
  const { t, tr } = useI18n();
  const fixes = actions.filter((a) => a.kind === 'fix');
  const allFix = fixes.length === actions.length;
  const fixedDone = fixes.length > 0 && fixes.every((a) => a.state === 'done' || a.state === 'cancelled') && fixes.some((a) => a.state === 'done');
  const relaunch = fixes.find((a) => a.fix?.installation)?.fix?.installation;
  const plannedN = actions.filter((a) => a.state === 'planned').length;
  const runningN = actions.filter((a) => a.state === 'running').length;
  const failed = actions.filter((a) => a.state === 'error').length;
  const done = actions.filter((a) => a.state === 'done').length;
  const created = actions.filter((a) => (a.kind === 'create' || a.kind === 'pack') && a.state === 'done' && a.result);
  const total = actions.filter((a) => a.state !== 'cancelled').length;
  const titleOf = (id?: string) => (id && id.startsWith('new:') ? actions.find((a) => a.id === id)?.title || id : id || '');
  // своя сборка: в заголовке — её название, длинный список модов свёрнут
  const bundle = actions.find((a) => a.kind === 'create' && a.bundle);
  const bundleMods = bundle ? actions.filter((a) => a.bundle === bundle.bundle && a.kind === 'content' && a.state !== 'cancelled').length : 0;
  const [all, setAll] = useState(false);
  const FOLD = 8;
  // своя сборка: весь список модов показываем сразу и держим во время установки;
  // когда всё готово — сворачиваем автоматически, остаются сборка и кнопка.
  // Ошибка установки держит список раскрытым: видно, какой мод не встал
  const long = !!bundle && actions.length > FOLD + 1;
  const busy = plannedN + runningN > 0;
  const expanded = !long || busy || failed > 0 || all;
  const rows = expanded ? actions : actions.filter((a) => a.kind === 'create' || a.kind === 'pack');
  return (
    <div className={cn('panel mt-3 overflow-hidden', plannedN ? 'border-neo-accent/50 shadow-[0_0_14px_rgba(52,240,176,0.12)]' : '')}>
      <div className="flex items-center gap-2 border-b-2 border-[#0f1012] bg-black/20 px-3 py-2">
        <PixelIcon name={allFix ? 'wrench' : 'download'} className="h-3 w-3 text-neo-accent" />
        <span className="truncate font-pixel text-[13px] uppercase text-white">{bundle ? t('ai.act.bundle', { name: bundle.bundle || '' }) : t(allFix ? 'ai.fix.title' : 'ai.act.title')}</span>
        {bundle && <span className="shrink-0 text-[11px] text-neo-accent">{t('ai.act.modsN', { n: bundleMods })}</span>}
        <span className="ms-auto text-[11px] text-slate-400">{runningN ? t('ai.act.progress', { done, total }) : plannedN ? t(fixes.length ? 'ai.fix.hint' : 'ai.act.hintConfirm') : done && !failed ? t(allFix ? 'ai.fix.allDone' : 'ai.act.allDone') : ''}</span>
      </div>
      <div className="divide-y divide-[#2a2c30]">
        {rows.map((a) =>
          a.kind === 'fix' && a.fix ? (
            <FixRow key={a.id} a={a} />
          ) : (
          <div key={a.id} className={cn('flex items-center gap-3 px-3 py-2', a.state === 'cancelled' && 'opacity-45')}>
            {a.kind === 'create' && a.req ? (a.custom ? <span className="flex h-8 w-8 shrink-0 items-center justify-center border-2 border-[#0f1012] bg-black/30"><IconView icon={a.custom.icon} loader={a.req.kind as Loader} size={24} /></span> : <BlockIcon loader={a.req.kind as Loader} size={28} />) : <ProjIcon src={a.project?.icon || ''} className="h-8 w-8 shrink-0" />}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                {a.project && <Sprite name={TYPE_SPRITE[a.project.type] || 'pick'} size={13} />}
                <span className="truncate text-[13px] font-semibold text-white">{a.kind === 'create' && a.req ? (a.custom ? `${a.title} · ${LOADER_TITLE[a.req.kind]} ${a.req.mc}` : a.bundle ? `${a.bundle} · ${LOADER_TITLE[a.req.kind]} ${a.req.mc}` : `${LOADER_TITLE[a.req.kind]} ${a.req.mc}`) : a.title}</span>
              </div>
              <p className="truncate text-[11px] text-slate-400">
                {a.kind === 'create' ? t('ai.act.create') : a.kind === 'pack' ? t('ai.act.pack') : t(KIND_KEY[a.project?.type || 'mod'] || 'ai.act.mod', { target: a.targetTitle || titleOf(a.target) })}
                {a.kind === 'create' && a.req?.loader ? ` · ${a.req.loader}` : ''}
                {a.kind === 'create' && a.req?.version ? ` · ${a.req.version}` : ''}
              </p>
              {a.state === 'error' && a.error && <p className="mt-0.5 line-clamp-2 text-[11px] text-rose-300">{tr(a.error)}</p>}
              {a.blocked ? <p className="mt-0.5 text-[11px] text-amber-300">{t('ai.act.blocked', { n: a.blocked })}</p> : null}
            </div>
            <ActState a={a} />
          </div>
          )
        )}
        {long && (
          <button type="button" onClick={() => setAll((v) => !v)} className="no-drag flex w-full items-center justify-center gap-1.5 px-3 py-1.5 text-[11.5px] text-slate-400 transition hover:bg-white/[0.04] hover:text-white">
            <PixelIcon name={all ? 'chevron' : 'chevronR'} className="h-2.5 w-2.5" />
            {all ? t('ai.act.showLess') : t('ai.act.showAll', { n: actions.length })}
          </button>
        )}
      </div>
      {!answering && (plannedN > 0 || (failed > 0 && !runningN) || created.length > 0 || fixedDone) && (
        <div className={cn('flex flex-wrap items-center gap-2 border-t-2 border-[#0f1012] bg-black/10 px-3 py-2', bundle && 'justify-end')}>
          {plannedN > 0 && (
            <>
              <Button variant="primary" size="sm" onClick={onRun} disabled={runningN > 0}>
                <PixelIcon name={fixes.length ? 'check' : 'download'} className="h-3 w-3" /> {t(fixes.length ? 'ai.fix.apply' : 'ai.act.install')}
              </Button>
              <Button variant="ghost" size="sm" onClick={onCancel} disabled={runningN > 0}>
                {t('ai.act.cancel')}
              </Button>
            </>
          )}
          {!plannedN && failed > 0 && !runningN && (
            <Button size="sm" onClick={onRun}>
              <PixelIcon name="refresh" className="h-3 w-3" /> {t('ai.act.retry')}
            </Button>
          )}
          {!runningN &&
            created.map((a) => (
              <Button key={a.id} size="sm" onClick={() => onOpenInstall(a.result!)}>
                <PixelIcon name="box" className="h-3 w-3" /> {t('ai.act.open')}: {a.kind === 'pack' ? a.title : a.bundle || `${LOADER_TITLE[a.req?.kind || 'vanilla']} ${a.req?.mc || ''}`}
              </Button>
            ))}
          {!runningN && !plannedN && fixedDone && (
            <Button size="sm" variant="primary" onClick={() => onLaunch(relaunch)} disabled={gameBusy}>
              <PixelIcon name="play" className="h-3 w-3" /> {t('ai.fix.relaunch')}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/* строка исправления: что меняется («было → стало») и почему */
const FIX_ICON = { disable_mod: 'x', ram: 'server', java: 'cup', jvm: 'terminal' } as const;
function FixRow({ a }: { a: AiAction }) {
  const { t, tr } = useI18n();
  const f = a.fix!;
  const gb = (mb?: number) => (mb ? `${+(mb / 1024).toFixed(1)} ${t('ai.fix.gb')}` : '—');
  const title =
    f.type === 'disable_mod' ? t('ai.fix.disable', { mod: a.title }) : f.type === 'ram' ? t('ai.fix.ram', { from: gb(f.fromRam), to: gb(f.ramMb) }) : f.type === 'java' ? t('ai.fix.java') : t('ai.fix.jvm');
  const sub = f.type === 'disable_mod' ? t('ai.fix.inInstall', { target: a.targetTitle || f.installation || '' }) : f.type === 'jvm' && f.jvmArgs ? f.jvmArgs : f.type === 'java' ? t('ai.fix.javaHint') : t('ai.fix.settingsHint');
  return (
    <div className={cn('flex items-center gap-3 px-3 py-2', a.state === 'cancelled' && 'opacity-45')}>
      <span className={cn('flex h-8 w-8 shrink-0 items-center justify-center border-2', f.type === 'disable_mod' ? 'border-rose-400/50 bg-rose-500/15 text-rose-300' : 'border-cyan-400/50 bg-cyan-500/10 text-cyan-300')}>
        <PixelIcon name={FIX_ICON[f.type]} className="h-4 w-4" />
      </span>
      <div className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-semibold text-white">{title}</span>
        <p className={cn('truncate text-[11px] text-slate-400', f.type === 'jvm' && 'font-mono')} dir={f.type === 'jvm' ? 'ltr' : undefined}>
          {sub}
        </p>
        {f.reason && <p className="mt-0.5 line-clamp-2 text-[11px] text-amber-200/90">{f.reason}</p>}
        {a.state === 'error' && a.error && <p className="mt-0.5 line-clamp-2 text-[11px] text-rose-300">{tr(a.error)}</p>}
      </div>
      <ActState a={a} />
    </div>
  );
}

function ActState({ a }: { a: AiAction }) {
  const { t } = useI18n();
  if (a.state === 'running')
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-cyan-300">
        <Loader2 className="h-3.5 w-3.5 animate-spin" /> {t('ai.act.running')}
      </span>
    );
  if (a.state === 'done')
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-neo-accent">
        <PixelIcon name="check" className="h-3 w-3" /> {t(a.kind === 'fix' ? 'ai.fix.applied' : 'ai.act.done')}
      </span>
    );
  if (a.state === 'error')
    return (
      <span className="flex shrink-0 items-center gap-1.5 text-[11px] text-rose-300">
        <PixelIcon name="x" className="h-3 w-3" /> {t('ai.act.failed')}
      </span>
    );
  if (a.state === 'cancelled') return <span className="shrink-0 text-[11px] text-slate-500">{t('ai.act.cancelled')}</span>;
  return <span className="shrink-0 border border-[#3c3e42] px-1.5 py-0.5 text-[10.5px] text-slate-400">{t('ai.act.planned')}</span>;
}


/* ---------- строка проекта: как в JustLauncher — иконка, описание, версия, загрузки, маленькая кнопка установки ---------- */
function newestRelease(list: string[]): string {
  const rel = list.filter((v) => /^\d+\.\d+(\.\d+)?$/.test(v));
  if (!rel.length) return '';
  const key = (v: string) => v.split('.').map((x) => x.padStart(3, '0')).join('.');
  return rel.reduce((a, b) => (key(b) > key(a) ? b : a));
}

function ProjectRow({ h, want, act, busy, where, onOpen, onInstall }: { h: CatalogHit; want?: { mc?: string; loader?: string }; act?: AiAction; busy: boolean; where: (h: CatalogHit) => { id: string; title: string } | null; onOpen: () => void; onInstall: () => void }) {
  const { t, lang } = useI18n();
  const fmt = (n: number) => Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 2 }).format(n);
  const fits = fitsWant(h, want);
  const ver = fits && want?.mc ? want.mc : newestRelease(h.gameVersions || []);
  const loaders = (h.loaders || []).filter((l) => ['fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine'].includes(l)).map((l) => LOADER_TITLE[l] || (l === 'iris' ? 'Iris' : l));
  const state = act?.state;
  const target = state ? null : where(h);
  const title = h.type === 'modpack' ? t('ai.card.installPack') : target ? t('ai.card.installTo', { v: target.title }) : t('ai.card.noTarget');
  return (
    <div className={cn('group flex items-center gap-3 px-2.5 py-2 transition hover:bg-white/[0.03]', fits === false && 'opacity-70')}>
      <button type="button" onClick={onOpen} title={t('ai.openCardHint')} className="no-drag shrink-0">
        <ProjIcon src={h.icon} className="h-12 w-12" />
      </button>
      <button type="button" onClick={onOpen} title={t('ai.openCardHint')} className="no-drag min-w-0 flex-1 text-start">
        <div className="flex items-baseline gap-1.5">
          <span className="truncate text-[13.5px] font-semibold text-white group-hover:text-neo-accent">{h.title}</span>
          {h.author && <span className="truncate text-[11px] text-slate-500">{h.author}</span>}
        </div>
        <p className={cn('mt-0.5 line-clamp-2 text-[11.5px]', h.note ? 'text-slate-300' : 'text-slate-400')} dir="auto" title={h.note ? h.description : undefined}>
          {h.note || h.description}
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10.5px]">
          {fits === false && want?.mc ? (
            <span className="inline-flex items-center gap-1 font-semibold text-rose-300">
              <PixelIcon name="x" className="h-2 w-2" /> {t('ai.card.noFit', { v: want.mc })}
            </span>
          ) : ver ? (
            <span className="inline-flex items-center gap-1 font-semibold text-neo-accent" title={fits ? t('ai.card.fits', { v: ver }) : undefined}>
              <PixelIcon name="check" className="h-2 w-2" /> {ver}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1 text-slate-400">
            <PixelIcon name="download" className="h-2.5 w-2.5" /> {fmt(h.downloads)}
          </span>
          {loaders.length > 0 && <span className="truncate text-slate-500">{loaders.join(' · ')}</span>}
          <span className="text-slate-600">{h.source === 'curseforge' ? 'CurseForge' : 'Modrinth'}</span>
        </div>
      </button>
      {state === 'done' ? (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#0f1012] bg-[#1d3a2f] text-neo-accent" title={t('ai.card.installed')}>
          <PixelIcon name="check" className="h-3.5 w-3.5" />
        </span>
      ) : state === 'running' || state === 'planned' ? (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#0f1012] bg-[#1d2b33] text-cyan-300" title={t(state === 'running' ? 'ai.card.installing' : 'ai.act.planned')}>
          {state === 'running' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PixelIcon name="download" className="h-3.5 w-3.5 opacity-60" />}
        </span>
      ) : (
        <button
          type="button"
          onClick={onInstall}
          disabled={busy || (h.type !== 'modpack' && !target)}
          title={state === 'error' && act?.error ? act.error : title}
          aria-label={t('ai.card.install')}
          className={cn(
            'no-drag flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#0f1012] text-white transition',
            'shadow-[inset_-2px_-2px_0_rgba(0,0,0,0.3),inset_2px_2px_0_rgba(255,255,255,0.3)] active:shadow-[inset_2px_2px_0_rgba(0,0,0,0.3)]',
            state === 'error' ? 'bg-rose-500 hover:bg-rose-400' : 'bg-[#3b82f6] hover:bg-[#60a5fa]',
            'disabled:cursor-not-allowed disabled:bg-[#2f3033] disabled:text-slate-500 disabled:shadow-none'
          )}
        >
          <PixelIcon name={state === 'error' ? 'refresh' : 'download'} className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
}
