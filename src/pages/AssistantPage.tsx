import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { Loader2 } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/store';
import { useNav } from '../lib/nav';
import { useI18n, type Key } from '../lib/i18n';
import { renderMd } from '../lib/markdown';
import { ask, onPending, promptCtx, systemPromptText, takePending, type ChatItem, type ChatStep } from '../lib/assistant';
import type { AiMessage, AiStatus, CatalogHit } from '../lib/types';
import { Button, Plate } from '../components/ui';
import { PixelIcon, ProjIcon, Sprite } from '../components/pixel';
import { TYPE_SPRITE } from '../components/ProjectModal';
import { openInCatalog } from './CatalogPage';
import { cn } from '../utils/cn';

/* диалог переживает уход на другие страницы и перезапуск лаунчера (без логов и результатов инструментов) */
const LS_KEY = 'neo.assistant.chat';
interface Saved {
  items: ChatItem[];
  history: AiMessage[];
}
function load(): Saved {
  try {
    const j = JSON.parse(localStorage.getItem(LS_KEY) || '{}');
    if (Array.isArray(j.items) && Array.isArray(j.history)) return { items: j.items.filter((i: ChatItem) => !i.pending), history: j.history };
  } catch {
    /* повреждено */
  }
  return { items: [], history: [] };
}
function save(s: Saved) {
  try {
    // результаты инструментов (логи) не храним: только вопросы, ответы и карточки
    const history = s.history.filter((m) => m.role !== 'tool' && !(m.role === 'assistant' && m.tool_calls)).slice(-30);
    localStorage.setItem(LS_KEY, JSON.stringify({ items: s.items.slice(-60), history }));
  } catch {
    /* переполнено */
  }
}
const state: Saved = load();

const SUGGEST: { key: Key; logs?: boolean; icon: 'pick' | 'diamond_ore' | 'sand' | 'cmd' }[] = [
  { key: 'ai.s.crash', logs: true, icon: 'cmd' },
  { key: 'ai.s.pack', icon: 'diamond_ore' },
  { key: 'ai.s.shaders', icon: 'sand' },
  { key: 'ai.s.fps', icon: 'pick' },
];

const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

