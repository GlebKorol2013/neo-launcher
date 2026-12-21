/*
 * Лента Neo Launcher (как «Лента» в JustLauncher): посты с картинками, статьи, лайки, комментарии, подписки.
 * Всё хранится в одном Durable Object на SQLite (есть в бесплатном тарифе Cloudflare).
 *
 * Лаунчер → POST /v1/feed  (тело — gzip JSON { op, ... }, ответ — gzip JSON)
 *          GET  /v1/feed/img?id=…&part=N  (картинка кусками по 12 КБ: в России соединения с Cloudflare
 *          обрываются примерно после 16 КБ, поэтому большие ответы не отдаём)
 *
 * Пользователь — копия лаунчера (X-Neo-Client). Наружу никогда не уходит сам X-Neo-Client:
 * в ленте виден только его хэш (u…). Модератор — запросы с X-Neo-Admin = секрет FEED_ADMIN_KEY.
 */

const PAGE = 8;
const PART = 12 * 1024; // байт картинки в одном куске
const MAX_IMG = 420 * 1024;
const LIM = { post: 15, comment: 100, like: 400, follow: 200, report: 30, upload: 20 };
/* те же лимиты на один IP (дома/в школе за одним IP бывает несколько человек) — чтобы нельзя было
   обойти лимиты, создавая новые копии лаунчера (новый X-Neo-Client = новый пользователь) */
