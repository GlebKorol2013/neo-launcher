import type {
  Account, AppInfo, Catalog, CatalogHit, ContentType, GameState, InstallProgress, InstallRequest, InstalledVersion, ModFile, ModHit, ModProject, NeoApi, Settings, SkinEntry, SkinModel,
} from './types';
import { tk } from './i18n';

declare global {
  interface Window {
    neo?: NeoApi;
  }
}

/* ======================================================================
 *  Fallback (demo) API implementation — used in a regular browser,
 *  when the UI is opened outside of Electron.
 * ==================================================================== */

const LS = {
  get<T>(k: string, fb: T): T {
    try {
      const v = localStorage.getItem('neo.' + k);
      return v ? (JSON.parse(v) as T) : fb;
    } catch {
      return fb;
    }
  },
  set(k: string, v: unknown) {
    try {
      localStorage.setItem('neo.' + k, JSON.stringify(v));
    } catch {
      /* ignore */
    }
  },
};

/** Демо: карточка проекта прямо с Modrinth (в Electron это делает главный процесс) */
async function demoProject(versionId: string | undefined, projectId: string, kind: ContentType): Promise<ModProject> {
  const inst = versionId ? LS.get<InstalledVersion[]>('installed', []).find((v) => v.id === versionId) : undefined;
  const mc = inst?.mc || '1.20.1';
  const loader = inst?.loader && inst.loader !== 'vanilla' ? inst.loader : 'fabric';
  const id = encodeURIComponent(projectId);
  const gv = `game_versions=${encodeURIComponent(JSON.stringify([mc]))}`;
  const q = !versionId ? '' : kind === 'mod' ? `${gv}&loaders=${encodeURIComponent(JSON.stringify([loader]))}` : gv;
  const [p, vs] = await Promise.all([
    fetch(`https://api.modrinth.com/v2/project/${id}`).then((r) => r.json()),
    fetch(`https://api.modrinth.com/v2/project/${id}/version${q ? '?' + q : ''}`).then((r) => r.json()).catch(() => []),
  ]);
  const ext = kind === 'mod' ? /\.jar$/i : kind === 'modpack' ? /\.mrpack$/i : /\.zip$/i;
  const list = ((Array.isArray(vs) ? vs : []) as Record<string, any>[]).filter((v) => (v.files || []).some((f: { filename?: string }) => ext.test(f.filename || '')));
  return {
    id: p.id, slug: p.slug, title: p.title, description: p.description || '', body: String(p.body || ''), icon: p.icon_url || null,
    downloads: p.downloads || 0, followers: p.followers || 0,
    categories: [...(p.categories || []), ...(p.additional_categories || [])].filter((c: string) => !['fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine', 'canvas', 'vanilla'].includes(c)),
    clientSide: p.client_side || 'unknown', serverSide: p.server_side || 'unknown', license: p.license?.name || p.license?.id || '', updated: p.updated || '',
    gallery: (p.gallery || []).slice(0, 12).map((g: Record<string, string>) => ({ url: g.url, title: g.title || '' })),
    links: { source: p.source_url || '', issues: p.issues_url || '', wiki: p.wiki_url || '', discord: p.discord_url || '' },
    versions: list.slice(0, 100).map((v) => ({ id: v.id, name: v.name || v.version_number, number: v.version_number || '', type: v.version_type || 'release', date: v.date_published || '', downloads: v.downloads || 0, loaders: v.loaders || [], gameVersions: (v.game_versions || []).slice(-6) })),
  };
}


const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function emitter<T>() {
  const set = new Set<(p: T) => void>();
  return {
    on(cb: (p: T) => void) {
      set.add(cb);
      return () => set.delete(cb);
    },
    emit(p: T) {
      set.forEach((cb) => cb(p));
    },
  };
}

const progressBus = emitter<InstallProgress>();
const stateBus = emitter<GameState>();
const logBus = emitter<{ line: string }>();

