import { useEffect, useRef, useState } from 'react';
import { useApp } from '../lib/store';
import { Button, Checkbox, PageTitle } from '../components/ui';
import { PixelIcon } from '../components/pixel';
import { tk, useI18n } from '../lib/i18n';

function tone(line: string) {
  if (/\[(ERROR|FATAL)\]|\/ERROR\]|Exception|Caused by/.test(line)) return 'text-rose-300';
  if (/\[WARN\]|\/WARN\]/.test(line)) return 'text-amber-300';
  if (line.startsWith('[Neo]')) return 'text-emerald-300';
  if (/^\s+at /.test(line)) return 'text-slate-500';
  return 'text-slate-300';
}

export function ConsolePage() {
  const { logs, clearLogs, game, notify } = useApp();
  const { t, tr } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [follow, setFollow] = useState(true);

  useEffect(() => {
    if (follow && ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [logs, follow]);

  return (
    <div className="fade flex h-full flex-col p-5">
      <PageTitle
        sub={
          <>
            {t('con.subtitle')} ·{' '}
            <span className={game.state === 'running' ? 'text-emerald-300' : game.state === 'crashed' ? 'text-rose-300' : 'text-slate-300'}>
              {t(({ idle: 'con.idle', preparing: 'con.preparing', running: 'con.running', crashed: 'con.crashed' } as const)[game.state])}
            </span>
          </>
        }
        right={
          <div className="flex items-center gap-2">
            <Checkbox className="me-2" checked={follow} onChange={setFollow} label={t('con.autoscroll')} />
            <Button
              size="sm"
              onClick={() => {
                navigator.clipboard?.writeText(logs.map((l) => tr(l)).join('\n'));
                notify(tk('con.copied'), 'success');
              }}
            >
              <PixelIcon name="copy" className="h-3 w-3" /> {t('common.copy')}
            </Button>
            <Button size="sm" variant="danger" onClick={clearLogs}>
              <PixelIcon name="trash" className="h-3 w-3" /> {t('common.clear')}
            </Button>
          </div>
        }
      >
        {t('nav.console')}
      </PageTitle>
      <div className="panel flex min-h-0 flex-1 flex-col">
        <div dir="ltr" className="strip flex h-8 shrink-0 items-center gap-2 px-3 text-[12px] text-slate-400">
          <span className="h-2 w-2 bg-rose-400" />
          <span className="h-2 w-2 bg-amber-300" />
          <span className="h-2 w-2 bg-neo-accent" />
          <span className="ms-auto">{logs.length}</span>
        </div>
        <div ref={ref} dir="ltr" className="selectable min-h-0 flex-1 overflow-auto bg-[#121315] p-4 font-mono text-[11.5px] leading-[1.55]">
          {logs.length === 0 ? (
            <div className="text-slate-600">{t('con.empty')}</div>
          ) : (
            logs.map((l, i) => (
              <div key={i} className={`whitespace-pre-wrap break-all ${tone(l)}`}>
                {tr(l)}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
