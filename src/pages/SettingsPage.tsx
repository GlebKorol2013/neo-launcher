import { useEffect, useState, type ReactNode } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Button, Field, RamSlider, Strip, Toggle, inputCls } from '../components/ui';
import { PixelIcon, type PixelIconName } from '../components/pixel';
import { ImportModal } from '../components/ImportModal';
import type { InstallMenu, NetDiagnosis, Settings, WindowStart } from '../lib/types';
import { LOCALES, systemLang, useI18n, type Key } from '../lib/i18n';
import { useNav, type SettingsSection } from '../lib/nav';
import { cn } from '../utils/cn';
import { checkUpdate, isBeta, openUpdate, useUpdate } from '../lib/update';

/** Подписи разделов (Java и Minecraft — названия, не переводятся) */
export const SECTION_LABEL: Partial<Record<SettingsSection, Key>> = { general: 'set.sec.general', network: 'set.sec.network', data: 'set.sec.data' };
const SECTIONS: { id: SettingsSection; icon: PixelIconName }[] = [
  { id: 'general', icon: 'home' },
  { id: 'java', icon: 'cup' },
  { id: 'minecraft', icon: 'cube' },
  { id: 'network', icon: 'signal' },
  { id: 'data', icon: 'disk' },
];

function TextSetting({ k, label, hint, placeholder, mono, secret }: { k: 'javaPath' | 'jvmArgs' | 'msClientId' | 'cfApiKey' | 'aiUrl' | 'aiKey' | 'aiModel' | 'feedAdminKey'; label: string; hint?: string; placeholder?: string; mono?: boolean; secret?: boolean }) {
  const { settings, saveSettings } = useApp();
  const [v, setV] = useState(settings[k]);
  useEffect(() => setV(settings[k]), [settings, k]);
  return (
    <Field label={label} hint={hint}>
      <input type={secret ? 'password' : 'text'} autoComplete="off" spellCheck={false} value={v} onChange={(e) => setV(e.target.value)} onBlur={() => v !== settings[k] && saveSettings({ [k]: v.trim() } as Partial<Settings>)} placeholder={placeholder} dir={v || k === 'jvmArgs' ? 'ltr' : undefined} className={`${inputCls} ${mono ? 'font-mono text-xs' : ''}`} />
    </Field>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="panel">
      <Strip>{title}</Strip>
      <div className="space-y-4 p-4">{children}</div>
    </div>
  );
}

