import { useState } from 'react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, DashedButton, Empty, LoaderBadge, Modal, SearchInput } from '../components/ui';
import { Dropdown } from '../components/Dropdown';
import { BlockIcon, PixelIcon, Sprite } from '../components/pixel';
import { PlayButton } from '../components/PlayButton';
import { CreateInstallationModal } from './VersionsPage';
import { ImportModal } from '../components/ImportModal';
import { useNav } from '../lib/nav';
import { useI18n } from '../lib/i18n';
import { cn } from '../utils/cn';
import bannerSm from '../assets/banner-sm.jpg';
import { InstBanner } from '../components/InstBanner';
import { IconGrid, InstIcon, instTitle } from '../components/InstIcon';

const MODDED = ['fabric', 'forge', 'neoforge', 'quilt'];
type Sort = 'date' | 'name' | 'version';

export function InstallsPage() {
  const app = useApp();
  const { go } = useNav();
  const { t, date } = useI18n();
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<Sort>('date');
  const [sel, setSel] = useState(app.settings.selectedVersion);
  const [del, setDel] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [iconOpen, setIconOpen] = useState(false);
  const newMenu = app.settings.installMenu === 'new';

  const rows = app.installed
    .filter((v) => `${v.id} ${v.title || ''}`.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (sort === 'name' ? instTitle(a).localeCompare(instTitle(b)) : sort === 'version' ? b.mc.localeCompare(a.mc, undefined, { numeric: true }) : (b.installedAt || 0) - (a.installedAt || 0)));
  const cur = app.installed.find((v) => v.id === sel) || rows[0];

  return (
    <div className="fade grid h-full grid-cols-[minmax(0,1fr)_280px] gap-5 overflow-hidden p-5">
      <div className="flex min-h-0 flex-col gap-3">
        <div className="flex gap-3">
          <SearchInput className="flex-1" value={q} onChange={setQ} placeholder={t('common.search')} />
          <Dropdown<Sort>
            className="w-56"
            value={sort}
            onChange={setSort}
            options={[
              { value: 'date', label: t('inst.sortDate') },
              { value: 'name', label: t('inst.sortName') },
              { value: 'version', label: t('inst.sortVersion') },
            ]}
          />
        </div>
        <div className="flex gap-2">
          <DashedButton onClick={() => (newMenu ? setCreateOpen(true) : go('install'))}>{t('inst.add')}</DashedButton>
          <button title={newMenu ? t('ver.newInstall') + ' — ' + t('nav.catalog') : t('ver.createTitle')} onClick={() => (newMenu ? go('install') : setCreateOpen(true))} className="dashed no-drag flex h-11 w-11 shrink-0 items-center justify-center text-slate-400 hover:text-neo-accent">
            <PixelIcon name={newMenu ? 'download' : 'edit'} className="h-3.5 w-3.5" />
          </button>
          <button title={t('imp.title')} onClick={() => setImportOpen(true)} className="dashed no-drag flex h-11 w-11 shrink-0 items-center justify-center text-slate-400 hover:text-neo-accent">
            <PixelIcon name="upload" className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="flex items-center justify-between px-1 font-pixel text-[12px] uppercase text-slate-500">
          <span>↓ {t('inst.count', { n: app.installed.length })}</span>
          {app.version && <span className="truncate">{t('ver.badge.selected')} — {instTitle(app.version)}</span>}
        </div>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pe-1">
          {app.installed.length === 0 && <Empty icon={<BlockIcon size={36} />} title={t('ver.emptyTitle')} text={t('ver.emptyText')} action={<Button variant="primary" onClick={() => go('install')}>{t('ver.newInstall')}</Button>} />}
          {app.installed.length > 0 && rows.length === 0 && <div className="py-10 text-center text-sm text-slate-500">{t('common.nothingFound')}</div>}
          {rows.map((v) => {
            const on = cur?.id === v.id;
            return (
              <button
                key={v.id}
                onClick={() => { setSel(v.id); setIconOpen(false); }}
                onDoubleClick={() => go({ page: 'instance', id: v.id })}
                className={cn('panel no-drag relative flex w-full items-center gap-3 px-3 py-2.5 text-start transition', on ? 'bg-[#2f3033]' : 'hover:bg-[#2a2b2e]')}
              >
                {on && <span className="absolute inset-y-0 start-0 w-[3px] bg-neo-accent shadow-[0_0_8px_#34f0b0]" />}
                <InstIcon v={v} size={36} className="h-9 w-9" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="vid truncate text-[14px] font-semibold text-white">{instTitle(v)}</span>
                    {app.settings.selectedVersion === v.id && <Badge tone="green">{t('ver.badge.selected')}</Badge>}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-[11px] text-slate-500">
                    <LoaderBadge loader={v.loader} />
                    <span>Minecraft {v.mc}</span>
                  </div>
                </div>
                <span className="shrink-0 text-[11px] text-slate-500">{v.installedAt ? date(v.installedAt) : ''}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* правая панель выбранной установки */}
      <div className="panel flex min-h-0 flex-col self-start overflow-hidden">
        {cur ? (
          <>
            <div className="relative h-28 border-b-2 border-[#0f1012]">
              <InstBanner v={cur} fallback={bannerSm} />
              <button title={t('inst.icon.change')} onClick={() => setIconOpen((o) => !o)} className="no-drag group absolute -bottom-6 start-4 border-2 border-[#0f1012] bg-[#242528] p-1.5 hover:border-neo-accent/70">
                <InstIcon v={cur} size={44} className="h-11 w-11" />
                <span className="absolute -bottom-1.5 -end-1.5 hidden border-2 border-[#0f1012] bg-[#2f3033] p-0.5 text-neo-accent group-hover:block"><PixelIcon name="edit" className="h-2.5 w-2.5" /></span>
              </button>
            </div>
            <div className="px-4 pb-4 pt-8">
              {iconOpen && (
                <div className="mb-3">
                  <IconGrid value={cur.icon || ''} loader={cur.loader} onPick={async (ic) => { setIconOpen(false); try { await api.installed.setIcon(cur.id, ic); await app.refreshInstalled(); } catch (e) { app.notify((e as Error).message, 'error'); } }} />
                </div>
              )}
              <div className="vid truncate text-[17px] font-semibold text-white">{instTitle(cur)}</div>
              {cur.title && <div className="vid truncate text-[11px] text-slate-500">{cur.id}</div>}
              <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                <LoaderBadge loader={cur.loader} /> Minecraft {cur.mc}
              </div>
              <PlayButton versionId={cur.id} className="mt-4 w-full" />
            </div>
            <div className="space-y-2 border-t-2 border-[#0f1012] p-4">
              <Button className="w-full justify-start" onClick={() => go({ page: 'instance', id: cur.id, tab: 'settings' })}>
                <PixelIcon name="wrench" className="h-3.5 w-3.5" /> {t('nav.settings')}
              </Button>
              {MODDED.includes(cur.loader) && (
                <Button className="w-full justify-start" onClick={() => go({ page: 'instance', id: cur.id, tab: 'mods' })}>
                  <Sprite name="pick" size={16} /> {t('nav.mods')}
                </Button>
              )}
              <Button className="w-full justify-start" onClick={() => go({ page: 'instance', id: cur.id })}>
                <PixelIcon name="info" className="h-3.5 w-3.5" /> {t('common.open')}
              </Button>
              <Button className="w-full justify-start" onClick={() => api.shell.openInstance(cur.id)}>
                <PixelIcon name="folder" className="h-3.5 w-3.5" /> {t('common.openFolder')}
              </Button>
              <Button variant="danger" className="w-full justify-start" onClick={() => setDel(cur.id)}>
                <PixelIcon name="trash" className="h-3.5 w-3.5" /> {t('common.delete')}
              </Button>
            </div>
          </>
        ) : (
          <div className="p-6 text-center text-sm text-slate-500">{t('ver.emptyTitle')}</div>
        )}
      </div>

      <CreateInstallationModal open={createOpen} onClose={() => setCreateOpen(false)} />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} />
      <DeleteVersionModal id={del} onClose={() => setDel(null)} />
    </div>
  );
}

export function DeleteVersionModal({ id, onClose }: { id: string | null; onClose: () => void }) {
  const app = useApp();
  const { t } = useI18n();
  return (
    <Modal open={!!id} onClose={onClose} title={t('ver.deleteTitle')}>
      <p className="text-sm text-slate-300">{t('ver.deleteText', { id: id || '' })}</p>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
        <Button variant="danger" onClick={() => { if (id) app.removeVersion(id); onClose(); }}>{t('common.delete')}</Button>
      </div>
    </Modal>
  );
}