export function AssistantPage() {
  const app = useApp();
  const { go } = useNav();
  const { t, tr, lang } = useI18n();
  const [items, setItems] = useState<ChatItem[]>(state.items);
  const [input, setInput] = useState('');
  const [attach, setAttach] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const history = useRef<AiMessage[]>(state.history);
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const aborted = useRef(false);

  useEffect(() => {
    api.assistant.status().then(setStatus, () => setStatus({ mode: 'neo', ready: false, server: false }));
  }, [app.settings.aiMode, app.settings.aiUrl]);

  useEffect(() => {
    state.items = items;
    state.history = history.current;
    save(state);
  }, [items]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [items]);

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

  const patchItem = (id: string, p: Partial<ChatItem>) => setItems((cur) => cur.map((x) => (x.id === id ? { ...x, ...p } : x)));

  const send = useCallback(
    async (text: string, withLogs: boolean) => {
      const q = text.trim();
      if (!q || busy) return;
      const uId = uid();
      const aId = uid();
      setItems((cur) => [...cur, { id: uId, role: 'user', text: q, logs: withLogs || undefined }, { id: aId, role: 'assistant', text: '', pending: true, steps: [] }]);
      setInput('');
      setAttach(false);
      setBusy(aId);
      aborted.current = false;
      try {
        let user = q;
        if (withLogs) {
          const [con, ctx] = await Promise.all([api.assistant.logs({ source: 'console', lines: 250 }), api.assistant.context().catch(() => ({}))]);
          user += `\n\n[The user attached the game console of the last launch]\n${JSON.stringify({ lastGame: (ctx as { lastGame?: unknown }).lastGame, console: con.text || con.note || '' })}`;
        }
        const info = await api.app.info().catch(() => null);
        const ctx = promptCtx(lang, labels, info?.version || '');
        const r = await ask({
          id: aId,
          system: systemPromptText(ctx),
          ctx,
          history: history.current,
          user,
          onStep: (steps: ChatStep[]) => patchItem(aId, { steps }),
          aborted: () => aborted.current,
        });
        history.current = r.history.slice(-40);
        patchItem(aId, { text: r.text || t('ai.emptyAnswer'), steps: r.steps, cards: r.cards, pending: false });
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        if (aborted.current || /ai\.aborted|^aborted$/.test(msg)) patchItem(aId, { pending: false, error: t('ai.stopped') });
        else patchItem(aId, { pending: false, error: tr(msg) });
      } finally {
        setBusy(null);
        setTimeout(() => inputRef.current?.focus(), 0);
      }
    },
    [busy, lang, labels, t, tr]
  );

  // вопрос из окна вылета игры
  useEffect(() => {
    const take = () => {
      const p = takePending();
      if (p) void send(p.text, p.logs);
    };
    take();
    return onPending(take);
  }, [send]);

  const stop = () => {
    if (!busy) return;
    aborted.current = true;
    void api.assistant.abort(busy);
  };

  const clear = () => {
    if (busy) stop();
    history.current = [];
    setItems([]);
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

  const notReady = status && !status.ready;

  return (
    <div className="fade flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-3 border-b-2 border-[#0f1012] bg-neo-panel/60 px-5 py-3">
        <Sprite name="allay" size={32} className="drop-shadow-[0_0_8px_rgba(111,227,255,0.45)]" />
        <div className="min-w-0 flex-1">
          <h1 className="font-pixel text-[22px] uppercase leading-none text-white">{t('nav.assistant')}</h1>
          <p className="mt-1 truncate text-[12px] text-slate-400">{t('ai.subtitle')}</p>
        </div>
        {status?.mode === 'custom' && <span className="border-2 border-[#3c3e42] px-2 py-0.5 text-[11px] text-slate-400">{t('ai.customBadge')}</span>}
        <Button size="sm" onClick={clear} disabled={!items.length}>
          <PixelIcon name="plus" className="h-3 w-3" /> {t('ai.newChat')}
        </Button>
      </div>

      <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-[880px] flex-col gap-4 px-5 py-5">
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
            <div className="flex flex-col items-center pt-10 text-center">
              <Sprite name="allay" size={96} className="animate-[allayfloat_3s_ease-in-out_infinite] drop-shadow-[0_0_18px_rgba(111,227,255,0.35)]" />
              <h2 className="mt-5 font-pixel text-[24px] uppercase text-white">{t('ai.hello')}</h2>
              <p className="mt-2 max-w-[520px] text-[13px] leading-relaxed text-slate-400">{t('ai.helloText')}</p>
              <div className="mt-6 grid w-full max-w-[640px] grid-cols-2 gap-2.5">
                {SUGGEST.map((s) => (
                  <button key={s.key} disabled={!!busy || !!notReady} onClick={() => void send(t(s.key), !!s.logs)} className="panel no-drag flex items-center gap-3 p-3 text-start text-[13px] text-slate-200 transition hover:border-neo-accent/60 hover:text-white disabled:opacity-50">
                    <Sprite name={s.icon} size={24} />
                    <span className="min-w-0 flex-1">{t(s.key)}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {items.map((m) => (m.role === 'user' ? <UserMsg key={m.id} m={m} /> : <AssistantMsg key={m.id} m={m} onOpen={openCard} />))}
        </div>
      </div>

      <div className="shrink-0 border-t-2 border-[#0f1012] bg-neo-panel/60 px-5 py-3">
        <div className="mx-auto max-w-[880px]">
          <div className="flex items-end gap-2">
            <div className="flex min-w-0 flex-1 flex-col border-2 border-[#404246] bg-[#151618] shadow-[inset_2px_2px_0_rgba(0,0,0,0.35)] focus-within:border-neo-accent/70">
              <textarea
                ref={inputRef}
                value={input}
                rows={Math.min(6, Math.max(1, input.split('\n').length))}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={onKey}
                placeholder={t('ai.placeholder')}
                disabled={!!notReady}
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
              <Button variant="primary" className="h-auto w-[74px] self-stretch flex-col !gap-1 !px-0 text-[12px]" disabled={!input.trim() || !!notReady} onClick={() => void send(input, attach)}>
                <PixelIcon name="arrowR" className="h-4 w-4" />
                {t('ai.send')}
              </Button>
            )}
          </div>
        </div>
      </div>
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
  if (s.kind === 'search') text = t(s.empty ? 'ai.step.searchEmpty' : 'ai.step.search', { q: s.detail || '' });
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

function AssistantMsg({ m, onOpen }: { m: ChatItem; onOpen: (h: CatalogHit) => void }) {
  const { t } = useI18n();
  const html = useMemo(() => (m.text ? renderMd(m.text, true) : ''), [m.text]);
  const onLinkClick = (e: MouseEvent<HTMLDivElement>) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    e.preventDefault();
    const href = a.getAttribute('href') || '';
    if (/^https?:\/\//i.test(href)) void api.shell.openExternal(href);
  };
  return (
    <div className="flex gap-3">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center border-2 border-[#0f1012] bg-[#1d2b33]">
        <Sprite name="allay" size={24} />
      </div>
      <div className="min-w-0 flex-1">
        {m.steps && m.steps.length > 0 && (
          <div className="mb-2 space-y-1 border-s-2 border-[#3c3e42] ps-2.5">
            {m.steps.map((s, i) => (
              <StepLine key={i} s={s} />
            ))}
          </div>
        )}
        {m.pending && (
          <div className="flex items-center gap-2 py-1 text-[13px] text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-cyan-300" /> {t('ai.thinking')}
          </div>
        )}
        {html && <div className="md selectable text-[13.5px]" dir="auto" onClick={onLinkClick} dangerouslySetInnerHTML={{ __html: html }} />}
        {m.error && <Plate tone="error">{m.error}</Plate>}
        {m.cards && m.cards.length > 0 && (
          <div className="mt-3 grid grid-cols-1 gap-2 xl:grid-cols-2">
            {m.cards.map((h) => (
              <ProjectCard key={`${h.source}:${h.id}`} h={h} onOpen={() => onOpen(h)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function ProjectCard({ h, onOpen }: { h: CatalogHit; onOpen: () => void }) {
  const { t, lang } = useI18n();
  const fmt = (n: number) => Intl.NumberFormat(lang, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
  const loaders = (h.loaders || []).filter((l) => ['fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine'].includes(l));
  return (
    <div className="panel flex items-center gap-3 p-2.5">
      <ProjIcon src={h.icon} className="h-12 w-12 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <Sprite name={TYPE_SPRITE[h.type] || 'pick'} size={14} />
          <span className="truncate text-[13.5px] font-semibold text-white">{h.title}</span>
        </div>
        <p className="mt-0.5 line-clamp-1 text-[11.5px] text-slate-400" dir="auto">
          {h.description}
        </p>
        <div className="mt-1 flex items-center gap-2 text-[10.5px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <PixelIcon name="download" className="h-2.5 w-2.5" /> {fmt(h.downloads)}
          </span>
          <span>{h.source === 'curseforge' ? 'CurseForge' : 'Modrinth'}</span>
          {loaders.length > 0 && <span className="truncate">{loaders.join(' · ')}</span>}
        </div>
      </div>
      <Button size="sm" variant="primary" onClick={onOpen} title={t('ai.openCardHint')}>
        {t('ai.openCard')}
      </Button>
    </div>
  );
}
