import { useEffect, useMemo, type MouseEvent } from 'react';
import { api, isElectron } from '../lib/api';
import { useApp } from '../lib/store';
import { useI18n } from '../lib/i18n';
import { GITHUB_IMAGE_HOSTS, renderMd } from '../lib/markdown';
import type { UpdateRelease } from '../lib/types';
import { checkUpdate, closeUpdate, closeWhatsNew, cmpVer, installUpdate, showWhatsNew, useUpdate } from '../lib/update';
import { PixelIcon } from './pixel';
import { Button, Modal, Plate, ProgressBar } from './ui';

/** Ссылки из описания открываются в браузере */
function onLinkClick(e: MouseEvent<HTMLDivElement>) {
  const a = (e.target as HTMLElement).closest('a');
  if (!a) return;
  e.preventDefault();
  const href = a.getAttribute('href') || '';
  if (/^https:\/\//i.test(href)) api.shell.openExternal(href);
}

/** Описания изменений по версиям — новые сверху */
function ReleaseNotes({ releases }: { releases: UpdateRelease[] }) {
  const { t, lang } = useI18n();
  const html = useMemo(() => releases.map((r) => (r.notes ? renderMd(r.notes, true, GITHUB_IMAGE_HOSTS) : '')), [releases]);
  return (
    <div className="space-y-4">
      {releases.map((r, i) => (
        <div key={r.version} className={i > 0 ? 'border-t-2 border-[#3c3e42] pt-4' : ''}>
          <div className="mb-2 flex items-baseline gap-2.5">
            <span className="font-pixel text-[18px] text-white">{r.version}</span>
            {r.date && <span className="text-[11px] text-slate-500">{new Date(r.date).toLocaleDateString(lang, { day: 'numeric', month: 'long', year: 'numeric' })}</span>}
          </div>
          {html[i] ? (
            <div className="md upd-notes selectable" dir="auto" onClick={onLinkClick} dangerouslySetInnerHTML={{ __html: html[i] }} />
          ) : (
            <div className="text-[13px] text-slate-500">{t('upd.noNotes')}</div>
          )}
        </div>
      ))}
    </div>
  );
}

/** Окно «Обновление лаунчера» */
export function UpdateModal() {
  const app = useApp();
  const { t, tr } = useI18n();
  const u = useUpdate();
  const info = u.info;
  const busy = u.phase === 'download' || u.phase === 'install';
  const gameOn = app.game.state === 'running' || app.game.state === 'preparing';
  if (!info || !info.available) return null;
  // пересборка с тем же номером версии — различаем по коммиту
  const label = (v: string, c?: string) => (info.rebuild && c ? `${v} · ${c.slice(0, 7)}` : v);
  return (
    <Modal open={u.open} onClose={closeUpdate} title={t('upd.title')} wide>
      <div className="mb-4 flex items-center gap-3 border-2 border-[#0f1012] bg-[#1c1d20] p-3">
        <PixelIcon name="download" className="h-5 w-5 shrink-0 text-neo-accent" />
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-[14px] font-semibold text-white">
            {t('upd.available', { v: label(info.latest, info.latestCommit) })}
            {info.latestPre && <span className="border border-violet-400/50 bg-violet-500/15 px-1.5 py-0.5 font-pixel text-[10px] uppercase text-violet-200">{t('upd.betaTag')}</span>}
          </div>
          <div className="text-[12px] text-slate-500">{t('upd.current', { v: label(info.current, info.currentCommit) })}</div>
          {info.latestPre && <div className="mt-1 text-[12px] text-violet-200/90">{t('upd.betaWarn')}</div>}
        </div>
      </div>

      <div className="max-h-[46vh] overflow-y-auto pe-1">
        <ReleaseNotes releases={info.releases} />
      </div>

      <div className="mt-5 space-y-3 border-t-2 border-[#3c3e42] pt-4">
        {u.phase === 'error' && u.error && <Plate tone="error"><span className="selectable whitespace-pre-line break-words">{tr(u.error)}</span></Plate>}
        {!info.auto && <Plate tone="info">{t('upd.manualHint')}</Plate>}
        {info.auto && gameOn && !busy && <Plate tone="warn">{t('upd.gameRunning')}</Plate>}
        {busy && (
          <div className="flex items-center gap-3">
            <ProgressBar value={u.percent} indeterminate={u.phase === 'install'} className="flex-1" />
            <span className="w-44 shrink-0 text-end text-[12px] font-semibold text-slate-200">{u.phase === 'install' ? t('upd.installing') : t('upd.downloading', { n: u.percent })}</span>
          </div>
        )}
        {!busy && (
          <div className="flex flex-wrap items-center justify-end gap-2">
            {info.auto && (
              <button onClick={() => api.shell.openExternal(info.page)} className="no-drag me-auto text-[12px] text-slate-500 underline-offset-2 hover:text-slate-300 hover:underline">
                {t('upd.openPage')}
              </button>
            )}
            <Button onClick={closeUpdate}>{t('upd.later')}</Button>
            {info.auto ? (
              <Button variant="primary" disabled={gameOn} onClick={installUpdate}>
                {u.phase === 'error' ? t('upd.retry') : t('upd.update')}
              </Button>
            ) : (
              <Button variant="primary" onClick={() => api.shell.openExternal(info.page)}>{t('upd.openPage')}</Button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Окно «Что нового» — первый запуск после обновления */
export function WhatsNewModal() {
  const { t } = useI18n();
  const u = useUpdate();
  const w = u.whatsNew;
  if (!w) return null;
  return (
    <Modal open onClose={closeWhatsNew} title={t('upd.whatsNew')} wide>
      <div className="mb-4 flex items-center gap-3 border-2 border-[#0f1012] bg-[#1c1d20] p-3">
        <PixelIcon name="check" className="h-5 w-5 shrink-0 text-neo-accent" />
        <div className="text-[14px] font-semibold text-white">{t('upd.updated', { v: w.version })}</div>
      </div>
      <div className="max-h-[52vh] overflow-y-auto pe-1">
        <ReleaseNotes releases={w.releases} />
      </div>
      <div className="mt-5 flex justify-end border-t-2 border-[#3c3e42] pt-4">
        <Button variant="primary" onClick={closeWhatsNew}>{t('common.ok')}</Button>
      </div>
    </Modal>
  );
}

/** Фоновые проверки: при запуске и раз в час; «Что нового» после обновления */
export function UpdateWatcher() {
  const app = useApp();
  const { t } = useI18n();
  const version = app.info?.version || '';
  const build = app.info?.commit || '';
  const auto = app.settings.autoUpdate !== false;

  useEffect(() => {
    // запуск из исходников не трогает «прошлую версию» установленного лаунчера
    if (!isElectron || !app.ready || !version || app.info?.packaged === false) return;
    const last = app.settings.lastVersion || '';
    const lastBuild = app.settings.lastBuild || '';
    if (last === version && (!build || lastBuild === build)) return;
    app.saveSettings({ lastVersion: version, lastBuild: build });
    if (!last) return; // первый запуск
    if (last === version) {
      // та же версия, новая сборка (тег отправлен заново)
      if (lastBuild) {
        api.update
          .notes(version, true)
          .then((rel) => (rel.length ? showWhatsNew(version, rel) : app.notify(t('upd.updated', { v: version }), 'success')))
          .catch(() => app.notify(t('upd.updated', { v: version }), 'success'));
      }
      return;
    }
    if (cmpVer(last, version) > 0) return; // откат на старую версию
    api.update
      .notes(last)
      .then((rel) => (rel.length ? showWhatsNew(version, rel) : app.notify(t('upd.updated', { v: version }), 'success')))
      .catch(() => app.notify(t('upd.updated', { v: version }), 'success'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.ready, version, build]);

  useEffect(() => {
    if (!isElectron || !app.ready || !auto) return;
    const first = setTimeout(() => checkUpdate(false), 4000);
    const every = setInterval(() => checkUpdate(false), 60 * 60 * 1000);
    return () => {
      clearTimeout(first);
      clearInterval(every);
    };
  }, [app.ready, auto]);

  return null;
}
