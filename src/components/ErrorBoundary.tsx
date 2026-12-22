import { Component, type ErrorInfo, type ReactNode } from 'react';
import { api } from '../lib/api';
import { t } from '../lib/i18n';

/** запись ошибки интерфейса в журнал (<папка данных>/logs/ui-errors.log) */
export function reportUiError(where: string, e: unknown, extra = '') {
  const err = e instanceof Error ? e : new Error(String(e));
  api.app.uiError({ where, message: err.message, stack: `${err.stack || ''}${extra}`.slice(0, 6000) }).catch(() => {});
}

type Props = { where: string; children: ReactNode; full?: boolean };
type State = { error: Error | null; copied: boolean };

/**
 * Если вкладка упала — показываем ошибку и кнопки вместо пустого окна.
 * Остальной лаунчер (меню, другие вкладки) продолжает работать.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, copied: false };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    reportUiError(this.props.where, error, `\n--- component stack ---${info.componentStack || ''}`);
  }

  render() {
    const { error, copied } = this.state;
    if (!error) return this.props.children;
    const text = `${this.props.where}: ${error.message}\n${(error.stack || '').split('\n').slice(1, 8).join('\n')}`;
    return (
      <div className={this.props.full ? 'flex h-screen w-screen items-center justify-center bg-[#1a1c1e] p-8' : 'flex h-full items-center justify-center p-8'}>
        <div className="w-full max-w-[560px] border-2 border-[#0f1012] bg-[#242528] shadow-[6px_6px_0_rgba(0,0,0,0.45)]">
          <div className="h-2 bg-[repeating-linear-gradient(135deg,#f43f5e_0_8px,#0f1012_8px_16px)]" />
          <div className="space-y-3 p-5">
            <h2 className="font-pixel text-[16px] uppercase tracking-wider text-rose-300">{t('crashUi.title')}</h2>
            <p className="text-[13px] text-slate-300">{t('crashUi.text')}</p>
            <pre className="selectable max-h-48 overflow-auto whitespace-pre-wrap break-words border-2 border-[#0f1012] bg-black/40 p-2.5 font-mono text-[11px] text-slate-400">{text}</pre>
            <div className="flex flex-wrap gap-2">
              <button className="pxb pxb-primary no-drag h-9 px-4 text-[13px] font-semibold" onClick={() => this.setState({ error: null, copied: false })}>
                {t('crashUi.retry')}
              </button>
              <button
                className="pxb pxb-soft no-drag h-9 px-4 text-[13px] font-semibold"
                onClick={() => {
                  navigator.clipboard
                    .writeText(text)
                    .then(() => this.setState({ copied: true }))
                    .catch(() => {});
                }}
              >
                {copied ? t('crashUi.copied') : t('crashUi.copy')}
              </button>
              <button className="pxb pxb-soft no-drag h-9 px-4 text-[13px] font-semibold" onClick={() => location.reload()}>
                {t('crashUi.reload')}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }
}
