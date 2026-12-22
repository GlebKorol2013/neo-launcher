import { useState } from 'react';
import { Dices } from 'lucide-react';
import { useApp } from '../lib/store';
import { api } from '../lib/api';
import { Badge, Button, DashedButton, Empty, Field, Modal, PageTitle, SearchInput, Strip, inputCls } from '../components/ui';
import { PixelIcon, Sprite } from '../components/pixel';
import { Dropdown } from '../components/Dropdown';
import { Face, useAccountSkin } from '../components/SkinViewer';
import type { Account } from '../lib/types';
import type { Page } from '../App';
import { tk, useI18n } from '../lib/i18n';
import { TelegramLink } from '../components/TelegramLink';

const ADJ = ['Neo', 'Pixel', 'Cube', 'Block', 'Cyber', 'Shadow', 'Lava', 'Ender', 'Frost', 'Turbo'];
const NOUN = ['Miner', 'Knight', 'Fox', 'Wolf', 'Creeper', 'Ranger', 'Builder', 'Ghost', 'Dragon', 'Wizard'];
const randomNick = () => `${ADJ[Math.floor(Math.random() * ADJ.length)]}${NOUN[Math.floor(Math.random() * NOUN.length)]}${Math.floor(Math.random() * 90 + 10)}`.slice(0, 16);