export function SettingsPage({ section }: { section: SettingsSection }) {
  const app = useApp();
  const nav = useNav();
  const { t, tr, lang } = useI18n();
  const { settings, saveSettings, info } = app;
  const gb = (mb: number) => (mb / 1024).toLocaleString(lang, { maximumFractionDigits: 1 }) + ' ' + t('unit.GB');
  const sysName = LOCALES.find(([id]) => id === systemLang())?.[1] || 'English';
  const [java, setJava] = useState('');
  const [importOpen, setImportOpen] = useState(false);
  const [w, setW] = useState(String(settings.width || ''));
  const [h, setH] = useState(String(settings.height || ''));

  useEffect(() => {
    setW(String(settings.width || ''));
    setH(String(settings.height || ''));
  }, [settings.width, settings.height]);

  const [diag, setDiag] = useState<NetDiagnosis | null>(null);
  const [diagBusy, setDiagBusy] = useState(false);
  const runDiag = async () => {
    setDiagBusy(true);
    try {
      setDiag(await api.app.diagnoseNetwork());
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setDiagBusy(false);
    }
  };
  const copyDiag = async () => {
    if (!diag) return;
    try {
      await navigator.clipboard.writeText(diag.report);
      app.notify(t('set.netCopied'), 'success');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const upd = useUpdate();
  const [updMsg, setUpdMsg] = useState('');
  const checkNow = async () => {
    setUpdMsg('');
    try {
      const r = await checkUpdate(true);
      if (r && !r.available) setUpdMsg(t('upd.latest', { v: r.current }));
    } catch (e) {
      setUpdMsg(t('upd.checkFailed', { reason: tr((e as Error).message) }));
    }
  };

  const detect = async () => {
    const r = await api.java.detect();
    setJava(r.found ? t('set.javaFound', { text: r.text || r.bin || '', major: r.major ?? '?' }) : t('set.javaNotFound'));
  };

  const label = (s: SettingsSection) => (SECTION_LABEL[s] ? t(SECTION_LABEL[s] as Key) : s === 'java' ? 'Java' : 'Minecraft');
  const cur = SECTIONS.find((s) => s.id === section) || SECTIONS[0];

  return (
    <div className="fade grid h-full grid-cols-[210px_minmax(0,1fr)] gap-5 overflow-hidden p-5">
      {/* левое подменю */}
      <div className="flex min-h-0 flex-col">
        <div className="space-y-1.5">
          {SECTIONS.map((s) => (
            <button key={s.id} data-active={s.id === cur.id} onClick={() => nav.go({ page: 'settings', section: s.id })} className="pxtab no-drag flex h-9 w-full items-center gap-2.5 px-3 text-start text-[15px]">
              <PixelIcon name={s.icon} className={cn('h-3.5 w-3.5', s.id === cur.id ? 'text-neo-accent' : 'text-slate-500')} />
              <span className="truncate">{label(s.id)}</span>
            </button>
          ))}
        </div>
        <div className="mt-auto space-y-0.5 px-1 text-[11px] leading-relaxed text-slate-600">
          <div className="font-pixel text-slate-400">Neo Launcher v{info?.version}</div>
          {isBeta(info?.version) && <div className="font-pixel uppercase text-violet-300">{t('app.beta')}</div>}
          <div>Electron {info?.electron}</div>
          <div>
            {info?.platform}/{info?.arch}
          </div>
        </div>
      </div>

      {/* содержимое раздела */}
      <div className="min-h-0 overflow-y-auto pe-1">
        <div className="panel mb-3 flex items-center gap-3 px-4 py-3">
          <PixelIcon name={cur.icon} className="h-4 w-4 text-neo-accent" />
          <h1 className="font-pixel text-[20px] font-semibold text-white">{label(cur.id)}</h1>
          <span className="ms-auto text-[11px] text-slate-500">{t('set.autosave')}</span>
        </div>

        <div className="max-w-4xl space-y-3">
          {cur.id === 'general' && (
            <>
              <Block title={t('set.langTitle')}>
                <Field label={t('set.lang')} hint={t('set.langHint')}>
                  <select value={settings.locale || 'auto'} onChange={(e) => saveSettings({ locale: e.target.value })} className={inputCls}>
                    {LOCALES.map(([id, l]) => (
                      <option key={id} value={id} dir="auto">
                        {id === 'auto' ? t('set.langAuto', { name: sysName }) : l}
                      </option>
                    ))}
                  </select>
                </Field>
              </Block>
              <Block title={t('upd.section')}>
                <Toggle checked={settings.autoUpdate !== false} onChange={(v) => saveSettings({ autoUpdate: v })} label={t('upd.auto')} hint={t('upd.autoHint')} />
                <Toggle
                  checked={settings.betaUpdates ?? isBeta(info?.version)}
                  onChange={async (v) => {
                    await saveSettings({ betaUpdates: v });
                    void checkNow(); // сразу ищем подходящую версию: бету или стабильную
                  }}
                  label={t('upd.beta')}
                  hint={t('upd.betaHint')}
                />
                <div className="flex flex-wrap items-center gap-3">
                  <Button onClick={checkNow} loading={upd.checking} disabled={upd.checking}>
                    <PixelIcon name="refresh" className="h-3.5 w-3.5" /> {t('upd.check')}
                  </Button>
                  {upd.info?.available && (
                    <Button variant="primary" onClick={openUpdate}>
                      <PixelIcon name="download" className="h-3.5 w-3.5" /> {t('upd.available', { v: upd.info.latest })}
                    </Button>
                  )}
                  <span className="text-[12px] text-slate-400">{updMsg || t('upd.current', { v: info?.version || '' })}</span>
                </div>
              </Block>
              <Block title={t('set.winTitle')}>
                <Field label={t('set.winStart')} hint={t('set.winStartHint')}>
                  <select value={settings.windowStart || 'maximized'} onChange={(e) => saveSettings({ windowStart: e.target.value as WindowStart })} className={inputCls}>
                    <option value="maximized">{t('set.winMax')}</option>
                    <option value="normal">{t('set.winNormal')}</option>
                    <option value="fullscreen">{t('set.winFull')}</option>
                  </select>
                </Field>
                <Field label={t('set.installMenu')} hint={t('set.installMenuHint')}>
                  <select value={settings.installMenu || 'classic'} onChange={(e) => saveSettings({ installMenu: e.target.value as InstallMenu })} className={inputCls}>
                    <option value="classic">{t('set.installMenu.classic')}</option>
                    <option value="new">{t('set.installMenu.new')}</option>
                  </select>
                </Field>
              </Block>
              <Block title={t('imp.title')}>
                <div className="flex flex-wrap items-center gap-3">
                  <Button variant="soft" onClick={() => setImportOpen(true)}>
                    <PixelIcon name="upload" className="h-3.5 w-3.5" /> {t('imp.open')}
                  </Button>
                  <span className="text-[12px] text-slate-400">Minecraft Launcher · TLauncher · CurseForge · Modrinth · Prism · JustLauncher</span>
                </div>
                <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
              </Block>
              <Block title={t('set.launch')}>
                <Toggle checked={settings.hideOnLaunch} onChange={(v) => saveSettings({ hideOnLaunch: v })} label={t('set.hideOnLaunch')} hint={t('set.hideOnLaunchHint')} />
                <Toggle checked={settings.bg !== false} onChange={(v) => saveSettings({ bg: v })} label={t('set.bg')} hint={t('set.bgHint')} />
                <Toggle checked={settings.shareServer} onChange={(v) => saveSettings({ shareServer: v })} label={t('set.shareServer')} hint={t('set.shareServerHint')} />
              </Block>
              <Block title={t('set.autoRefresh')}>
                <Field label={t('set.autoRefresh')} hint={t('set.autoRefreshHint')}>
                  <select value={settings.autoRefreshMin} onChange={(e) => saveSettings({ autoRefreshMin: Number(e.target.value) })} className={inputCls}>
                    {[2, 5, 10, 30, 60].map((m) => (
                      <option key={m} value={m}>
                        {t('set.everyMin', { n: m })}
                      </option>
                    ))}
                  </select>
                </Field>
              </Block>
            </>
          )}

          {cur.id === 'java' && (
            <>
              <Block title={t('set.memory')}>
                <div>
                  <div className="flex items-baseline justify-between">
                    <span className="text-[13px] text-slate-200">{t('set.ram')}</span>
                    <span className="font-pixel text-[20px] text-neo-accent">{gb(settings.ramMb)}</span>
                  </div>
                  <RamSlider className="mt-2" value={settings.ramMb} min={1024} max={16384} step={512} marks={[1024, 2048, 4096, 8192, 12288, 16384]} format={gb} onChange={(v) => saveSettings({ ramMb: v })} />
                  <p className="mt-2 text-[11.5px] text-slate-500">{t('set.ramHint')}</p>
                </div>
              </Block>
              <Block title="Java">
                <TextSetting k="javaPath" label={t('set.javaPath')} placeholder={t('set.javaPathPh')} hint={t('set.javaPathHint')} mono />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      const p = await api.java.pick();
                      if (p) saveSettings({ javaPath: p });
                    }}
                  >
                    <PixelIcon name="folder" className="h-3 w-3" /> {t('set.pickFile')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={detect}>
                    <PixelIcon name="search" className="h-3 w-3" /> {t('set.checkSystem')}
                  </Button>
                  {settings.javaPath && (
                    <Button size="sm" variant="ghost" onClick={() => saveSettings({ javaPath: '' })}>
                      {t('set.reset')}
                    </Button>
                  )}
                </div>
                {java && <div className="selectable text-xs text-slate-400">{tr(java)}</div>}
              </Block>
              <Block title={t('set.advanced')}>
                <TextSetting k="jvmArgs" label={t('set.jvmArgs')} placeholder="-XX:+UseG1GC -XX:+UnlockExperimentalVMOptions" hint={t('set.jvmArgsHint')} mono />
              </Block>
            </>
          )}

          {cur.id === 'minecraft' && (
            <>
              <Block title={t('set.launch')}>
                <Toggle checked={settings.isolate} onChange={(v) => saveSettings({ isolate: v })} label={t('set.isolate')} hint={t('set.isolateHint')} />
                <Toggle checked={settings.fullscreen} onChange={(v) => saveSettings({ fullscreen: v })} label={t('set.fullscreen')} />
              </Block>
              <Block title={t('ver.resolution')}>
                <div className="grid grid-cols-2 gap-3">
                  <Field label={t('set.width')}>
                    <input value={w} inputMode="numeric" placeholder={t('set.auto')} onChange={(e) => setW(e.target.value.replace(/\D/g, ''))} onBlur={() => saveSettings({ width: Number(w) || 0 })} className={inputCls} />
                  </Field>
                  <Field label={t('set.height')}>
                    <input value={h} inputMode="numeric" placeholder={t('set.auto')} onChange={(e) => setH(e.target.value.replace(/\D/g, ''))} onBlur={() => saveSettings({ height: Number(h) || 0 })} className={inputCls} />
                  </Field>
                </div>
              </Block>
            </>
          )}

          {cur.id === 'network' && (
            <>
              <Block title={t('set.msTitle')}>
                <TextSetting k="msClientId" label={t('set.msClientId')} placeholder={t('set.msClientIdPh')} hint={t('set.msClientIdHint')} mono />
              </Block>
              <Block title="CurseForge">
                <TextSetting k="cfApiKey" label={t('set.cfKey')} placeholder={t('set.cfKeyPh')} hint={t('set.cfKeyHint')} mono secret />
              </Block>
              <Block title={t('set.aiTitle')}>
                <Field label={t('set.aiMode')} hint={t(settings.aiMode === 'custom' ? 'set.aiCustomHint' : 'set.aiNeoHint')}>
                  <select value={settings.aiMode || 'neo'} onChange={(e) => saveSettings({ aiMode: e.target.value as 'neo' | 'custom' })} className={inputCls}>
                    <option value="neo">{t('set.aiNeo')}</option>
                    <option value="custom">{t('set.aiCustom')}</option>
                  </select>
                </Field>
                {settings.aiMode === 'custom' && (
                  <>
                    <TextSetting k="aiUrl" label={t('set.aiUrl')} placeholder="https://api.openai.com/v1" hint={t('set.aiUrlHint')} mono />
                    <TextSetting k="aiKey" label={t('set.aiKey')} placeholder="sk-…" mono secret />
                    <TextSetting k="aiModel" label={t('set.aiModel')} placeholder="gpt-4o-mini" hint={t('set.aiModelHint')} mono />
                  </>
                )}
              </Block>
              <Block title={t('nav.feed')}>
                <TextSetting k="feedAdminKey" label={t('set.feedAdminKey')} hint={t('set.feedAdminKeyHint')} mono secret />
              </Block>
              <Block title={t('set.netTitle')}>
                <p className="text-xs leading-relaxed text-slate-400">{t('set.netText')}</p>
                <div className="flex flex-wrap gap-2">
                  <Button variant="primary" loading={diagBusy} onClick={runDiag}>
                    {!diagBusy && <PixelIcon name="signal" className="h-3.5 w-3.5" />} {diagBusy ? t('set.netRunning') : t('set.netRun')}
                  </Button>
                  {diag && (
                    <Button onClick={copyDiag}>
                      <PixelIcon name="copy" className="h-3.5 w-3.5" /> {t('set.netCopy')}
                    </Button>
                  )}
                  <Button variant="ghost" onClick={() => api.shell.openLogs()}>
                    <PixelIcon name="file" className="h-3.5 w-3.5" /> {t('set.netOpenLog')}
                  </Button>
                </div>
                {diag && (
                  <div className="space-y-3">
                    <ul className="space-y-1.5">
                      {diag.hints.map((hh, i) => (
                        <li key={i} className={`whitespace-pre-line break-words border-2 border-s-4 px-3 py-2 text-xs ${diag.ok && diag.hints.length === 1 ? 'border-emerald-400/40 bg-emerald-950/40 text-emerald-200' : 'border-amber-400/40 bg-amber-950/30 text-amber-100'}`}>
                          {tr(hh)}
                        </li>
                      ))}
                    </ul>
                    <div className="grid grid-cols-2 gap-1.5 lg:grid-cols-4">
                      {diag.results.map((r) => {
                        const good = r.chromium || r.node;
                        return (
                          <div key={r.name} className={`border-2 px-2.5 py-1.5 text-[11px] ${good ? 'border-[#0f1012] bg-[#1c1d20] text-slate-300' : 'border-rose-500/40 bg-rose-950/40 text-rose-200'}`}>
                            <div className="truncate font-medium" dir="ltr">{r.name}</div>
                            <div className="mt-0.5 text-slate-500">{good ? t('net.diag.reachable') : t('net.diag.unreachable')}</div>
                          </div>
                        );
                      })}
                    </div>
                    <details className="border-2 border-[#0f1012] bg-black/20">
                      <summary className="cursor-pointer px-3 py-2 text-xs text-slate-400">{t('set.netReport')}</summary>
                      <pre dir="ltr" className="selectable max-h-72 overflow-auto whitespace-pre-wrap break-all px-3 pb-3 font-mono text-[10.5px] leading-relaxed text-slate-400">{diag.report}</pre>
                    </details>
                  </div>
                )}
              </Block>
            </>
          )}

          {cur.id === 'data' && (
            <Block title="Neo Launcher">
              <div>
                <div className="text-sm font-semibold text-white">
                  Neo Launcher <span className="font-pixel text-neo-accent">v{info?.version}</span>
                  {isBeta(info?.version) && (
                    <span title={t('app.betaHint')} className="ms-2 border border-violet-400/50 bg-violet-500/15 px-1.5 py-0.5 font-pixel text-[10px] uppercase text-violet-200">
                      {t('app.beta')}
                    </span>
                  )}
                  {info?.portable && <span className="ms-2 border border-neo-accent/40 bg-neo-accent/10 px-1.5 py-0.5 font-pixel text-[10px] text-neo-accent">PORTABLE</span>}
                </div>
                <div className="mt-0.5 text-xs text-slate-500">
                  Electron {info?.electron} · {info?.platform}/{info?.arch}{info?.commit ? ` · ${info.commit.slice(0, 7)}` : ''}
                </div>
                <div className="selectable mt-2 truncate font-mono text-[11px] text-slate-500">
                  {t('set.data')} <span dir="ltr">{tr(info?.root || '')}</span>
                </div>
                {info?.exe && (
                  <div className="selectable mt-0.5 truncate font-mono text-[11px] text-slate-600" dir="ltr" title={info.exe}>
                    {info.exe}
                  </div>
                )}
              </div>
              <Button onClick={() => api.shell.openRoot()}>
                <PixelIcon name="folder" className="h-3.5 w-3.5" /> {t('set.openData')}
              </Button>
            </Block>
          )}
        </div>
      </div>
    </div>
  );
}