const LIM_IP = { post: 40, comment: 250, like: 1000, follow: 500, report: 60, upload: 50, profile: 6 };
const HIDE_AT = 5; // столько жалоб — пост скрывается до решения модератора
const DAY = 86400000;

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
const utcDay = () => new Date().toISOString().slice(0, 10);
/** ник: буквы любого алфавита, цифры, _ . - ; 3–20 символов */
const NAME_RE = /^[\p{L}\p{N}_.-]{3,20}$/u;
const HEAD_RE = /^data:image\/png;base64,[A-Za-z0-9+/=]{20,2400}$/;
/** хештеги из текста: #слово (буквы, цифры, _), до 8 штук */
export function tagsOf(text) {
  const out = [];
  for (const m of String(text).matchAll(/(^|[^\p{L}\p{N}_#])#([\p{L}\p{N}_]{2,30})/gu)) {
    const t = m[2].toLowerCase();
    if (!out.includes(t)) out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}
/** простая чистка текста: без управляющих символов, не больше 3 пустых строк подряд */
const cleanText = (s, n) =>
  clip(
    String(s || '')
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u200b-\u200f\u202a-\u202e]/g, '')
      .replace(/\n{4,}/g, '\n\n\n')
      .trim(),
    n,
  );

import { verifyMcProof } from './mcproof.js';

export class Feed {
  constructor(state) {
    this.sql = state.storage.sql;
    const x = (q) => this.sql.exec(q);
    x('CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, name_lc TEXT NOT NULL UNIQUE, head TEXT NOT NULL DEFAULT \'\', created INTEGER NOT NULL, banned INTEGER NOT NULL DEFAULT 0, official INTEGER NOT NULL DEFAULT 0)');
    x('CREATE TABLE IF NOT EXISTS posts (id INTEGER PRIMARY KEY AUTOINCREMENT, author TEXT NOT NULL, ts INTEGER NOT NULL, title TEXT NOT NULL DEFAULT \'\', text TEXT NOT NULL, tags TEXT NOT NULL DEFAULT \'\', article INTEGER NOT NULL DEFAULT 0, img TEXT NOT NULL DEFAULT \'\', iw INTEGER NOT NULL DEFAULT 0, ih INTEGER NOT NULL DEFAULT 0, parts INTEGER NOT NULL DEFAULT 0, likes INTEGER NOT NULL DEFAULT 0, comments INTEGER NOT NULL DEFAULT 0, views INTEGER NOT NULL DEFAULT 0, reports INTEGER NOT NULL DEFAULT 0, hidden INTEGER NOT NULL DEFAULT 0)');
    x('CREATE INDEX IF NOT EXISTS posts_author ON posts (author, id)');
    // кто какой пост уже видел: просмотр считается один раз на человека, автор себе не накручивает
    x('CREATE TABLE IF NOT EXISTS seen (post INTEGER NOT NULL, viewer TEXT NOT NULL, PRIMARY KEY (post, viewer))');
    // один раз: старые просмотры считались при каждом обновлении ленты (и самим автором) — обнуляем
    x('CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT NOT NULL)');
    if (!this.sql.exec("SELECT v FROM meta WHERE k = 'views_v2'").toArray().length) {
      x('UPDATE posts SET views = 0');
      x("INSERT INTO meta (k, v) VALUES ('views_v2', '1')");
    }
    x('CREATE INDEX IF NOT EXISTS posts_ts ON posts (ts)');
    x('CREATE TABLE IF NOT EXISTS likes (post INTEGER NOT NULL, user TEXT NOT NULL, PRIMARY KEY (post, user))');
    x('CREATE TABLE IF NOT EXISTS comments (id INTEGER PRIMARY KEY AUTOINCREMENT, post INTEGER NOT NULL, author TEXT NOT NULL, ts INTEGER NOT NULL, text TEXT NOT NULL, hidden INTEGER NOT NULL DEFAULT 0)');
    x('CREATE INDEX IF NOT EXISTS comments_post ON comments (post, id)');
    x('CREATE TABLE IF NOT EXISTS follows (follower TEXT NOT NULL, author TEXT NOT NULL, PRIMARY KEY (follower, author))');
    x('CREATE INDEX IF NOT EXISTS follows_author ON follows (author)');
    x('CREATE TABLE IF NOT EXISTS reports (post INTEGER NOT NULL, user TEXT NOT NULL, ip TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (post, user))');
    // IP-хэши заблокированных авторов: новая копия лаунчера с того же IP тоже не сможет писать
    x('CREATE TABLE IF NOT EXISTS bans (ip TEXT PRIMARY KEY, ts INTEGER NOT NULL)');
    // профиль: IP-хэш, «о себе», обложка (картинка кусками, как у постов), закреплённый пост
    for (const col of ["ip TEXT NOT NULL DEFAULT ''", "bio TEXT NOT NULL DEFAULT ''", "banner TEXT NOT NULL DEFAULT ''", 'bw INTEGER NOT NULL DEFAULT 0', 'bh INTEGER NOT NULL DEFAULT 0', 'bparts INTEGER NOT NULL DEFAULT 0', 'pinned INTEGER NOT NULL DEFAULT 0', "mc_uuid TEXT NOT NULL DEFAULT ''", "mc_name TEXT NOT NULL DEFAULT ''", "avatar TEXT NOT NULL DEFAULT ''", 'aparts INTEGER NOT NULL DEFAULT 0'])
      try {
        x(`ALTER TABLE users ADD COLUMN ${col}`);
      } catch {
        /* колонка уже есть */
      }
    x('CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, owner TEXT NOT NULL, ts INTEGER NOT NULL, size INTEGER NOT NULL, parts INTEGER NOT NULL, w INTEGER NOT NULL, h INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)');
    x('CREATE TABLE IF NOT EXISTS imgs (id TEXT NOT NULL, idx INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (id, idx))');
    x('CREATE TABLE IF NOT EXISTS acts (day TEXT NOT NULL, user TEXT NOT NULL, kind TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, user, kind))');
  }

  q(sql, ...args) {
    return this.sql.exec(sql, ...args).toArray();
  }
  one(sql, ...args) {
    return this.q(sql, ...args)[0] || null;
  }

  /** дневные лимиты на действия: false — лимит исчерпан */
  act(user, kind, admin) {
    if (admin) return true;
    const day = utcDay();
    const used = (who) => this.one('SELECT n FROM acts WHERE day = ? AND user = ? AND kind = ?', day, who, kind)?.n || 0;
    if (LIM[kind] && used(user) >= LIM[kind]) return false;
    if (this.ip && used(this.ip) >= LIM_IP[kind]) return false;
    const inc = (who) => this.sql.exec('INSERT INTO acts (day, user, kind, n) VALUES (?, ?, ?, 1) ON CONFLICT (day, user, kind) DO UPDATE SET n = n + 1', day, who, kind);
    if (LIM[kind]) inc(user);
    if (this.ip) inc(this.ip);
    if (Math.random() < 0.02) {
      this.sql.exec('DELETE FROM acts WHERE day < ?', day);
      // недоделанные загрузки картинок старше суток
      for (const u of this.q('SELECT id FROM uploads WHERE used = 0 AND ts < ?', Date.now() - DAY)) {
        this.sql.exec('DELETE FROM imgs WHERE id = ?', u.id);
        this.sql.exec('DELETE FROM uploads WHERE id = ?', u.id);
      }
    }
    return true;
  }

  user(id) {
    return this.one('SELECT id, name, head, official, banned, mc_uuid, mc_name, avatar, aparts FROM users WHERE id = ?', id);
  }
  pub(u) {
    if (!u) return { id: '', name: '?', head: '', official: false };
    // av — своя аватарка (картинка кусками, обычно 1 кусок); нет — голова скина
    return { id: u.id, name: u.name, head: u.head || '', official: !!u.official, ...(u.avatar ? { av: { id: u.avatar, parts: u.aparts || 1 } } : {}) };
  }

  /** пост для ленты */
  view(p, me, full = false) {
    const long = p.article && !full && p.text.length > 700;
    return {
      id: p.id,
      author: this.pub(this.user(p.author)),
      ts: p.ts,
      title: p.title,
      text: long ? p.text.slice(0, 700) : p.text,
      more: long || undefined,
      tags: p.tags ? p.tags.split(' ').filter(Boolean) : [],
      article: !!p.article,
      // время чтения статьи (≈180 слов в минуту) — считается по полному тексту
      read: p.article ? Math.max(1, Math.ceil(`${p.title} ${p.text}`.split(/\s+/).filter(Boolean).length / 180)) : undefined,
      img: p.img ? { id: p.img, w: p.iw, h: p.ih, parts: p.parts } : undefined,
      likes: p.likes,
      comments: p.comments,
      views: p.views,
      liked: me ? !!this.one('SELECT 1 AS x FROM likes WHERE post = ? AND user = ?', p.id, me) : false,
      mine: p.author === me,
      hidden: p.hidden ? true : undefined,
    };
  }
  views(list, me) {
    // уникальные просмотры: me есть у каждого лаунчера (даже без профиля); свои посты не считаются
    const others = me ? list.filter((p) => p.author !== me) : [];
    const fresh = new Set();
    if (others.length) {
      const ids = others.map((p) => Number(p.id));
      const had = new Set(this.q(`SELECT post FROM seen WHERE viewer = ? AND post IN (${ids.join(',')})`, me).map((r) => r.post));
      for (const id of ids) {
        if (had.has(id)) continue;
        this.sql.exec('INSERT OR IGNORE INTO seen (post, viewer) VALUES (?, ?)', id, me);
        fresh.add(id);
      }
      if (fresh.size) this.sql.exec(`UPDATE posts SET views = views + 1 WHERE id IN (${[...fresh].join(',')})`);
    }
    return list.map((p) => this.view({ ...p, views: p.views + (fresh.has(Number(p.id)) ? 1 : 0) }, me));
  }

  /* ---------- операции ---------- */
  op(b) {
    const me = str(b.me);
    const admin = !!b.admin;
    this.ip = /^i[0-9a-f]{16}$/.test(str(b.ip)) ? b.ip : '';
    const meUser = me ? this.user(me) : null;
    const ipBanned = () => !admin && !!this.ip && !!this.one('SELECT 1 AS x FROM bans WHERE ip = ?', this.ip);
    if (!['me', 'list', 'side', 'get', 'comments'].includes(b.op) && (meUser?.banned || ipBanned())) return { error: 'banned' };
    const need = () => (meUser ? null : { error: 'no_profile' });
    switch (b.op) {
      case 'me': {
        if (!meUser) return { me: null, admin };
        // синяя галочка — только у привязанного официального аккаунта Minecraft (ключ модератора её не даёт)
        if (meUser.official && !meUser.mc_uuid) {
          this.sql.exec('UPDATE users SET official = 0 WHERE id = ?', me);
          meUser.official = 0;
        }
        const followers = this.one('SELECT COUNT(*) AS n FROM follows WHERE author = ?', me).n;
        const following = this.one('SELECT COUNT(*) AS n FROM follows WHERE follower = ?', me).n;
        const posts = this.one('SELECT COUNT(*) AS n FROM posts WHERE author = ? AND hidden = 0', me).n;
        return { me: { ...this.pub(meUser), followers, following, posts, mc: meUser.mc_uuid ? { id: meUser.mc_uuid, name: meUser.mc_name } : null }, admin };
      }
      case 'profile': {
        const name = str(b.name);
        const head = str(b.head);
        if (!NAME_RE.test(name)) return { error: 'bad_name' };
        if (head && !HEAD_RE.test(head)) return { error: 'bad_head' };
        const taken = this.one('SELECT id FROM users WHERE name_lc = ?', name.toLowerCase());
        if (taken && taken.id !== me) return { error: 'name_taken' };
        if (meUser) this.sql.exec('UPDATE users SET name = ?, name_lc = ?, head = ?, ip = ? WHERE id = ?', name, name.toLowerCase(), head, this.ip, me);
        else {
          // новых профилей с одного IP — не больше нескольких в сутки
          if (!this.act(me, 'profile', admin)) return { error: 'limit' };
          this.sql.exec('INSERT INTO users (id, name, name_lc, head, created, ip) VALUES (?, ?, ?, ?, ?, ?)', me, name, name.toLowerCase(), head, Date.now(), this.ip);
        }
        return this.op({ op: 'me', me, admin });
      }
      case 'link': {
        // привязка аккаунта Minecraft: воркер уже проверил его через сервер сессий Mojang (b.mc ставит только воркер)
        const n = need();
        if (n) return n;
        const mc = b.mc;
        if (!mc || !/^[0-9a-f]{32}$/.test(mc.id || '')) return { error: 'link_failed' };
        this.sql.exec('UPDATE users SET mc_uuid = ?, mc_name = ?, official = ? WHERE id = ?', mc.id, str(mc.name).slice(0, 16), mc.official ? 1 : 0, me);
        return this.op({ op: 'me', me, admin });
      }
      case 'editprofile': {
        // свой профиль: ник, «о себе», обложка (upload — загруженная картинка, '' — убрать)
        const n = need();
        if (n) return n;
        if (typeof b.name === 'string' && b.name.trim() !== meUser.name) {
          const name = str(b.name);
          if (!NAME_RE.test(name)) return { error: 'bad_name' };
          const taken = this.one('SELECT id FROM users WHERE name_lc = ?', name.toLowerCase());
          if (taken && taken.id !== me) return { error: 'name_taken' };
          this.sql.exec('UPDATE users SET name = ?, name_lc = ? WHERE id = ?', name, name.toLowerCase(), me);
        }
        if (typeof b.bio === 'string') this.sql.exec('UPDATE users SET bio = ? WHERE id = ?', cleanText(b.bio, 160).replace(/\n{2,}/g, '\n'), me);
        // обложка и аватарка: id загруженной картинки — поставить, '' — убрать (старая картинка удаляется)
        const setImg = (val, col, set, clear, maxSize) => {
          if (typeof val !== 'string') return null;
          const old = this.one(`SELECT ${col} AS v FROM users WHERE id = ?`, me)?.v || '';
          if (val) {
            if (val === old) return null;
            const up = this.one('SELECT * FROM uploads WHERE id = ? AND owner = ? AND used = 0', str(val), me);
            if (!up || up.size > maxSize || this.one('SELECT COUNT(*) AS n FROM imgs WHERE id = ?', up.id).n !== up.parts) return { error: 'bad_upload' };
            this.sql.exec('UPDATE uploads SET used = 1 WHERE id = ?', up.id);
            set(up);
          } else clear();
          if (old && old !== val) {
            this.sql.exec('DELETE FROM imgs WHERE id = ?', old);
            this.sql.exec('DELETE FROM uploads WHERE id = ?', old);
          }
          return null;
        };
        const e1 = setImg(b.banner, 'banner', (up) => this.sql.exec('UPDATE users SET banner = ?, bw = ?, bh = ?, bparts = ? WHERE id = ?', up.id, up.w, up.h, up.parts, me), () => this.sql.exec("UPDATE users SET banner = '', bw = 0, bh = 0, bparts = 0 WHERE id = ?", me), MAX_IMG);
        if (e1) return e1;
        // аватарка маленькая (≈1 кусок), чтобы в ленте грузилась мгновенно
        const e2 = setImg(b.avatar, 'avatar', (up) => this.sql.exec('UPDATE users SET avatar = ?, aparts = ? WHERE id = ?', up.id, up.parts, me), () => this.sql.exec("UPDATE users SET avatar = '', aparts = 0 WHERE id = ?", me), 48 * 1024);
        if (e2) return e2;
        return { me: this.op({ op: 'me', me, admin }).me, user: this.userCard(me, me, admin) };
      }
      case 'pin': {
        // закрепить свой пост в профиле (один)
        const n = need();
        if (n) return n;
        const p = this.one('SELECT id, author FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { error: 'not_found' };
        if (p.author !== me) return { error: 'forbidden' };
        if (b.on) this.sql.exec('UPDATE users SET pinned = ? WHERE id = ?', p.id, me);
        else this.sql.exec('UPDATE users SET pinned = 0 WHERE id = ? AND pinned = ?', me, p.id);
        return { pinned: b.on ? p.id : 0 };
      }
      case 'list': {
        const tab = ['rec', 'subs', 'articles', 'user', 'tag', 'search'].includes(b.tab) ? b.tab : 'rec';
        const page = Math.max(0, Math.min(50, Number(b.page) || 0));
        const vis = admin ? '' : ' AND (hidden = 0 OR author = ?)';
        const va = admin ? [] : [me];
        let rows;
        if (tab === 'rec') {
          // рекомендации: лайки и комментарии, свежие — выше
          const now = Date.now();
          rows = this.q(`SELECT * FROM posts WHERE ts > ?${vis} ORDER BY id DESC LIMIT 400`, now - 60 * DAY, ...va);
          const score = (p) => (p.likes * 3 + p.comments * 2 + Math.log10(p.views + 1) + 1) / Math.pow((now - p.ts) / 3600000 + 2, 1.3);
          rows.sort((a, b2) => score(b2) - score(a));
          if (rows.length < 400 && page * PAGE + PAGE > rows.length) {
            // старые посты — в конце, по дате
            const old = this.q(`SELECT * FROM posts WHERE ts <= ?${vis} ORDER BY id DESC LIMIT 200`, now - 60 * DAY, ...va);
            rows = rows.concat(old);
          }
          rows = rows.slice(page * PAGE, page * PAGE + PAGE + 1);
        } else if (tab === 'subs') {
          if (!me) return { posts: [], next: false };
          rows = this.q(`SELECT * FROM posts WHERE author IN (SELECT author FROM follows WHERE follower = ?)${vis} ORDER BY id DESC LIMIT ? OFFSET ?`, me, ...va, PAGE + 1, page * PAGE);
        } else if (tab === 'articles') {
          rows = this.q(`SELECT * FROM posts WHERE article = 1${vis} ORDER BY id DESC LIMIT ? OFFSET ?`, ...va, PAGE + 1, page * PAGE);
        } else if (tab === 'user') {
          rows = this.q(`SELECT * FROM posts WHERE author = ?${vis} ORDER BY id DESC LIMIT ? OFFSET ?`, str(b.user), ...va, PAGE + 1, page * PAGE);
        } else if (tab === 'tag') {
          const t = str(b.tag).replace(/^#/, '').toLowerCase();
          rows = this.q(`SELECT * FROM posts WHERE (' ' || tags || ' ') LIKE ?${vis} ORDER BY id DESC LIMIT ? OFFSET ?`, `% ${t} %`, ...va, PAGE + 1, page * PAGE);
        } else {
          const s = clip(str(b.q), 60).replace(/[%_]/g, '');
          if (!s) return { posts: [], next: false };
          rows = this.q(`SELECT * FROM posts WHERE (text LIKE ? OR title LIKE ? OR author IN (SELECT id FROM users WHERE name_lc LIKE ?))${vis} ORDER BY id DESC LIMIT ? OFFSET ?`, `%${s}%`, `%${s}%`, `%${s.toLowerCase()}%`, ...va, PAGE + 1, page * PAGE);
        }
        const next = rows.length > PAGE;
        const posts = this.views(rows.slice(0, PAGE), me);
        const extra = tab === 'user' && page === 0 ? { user: this.userCard(str(b.user), me, admin) } : {};
        return { posts, next, ...extra };
      }
      case 'get': {
        const p = this.one('SELECT * FROM posts WHERE id = ?', Number(b.id));
        if (!p || (p.hidden && !admin && p.author !== me)) return { error: 'not_found' };
        const counted = this.views([p], me)[0];
        return { post: { ...this.view(p, me, true), views: counted.views } };
      }
      case 'side': {
        const range = b.range === '30d' ? 30 * DAY : b.range === 'all' ? 0 : 7 * DAY;
        const since = range ? Date.now() - range : 0;
        const popular = this.q('SELECT id, author, title, text, likes FROM posts WHERE hidden = 0 AND ts > ? ORDER BY likes DESC, id DESC LIMIT 5', since).map((p) => ({
          id: p.id,
          title: clip(p.title || p.text.replace(/\s+/g, ' '), 80),
          likes: p.likes,
          author: this.pub(this.user(p.author)),
        }));
        const count = new Map();
        for (const p of this.q('SELECT tags FROM posts WHERE hidden = 0 AND ts > ? AND tags != \'\' ORDER BY id DESC LIMIT 500', Date.now() - 30 * DAY))
          for (const t of p.tags.split(' ')) if (t) count.set(t, (count.get(t) || 0) + 1);
        const tags = [...count].sort((a, b2) => b2[1] - a[1]).slice(0, 10).map(([t]) => t);
        const who = this.q('SELECT u.id, u.name, u.head, u.official, u.avatar, u.aparts, (SELECT COUNT(*) FROM follows f WHERE f.author = u.id) AS followers FROM users u WHERE u.banned = 0 AND u.id != ? ORDER BY u.official DESC, followers DESC, u.created ASC LIMIT 5', me || '').map((u) => ({
          ...this.pub(u),
          followers: u.followers,
          followed: me ? !!this.one('SELECT 1 AS x FROM follows WHERE follower = ? AND author = ?', me, u.id) : false,
        }));
        return { popular, tags, who };
      }
      case 'upload': {
        // начало загрузки картинки: размер, кусков, ширина и высота
        const n = need();
        if (n) return n;
        const size = Number(b.size) | 0;
        const parts = Math.ceil(size / PART);
        if (size < 100 || size > MAX_IMG) return { error: 'img_size' };
        if (!this.act(me, 'upload', admin)) return { error: 'limit' };
        const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        this.sql.exec('INSERT INTO uploads (id, owner, ts, size, parts, w, h) VALUES (?, ?, ?, ?, ?, ?, ?)', id, me, Date.now(), size, parts, Math.min(4096, Number(b.w) | 0), Math.min(4096, Number(b.h) | 0));
        return { upload: id, part: PART, parts };
      }
      case 'part': {
        const up = this.one('SELECT * FROM uploads WHERE id = ? AND owner = ? AND used = 0', str(b.upload), me);
        const idx = Number(b.idx) | 0;
        if (!up || idx < 0 || idx >= up.parts) return { error: 'bad_upload' };
        let bytes;
        try {
          bytes = Uint8Array.from(atob(str(b.data)), (c) => c.charCodeAt(0));
        } catch {
          return { error: 'bad_upload' };
        }
        if (bytes.length > PART || (idx < up.parts - 1 && bytes.length !== PART)) return { error: 'bad_upload' };
        if (idx === 0 && !(bytes[0] === 0xff && bytes[1] === 0xd8) && !(bytes[0] === 0x89 && bytes[1] === 0x50)) return { error: 'img_type' };
        this.sql.exec('INSERT OR REPLACE INTO imgs (id, idx, data) VALUES (?, ?, ?)', up.id, idx, bytes.buffer);
        return { ok: true };
      }
      case 'post': {
        const n = need();
        if (n) return n;
        const article = !!b.article;
        const title = cleanText(str(b.title).replace(/\n/g, ' '), 100);
        const text = cleanText(b.text, article ? 8000 : 2000);
        if (!text && !b.upload) return { error: 'empty' };
        if (article && !title) return { error: 'no_title' };
        let img = { id: '', w: 0, h: 0, parts: 0 };
        if (b.upload) {
          const up = this.one('SELECT * FROM uploads WHERE id = ? AND owner = ? AND used = 0', str(b.upload), me);
          if (!up) return { error: 'bad_upload' };
          const got = this.one('SELECT COUNT(*) AS n FROM imgs WHERE id = ?', up.id).n;
          if (got !== up.parts) return { error: 'bad_upload' };
          this.sql.exec('UPDATE uploads SET used = 1 WHERE id = ?', up.id);
          img = { id: up.id, w: up.w, h: up.h, parts: up.parts };
        }
        if (!this.act(me, 'post', admin)) return { error: 'limit' };
        if (this.ip) this.sql.exec('UPDATE users SET ip = ? WHERE id = ?', this.ip, me);
        const tags = tagsOf(`${title} ${text}`).join(' ');
        const row = this.one('INSERT INTO posts (author, ts, title, text, tags, article, img, iw, ih, parts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *', me, Date.now(), title, text, tags, article ? 1 : 0, img.id, img.w, img.h, img.parts);
        return { post: this.view(row, me) };
      }
      case 'delete': {
        const p = this.one('SELECT * FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { ok: true };
        if (p.author !== me && !admin) return { error: 'forbidden' };
        this.sql.exec('DELETE FROM posts WHERE id = ?', p.id);
        this.sql.exec('UPDATE users SET pinned = 0 WHERE pinned = ?', p.id);
        this.sql.exec('DELETE FROM likes WHERE post = ?', p.id);
        this.sql.exec('DELETE FROM comments WHERE post = ?', p.id);
        this.sql.exec('DELETE FROM reports WHERE post = ?', p.id);
        this.sql.exec('DELETE FROM seen WHERE post = ?', p.id);
        if (p.img) {
          this.sql.exec('DELETE FROM imgs WHERE id = ?', p.img);
          this.sql.exec('DELETE FROM uploads WHERE id = ?', p.img);
        }
        return { ok: true };
      }
      case 'like': {
        const n = need();
        if (n) return n;
        const p = this.one('SELECT id FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { error: 'not_found' };
        const has = !!this.one('SELECT 1 AS x FROM likes WHERE post = ? AND user = ?', p.id, me);
        if (!!b.on !== has) {
          if (!this.act(me, 'like', admin)) return { error: 'limit' };
          if (b.on) this.sql.exec('INSERT OR IGNORE INTO likes (post, user) VALUES (?, ?)', p.id, me);
          else this.sql.exec('DELETE FROM likes WHERE post = ? AND user = ?', p.id, me);
          this.sql.exec('UPDATE posts SET likes = (SELECT COUNT(*) FROM likes WHERE post = ?) WHERE id = ?', p.id, p.id);
        }
        const likes = this.one('SELECT likes FROM posts WHERE id = ?', p.id).likes;
        return { liked: !!b.on, likes };
      }
      case 'comments': {
        const list = this.q(`SELECT * FROM comments WHERE post = ?${admin ? '' : ' AND hidden = 0'} ORDER BY id ASC LIMIT 200`, Number(b.id));
        return { comments: list.map((c) => ({ id: c.id, author: this.pub(this.user(c.author)), ts: c.ts, text: c.text, mine: c.author === me })) };
      }
      case 'comment': {
        const n = need();
        if (n) return n;
        const text = cleanText(b.text, 600);
        if (!text) return { error: 'empty' };
        const p = this.one('SELECT id FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { error: 'not_found' };
        if (!this.act(me, 'comment', admin)) return { error: 'limit' };
        const c = this.one('INSERT INTO comments (post, author, ts, text) VALUES (?, ?, ?, ?) RETURNING *', p.id, me, Date.now(), text);
        this.sql.exec('UPDATE posts SET comments = comments + 1 WHERE id = ?', p.id);
        return { comment: { id: c.id, author: this.pub(meUser), ts: c.ts, text: c.text, mine: true } };
      }
      case 'uncomment': {
        const c = this.one('SELECT * FROM comments WHERE id = ?', Number(b.id));
        if (!c) return { ok: true };
        if (c.author !== me && !admin) return { error: 'forbidden' };
        this.sql.exec('DELETE FROM comments WHERE id = ?', c.id);
        this.sql.exec('UPDATE posts SET comments = MAX(0, comments - 1) WHERE id = ?', c.post);
        return { ok: true };
      }
      case 'follow': {
        const n = need();
        if (n) return n;
        const who = str(b.user);
        if (!who || who === me || !this.user(who)) return { error: 'not_found' };
        if (!this.act(me, 'follow', admin)) return { error: 'limit' };
        if (b.on) this.sql.exec('INSERT OR IGNORE INTO follows (follower, author) VALUES (?, ?)', me, who);
        else this.sql.exec('DELETE FROM follows WHERE follower = ? AND author = ?', me, who);
        return { followed: !!b.on, followers: this.one('SELECT COUNT(*) AS n FROM follows WHERE author = ?', who).n };
      }
      case 'report': {
        const n = need();
        if (n) return n;
        const p = this.one('SELECT id, author FROM posts WHERE id = ?', Number(b.id));
        if (!p || p.author === me) return { ok: true };
        if (!this.act(me, 'report', admin)) return { error: 'limit' };
        this.sql.exec('INSERT OR IGNORE INTO reports (post, user, ip) VALUES (?, ?, ?)', p.id, me, this.ip || me);
        // жалобы считаются по разным IP: пять копий лаунчера с одного IP не могут скрыть чужой пост
        this.sql.exec('UPDATE posts SET reports = (SELECT COUNT(DISTINCT ip) FROM reports WHERE post = ?) WHERE id = ?', p.id, p.id);
        this.sql.exec('UPDATE posts SET hidden = 1 WHERE id = ? AND reports >= ?', p.id, HIDE_AT);
        return { ok: true };
      }
      case 'moderate': {
        // модератор: скрыть / вернуть пост, заблокировать / разблокировать автора
        if (!admin) return { error: 'forbidden' };
        if (b.post) this.sql.exec('UPDATE posts SET hidden = ?, reports = 0 WHERE id = ?', b.hide ? 1 : 0, Number(b.post));
        if (b.user) {
          // блокировка прячет и все посты/комментарии автора, разблокировка — возвращает
          const ban = b.ban ? 1 : 0;
          this.sql.exec('UPDATE users SET banned = ? WHERE id = ?', ban, str(b.user));
          const uip = this.one('SELECT ip FROM users WHERE id = ?', str(b.user))?.ip || '';
          if (uip && ban) this.sql.exec('INSERT OR REPLACE INTO bans (ip, ts) VALUES (?, ?)', uip, Date.now());
          if (uip && !ban) this.sql.exec('DELETE FROM bans WHERE ip = ?', uip);
          this.sql.exec('UPDATE posts SET hidden = ? WHERE author = ?', ban, str(b.user));
          this.sql.exec('UPDATE comments SET hidden = ? WHERE author = ?', ban, str(b.user));
        }
        return { ok: true };
      }
      default:
        return { error: 'bad_op' };
    }
  }

  /** страница профиля: обложка, «о себе», дата регистрации, статистика, популярные посты, закреплённый пост */
  userCard(id, me, admin = false) {
    const u = this.one('SELECT * FROM users WHERE id = ?', id);
    if (!u) return null;
    const vis = admin || id === me ? '' : ' AND hidden = 0';
    const pin = u.pinned ? this.one(`SELECT * FROM posts WHERE id = ? AND author = ?${vis}`, u.pinned, id) : null;
    return {
      ...this.pub(u),
      created: u.created,
      bio: u.bio || '',
      banner: u.banner ? { id: u.banner, w: u.bw, h: u.bh, parts: u.bparts } : undefined,
      banned: admin && u.banned ? true : undefined,
      followers: this.one('SELECT COUNT(*) AS n FROM follows WHERE author = ?', id).n,
      following: this.one('SELECT COUNT(*) AS n FROM follows WHERE follower = ?', id).n,
      posts: this.one('SELECT COUNT(*) AS n FROM posts WHERE author = ? AND hidden = 0', id).n,
      likes: this.one('SELECT COALESCE(SUM(likes), 0) AS n FROM posts WHERE author = ? AND hidden = 0', id).n,
      followed: me ? !!this.one('SELECT 1 AS x FROM follows WHERE follower = ? AND author = ?', me, id) : false,
      popular: this.q('SELECT id, title, text, likes, views FROM posts WHERE author = ? AND hidden = 0 ORDER BY likes DESC, views DESC, id DESC LIMIT 4', id).map((p) => ({
        id: p.id,
        title: clip(p.title || p.text.replace(/\s+/g, ' '), 80),
        likes: p.likes,
        views: p.views,
      })),
      pinned: pin ? this.view(pin, me) : undefined,
    };
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname === '/img') {
      const row = this.one('SELECT data FROM imgs WHERE id = ? AND idx = ?', url.searchParams.get('id') || '', Number(url.searchParams.get('part')) | 0);
      if (!row) return new Response('not found', { status: 404 });
      return new Response(row.data, { headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable' } });
    }
    let b;
    try {
      b = await request.json();
    } catch {
      return Response.json({ error: 'bad_json' }, { status: 400 });
    }
    try {
      return Response.json(this.op(b || {}));
    } catch (e) {
      return Response.json({ error: 'server', message: String(e?.message || e).slice(0, 200) }, { status: 500 });
    }
  }
}

/* ---------- обработчик в воркере ---------- */
async function sha(s) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((x) => x.toString(16).padStart(2, '0')).join('');
}

function stub(env) {
  return env.FEED.get(env.FEED.idFromName('neo-feed-v1'));
}

async function gzJson(data, status = 200, cors = {}) {
  // сжимаем целиком заранее: с Content-Length обрыв соединения виден сразу, no-transform — Cloudflare не пережимает
  const buf = await new Response(new Blob([JSON.stringify(data)]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return new Response(buf, { status, headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(buf.byteLength), 'X-Neo-Body': 'gzip', 'Cache-Control': 'no-store, no-transform', ...cors } });
}

async function readGz(request) {
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 64 * 1024) throw new Error('too big');
  const buf = await request.arrayBuffer();
  if (buf.byteLength > 64 * 1024) throw new Error('too big');
  const body = request.headers.get('X-Neo-Body') === 'gzip' ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : new TextDecoder().decode(buf);
  if (body.length > 256 * 1024) throw new Error('too big');
  return JSON.parse(body);
}

/** сравнение ключа модератора за постоянное время (без утечки по времени ответа) */
async function isAdmin(key, secret) {
  if (!secret || key.length < 8) return false;
  const [a, b2] = await Promise.all([key, secret].map((x) => crypto.subtle.digest('SHA-256', new TextEncoder().encode(x))));
  const x = new Uint8Array(a);
  const y = new Uint8Array(b2);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

/** /v1/feed и /v1/feed/img */
export async function feedRoute(request, env, url, cors) {
  if (!env.FEED) return gzJson({ error: 'no_feed', message: 'Feed is not set up on this server.' }, 503, cors);
  if (url.pathname === '/v1/feed/img' && request.method === 'GET') {
    const id = (url.searchParams.get('id') || '').replace(/[^a-f0-9]/g, '').slice(0, 20);
    const part = Math.max(0, Math.min(100, Number(url.searchParams.get('part')) | 0));
    const r = await stub(env).fetch(`https://feed/img?id=${id}&part=${part}`);
    return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', ...cors } });
  }
  if (url.pathname !== '/v1/feed' || request.method !== 'POST') return gzJson({ error: 'not_found' }, 404, cors);
  const client = request.headers.get('X-Neo-Client') || '';
  if (!/^[0-9a-f-]{36}$/i.test(client)) return gzJson({ error: 'client', message: 'Only Neo Launcher can use this server.' }, 403, cors);
  if (env.LIMITER) {
    const { success } = await env.LIMITER.limit({ key: `feed:${client}` });
    if (!success) return gzJson({ error: 'rate', message: 'Too many requests, wait a minute.' }, 429, cors);
  }
  let b;
  try {
    b = await readGz(request);
  } catch {
    return gzJson({ error: 'bad_body' }, 400, cors);
  }
  const admin = await isAdmin(request.headers.get('X-Neo-Admin') || '', env.FEED_ADMIN_KEY || '');
  const me = 'u' + (await sha(`neo-feed:${client.toLowerCase()}`)).slice(0, 16);
  // IP не хранится — только его хэш с солью (для лимитов и блокировок)
  const rawIp = request.headers.get('CF-Connecting-IP') || '';
  const ip = rawIp ? 'i' + (await sha(`neo-ip-v1:${rawIp}`)).slice(0, 16) : '';
  // привязка аккаунта Minecraft: лаунчер присылает сертификат игрока от Mojang и подпись им нашего вызова,
  // проверяем офлайн (Mojang не отвечает воркерам Cloudflare). Токен игрока сюда не приходит.
  let mc;
  if (b && b.op === 'link') {
    const nonce = typeof b.nonce === 'string' ? b.nonce : '';
    const m = /^(\d{13})\.([0-9a-f]{32})$/.exec(nonce);
    const name = typeof b.name === 'string' ? b.name.trim() : '';
    if (!m || Math.abs(Date.now() - Number(m[1])) > 10 * 60 * 1000 || !/^[A-Za-z0-9_]{1,16}$/.test(name)) return gzJson({ error: 'link_failed', message: 'bad link request' }, 200, cors);
    if (!b.proof) return gzJson({ error: 'link_failed', message: 'launcher is outdated (no certificate)' }, 200, cors);
    const why = await verifyMcProof(b.proof, me, nonce);
    if (why) return gzJson({ error: 'link_failed', message: why }, 200, cors);
    const uuid = String(b.proof.uuid).toLowerCase();
    // официальные аккаунты — только по UUID (ник в сертификате не подписан), через запятую в OFFICIAL_MC;
    // по умолчанию — аккаунт автора лаунчера GlebKorol2013y
    const list = String(env.OFFICIAL_MC || 'bbcbab4f289845a28b9950be004219a1').split(',').map((x) => x.trim().toLowerCase().replace(/-/g, '')).filter(Boolean);
    mc = { id: uuid, name: name.slice(0, 16), official: list.includes(uuid) };
  }
  const r = await stub(env).fetch('https://feed/', { method: 'POST', body: JSON.stringify({ ...b, me, admin, ip, mc }) });
  const data = await r.json().catch(() => ({ error: 'server' }));
  return gzJson(data, r.status, cors);
}