const SAMPLE: Catalog = {
  vanilla: {
    latest: { release: '1.21.8', snapshot: '25w31a' },
    versions: [
      // Offline sample catalog; replaced by the official manifest when the network is available.
      { id: '25w31a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w30a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w29a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w28a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w27a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w26a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w25a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w24a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w21a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w20a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w19a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w18a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w17a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w16a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w15a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w14a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w13a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w12a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w11a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w10a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w09a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w08a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w07a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w06a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '25w05a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w14a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w13a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w12a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w11a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w10a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w09a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w08a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w07a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w06a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '24w05a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w45a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w44a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w43a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w42a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w41a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w40a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w39a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w38a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w37a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w36a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w35a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w34a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w33a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w32a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '23w31a', type: 'snapshot', releaseTime: '2025-01-01T12:00:00+00:00' },
      { id: '1.21.8', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.7', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.6', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.21', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20.6', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.20', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.19.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.19.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.19.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.19.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.19', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.18.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.18.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.18', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.17.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.17', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.16.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.16.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.16.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.16.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.16.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.15.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.15.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.15', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.14.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.14.3', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.14.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.14.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.14', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.13.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.13.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.13', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.12.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.12.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.12', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.11.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.11.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.11', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.10.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.10', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.9.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.9.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.9', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.8.9', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.8.8', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.8', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.7.10', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.7.9', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.7.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.6.4', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.5.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.4.7', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.3.2', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.2.5', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.1', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: '1.0', type: 'release', releaseTime: '2024-01-01T12:00:00+00:00' },
      { id: 'b1.7.3', type: 'old_beta', releaseTime: '2011-07-08T12:00:00+00:00' },
      { id: 'a1.2.6', type: 'old_alpha', releaseTime: '2010-12-22T12:00:00+00:00' },
      { id: 'a1.1.2', type: 'old_alpha', releaseTime: '2010-09-23T12:00:00+00:00' },
      { id: 'inf-20100618', type: 'old_alpha', releaseTime: '2010-06-18T12:00:00+00:00' },
    ],
  },
  fabric: {
    games: ['1.21.8', '1.21.7', '1.21.6', '1.21.5', '1.21.4', '1.21.1', '1.20.6', '1.20.4', '1.20.1', '1.19.4', '1.18.2', '1.16.5', '1.12.2', '1.8.9'].map((v) => ({ version: v, stable: true })),
    loaders: [{ version: '0.17.2', stable: true }, { version: '0.16.14', stable: true }],
  },
  forge: [
    { mc: '1.21.1', version: '52.1.0', full: '1.21.1-52.1.0', recommended: true, latest: true },
    { mc: '1.20.1', version: '47.4.0', full: '1.20.1-47.4.0', recommended: true, latest: true },
    { mc: '1.16.5', version: '36.2.42', full: '1.16.5-36.2.42', recommended: true, latest: true },
    { mc: '1.12.2', version: '14.23.5.2860', full: '1.12.2-14.23.5.2860', recommended: true, latest: true },
  ],
  neoforge: [
    { mc: '1.21.8', version: '21.8.31', full: '21.8.31', beta: false, legacy: false },
    { mc: '1.21.1', version: '21.1.200', full: '21.1.200', beta: false, legacy: false },
    { mc: '1.20.4', version: '20.4.237', full: '20.4.237', beta: false, legacy: false },
  ],
  optifine: [
    { mc: '1.21.1', type: 'HD_U', patch: 'J1', preview: false, filename: 'OptiFine_1.21.1_HD_U_J1.jar' },
    { mc: '1.20.1', type: 'HD_U', patch: 'J1', preview: false, filename: 'OptiFine_1.20.1_HD_U_J1.jar' },
    { mc: '1.16.5', type: 'HD_U', patch: 'G8', preview: false, filename: 'OptiFine_1.16.5_HD_U_G8.jar' },
    { mc: '1.12.2', type: 'HD_U', patch: 'G5', preview: false, filename: 'OptiFine_1.12.2_HD_U_G5.jar' },
  ],
  errors: [],
  updatedAt: Date.now(),
};

const DEFAULT_SETTINGS: Settings = {
  ramMb: 4096, javaPath: '', jvmArgs: '', isolate: true, hideOnLaunch: true, bg: true, shareServer: true, fullscreen: false, width: 0, height: 0,
  msClientId: '', selectedAccount: '', selectedVersion: '', autoRefreshMin: 10, locale: 'auto', autoUpdate: true, betaUpdates: null, lastVersion: '', lastBuild: '', windowStart: 'maximized', installMenu: 'classic', feedAdminKey: '', cfApiKey: '',
  aiMode: 'neo', aiUrl: '', aiKey: '', aiModel: '',
};

let mockRunning = false;

const mock: NeoApi = {
  isElectron: false,
  platform: 'web',
  app: {
    async info(): Promise<AppInfo> {
      return { version: '2.0.0', platform: 'web', arch: 'x64', root: tk('demo.root'), electron: '—' };
    },
    async systemLocales() {
      return { locale: navigator.language || 'en', preferred: [...(navigator.languages || [])] };
    },
    async uiError() {
      return false;
    },
    async notify() {
      return 'skipped';
    },
    async diagnoseNetwork() {
      throw new Error(tk('demo.electronOnly'));
    },
  },
  update: {
    async check() {
      return { current: '2.0.0', latest: '2.0.0', available: false, kind: 'manual', auto: false, asset: null, page: 'https://github.com/GlebKorol2013/neo-launcher/releases', releases: [] };
    },
    async notes() {
      return [];
    },
    async install() {
      throw new Error(tk('demo.electronOnly'));
    },
    onProgress() {
      return () => {};
    },
  },
  catalog: {
    onPart() {
      return () => {};
    },
    async all() {
      const out: Catalog = JSON.parse(JSON.stringify(SAMPLE));
      out.updatedAt = Date.now();
      try {
        const r = await fetch('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json');
        const j = await r.json();
        out.vanilla = { latest: j.latest, versions: j.versions.map((v: { id: string; type: never; releaseTime: string }) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime })) };
      } catch {
        out.errors.push(tk('demo.noMojang'));
      }
      try {
        const [g, l] = await Promise.all([fetch('https://meta.fabricmc.net/v2/versions/game').then((r) => r.json()), fetch('https://meta.fabricmc.net/v2/versions/loader').then((r) => r.json())]);
        out.fabric = { games: g, loaders: l };
      } catch {
        /* sample */
      }
      out.quilt = { games: out.fabric.games, loaders: [{ version: '0.29.1', stable: true }] };
      return out;
    },
  },
  installed: {
    async list() {
      return LS.get<InstalledVersion[]>('installed', []);
    },
    async createCustom() { throw new Error(tk('demo.electronOnly')); },
    async pickGameDir() { throw new Error(tk('demo.electronOnly')); },
    async resetGameDir() { return LS.get<InstalledVersion[]>('installed', []); },
    async pickBanner() { throw new Error(tk('demo.electronOnly')); },
    async resetBanner() { return LS.get<InstalledVersion[]>('installed', []); },
    async setIcon(id, icon) {
      const l = LS.get<InstalledVersion[]>('installed', []).map((v) => (v.id === id ? { ...v, icon: icon || undefined } : v));
      LS.set('installed', l);
      return l;
    },
    async setTitle(id, title) {
      const l = LS.get<InstalledVersion[]>('installed', []).map((v) => (v.id === id ? { ...v, title: title || undefined } : v));
      LS.set('installed', l);
      return l;
    },
    async remove(id) {
      const l = LS.get<InstalledVersion[]>('installed', []).filter((v) => v.id !== id);
      LS.set('installed', l);
      return l;
    },
  },
  importer: {
    async scan() { return { sources: [], items: [], skins: [], settings: [] }; },
    async pickFolder() { throw new Error(tk('demo.electronOnly')); },
    async run() { throw new Error(tk('demo.electronOnly')); },
    async skins() { return 0; },
    async worlds() { return []; },
    async copyWorlds() { throw new Error(tk('demo.electronOnly')); },
  },
  icons: {
    async list() { return []; },
    async add() { throw new Error(tk('demo.electronOnly')); },
    async remove() { return []; },
  },
  install: {
    async start(req: InstallRequest) {
      progressBus.emit({ key: req.key, state: 'queued', percent: 0, text: tk('p.queued') });
      await sleep(300);
      for (let i = 1; i <= 20; i++) {
        progressBus.emit({ key: req.key, state: 'running', percent: i * 5, text: i < 8 ? tk('p.client') : i < 15 ? tk('p.libs', { a: i - 7, b: 7 }) : tk('p.assets', { a: i - 14, b: 6 }) });
        await sleep(120);
      }
      const id =
        req.kind === 'fabric' ? `fabric-loader-${req.loader}-${req.mc}`
        : req.kind === 'quilt' ? `quilt-loader-${req.loader}-${req.mc}`
        : req.kind === 'forge' ? `${req.mc}-forge-${req.version}`
        : req.kind === 'neoforge' ? `neoforge-${req.version}`
        : req.kind === 'optifine' ? `${req.mc}-OptiFine_${req.type}_${req.patch}`
        : req.mc;
      const list = LS.get<InstalledVersion[]>('installed', []).filter((v) => v.id !== id);
      list.unshift({ id, type: 'release', loader: req.kind, mc: req.mc, releaseTime: null, installedAt: Date.now() });
      LS.set('installed', list);
      progressBus.emit({ key: req.key, state: 'done', percent: 100, text: tk('p.installed'), versionId: id });
      return id;
    },
    onProgress: progressBus.on,
  },
  game: {
    async fix() {
      return { ok: false };
    },
    onFixProgress() {
      return () => {};
    },
    async launch({ versionId, accountId }) {
      if (mockRunning) throw new Error(tk('err.launch.already'));
      mockRunning = true;
      const acc = LS.get<Account[]>('accounts', []).find((a) => a.id === accountId);
      (async () => {
        for (let i = 0; i <= 100; i += 10) {
          stateBus.emit({ state: 'preparing', versionId, text: i < 50 ? tk('p.checkFiles') : tk('p.java'), percent: i });
          await sleep(150);
        }
        logBus.emit({ line: '[Neo] ' + tk('log.launchOffline', { id: versionId, name: acc?.name || '' }) });
        logBus.emit({ line: '[INFO] ' + tk('demo.launch') });
        stateBus.emit({ state: 'running', versionId, text: tk('p.running') });
        await sleep(4000);
        mockRunning = false;
        stateBus.emit({ state: 'idle', versionId, code: 0 });
      })();
      return { pid: 0 };
    },
    async kill() {
      mockRunning = false;
      stateBus.emit({ state: 'idle' });
    },
    async running() {
      return mockRunning;
    },
    onState: stateBus.on,
    onLog: logBus.on,
  },
  accounts: {
    async list() {
      return LS.get<Account[]>('accounts', []);
    },
    async addOffline(name) {
      if (!/^[A-Za-z0-9_]{3,16}$/.test(name.trim())) throw new Error(tk('err.acc.badNick'));
      const l = LS.get<Account[]>('accounts', []);
      if (l.some((a) => a.name.toLowerCase() === name.trim().toLowerCase())) throw new Error(tk('err.acc.exists'));
      const acc: Account = { id: uid(), type: 'offline', name: name.trim(), uuid: uid(), skinId: '', skinUrl: '', model: 'classic', expired: false };
      l.push(acc);
      LS.set('accounts', l);
      return acc;
    },
    async rename(id, name) {
      const l = LS.get<Account[]>('accounts', []);
      const a = l.find((x) => x.id === id);
      if (!a) throw new Error(tk('err.acc.notFound'));
      a.name = name.trim();
      a.uuid = uid();
      LS.set('accounts', l);
      return a;
    },
    async loginMicrosoft() {
      throw new Error(tk('demo.electronOnly'));
    },
    async remove(id) {
      const l = LS.get<Account[]>('accounts', []).filter((a) => a.id !== id);
      LS.set('accounts', l);
      return l;
    },
    async setSkin(id, skinId) {
      const l = LS.get<Account[]>('accounts', []);
      const a = l.find((x) => x.id === id);
      if (a) a.skinId = skinId;
      LS.set('accounts', l);
      return l;
    },
    async refresh() {
      return LS.get<Account[]>('accounts', []);
    },
  },
  skins: {
    async list() {
      return LS.get<SkinEntry[]>('skins', []);
    },
    async save(s) {
      const l = LS.get<SkinEntry[]>('skins', []);
      const id = s.id || uid();
      const entry: SkinEntry = { id, name: s.name, model: s.model, dataUrl: s.dataUrl, updated: Date.now() };
      const i = l.findIndex((x) => x.id === id);
      if (i >= 0) l[i] = entry;
      else l.push(entry);
      LS.set('skins', l);
      return entry;
    },
    async remove(id) {
      const l = LS.get<SkinEntry[]>('skins', []).filter((s) => s.id !== id);
      LS.set('skins', l);
      return l;
    },
    async fetchByName(name) {
      const p = await fetch(`https://api.ashcon.app/mojang/v2/user/${encodeURIComponent(name)}`).then((r) => {
        if (!r.ok) throw new Error(tk('err.skin.playerNotFound', { name }));
        return r.json();
      });
      const blob = await fetch(`https://crafatar.com/skins/${p.uuid}`).then((r) => r.blob());
      const dataUrl: string = await new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.readAsDataURL(blob);
      });
      return { dataUrl, model: (p.textures?.skin?.slim ? 'slim' : 'classic') as SkinModel, name: p.username };
    },
    async fetchUrl(url) {
      const blob = await fetch(url).then((r) => r.blob());
      return new Promise((res) => {
        const fr = new FileReader();
        fr.onload = () => res(String(fr.result));
        fr.readAsDataURL(blob);
      });
    },
    async uploadMicrosoft() {
      throw new Error(tk('demo.electronOnly'));
    },
    async capes() {
      throw new Error(tk('demo.electronOnly'));
    },
    async setCape() {
      throw new Error(tk('demo.electronOnly'));
    },
  },
  settings: {
    async get() {
      return { ...DEFAULT_SETTINGS, ...LS.get<Partial<Settings>>('settings', {}) };
    },
    async set(p) {
      const s = { ...DEFAULT_SETTINGS, ...LS.get<Partial<Settings>>('settings', {}), ...p };
      LS.set('settings', s);
      return s;
    },
  },
  assistant: {
    async status() {
      return { mode: 'neo', ready: true, server: false };
    },
    async chat() {
      throw new Error(tk('demo.electronOnly'));
    },
    async abort() {},
    onLive() {
      return () => {};
    },
    async quota() {
      return { limit: 20, remaining: null };
    },
    async logs() {
      return { text: '', note: 'Browser demo: no logs.' };
    },
    async context() {
      return { launcher: { version: 'demo', os: navigator.platform }, installations: [] };
    },
  },
  java: {
    async detect() {
      return { found: false };
    },
    async pick() {
      return '';
    },
  },
  shell: {
    async openRoot() {},
    async openLogs() {},
    async openInstance() {},
    async openExternal(url) {
      window.open(url, '_blank', 'noopener');
    },
  },
  content: {
    async search(q) {
      if (q.source === 'curseforge') throw new Error(tk('demo.electronOnly'));
      const facets: string[][] = [[`project_type:${q.type}`]];
      if (q.versions.length) facets.push(q.versions.map((v) => `versions:${v}`));
      if (q.loaders.length) facets.push(q.loaders.map((l) => `categories:${l}`));
      for (const c of q.categories) facets.push([`categories:${c}`]);
      for (const e of q.env) facets.push([`${e}_side:required`, `${e}_side:optional`]);
      if (q.openSource) facets.push(['open_source:true']);
      const r = await fetch(`https://api.modrinth.com/v2/search?query=${encodeURIComponent(q.query)}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=${q.limit}&offset=${q.offset}&index=${q.sort}`);
      const j = await r.json();
      const LOADERS = ['babric', 'legacy-fabric', 'ornithe', 'nilloader', 'java-agent', 'bta-babric', 'risugami', 'fabric', 'forge', 'neoforge', 'quilt', 'iris', 'optifine', 'canvas', 'vanilla', 'minecraft', 'liteloader', 'rift', 'modloader', 'datapack'];
      return {
        total: j.total_hits, offset: j.offset, limit: q.limit,
        hits: j.hits.map((h: Record<string, any>): CatalogHit => ({
          id: h.project_id, slug: h.slug, type: h.project_type, title: h.title, description: h.description || '', icon: h.icon_url || null, author: h.author || '',
          downloads: h.downloads || 0, followers: h.follows || 0,
          categories: ((h.display_categories || h.categories || []) as string[]).filter((c) => !LOADERS.includes(c)),
          loaders: ((h.categories || []) as string[]).filter((c) => LOADERS.includes(c)),
          gameVersions: h.versions || [], updated: h.date_modified || '', color: h.color ?? null,
        })),
      };
    },
    async categories() { return []; },
    async cfAvailable() { return false; },
    async gameVersions() {
      const j = await fetch('https://api.modrinth.com/v2/tag/game_version').then((r) => r.json());
      return (j as Record<string, any>[]).map((v) => ({ version: v.version, type: v.version_type, major: !!v.major, date: v.date }));
    },
    project: ({ type, projectId, versionId }) => demoProject(versionId, projectId, type),
    async install() { throw new Error(tk('demo.electronOnly')); },
    async installModpack() { throw new Error(tk('demo.electronOnly')); },
    onProgress() { return () => {}; },
  },
  shaders: {
    async search({ versionId, query, offset = 0 }) {
      const inst = LS.get<InstalledVersion[]>('installed', []).find((v) => v.id === versionId);
      const facets = [['project_type:shader'], [`versions:${inst?.mc || '1.20.1'}`]];
      const r = await fetch(`https://api.modrinth.com/v2/search?query=${encodeURIComponent(query)}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=20&offset=${offset}`);
      const j = await r.json();
      return { total: j.total_hits, hits: j.hits.map((h: Record<string, unknown>): ModHit => ({ id: h.project_id as string, slug: h.slug as string, title: h.title as string, description: h.description as string, icon: (h.icon_url as string) || null, author: h.author as string, downloads: h.downloads as number })) };
    },
    project: ({ versionId, projectId }) => demoProject(versionId, projectId, 'shader'),
    async install() { throw new Error(tk('demo.electronOnly')); },
    async list() { return []; },
    async remove() { return []; },
    onProgress() { return () => {}; },
  },
  mods: {
    async check() {
      return { mods: 0, issues: [], fixes: [] };
    },
    async search({ versionId, query, offset = 0 }) {
      const inst = LS.get<InstalledVersion[]>('installed', []).find((v) => v.id === versionId);
      const loader = inst?.loader && inst.loader !== 'vanilla' ? inst.loader : 'fabric';
      const facets = [['project_type:mod'], [`versions:${inst?.mc || '1.20.1'}`], [`categories:${loader}`]];
      const r = await fetch(`https://api.modrinth.com/v2/search?query=${encodeURIComponent(query)}&facets=${encodeURIComponent(JSON.stringify(facets))}&limit=20&offset=${offset}`);
      const j = await r.json();
      return {
        total: j.total_hits,
        hits: j.hits.map((h: Record<string, unknown>): ModHit => ({
          id: h.project_id as string, slug: h.slug as string, title: h.title as string, description: h.description as string,
          icon: (h.icon_url as string) || null, author: h.author as string, downloads: h.downloads as number,
        })),
      };
    },
    project: ({ versionId, projectId }) => demoProject(versionId, projectId, 'mod'),
    async install() {
      await sleep(600);
      return ['demo-mod.jar'];
    },
    async list(): Promise<ModFile[]> {
      return [];
    },
    async remove() {},
    async toggle() {},
    async checkUpdates() {
      return [];
    },
    async update() {
      return { done: [], failed: [] };
    },
    onUpdateProgress() { return () => {}; },
    onProgress() { return () => {}; },
  },
  news: {
    async list() {
      return { patch: [], news: [], updatedAt: Date.now() };
    },
    async patchNotes() {
      return { body: '', title: '' };
    },
  },
  feed: {
    async call() {
      throw new Error('⟦feed.noServer⟧');
    },
    async image() {
      return '';
    },
    async upload() {
      return { upload: '', size: 0 };
    },
    onUploadProgress() {
      return () => {};
    },
    async remember() {
      return false;
    },
    async link() {
      return { me: null, admin: false };
    },
    async tgStart() {
      return { error: 'no_tg' as const };
    },
    async tgPoll() {
      return { error: 'expired' as const };
    },
    async tgLogout() {
      return { ok: true };
    },
    async tgOpen() {},
  },
  friends: {
    async ping() {},
    onCounts() { return () => {}; },
  },
  chat: {
    async get() { throw new Error(tk('err.share.desktop')); },
    async send() { throw new Error(tk('err.share.desktop')); },
    async uploadMedia() { throw new Error(tk('err.share.desktop')); },
    async media() { return ''; },
    async typing() { return { ok: true as const }; },
    async signal() { throw new Error(tk('err.share.desktop')); },
    async del() { return { ok: true as const }; },
  },
  share: {
    async export() { throw new Error(tk('err.share.desktop')); },
    onProgress() { return () => {}; },
    async preview() { throw new Error(tk('err.share.desktop')); },
    async install() { throw new Error(tk('err.share.desktop')); },
    async saveFile() { return null; },
    async pickFile() { return null; },
    async installFile() { throw new Error(tk('err.share.desktop')); },
  },
};

export const api: NeoApi = typeof window !== 'undefined' && window.neo ? window.neo : mock;
export const isElectron = !!(typeof window !== 'undefined' && window.neo);