export function AccountsPage({ go }: { go: (p: Page) => void }) {
  const app = useApp();
  const { t } = useI18n();
  const [nick, setNick] = useState('');
  const [ms, setMs] = useState(false);
  const [del, setDel] = useState<Account | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [q, setQ] = useState('');
  const nickOk = /^[A-Za-z0-9_]{3,16}$/.test(nick);

  const addOffline = async () => {
    try {
      const a = await api.accounts.addOffline(nick.trim());
      await app.refreshAccounts();
      await app.saveSettings({ selectedAccount: a.id });
      setNick('');
      setAddOpen(false);
      app.notify(tk('acc.created', { name: a.name }), 'success');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };

  const loginMs = async () => {
    setMs(true);
    try {
      const a = await api.accounts.loginMicrosoft();
      await app.refreshAccounts();
      await app.saveSettings({ selectedAccount: a.id });
      setAddOpen(false);
      app.notify(tk('acc.signedIn', { name: a.name }), 'success');
    } catch (e) {
      app.notify((e as Error).message, 'error');
    } finally {
      setMs(false);
    }
  };

  const list = app.accounts.filter((a) => a.name.toLowerCase().includes(q.trim().toLowerCase()));

  return (
    <div className="fade h-full overflow-y-auto">
      <div className="mx-auto max-w-[980px] p-5">
        <PageTitle sub={t('acc.subtitle')}>{t('nav.accounts')}</PageTitle>
        <div className="space-y-3">
          <SearchInput value={q} onChange={setQ} placeholder={t('common.search')} />
          <DashedButton onClick={() => setAddOpen(true)}>{t('acc.add')}</DashedButton>
          <div className="px-1 font-pixel text-[12px] uppercase text-slate-500">↓ {t('acc.yourProfiles', { n: app.accounts.length })}</div>
          {app.accounts.length === 0 ? (
            <Empty icon={<Sprite name="heads" size={32} />} title={t('acc.emptyTitle')} text={t('acc.emptyText')} action={<Button variant="primary" onClick={() => setAddOpen(true)}>{t('acc.add')}</Button>} />
          ) : (
            <div className="grid gap-2">
              {list.map((a) => (
                <AccountRow key={a.id} acc={a} selected={app.account?.id === a.id} onDelete={() => setDel(a)} onRelogin={loginMs} go={go} />
              ))}
              {list.length === 0 && <div className="py-8 text-center text-sm text-slate-500">{t('common.nothingFound')}</div>}
            </div>
          )}
          <div className="pt-3">
            <TelegramLink go={go} />
          </div>
        </div>
      </div>

      <Modal open={addOpen} onClose={() => setAddOpen(false)} title={t('acc.add')} wide>
        <div className="grid grid-cols-2 gap-4">
          <div className="panel">
            <Strip icon="user">{t('acc.offlineProfile')}</Strip>
            <div className="p-4">
              <Field label={t('acc.nick')} hint={t('acc.nickHint')}>
                <div className="flex gap-2">
                  <input autoFocus value={nick} onChange={(e) => setNick(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && nickOk && addOffline()} placeholder={t('acc.nickPh')} maxLength={16} className={inputCls} />
                  <Button title={t('acc.randomNick')} className="h-10" onClick={() => setNick(randomNick())}>
                    <Dices className="h-4 w-4" />
                  </Button>
                </div>
              </Field>
              <Button variant="primary" className="mt-4 w-full" disabled={!nickOk} onClick={addOffline}>
                <PixelIcon name="plus" className="h-3 w-3" /> {t('side.createProfile')}
              </Button>
            </div>
          </div>
          <div className="panel">
            <Strip sprite="heads">Microsoft</Strip>
            <div className="p-4">
              <p className="text-[13px] leading-relaxed text-slate-300">{t('acc.msText')}</p>
              <Button className="mt-4 w-full" variant="violet" loading={ms} onClick={loginMs}>
                {!ms && (
                  <svg viewBox="0 0 23 23" className="h-4 w-4" shapeRendering="crispEdges">
                    <path fill="#f35325" d="M1 1h10v10H1z" />
                    <path fill="#81bc06" d="M12 1h10v10H12z" />
                    <path fill="#05a6f0" d="M1 12h10v10H1z" />
                    <path fill="#ffba08" d="M12 12h10v10H12z" />
                  </svg>
                )}
                {t('acc.msLogin')}
              </Button>
              <p className="mt-2 text-[11px] text-slate-500">{t('acc.azureHint')}</p>
            </div>
          </div>
        </div>
      </Modal>

      <Modal open={!!del} onClose={() => setDel(null)} title={t('acc.deleteTitle')}>
        <p className="text-sm text-slate-300">{t('acc.deleteText', { name: del?.name || '' })}</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDel(null)}>{t('common.cancel')}</Button>
          <Button variant="danger" onClick={async () => { if (del) { app.setAccounts(await api.accounts.remove(del.id)); } setDel(null); }}>{t('common.delete')}</Button>
        </div>
      </Modal>
    </div>
  );
}

function AccountRow({ acc, selected, onDelete, onRelogin, go }: { acc: Account; selected: boolean; onDelete: () => void; onRelogin: () => void; go: (p: Page) => void }) {
  const app = useApp();
  const { t } = useI18n();
  const skin = useAccountSkin(acc, app.skins);
  const [busy, setBusy] = useState(false);
  const [renOpen, setRenOpen] = useState(false);
  const [renName, setRenName] = useState('');
  const renOk = /^[A-Za-z0-9_]{3,16}$/.test(renName.trim()) && renName.trim() !== acc.name;
  const doRename = async () => {
    try {
      const a = await api.accounts.rename(acc.id, renName.trim());
      await app.refreshAccounts();
      setRenOpen(false);
      app.notify(tk('acc.renamed', { name: a.name }), 'success');
      if (selected) await app.saveSettings({ selectedAccount: a.id });
    } catch (e) {
      app.notify((e as Error).message, 'error');
    }
  };
  return (
    <div className={`panel relative flex items-center gap-4 px-4 py-3 ${selected ? 'bg-[#2f3033]' : ''}`}>
      {selected && <span className="absolute inset-y-0 start-0 w-[3px] bg-neo-accent shadow-[0_0_8px_#34f0b0]" />}
      <Face dataUrl={skin.url} size={44} className="border-2 border-[#0f1012]" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold text-white">{acc.name}</span>
          {acc.type === 'microsoft' ? <Badge tone="violet">MICROSOFT</Badge> : <Badge>{t('acc.offlineBadge')}</Badge>}
          {selected && <Badge tone="green">{t('acc.active')}</Badge>}
          {acc.expired && <Badge tone="rose">{t('acc.expired')}</Badge>}
        </div>
        <div dir="ltr" className="selectable mt-0.5 truncate text-start font-mono text-[11px] text-slate-500">{acc.uuid}</div>
      </div>

      {acc.type === 'offline' && (
        <Button size="sm" variant="ghost" title={t('acc.rename')} data-rename={acc.name} onClick={() => { setRenName(acc.name); setRenOpen(true); }}>
          <PixelIcon name="edit" className="h-3.5 w-3.5" />
        </Button>
      )}
      {acc.type === 'offline' && (
        <Dropdown
          className="w-52"
          value={acc.skinId || ''}
          onChange={async (id) => app.setAccounts(await api.accounts.setSkin(acc.id, id === '__none' ? '' : id))}
          placeholder={t('acc.defaultSkin')}
          options={[
            { value: '__none', label: t('acc.byDefault'), sub: 'Steve / Alex' },
            ...app.skins.map((s) => ({ value: s.id, label: s.name, sub: s.model === 'slim' ? 'Slim' : 'Classic', left: <Face dataUrl={s.dataUrl} size={28} /> })),
          ]}
        />
      )}
      {acc.type === 'offline' && app.skins.length === 0 && (
        <Button size="sm" variant="ghost" onClick={() => go('skins')}>
          <Sprite name="tunic" size={14} /> {t('acc.createSkin')}
        </Button>
      )}
      {acc.type === 'microsoft' && (acc.expired ? (
        <Button size="sm" variant="primary" onClick={onRelogin}>{t('acc.relogin')}</Button>
      ) : (
        <Button
          size="sm"
          variant="ghost"
          title={t('acc.refreshProfile')}
          loading={busy}
          onClick={async () => {
            setBusy(true);
            try {
              app.setAccounts(await api.accounts.refresh(acc.id));
            } catch (e) {
              app.notify((e as Error).message, 'error');
            }
            setBusy(false);
          }}
        >
          {!busy && <PixelIcon name="refresh" className="h-3.5 w-3.5" />}
        </Button>
      ))}
      <Button size="sm" variant={selected ? 'soft' : 'primary'} disabled={selected} onClick={() => app.saveSettings({ selectedAccount: acc.id })}>
        {selected ? <PixelIcon name="check" className="h-3 w-3" /> : null} {selected ? t('acc.selectedBtn') : t('common.select')}
      </Button>
      <Button size="sm" variant="danger" title={t('common.delete')} onClick={onDelete}>
        <PixelIcon name="trash" className="h-3.5 w-3.5" />
      </Button>

      <Modal open={renOpen} onClose={() => setRenOpen(false)} title={t('acc.renameTitle')}>
        <p className="text-[12px] leading-relaxed text-slate-400">{t('acc.renameHint')}</p>
        <div className="mt-3">
          <Field label={t('acc.nick')}>
            <div className={inputCls}>
              <input
                autoFocus
                value={renName}
                onChange={(e) => setRenName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && renOk && doRename()}
                maxLength={16}
                className="w-full bg-transparent outline-none"
              />
              <Button title={t('acc.randomNick')} className="h-10 shrink-0" onClick={() => setRenName(randomNick())}>
                <Dices className="h-4 w-4" />
              </Button>
            </div>
          </Field>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRenOpen(false)}>{t('common.cancel')}</Button>
          <Button variant="primary" disabled={!renOk} onClick={doRename}>{t('common.save')}</Button>
        </div>
      </Modal>
    </div>
  );
}
