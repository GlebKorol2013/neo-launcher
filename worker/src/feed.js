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
const MAX_VOICE = 4 * 1024 * 1024;
const LIM = { post: 15, comment: 100, like: 400, follow: 200, report: 30, upload: 40, pack: 20, pack_send: 60 };
/* те же лимиты на один IP (дома/в школе за одним IP бывает несколько человек) — чтобы нельзя было
   обойти лимиты, создавая новые копии лаунчера (новый X-Neo-Client = новый пользователь) */
const LIM_IP = { post: 40, comment: 250, like: 1000, follow: 500, report: 60, upload: 100, profile: 6, pack: 40, pack_send: 150, pack_get: 400 };
const HIDE_AT = 5; // столько жалоб — пост скрывается до решения модератора
const DAY = 86400000;
/** «навсегда» для банов и запретов */
export const FOREVER = 9e15;
/** модератор (значок «Модератор») может банить и запрещать публикации только на время, не дольше недели */
const MOD_MAX = 7 * DAY;
/** друг «в сети», если лаунчер отмечался за последние 6 минут (лаунчер отмечается раз в 3 минуты) */
// «в сети»: лаунчер отмечается раз в 10 минут (и сразу при запуске/закрытии игры и выходе)
const ONLINE = 12 * 60000;
const BADGES = ['moderator', 'tester'];
const MAX_FRIENDS = 300;
/** имена эмодзи для реакций в чате (картинки пользователя зашиты в лаунчере; сервер хранит только имена) */
const REACT_EMOJI = ['smile', 'grin', 'heart', 'love', 'think', 'meh', 'angry', 'cry'];
LIM.friend = 40;
LIM.login = 15;
LIM.tgtry = 20;
LIM_IP.friend = 100;
LIM_IP.login = 40;
/* чат с друзьями */
LIM.msg = 400; // сообщений в сутки на человека
LIM.msgup = 60; // картинок и аудио в чат в сутки
LIM.signal = 600; // служебных сообщений звонка (offer/answer/ice/bye)
LIM_IP.msg = 1200;
LIM_IP.msgup = 150;
LIM_IP.signal = 1500;
/** аудио в чате (голосовые и аудиофайлы): до 4 МБ, кусками по 12 КБ */
const hex = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((x) => x.toString(16).padStart(2, '0')).join('');

const str = (v) => (typeof v === 'string' ? v.trim() : '');
const clip = (s, n) => (s.length > n ? s.slice(0, n) : s);
/** код для бота: 8 символов без похожих (0/O, 1/I) — удобно набрать с телефона */
const CODE_ABC = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const tgCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((x) => CODE_ABC[x & 31]).join('');
const CODE_RE = /^[A-HJ-NP-Z2-9]{8}$/;
/* «Поделиться сборкой»: только список файлов (путь + SHA-1) — ссылки на скачивание лаунчер берёт у Modrinth сам */
const PACK_LOADERS = ['vanilla', 'fabric', 'quilt', 'forge', 'neoforge'];
const PACK_MAX_FILES = 500;
const PACK_PATH_RE = /^(mods|resourcepacks|shaderpacks)\/[^/\\:*?"<>|\x00-\x1f]{1,160}$/;
/** код сборки: XXXX-XXXX → XXXXXXXX (регистр и дефис не важны) */
/** быстрый хэш для поиска одинаковых сборок одного автора (сравнение — по самим данным) */
const fnv = (s) => {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return `${(h >>> 0).toString(16)}-${s.length}`;
};
export const packCode = (v) => str(v).toUpperCase().replace(/[\s-]/g, '');
export function cleanPack(p) {
  if (!p || typeof p !== 'object' || !Array.isArray(p.files)) return null;
  const mc = str(p.mc);
  const loader = str(p.loader);
  const lv = str(p.lv);
  if (!/^[\w.\-]{1,40}$/.test(mc) || !PACK_LOADERS.includes(loader) || !/^[\w.\-+]{0,60}$/.test(lv)) return null;
  if (!p.files.length || p.files.length > PACK_MAX_FILES) return null;
  const seen = new Set();
  const files = [];
  for (const f of p.files) {
    const path = str(f && f.p);
    const h = str(f && f.h).toLowerCase();
    if (!PACK_PATH_RE.test(path) || path.split('/')[1].startsWith('.') || !/^[0-9a-f]{40}$/.test(h)) return null;
    if (seen.has(path.toLowerCase())) continue;
    seen.add(path.toLowerCase());
    files.push({ p: path, h });
  }
  const name = clip(str(p.name).replace(/[\x00-\x1f]/g, ' '), 60) || `${loader} ${mc}`;
  return { name, mc, loader, lv, files };
}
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
    /** «печатает…» и bursts чата — только в памяти: перезапуск DO сбрасывает индикатор, это не страшно */
    this.typing = new Map();
    this.chatHits = new Map();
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
    // роли и наказания: значки (moderator, tester), бан и запрет публикаций до даты (FOREVER — навсегда), «в сети»
    for (const col of ["badges TEXT NOT NULL DEFAULT ''", 'ban_until INTEGER NOT NULL DEFAULT 0', "ban_reason TEXT NOT NULL DEFAULT ''", 'mute_until INTEGER NOT NULL DEFAULT 0', "mute_reason TEXT NOT NULL DEFAULT ''", 'seen INTEGER NOT NULL DEFAULT 0', "status TEXT NOT NULL DEFAULT ''"])
      try {
        x(`ALTER TABLE users ADD COLUMN ${col}`);
      } catch {
        /* колонка уже есть */
      }
    // с 2.2.0 клиент сам выбирает размер куска (6 КБ) — большие тела в России до Cloudflare часто не доезжают
    try {
      x('ALTER TABLE uploads ADD COLUMN partsize INTEGER NOT NULL DEFAULT 12288');
    } catch {
      /* колонка уже есть */
    }
    // наказания по IP-хэшу (новая копия лаунчера с того же IP тоже под ними)
    x('CREATE TABLE IF NOT EXISTS ipsanc (ip TEXT NOT NULL, kind TEXT NOT NULL, until INTEGER NOT NULL, reason TEXT NOT NULL DEFAULT \'\', PRIMARY KEY (ip, kind))');
    if (!this.sql.exec("SELECT v FROM meta WHERE k = 'sanc_v1'").toArray().length) {
      // старые блокировки (до 2.1.0-beta.4) — это бан навсегда
      this.sql.exec('UPDATE users SET ban_until = ? WHERE banned = 1 AND ban_until = 0', FOREVER);
      this.sql.exec("INSERT OR IGNORE INTO ipsanc (ip, kind, until) SELECT ip, 'ban', ? FROM bans", FOREVER);
      x("INSERT INTO meta (k, v) VALUES ('sanc_v1', '1')");
    }
    // уведомления пользователю: пост удалён, бан, запрет, новый значок
    x('CREATE TABLE IF NOT EXISTS notices (id INTEGER PRIMARY KEY AUTOINCREMENT, user TEXT NOT NULL, ts INTEGER NOT NULL, kind TEXT NOT NULL, text TEXT NOT NULL DEFAULT \'\', reason TEXT NOT NULL DEFAULT \'\', until INTEGER NOT NULL DEFAULT 0, read INTEGER NOT NULL DEFAULT 0)');
    x('CREATE INDEX IF NOT EXISTS notices_user ON notices (user, read)');
    // друзья (обе стороны) и заявки
    x('CREATE TABLE IF NOT EXISTS friends (a TEXT NOT NULL, b TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (a, b))');
    x('CREATE TABLE IF NOT EXISTS freqs (src TEXT NOT NULL, dst TEXT NOT NULL, ts INTEGER NOT NULL, PRIMARY KEY (src, dst))');
    x('CREATE INDEX IF NOT EXISTS freqs_dst ON freqs (dst)');
    // аккаунт Neo: вход через Telegram-бота, один профиль на всех ПК
    x('CREATE TABLE IF NOT EXISTS accounts (tg TEXT PRIMARY KEY, me TEXT NOT NULL UNIQUE, tg_name TEXT NOT NULL DEFAULT \'\', created INTEGER NOT NULL)');
    x('CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, me TEXT NOT NULL, tg TEXT NOT NULL, created INTEGER NOT NULL, used INTEGER NOT NULL)');
    x('CREATE INDEX IF NOT EXISTS sessions_me ON sessions (me)');
    x('CREATE TABLE IF NOT EXISTS logins (code TEXT PRIMARY KEY, cme TEXT NOT NULL, ts INTEGER NOT NULL, tg TEXT NOT NULL DEFAULT \'\', token TEXT NOT NULL DEFAULT \'\')');
    // привязка Telegram к профилю с аккаунтом Microsoft: язык бота, выключенные уведомления;
    // код: link — привязать к профилю target, restore — перенести профиль на копию лаунчера cme
    x('CREATE TABLE IF NOT EXISTS tglikes (post INTEGER PRIMARY KEY, ts INTEGER NOT NULL, n INTEGER NOT NULL DEFAULT 0)');
    // сборки по коду, сборки от друзей, сборка в посте
    x('CREATE TABLE IF NOT EXISTS packs (code TEXT PRIMARY KEY, owner TEXT NOT NULL, ts INTEGER NOT NULL, name TEXT NOT NULL, mc TEXT NOT NULL, loader TEXT NOT NULL, n INTEGER NOT NULL, hash TEXT NOT NULL, data TEXT NOT NULL)');
    x('CREATE INDEX IF NOT EXISTS packs_owner ON packs (owner, hash)');
    x("CREATE TABLE IF NOT EXISTS msgs (id INTEGER PRIMARY KEY AUTOINCREMENT, src TEXT NOT NULL, dst TEXT NOT NULL, ts INTEGER NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL DEFAULT '', mid TEXT NOT NULL DEFAULT '', name TEXT NOT NULL DEFAULT '', w INTEGER NOT NULL DEFAULT 0, h INTEGER NOT NULL DEFAULT 0, dur INTEGER NOT NULL DEFAULT 0, parts INTEGER NOT NULL DEFAULT 0, r INTEGER NOT NULL DEFAULT 0)");
    x('CREATE INDEX IF NOT EXISTS msgs_dst ON msgs (dst, id)');
    x('CREATE INDEX IF NOT EXISTS msgs_src ON msgs (src, id)');
    x('CREATE TABLE IF NOT EXISTS pinbox (id INTEGER PRIMARY KEY AUTOINCREMENT, dst TEXT NOT NULL, src TEXT NOT NULL, code TEXT NOT NULL, ts INTEGER NOT NULL, UNIQUE (dst, code))');
    try {
      x("ALTER TABLE posts ADD COLUMN pack TEXT NOT NULL DEFAULT ''");
    } catch {
      /* колонка уже есть */
    }
    // реакции на сообщения чата: JSON-массив {u, e} (кто и каким эмодзи отреагировал)
    try {
      x("ALTER TABLE msgs ADD COLUMN reacts TEXT NOT NULL DEFAULT '[]'");
    } catch {
      /* колонка уже есть */
    }
    for (const [t, col] of [['accounts', "lang TEXT NOT NULL DEFAULT 'ru'"], ['accounts', "notify_off TEXT NOT NULL DEFAULT ''"], ['logins', "mode TEXT NOT NULL DEFAULT 'restore'"], ['logins', "target TEXT NOT NULL DEFAULT ''"], ['logins', "err TEXT NOT NULL DEFAULT ''"]])
      try {
        x(`ALTER TABLE ${t} ADD COLUMN ${col}`);
      } catch {
        /* колонка уже есть */
      }
  }

  /* ---------- роли и наказания ---------- */
  badgesOf(u) {
    return u && u.badges ? u.badges.split(' ').filter((x) => BADGES.includes(x)) : [];
  }
  /** действующий бан / запрет: по профилю или по IP; null — нет */
  sanction(u, kind) {
    const now = Date.now();
    if (u && u[`${kind}_until`] > now) return { until: u[`${kind}_until`], reason: u[`${kind}_reason`] || '' };
    if (this.ip) {
      const r = this.one('SELECT until, reason FROM ipsanc WHERE ip = ? AND kind = ? AND until > ?', this.ip, kind, now);
      if (r) return { until: r.until, reason: r.reason || '' };
    }
    return null;
  }
  notice(user, kind, text = '', reason = '', until = 0) {
    this.sql.exec('INSERT INTO notices (user, ts, kind, text, reason, until) VALUES (?, ?, ?, ?, ?, ?)', user, Date.now(), kind, clip(String(text), 120), clip(String(reason), 200), until);
    this.tgSend(user, 'admin', kind, { text: clip(String(text), 120), reason: clip(String(reason), 200), until });
  }
  /** лайки — не чаще раза в 6 часов на пост: «Имя и ещё N оценили…» (остальные копятся до следующего) */
  likeNote(p, name) {
    if (!this.out || !this.one('SELECT 1 AS x FROM accounts WHERE me = ?', p.author)) return;
    const row = this.one('SELECT ts, n FROM tglikes WHERE post = ?', p.id);
    if (row && Date.now() - row.ts < 6 * 3600000) {
      this.sql.exec('UPDATE tglikes SET n = n + 1 WHERE post = ?', p.id);
      return;
    }
    this.sql.exec('INSERT OR REPLACE INTO tglikes (post, ts, n) VALUES (?, ?, 0)', p.id, Date.now());
    this.tgSend(p.author, 'comments', 'like', { name, more: row ? row.n : 0, post: clip(p.title || p.text.replace(/\s+/g, ' '), 60) });
  }
  /** сообщение в Telegram (если привязан и такие уведомления не выключены); отправляет воркер после ответа */
  tgSend(user, group, kind, p = {}) {
    if (!this.out) return;
    const acc = this.one('SELECT tg, lang, notify_off FROM accounts WHERE me = ?', user);
    if (!acc || (group !== 'admin' && acc.notify_off.split(',').includes(group))) return;
    const text = tgNotifyText(acc.lang, kind, p);
    if (text) this.out.push({ chat: acc.tg, text });
  }
  setSanction(t, kind, until, reason) {
    const wasForever = kind === 'ban' && t.ban_until >= FOREVER;
    this.sql.exec(`UPDATE users SET ${kind}_until = ?, ${kind}_reason = ? WHERE id = ?`, until, reason, t.id);
    if (t.ip) {
      if (until > Date.now()) this.sql.exec('INSERT OR REPLACE INTO ipsanc (ip, kind, until, reason) VALUES (?, ?, ?, ?)', t.ip, kind, until, reason);
      else this.sql.exec('DELETE FROM ipsanc WHERE ip = ? AND kind = ?', t.ip, kind);
    }
    if (kind === 'ban') {
      // бан навсегда прячет и все посты/комментарии автора; снятие — возвращает
      const forever = until >= FOREVER;
      this.sql.exec('UPDATE users SET banned = ? WHERE id = ?', forever ? 1 : 0, t.id);
      if (forever !== wasForever) {
        this.sql.exec('UPDATE posts SET hidden = ? WHERE author = ?', forever ? 1 : 0, t.id);
        this.sql.exec('UPDATE comments SET hidden = ? WHERE author = ?', forever ? 1 : 0, t.id);
      }
    }
  }
  delPost(p) {
    this.sql.exec('DELETE FROM posts WHERE id = ?', p.id);
    this.sql.exec('UPDATE users SET pinned = 0 WHERE pinned = ?', p.id);
    this.sql.exec('DELETE FROM likes WHERE post = ?', p.id);
    this.sql.exec('DELETE FROM tglikes WHERE post = ?', p.id);
    this.sql.exec('DELETE FROM comments WHERE post = ?', p.id);
    this.sql.exec('DELETE FROM reports WHERE post = ?', p.id);
    this.sql.exec('DELETE FROM seen WHERE post = ?', p.id);
    if (p.img) {
      this.sql.exec('DELETE FROM imgs WHERE id = ?', p.img);
      this.sql.exec('DELETE FROM uploads WHERE id = ?', p.img);
    }
  }

  /* ---------- друзья ---------- */
  /** краткая карточка сборки (для поста и «Сборок от друзей») */
  packCard(code) {
    const r = this.one('SELECT code, name, mc, loader, n FROM packs WHERE code = ?', code);
    return r ? { code: r.code, name: r.name, mc: r.mc, loader: r.loader, n: r.n } : undefined;
  }
  friendsView(me) {
    const now = Date.now();
    const card = (id) => this.one('SELECT * FROM users WHERE id = ?', id);
    const friends = [];
    const un = {};
    for (const r of this.q("SELECT src, COUNT(*) AS n FROM msgs WHERE dst = ? AND r = 0 AND kind != 'signal' GROUP BY src", me)) un[r.src] = r.n;
    const rings = {};
    for (const r of this.q("SELECT src, body FROM msgs WHERE dst = ? AND kind = 'signal' AND ts > ? ORDER BY id DESC LIMIT 20", me, Date.now() - 45000)) {
      if (r.body.includes('"t":"offer"')) rings[r.src] = true;
    }
    for (const f of this.q('SELECT b, ts FROM friends WHERE a = ? LIMIT ?', me, MAX_FRIENDS)) {
      const u = card(f.b);
      if (!u) continue;
      const online = now - (u.seen || 0) < ONLINE;
      let playing;
      if (online && u.status) {
        try {
          playing = JSON.parse(u.status);
        } catch {
          /* битый статус */
        }
      }
      friends.push({ ...this.pub(u), since: f.ts, online, seen: u.seen || 0, unread: un[f.b] || 0, ...(rings[f.b] ? { ring: true } : {}), ...(playing ? { playing } : {}) });
    }
    friends.sort((x, y) => Number(y.online) - Number(x.online) || y.seen - x.seen);
    const reqs = (sql) => this.q(sql, me).map((r) => ({ user: card(r.id), ts: r.ts })).filter((r) => r.user).map((r) => ({ ...this.pub(r.user), ts: r.ts }));
    return {
      friends,
      incoming: reqs('SELECT src AS id, ts FROM freqs WHERE dst = ? ORDER BY ts DESC LIMIT 100'),
      outgoing: reqs('SELECT dst AS id, ts FROM freqs WHERE src = ? ORDER BY ts DESC LIMIT 100'),
      packs: this.q('SELECT id, src, code, ts FROM pinbox WHERE dst = ? AND ts > ? ORDER BY ts DESC LIMIT 20', me, now - 30 * DAY)
        .map((r) => ({ id: r.id, ts: r.ts, from: card(r.src), pack: this.packCard(r.code) }))
        .filter((r) => r.from && r.pack)
        .map((r) => ({ id: r.id, ts: r.ts, from: this.pub(r.from), ...r.pack })),
    };
  }
  makeFriends(a, b2) {
    const now = Date.now();
    this.sql.exec('INSERT OR IGNORE INTO friends (a, b, ts) VALUES (?, ?, ?)', a, b2, now);
    this.sql.exec('INSERT OR IGNORE INTO friends (a, b, ts) VALUES (?, ?, ?)', b2, a, now);
    this.sql.exec('DELETE FROM freqs WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', a, b2, b2, a);
  }

  /* ---------- чат с друзьями ---------- */
  /** как сообщение выглядит для клиента */
  msgView(row, me) {
    const m = { id: row.id, ts: row.ts, mine: row.src === me, kind: row.kind };
    if (row.kind === 'text') m.text = row.body;
    else if (row.kind === 'signal') m.body = row.body;
    else if (row.kind !== 'del') {
      m.mid = row.mid;
      m.name = row.name;
      m.parts = row.parts;
      if (row.kind === 'img') { m.w = row.w; m.h = row.h; }
      if (row.kind === 'voice' || row.kind === 'audio') m.dur = row.dur;
    }
    if (row.reacts && row.reacts !== '[]') {
      try {
        const arr = JSON.parse(row.reacts);
        if (Array.isArray(arr) && arr.length) m.reacts = arr.map((x) => ({ e: String(x.e), mine: x.u === me }));
      } catch {
        /* битый JSON — пропускаем */
      }
    }
    return m;
  }
  /** антиспам: не больше 30 отправок и 60 опросов за 10 секунд с одной копии */
  chatOk(me, cap) {
    const now = Date.now();
    const arr = (this.chatHits.get(me) || []).filter((t) => now - t < 10000);
    const ok = arr.length < (cap || 30);
    arr.push(now);
    this.chatHits.set(me, arr);
    if (this.chatHits.size > 600) this.chatHits.clear();
    return ok;
  }
  /** «печатает…» живёт 8 секунд в памяти DO */
  setTyping(from, to) {
    this.typing.set(from + '>' + to, Date.now() + 8000);
    if (this.typing.size > 600) this.typing.clear();
  }
  isTyping(from, to) {
    return (this.typing.get(from + '>' + to) || 0) > Date.now();
  }
  /** диалог не бесконечный: больше 300 сообщений — старые (вместе с их картинками/аудио) удаляются */
  chatPrune(a, b) {
    const n = this.one('SELECT COUNT(*) AS n FROM msgs WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', a, b, b, a).n;
    if (n <= 300) return;
    const keep = this.q('SELECT id FROM msgs WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?) ORDER BY id DESC LIMIT 300', a, b, b, a);
    const min = keep.length ? keep[keep.length - 1].id : 0;
    if (!min) return;
    for (const r of this.q('SELECT mid FROM msgs WHERE ((src = ? AND dst = ?) OR (src = ? AND dst = ?)) AND id < ?', a, b, b, a, min)) if (r.mid) this.sql.exec('DELETE FROM imgs WHERE id = ?', r.mid);
    this.sql.exec('DELETE FROM msgs WHERE ((src = ? AND dst = ?) OR (src = ? AND dst = ?)) AND id < ?', a, b, b, a, min);
  }

  /* ---------- Telegram: привязка и перенос профиля ---------- */
  /** кто делает запрос: профиль, перенесённый через Telegram (сессия), иначе — своя копия лаунчера */
  ident(b) {
    const cme = str(b.me);
    let me = cme;
    let sess = null;
    if (b.sess) {
      if (!/^[0-9a-f]{64}$/.test(str(b.sess))) return { ...b, bad: 'session' };
      sess = this.one('SELECT * FROM sessions WHERE hash = ?', b.sess);
      if (!sess) return { ...b, bad: 'session' };
      me = sess.me;
      if (Date.now() - sess.used > 3600000) this.sql.exec('UPDATE sessions SET used = ? WHERE hash = ?', Date.now(), sess.hash);
    }
    return { ...b, me, cme, sess: sess ? sess.hash : '', acct: sess ? sess.tg : '' };
  }
  /** бот получил код: link — привязываем этот Telegram к профилю; restore — переносим профиль на копию лаунчера */
  async tgConfirm(b) {
    this.ip = '';
    const code = str(b.code).toUpperCase();
    const tg = str(b.tg);
    const name = clip(str(b.name), 64);
    const lang = b.lang === 'en' ? 'en' : 'ru';
    if (!/^\d{1,20}$/.test(tg)) return { error: 'expired' };
    // подбор кодов: не больше 20 попыток в сутки с одного Telegram
    if (!this.act('t' + tg, 'tgtry', false)) return { error: 'limit' };
    const row = CODE_RE.test(code) ? this.one('SELECT * FROM logins WHERE code = ?', code) : null;
    if (!row || row.token || row.err || Date.now() - row.ts > 10 * 60000) return { error: 'expired' };
    const fail = (err, extra = {}) => {
      this.sql.exec('UPDATE logins SET err = ? WHERE code = ?', err, code);
      return { error: err, ...extra };
    };
    if (row.mode === 'link') {
      const u = this.user(row.target);
      if (!u || !u.mc_uuid) return fail('no_mc');
      const other = this.one('SELECT me FROM accounts WHERE tg = ?', tg);
      if (other && other.me !== u.id) return fail('tg_taken', { name: this.user(other.me)?.name || '' });
      // профиль привязывают к другому Telegram — старая привязка и перенесённые копии больше не действуют
      const old = this.one('SELECT tg FROM accounts WHERE me = ?', u.id);
      if (old && old.tg !== tg) {
        this.sql.exec('DELETE FROM accounts WHERE me = ?', u.id);
        this.sql.exec('DELETE FROM sessions WHERE me = ?', u.id);
      }
      this.sql.exec('INSERT INTO accounts (tg, me, tg_name, created, lang) VALUES (?, ?, ?, ?, ?) ON CONFLICT(tg) DO UPDATE SET tg_name = excluded.tg_name, lang = excluded.lang', tg, u.id, name, Date.now(), lang);
      this.sql.exec("UPDATE logins SET tg = ?, token = 'linked' WHERE code = ?", tg, code);
      return { ok: true, kind: 'link', name: u.name };
    }
    const acc = this.one('SELECT * FROM accounts WHERE tg = ?', tg);
    if (!acc || !this.user(acc.me)) return fail('no_link');
    if (acc.me === row.cme) return fail('same_pc', { name: this.user(acc.me).name });
    this.sql.exec('UPDATE accounts SET tg_name = ?, lang = ? WHERE tg = ?', name || acc.tg_name, lang, tg);
    const token = hex(32);
    this.sql.exec('INSERT INTO sessions (hash, me, tg, created, used) VALUES (?, ?, ?, ?, ?)', await sha(token), acc.me, tg, Date.now(), Date.now());
    // не больше 10 перенесённых копий на профиль — старые выходят
    this.sql.exec('DELETE FROM sessions WHERE me = ? AND hash NOT IN (SELECT hash FROM sessions WHERE me = ? ORDER BY used DESC LIMIT 10)', acc.me, acc.me);
    this.sql.exec('UPDATE logins SET tg = ?, token = ? WHERE code = ?', tg, token, code);
    return { ok: true, kind: 'restore', name: this.user(acc.me).name };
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
    return this.one('SELECT id, name, head, official, banned, mc_uuid, mc_name, avatar, aparts, badges, ban_until, ban_reason, mute_until, mute_reason, ip FROM users WHERE id = ?', id);
  }
  pub(u) {
    if (!u) return { id: '', name: '?', head: '', official: false };
    // av — своя аватарка (картинка кусками, обычно 1 кусок); нет — голова скина; badges — значки «Модератор», «Тестер»
    const badges = this.badgesOf(u);
    return { id: u.id, name: u.name, head: u.head || '', official: !!u.official, ...(u.avatar ? { av: { id: u.avatar, parts: u.aparts || 1 } } : {}), ...(badges.length ? { badges } : {}) };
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
      pack: p.pack ? this.packCard(p.pack) : undefined,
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
    if (b.bad) return { error: b.bad };
    const me = str(b.me);
    this.ip = /^i[0-9a-f]{16}$/.test(str(b.ip)) ? b.ip : '';
    const meUser = me ? this.user(me) : null;
    // владелец (все права) — ключ модератора из секрета или привязанный аккаунт Minecraft из списка OFFICIAL_MC
    const owners = Array.isArray(b.owners) ? b.owners : [];
    const isOwner = (u) => !!u && !!u.mc_uuid && owners.includes(u.mc_uuid);
    const admin = !!b.admin || isOwner(meUser);
    const mod = admin || this.badgesOf(meUser).includes('moderator');
    const ban = admin ? null : this.sanction(meUser, 'ban');
    const mute = admin ? null : this.sanction(meUser, 'mute');
    // в бане Лента закрыта целиком (друзья и вход работают); под запретом — только смотреть
    const FREE = ['me', 'notices_seen', 'logout', 'logout_all', 'tg_start', 'tg_poll', 'tg_unlink', 'tg_notify', 'friends', 'friend_add', 'friend_answer', 'friend_cancel', 'friend_remove', 'presence'];
    if (ban && !FREE.includes(b.op)) return { error: 'banned', until: ban.until, reason: ban.reason };
    if (mute && ![...FREE, 'profile', 'list', 'side', 'get', 'comments', 'delete', 'uncomment', 'chat_get', 'chat_typing'].includes(b.op)) return { error: 'muted', until: mute.until, reason: mute.reason };
    const need = () => (meUser ? null : { error: 'no_profile' });
    switch (b.op) {
      case 'me': {
        const acc = meUser ? this.one('SELECT tg_name, notify_off FROM accounts WHERE me = ?', me) : null;
        const off = acc ? acc.notify_off.split(',') : [];
        const tg = acc ? { name: acc.tg_name, friends: !off.includes('friends'), comments: !off.includes('comments') } : null;
        const restored = !!b.sess;
        if (!meUser) return { me: null, admin, mod, ban, mute, tg: null, restored, notices: [] };
        // синяя галочка — только у привязанного официального аккаунта Minecraft (ключ модератора её не даёт)
        if (meUser.official && !meUser.mc_uuid) {
          this.sql.exec('UPDATE users SET official = 0 WHERE id = ?', me);
          meUser.official = 0;
        }
        const followers = this.one('SELECT COUNT(*) AS n FROM follows WHERE author = ?', me).n;
        const following = this.one('SELECT COUNT(*) AS n FROM follows WHERE follower = ?', me).n;
        const posts = this.one('SELECT COUNT(*) AS n FROM posts WHERE author = ? AND hidden = 0', me).n;
        const notices = this.q('SELECT id, ts, kind, text, reason, until FROM notices WHERE user = ? AND read = 0 ORDER BY id DESC LIMIT 10', me);
        return { me: { ...this.pub(meUser), followers, following, posts, mc: meUser.mc_uuid ? { id: meUser.mc_uuid, name: meUser.mc_name } : null }, admin, mod, ban, mute, tg, restored, notices };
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
        return this.op({ ...b, op: 'me' });
      }
      case 'link': {
        // привязка аккаунта Minecraft: воркер уже проверил его через сервер сессий Mojang (b.mc ставит только воркер)
        const n = need();
        if (n) return n;
        const mc = b.mc;
        if (!mc || !/^[0-9a-f]{32}$/.test(mc.id || '')) return { error: 'link_failed' };
        this.sql.exec('UPDATE users SET mc_uuid = ?, mc_name = ?, official = ? WHERE id = ?', mc.id, str(mc.name).slice(0, 16), mc.official ? 1 : 0, me);
        return this.op({ ...b, op: 'me' });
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
        return { me: this.op({ ...b, op: 'me' }).me, user: this.userCard(me, me, admin, mod) };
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
        const extra = tab === 'user' && page === 0 ? { user: this.userCard(str(b.user), me, admin, mod) } : {};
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
        const who = this.q('SELECT u.id, u.name, u.head, u.official, u.avatar, u.aparts, u.badges, (SELECT COUNT(*) FROM follows f WHERE f.author = u.id) AS followers FROM users u WHERE u.banned = 0 AND u.id != ? ORDER BY u.official DESC, followers DESC, u.created ASC LIMIT 5', me || '').map((u) => ({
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
        // размер куска выбирает клиент (4096…12288, по умолчанию 12288): чем меньше кусок,
        // тем надёжнее он доезжает до Cloudflare из России — соединения обрываются на больших телах
        const ps = Math.min(PART, Math.max(4096, Number(b.partSize) | 0)) || PART;
        const parts = Math.ceil(size / ps);
        // b.voice — аудио для чата (голосовое или файл): до 4 МБ, без размеров и без проверки магии JPEG/PNG
        const max = b.voice ? MAX_VOICE : MAX_IMG;
        if (size < 100 || size > max) return { error: 'img_size' };
        if (!this.act(me, b.voice ? 'msgup' : 'upload', admin)) return { error: 'limit' };
        const id = crypto.randomUUID().replace(/-/g, '').slice(0, 20);
        this.sql.exec('INSERT INTO uploads (id, owner, ts, size, parts, w, h, partsize) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, me, Date.now(), size, parts, b.voice ? 0 : Math.min(4096, Number(b.w) | 0), b.voice ? 0 : Math.min(4096, Number(b.h) | 0), ps);
        return { upload: id, part: ps, parts };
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
        if (bytes.length > PART || (idx < up.parts - 1 && bytes.length !== (up.partsize || PART))) return { error: 'bad_upload' };
        if (idx === 0 && up.w > 0 && up.h > 0 && !(bytes[0] === 0xff && bytes[1] === 0xd8) && !(bytes[0] === 0x89 && bytes[1] === 0x50)) return { error: 'img_type' };
        this.sql.exec('INSERT OR REPLACE INTO imgs (id, idx, data) VALUES (?, ?, ?)', up.id, idx, bytes.buffer);
        return { ok: true };
      }
      case 'post': {
        const n = need();
        if (n) return n;
        const article = !!b.article;
        const title = cleanText(str(b.title).replace(/\n/g, ' '), 100);
        const text = cleanText(b.text, article ? 8000 : 2000);
        const pack = b.pack ? packCode(b.pack) : '';
        if (pack && !this.one('SELECT 1 AS x FROM packs WHERE code = ?', pack)) return { error: 'no_pack' };
        if (!text && !b.upload && !pack) return { error: 'empty' };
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
        const row = this.one('INSERT INTO posts (author, ts, title, text, tags, article, img, iw, ih, parts, pack) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING *', me, Date.now(), title, text, tags, article ? 1 : 0, img.id, img.w, img.h, img.parts, pack);
        return { post: this.view(row, me) };
      }
      case 'delete': {
        const p = this.one('SELECT * FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { ok: true };
        if (p.author !== me && !admin) return { error: 'forbidden' };
        this.delPost(p);
        return { ok: true };
      }
      case 'remove': {
        // владелец удаляет чужой пост или статью с причиной — автор получит уведомление
        if (!admin) return { error: 'forbidden' };
        const p = this.one('SELECT * FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { ok: true };
        this.delPost(p);
        if (p.author !== me) this.notice(p.author, p.article ? 'deleted_article' : 'deleted_post', p.title || p.text.replace(/\s+/g, ' ').slice(0, 80), cleanText(b.reason, 200).replace(/\n+/g, ' '));
        return { ok: true };
      }
      case 'sanction':
      case 'unsanction': {
        // бан (Лента закрыта) или запрет публикаций (только смотреть): на время или навсегда
        if (!mod) return { error: 'forbidden' };
        const kind = b.kind === 'mute' ? 'mute' : b.kind === 'ban' ? 'ban' : '';
        const t = this.user(str(b.user));
        if (!kind || !t) return { error: 'not_found' };
        // себя, владельца нельзя; модератор не трогает других модераторов
        if (t.id === me || isOwner(t) || (!admin && this.badgesOf(t).includes('moderator'))) return { error: 'forbidden' };
        if (b.op === 'unsanction') {
          // модератор снимает только временные
          if (!admin && t[`${kind}_until`] >= FOREVER) return { error: 'forbidden' };
          const had = t[`${kind}_until`] > Date.now();
          this.setSanction(t, kind, 0, '');
          if (had) this.notice(t.id, kind === 'ban' ? 'unban' : 'unmute');
        } else {
          const dur = Math.floor(Number(b.dur) || 0);
          if (dur < 0 || (dur > 0 && dur < 60000)) return { error: 'bad_request' };
          if (!admin && (!dur || dur > MOD_MAX)) return { error: 'forbidden' };
          const until = dur ? Date.now() + Math.min(dur, 3650 * DAY) : FOREVER;
          const reason = cleanText(b.reason, 200).replace(/\n+/g, ' ');
          this.setSanction(t, kind, until, reason);
          this.notice(t.id, kind, '', reason, until);
        }
        return { user: this.userCard(t.id, me, admin, mod) };
      }
      case 'badges': {
        // значки выдаёт только владелец
        if (!admin) return { error: 'forbidden' };
        const t = this.user(str(b.user));
        if (!t) return { error: 'not_found' };
        const list = BADGES.filter((x) => Array.isArray(b.badges) && b.badges.includes(x));
        const had = this.badgesOf(t);
        this.sql.exec('UPDATE users SET badges = ? WHERE id = ?', list.join(' '), t.id);
        for (const x of list) if (!had.includes(x) && t.id !== me) this.notice(t.id, 'badge', x);
        return { user: this.userCard(t.id, me, admin, mod) };
      }
      case 'notices_seen': {
        if (!meUser) return { ok: true };
        this.sql.exec('UPDATE notices SET read = 1 WHERE user = ?', me);
        if (Math.random() < 0.05) this.sql.exec('DELETE FROM notices WHERE read = 1 AND ts < ?', Date.now() - 30 * DAY);
        return { ok: true };
      }
      /* ---------- друзья ---------- */
      case 'friends': {
        const n = need();
        if (n) return n;
        return this.friendsView(me);
      }
      case 'friend_add': {
        const n = need();
        if (n) return n;
        const name = str(b.name).replace(/^@/, '');
        const t = name ? this.one('SELECT id FROM users WHERE name_lc = ?', name.toLowerCase()) : null;
        if (!t) return { error: 'no_user' };
        if (t.id === me) return { error: 'self' };
        if (this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, t.id)) return { error: 'already' };
        if (this.one('SELECT COUNT(*) AS n FROM friends WHERE a = ?', me).n >= MAX_FRIENDS) return { error: 'limit' };
        if (this.one('SELECT 1 AS x FROM freqs WHERE src = ? AND dst = ?', t.id, me)) {
          this.makeFriends(me, t.id);
          this.tgSend(t.id, 'friends', 'friend_ok', { name: meUser.name });
        } else if (!this.one('SELECT 1 AS x FROM freqs WHERE src = ? AND dst = ?', me, t.id)) {
          if (!this.act(me, 'friend', admin)) return { error: 'limit' };
          this.sql.exec('INSERT INTO freqs (src, dst, ts) VALUES (?, ?, ?)', me, t.id, Date.now());
          this.tgSend(t.id, 'friends', 'friend_req', { name: meUser.name });
        }
        return this.friendsView(me);
      }
      case 'friend_answer': {
        const n = need();
        if (n) return n;
        const who = str(b.user);
        if (!this.one('SELECT 1 AS x FROM freqs WHERE src = ? AND dst = ?', who, me)) return this.friendsView(me);
        if (b.accept) {
          if (this.one('SELECT COUNT(*) AS n FROM friends WHERE a = ?', me).n >= MAX_FRIENDS) return { error: 'limit' };
          this.makeFriends(me, who);
          this.tgSend(who, 'friends', 'friend_ok', { name: meUser.name });
        } else this.sql.exec('DELETE FROM freqs WHERE src = ? AND dst = ?', who, me);
        return this.friendsView(me);
      }
      case 'friend_cancel': {
        const n = need();
        if (n) return n;
        this.sql.exec('DELETE FROM freqs WHERE src = ? AND dst = ?', me, str(b.user));
        return this.friendsView(me);
      }
      case 'friend_remove': {
        const n = need();
        if (n) return n;
        const who = str(b.user);
        this.sql.exec('DELETE FROM friends WHERE (a = ? AND b = ?) OR (a = ? AND b = ?)', me, who, who, me);
        return this.friendsView(me);
      }
      case 'pack_put': {
        // «Поделиться сборкой»: сохранить список и получить код
        const n = need();
        if (n) return n;
        const pack = cleanPack(b.pack);
        if (!pack) return { error: 'bad_pack' };
        const data = JSON.stringify(pack);
        if (data.length > 96000) return { error: 'bad_pack' };
        const hash = fnv(data);
        const had = this.q('SELECT code, data FROM packs WHERE owner = ? AND hash = ?', me, hash).find((r) => r.data === data);
        if (had) return { code: had.code, ...this.packCard(had.code) };
        if (!this.act(me, 'pack', admin)) return { error: 'limit' };
        let code = tgCode();
        while (this.one('SELECT 1 AS x FROM packs WHERE code = ?', code)) code = tgCode();
        this.sql.exec('INSERT INTO packs (code, owner, ts, name, mc, loader, n, hash, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', code, me, Date.now(), pack.name, pack.mc, pack.loader, pack.files.length, hash, data);
        return { code, ...this.packCard(code) };
      }
      case 'pack_get': {
        // по коду — любой лаунчер (профиль Ленты не нужен)
        const code = packCode(b.code);
        if (!CODE_RE.test(code)) return { error: 'no_pack' };
        if (!this.act(me || this.ip || 'anon', 'pack_get', false)) return { error: 'limit' };
        const r = this.one('SELECT * FROM packs WHERE code = ?', code);
        if (!r) return { error: 'no_pack' };
        const by = this.user(r.owner);
        return { code, ts: r.ts, by: by ? this.pub(by) : null, pack: JSON.parse(r.data) };
      }
      case 'pack_send': {
        // отправить сборку другу: появится у него во вкладке «Друзья» (и в Telegram)
        const n = need();
        if (n) return n;
        const code = packCode(b.code);
        const who = str(b.user);
        const pk = CODE_RE.test(code) ? this.one('SELECT name FROM packs WHERE code = ?', code) : null;
        if (!pk) return { error: 'no_pack' };
        if (!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, who)) return { error: 'not_friend' };
        if (this.one('SELECT 1 AS x FROM pinbox WHERE dst = ? AND code = ?', who, code)) return { ok: true };
        if (!this.act(me, 'pack_send', admin)) return { error: 'limit' };
        this.sql.exec('INSERT INTO pinbox (dst, src, code, ts) VALUES (?, ?, ?, ?)', who, me, code, Date.now());
        this.sql.exec('DELETE FROM pinbox WHERE dst = ? AND id NOT IN (SELECT id FROM pinbox WHERE dst = ? ORDER BY ts DESC LIMIT 50)', who, who);
        this.tgSend(who, 'friends', 'pack', { name: meUser.name, pack: pk.name });
        return { ok: true };
      }
      case 'pack_dismiss': {
        const n = need();
        if (n) return n;
        this.sql.exec('DELETE FROM pinbox WHERE id = ? AND dst = ?', Number(b.id) || 0, me);
        return this.friendsView(me);
      }
      /* ---------- чат с друзьями ---------- */
      case 'chat_get': {
        // переписка с другом: последние 120 сообщений (или старее по before), непрочитанные отмечаются
        const n = need();
        if (n) return n;
        const who = str(b.user);
        if (!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, who)) return { error: 'not_friend' };
        const u = this.user(who);
        if (!u) return { error: 'no_user' };
        if (!admin && !this.chatOk(me, 60)) return { error: 'limit' };
        const before = Number(b.before) | 0;
        const rows = before > 0
          ? this.q('SELECT * FROM msgs WHERE ((src = ? AND dst = ?) OR (src = ? AND dst = ?)) AND id < ? ORDER BY id DESC LIMIT 120', me, who, who, me, before)
          : this.q('SELECT * FROM msgs WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?) ORDER BY id DESC LIMIT 120', me, who, who, me);
        this.sql.exec('UPDATE msgs SET r = 1 WHERE dst = ? AND src = ? AND r = 0', me, who);
        return {
          user: this.pub(u),
          msgs: rows.reverse().map((r) => this.msgView(r, me)),
          total: this.one('SELECT COUNT(*) AS n FROM msgs WHERE (src = ? AND dst = ?) OR (src = ? AND dst = ?)', me, who, who, me).n,
          typing: this.isTyping(who, me),
        };
      }
      case 'chat_send': {
        // сообщение: текст, картинка (mid загрузки с размерами), голосовое или аудиофайл
        const n = need();
        if (n) return n;
        // повтор отправки после сетевого сбоя: тот же cid возвращает то же сообщение — дубли исключены
        const cid = str(b.cid).replace(/[^a-z0-9-]/gi, '').slice(0, 64);
        if (cid && this.msgCid && this.msgCid.get(me + '|' + cid)) return this.msgCid.get(me + '|' + cid);
        const who = str(b.user);
        if (!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, who)) return { error: 'not_friend' };
        if (!this.chatOk(me)) return { error: 'rate' };
        const kindRaw = str(b.kind);
        let kind = 'text';
        let body = '';
        let mid = '';
        let name = '';
        let w = 0;
        let h = 0;
        let dur = 0;
        let parts = 0;
        if (kindRaw === 'img' || kindRaw === 'voice' || kindRaw === 'audio') {
          kind = kindRaw;
          const up = this.one('SELECT * FROM uploads WHERE id = ? AND owner = ? AND used = 0', str(b.mid), me);
          if (!up) return { error: 'no_upload' };
          if (kind === 'img' && (up.w <= 0 || up.h <= 0)) return { error: 'bad_upload' };
          mid = up.id;
          name = clip(cleanText(str(b.name).replace(/\n/g, ' '), 100), 100);
          w = up.w;
          h = up.h;
          dur = Math.max(0, Math.min(3600, Number(b.dur) | 0));
          parts = up.parts;
        } else {
          body = cleanText(b.text, 2000);
          if (!body) return { error: 'empty' };
        }
        if (!this.act(me, kind === 'text' ? 'msg' : 'msgup', admin)) return { error: 'limit' };
        if (mid) this.sql.exec('UPDATE uploads SET used = 1 WHERE id = ?', mid);
        this.sql.exec("INSERT INTO msgs (src, dst, ts, kind, body, mid, name, w, h, dur, parts, r) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)", me, who, Date.now(), kind, body, mid, name, w, h, dur, parts);
        const row = this.one('SELECT * FROM msgs WHERE src = ? AND dst = ? ORDER BY id DESC LIMIT 1', me, who);
        this.typing.delete(me + '>' + who);
        this.chatPrune(me, who);
        // получателю — уведомление в Telegram (группа «friends», её можно выключить)
        this.tgSend(who, 'friends', 'msg', { name: meUser.name, text: kind === 'text' ? clip(body.replace(/\s+/g, ' '), 80) : kind === 'img' ? 'IMG' : 'VOICE' });
        const view = { msg: this.msgView(row, me) };
        if (cid) {
          if (!this.msgCid) this.msgCid = new Map();
          if (this.msgCid.size > 4000) this.msgCid.clear();
          this.msgCid.set(me + '|' + cid, view);
        }
        return view;
      }
      case 'chat_typing': {
        // «печатает…» — просто отметка в памяти, без записи в базу
        const n = need();
        if (n) return n;
        const who = str(b.user);
        if (!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, who)) return { error: 'not_friend' };
        this.setTyping(me, who);
        return { ok: true };
      }
      case 'chat_signal': {
        // служебное сообщение звонка (WebRTC offer/answer/ICE/bye) — тоже через переписку,
        // видно только двум участникам и только 1:1
        const n = need();
        if (n) return n;
        const who = str(b.user);
        if (!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, who)) return { error: 'not_friend' };
        if (!this.chatOk(me, 30)) return { error: 'rate' };
        if (!this.act(me, 'signal', admin)) return { error: 'limit' };
        const body = clip(String(b.body || ''), 16384);
        if (!body) return { error: 'empty' };
        this.sql.exec("INSERT INTO msgs (src, dst, ts, kind, body) VALUES (?, ?, ?, 'signal', ?)", me, who, Date.now(), body);
        const row = this.one('SELECT * FROM msgs WHERE src = ? AND dst = ? ORDER BY id DESC LIMIT 1', me, who);
        return { msg: this.msgView(row, me) };
      }
      case 'chat_del': {
        // удалить своё сообщение: у получателя останется «сообщение удалено»
        const n = need();
        if (n) return n;
        const who = str(b.user);
        const id = Number(b.id) | 0;
        const row = this.one('SELECT * FROM msgs WHERE id = ? AND src = ? AND dst = ?', id, me, who);
        if (!row) return { ok: true };
        if (row.mid) this.sql.exec('DELETE FROM imgs WHERE id = ?', row.mid);
        this.sql.exec("UPDATE msgs SET kind = 'del', body = '', mid = '', name = '', w = 0, h = 0, dur = 0, parts = 0 WHERE id = ?", id);
        return { ok: true };
      }
      case 'chat_react': {
        // реакция на сообщение чата (Telegram-style: тап по эмодзи — добавить/убрать свою)
        const n = need();
        if (n) return n;
        const who = str(b.user);
        if (!this.one('SELECT 1 AS x FROM friends WHERE a = ? AND b = ?', me, who)) return { error: 'not_friend' };
        if (!this.chatOk(me, 20)) return { error: 'rate' };
        const rid = Number(b.id) | 0;
        const emoji = str(b.emoji);
        if (!REACT_EMOJI.includes(emoji)) return { error: 'bad_emoji' };
        const row = this.one('SELECT * FROM msgs WHERE id = ? AND ((src = ? AND dst = ?) OR (src = ? AND dst = ?))', rid, me, who, who, me);
        if (!row || row.kind === 'del' || row.kind === 'signal') return { error: 'no_msg' };
        let arr = [];
        try {
          arr = JSON.parse(row.reacts || '[]');
        } catch {
          arr = [];
        }
        if (!Array.isArray(arr)) arr = [];
        const had = arr.length;
        arr = arr.filter((x) => !(x.u === me && x.e === emoji));
        if (arr.length === had && had < 24) arr.push({ u: me, e: emoji }); // не было — добавили; было — сняли; не больше 24 реакций на сообщение
        const mine = arr.some((x) => x.u === me && x.e === emoji);
        this.sql.exec('UPDATE msgs SET reacts = ? WHERE id = ?', JSON.stringify(arr), rid);
        return { ok: true, id: rid, emoji, mine, n: arr.length };
      }

      case 'presence': {
        // лаунчер открыт: «в сети», и во что играет (название установки и версия)
        if (!meUser) return { incoming: 0, online: 0, noProfile: true };
        // выход из лаунчера: сразу «не в сети» (время последнего визита сохраняется для «был(а) … назад»)
        if (b.off) {
          this.sql.exec("UPDATE users SET seen = ?, status = '' WHERE id = ?", Date.now() - ONLINE - 1000, me);
          return { ok: true };
        }
        const st = b.status && typeof b.status === 'object' ? { inst: clip(cleanText(b.status.inst, 40).replace(/\n/g, ' '), 40), mc: clip(str(b.status.mc), 20) } : null;
        if (st) {
          const loader = str(b.status.loader);
          if (/^(vanilla|fabric|quilt|forge|neoforge)$/.test(loader)) st.loader = loader;
          // адрес сервера для «Присоединиться» — только host[:port]; видят его только друзья
          const join = str(b.status.join).toLowerCase();
          if (join.length <= 260 && /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+(?::\d{1,5})?$/.test(join)) {
            st.join = join;
            if (b.status.coop) st.coop = true;
          }
        }
        this.sql.exec('UPDATE users SET seen = ?, status = ? WHERE id = ?', Date.now(), st && st.inst ? JSON.stringify(st) : '', me);
        const since = Date.now() - ONLINE;
        return {
          incoming: this.one('SELECT COUNT(*) AS n FROM freqs WHERE dst = ?', me).n,
          online: this.one('SELECT COUNT(*) AS n FROM friends f JOIN users u ON u.id = f.b WHERE f.a = ? AND u.seen > ?', me, since).n,
          chat: this.one("SELECT COUNT(*) AS n FROM msgs WHERE dst = ? AND r = 0 AND kind != 'signal'", me).n,
        };
      }
      /* ---------- Telegram: привязка (уведомления) и перенос профиля ---------- */
      case 'tg_start': {
        // воркер уже проверил, что бот настроен (b.tgOk ставит только он)
        if (!b.tgOk) return { error: 'no_tg' };
        if (!b.cme) return { error: 'forbidden' };
        const mode = b.mode === 'link' ? 'link' : 'restore';
        if (mode === 'link') {
          const n = need();
          if (n) return n;
          if (!meUser.mc_uuid) return { error: 'no_mc' };
        }
        if (!this.act(b.cme, 'login', false)) return { error: 'limit' };
        this.sql.exec('DELETE FROM logins WHERE ts < ?', Date.now() - 15 * 60000);
        let code = tgCode();
        while (this.one('SELECT 1 AS x FROM logins WHERE code = ?', code)) code = tgCode();
        this.sql.exec('INSERT INTO logins (code, cme, ts, mode, target) VALUES (?, ?, ?, ?, ?)', code, b.cme, Date.now(), mode, mode === 'link' ? me : '');
        return { code, mode };
      }
      case 'tg_poll': {
        // ответ достаётся только той копии лаунчера, что начала привязку или перенос
        const row = this.one('SELECT * FROM logins WHERE code = ? AND cme = ?', str(b.code).toUpperCase(), str(b.cme));
        if (!row) return { error: 'expired' };
        if (row.err) {
          this.sql.exec('DELETE FROM logins WHERE code = ?', row.code);
          return { error: row.err };
        }
        if (!row.token) {
          if (Date.now() - row.ts > 10 * 60000) {
            this.sql.exec('DELETE FROM logins WHERE code = ?', row.code);
            return { error: 'expired' };
          }
          return { wait: true };
        }
        this.sql.exec('DELETE FROM logins WHERE code = ?', row.code);
        const acc = this.one('SELECT * FROM accounts WHERE tg = ?', row.tg);
        if (row.mode === 'link') return { linked: true, tg: { name: acc?.tg_name || '', friends: true, comments: true } };
        const u = acc ? this.user(acc.me) : null;
        return { token: row.token, me: u ? this.pub(u) : null };
      }
      case 'tg_unlink': {
        // отвязать Telegram: уведомления больше не приходят, перенесённые копии теряют профиль
        const n = need();
        if (n) return n;
        this.sql.exec('DELETE FROM accounts WHERE me = ?', me);
        this.sql.exec('DELETE FROM sessions WHERE me = ?', me);
        return { ok: true };
      }
      case 'tg_notify': {
        const n = need();
        if (n) return n;
        const off = [b.friends === false && 'friends', b.comments === false && 'comments'].filter(Boolean).join(',');
        this.sql.exec('UPDATE accounts SET notify_off = ? WHERE me = ?', off, me);
        return { ok: true };
      }
      case 'logout': {
        // выйти из перенесённого профиля на этой копии лаунчера (вернётся свой профиль, если был)
        if (b.sess) this.sql.exec('DELETE FROM sessions WHERE hash = ?', b.sess);
        return { ok: true };
      }
      case 'logout_all': {
        if (b.sess) this.sql.exec('DELETE FROM sessions WHERE me = ?', me);
        return { ok: true };
      }
      case 'like': {
        const n = need();
        if (n) return n;
        const p = this.one('SELECT id, author, title, text FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { error: 'not_found' };
        const has = !!this.one('SELECT 1 AS x FROM likes WHERE post = ? AND user = ?', p.id, me);
        if (b.on && !has && p.author !== me) this.likeNote(p, meUser.name);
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
        const p = this.one('SELECT id, author, title, text FROM posts WHERE id = ?', Number(b.id));
        if (!p) return { error: 'not_found' };
        if (!this.act(me, 'comment', admin)) return { error: 'limit' };
        if (p.author !== me) this.tgSend(p.author, 'comments', 'comment', { name: meUser.name, post: clip(p.title || p.text.replace(/\s+/g, ' '), 60), text: clip(text.replace(/\s+/g, ' '), 300) });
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
        // владелец: скрыть / вернуть пост; старый способ блокировки (= бан навсегда / снять бан)
        if (!admin) return { error: 'forbidden' };
        if (b.post) this.sql.exec('UPDATE posts SET hidden = ?, reports = 0 WHERE id = ?', b.hide ? 1 : 0, Number(b.post));
        if (b.user) {
          const t = this.user(str(b.user));
          if (t && !isOwner(t) && t.id !== me) this.setSanction(t, 'ban', b.ban ? FOREVER : 0, '');
        }
        return { ok: true };
      }
      default:
        return { error: 'bad_op' };
    }
  }

  /** страница профиля: обложка, «о себе», дата регистрации, статистика, популярные посты, закреплённый пост */
  userCard(id, me, admin = false, mod = admin) {
    const u = this.one('SELECT * FROM users WHERE id = ?', id);
    if (!u) return null;
    const vis = admin || id === me ? '' : ' AND hidden = 0';
    const pin = u.pinned ? this.one(`SELECT * FROM posts WHERE id = ? AND author = ?${vis}`, u.pinned, id) : null;
    return {
      ...this.pub(u),
      created: u.created,
      bio: u.bio || '',
      banner: u.banner ? { id: u.banner, w: u.bw, h: u.bh, parts: u.bparts } : undefined,
      banned: mod && u.ban_until > Date.now() ? true : undefined,
      // модераторам — действующие наказания (чтобы снять)
      ...(mod ? { sanctions: { ban: u.ban_until > Date.now() ? { until: u.ban_until, reason: u.ban_reason } : null, mute: u.mute_until > Date.now() ? { until: u.mute_until, reason: u.mute_reason } : null } } : {}),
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
    if (url.pathname === '/tg') return Response.json(await this.tgConfirm(b || {}));
    try {
      this.out = [];
      const res = this.op(this.ident(b || {}));
      if (this.out.length && res && typeof res === 'object') res._tg = this.out.slice(0, 20);
      this.out = null;
      return Response.json(res);
    } catch (e) {
      this.out = null;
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

/** ничто не должно висеть вечно: лимитер и Durable Object обязаны ответить за отведённое время */
function race(p, ms, msg) {
  return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(msg)), ms))]);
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
export async function feedRoute(request, env, url, cors, ec) {
  if (!env.FEED) return gzJson({ error: 'no_feed', message: 'Feed is not set up on this server.' }, 503, cors);
  if (url.pathname === '/v1/feed/img' && request.method === 'GET') {
    const id = (url.searchParams.get('id') || '').replace(/[^a-f0-9]/g, '').slice(0, 20);
    const part = Math.max(0, Math.min(100, Number(url.searchParams.get('part')) | 0));
    try {
      const r = await race(stub(env).fetch(`https://feed/img?id=${id}&part=${part}`), 15000, 'img slow');
      return new Response(r.body, { status: r.status, headers: { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'public, max-age=31536000, immutable', ...cors } });
    } catch {
      return gzJson({ error: 'server', message: 'Feed is busy, try again.' }, 500, cors);
    }
  }
  if (url.pathname !== '/v1/feed' || request.method !== 'POST') return gzJson({ error: 'not_found' }, 404, cors);
  const client = request.headers.get('X-Neo-Client') || '';
  if (!/^[0-9a-f-]{36}$/i.test(client)) return gzJson({ error: 'client', message: 'Only Neo Launcher can use this server.' }, 403, cors);
  let b;
  try {
    b = await readGz(request);
  } catch {
    return gzJson({ error: 'bad_body' }, 400, cors);
  }
  if (env.LIMITER && b && b.op !== 'part') {
    // куски картинок/аудио не считаются в минутный лимит: публикация одной картинки — это до 35 запросов подряд,
    // лимитер резал их на фоне обычного трафика лаунчера (чат-поллинг, счётчики) — пост с картинкой «не отправлялся».
    // Защита остаётся: 64 КБ на запрос, суточный лимит загрузок, кусок принимается только к своей живой загрузке.
    try {
      const { success } = await race(env.LIMITER.limit({ key: `feed:${client}` }), 5000, 'limiter timeout');
      if (!success) return gzJson({ error: 'rate', message: 'Too many requests, wait a minute.' }, 429, cors);
    } catch {
      /* лимитер не ответил вовремя — пропускаем проверку, чтобы Лента не висла */
    }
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
  // аккаунт Neo: лаунчер присылает токен входа, в базе хранится только его хэш
  const token = request.headers.get('X-Neo-Session') || '';
  const sess = /^[0-9a-f]{64}$/.test(token) ? await sha(token) : token ? 'bad' : '';
  let tgOk = false;
  let bot = '';
  if (b && b.op === 'tg_start') {
    if (!env.TG_BOT_TOKEN) return gzJson({ error: 'no_tg', message: 'Telegram login is not set up on this server.' }, 200, cors);
    try {
      bot = await tgReady(env, url.origin);
      tgOk = true;
    } catch (e) {
      return gzJson({ error: 'no_tg', message: String(e?.message || e).slice(0, 160) }, 200, cors);
    }
  }
  const owners = String(env.OFFICIAL_MC || 'bbcbab4f289845a28b9950be004219a1').split(',').map((x) => x.trim().toLowerCase().replace(/-/g, '')).filter(Boolean);
  // служебные поля ставит только воркер (то, что прислал лаунчер с такими именами, перезаписывается)
  let data;
  let st = 200;
  try {
    // Durable Object должен ответить за 25 с: зависший инстанс — быстрая внятная ошибка вместо вечной загрузки у лаунчера
    const r = await race(stub(env).fetch('https://feed/', { method: 'POST', body: JSON.stringify({ ...b, me, admin, ip, mc, sess, owners, tgOk, cme: undefined, acct: undefined, bad: undefined }) }), 25000, 'feed slow');
    st = r.status;
    data = await r.json().catch(() => ({ error: 'server' }));
  } catch {
    return gzJson({ error: 'server', message: 'Feed is busy, try again.' }, 500, cors);
  }
  if (tgOk && data.code) {
    data.bot = bot;
    data.url = `https://t.me/${bot}?start=${data.code}`;
    // приложение Telegram открывается напрямую, без сайта t.me
    data.deep = `tg://resolve?domain=${bot}&start=${data.code}`;
  }
  // уведомления в Telegram — после ответа (лаунчер их не видит и не ждёт)
  const out = Array.isArray(data._tg) ? data._tg : [];
  delete data._tg;
  if (out.length && env.TG_BOT_TOKEN) {
    const send = Promise.all(out.map((m) => tgApi(env, 'sendMessage', { chat_id: m.chat, text: m.text, disable_web_page_preview: true }).catch(() => {})));
    if (ec && ec.waitUntil) ec.waitUntil(send);
    else await send;
  }
  return gzJson(data, st, cors);
}

/* ---------- Telegram-бот: привязка, перенос профиля, уведомления ---------- */
const tgBase = (env) => env.TG_API || 'https://api.telegram.org';
async function tgApi(env, method, body) {
  const r = await fetch(`${tgBase(env)}/bot${env.TG_BOT_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  const d = await r.json().catch(() => ({}));
  if (!d.ok) throw new Error(`Telegram ${method}: ${d.description || r.status}`);
  return d.result;
}
/** секрет вебхука: Telegram присылает его в каждом запросе к /v1/tg/hook */
const tgSecret = async (token) => (await sha(`neo-tg-hook:${token}`)).slice(0, 48);
let tgCache = null;
/** имя бота и вебхук (один раз на запуск воркера; setWebhook можно вызывать повторно) */
async function tgReady(env, origin) {
  const key = `${env.TG_BOT_TOKEN}|${origin}`;
  if (tgCache && tgCache.key === key) return tgCache.bot;
  const me = await tgApi(env, 'getMe');
  await tgApi(env, 'setWebhook', { url: `${origin}/v1/tg/hook`, secret_token: await tgSecret(env.TG_BOT_TOKEN), allowed_updates: ['message'], drop_pending_updates: true });
  tgCache = { key, bot: me.username };
  return me.username;
}
const TG_TEXT = {
  ru: {
    link: (n) => `✅ Telegram привязан к профилю «${n}» в Neo Launcher.\n\nСюда будут приходить уведомления: заявки в друзья, комментарии к вашим постам и решения модераторов. Выключить их можно в лаунчере: «Аккаунты» → «Telegram».\n\nНа другом ПК нажмите там «Перенести профиль через Telegram» — и профиль окажется на нём.`,
    restore: (n) => `✅ Профиль «${n}» перенесён на этот ПК. Вернитесь в лаунчер.`,
    expired: '⌛ Код не найден или устарел. Начните заново в лаунчере.',
    limit: '⏳ Слишком много попыток. Попробуйте завтра.',
    no_mc: 'Сначала привяжите аккаунт Microsoft к профилю Ленты (Лента → ваш профиль → «Привязать аккаунт Minecraft»), потом привяжите Telegram.',
    tg_taken: (n) => `Этот Telegram уже привязан к другому профилю${n ? ` («${n}»)` : ''}. Отвяжите его там («Аккаунты» → «Telegram» → «Отвязать») или используйте другой Telegram.`,
    no_link: 'Этот Telegram не привязан ни к одному профилю. Сначала привяжите его на ПК, где ваш профиль: «Аккаунты» → «Telegram» → «Привязать Telegram».',
    same_pc: (n) => `Профиль «${n}» и так на этом ПК — переносить не нужно.`,
    help: 'Это бот Neo Launcher: уведомления и перенос профиля Ленты на другой ПК.\n\nОткройте лаунчер → «Аккаунты» → «Telegram». Если лаунчер показал код из 8 символов — просто отправьте его сюда.',
  },
  en: {
    link: (n) => `✅ Telegram is linked to the “${n}” profile in Neo Launcher.\n\nYou'll get notifications here: friend requests, comments on your posts and moderator decisions. Turn them off in the launcher: Accounts → Telegram.\n\nOn another PC press “Move profile via Telegram” there, and the profile will move to it.`,
    restore: (n) => `✅ The “${n}” profile is now on this PC. Go back to the launcher.`,
    expired: '⌛ Code not found or expired. Start again in the launcher.',
    limit: '⏳ Too many attempts. Try again tomorrow.',
    no_mc: 'First link your Microsoft account to your Feed profile (Feed → your profile → “Link Minecraft account”), then link Telegram.',
    tg_taken: (n) => `This Telegram is already linked to another profile${n ? ` (“${n}”)` : ''}. Unlink it there (Accounts → Telegram → Unlink) or use another Telegram.`,
    no_link: 'This Telegram is not linked to any profile. First link it on the PC with your profile: Accounts → Telegram → Link Telegram.',
    same_pc: (n) => `The “${n}” profile is already on this PC — nothing to move.`,
    help: 'This is the Neo Launcher bot: notifications and moving your Feed profile to another PC.\n\nOpen the launcher → Accounts → Telegram. If the launcher shows an 8-character code, just send it here.',
  },
};
/** «до 21.12.2026, 18:00 (МСК)» */
function tgUntil(lang, until) {
  if (until >= FOREVER) return lang === 'ru' ? 'навсегда' : 'forever';
  const d = new Date(Number(until) + 3 * 3600000);
  const p = (x) => String(x).padStart(2, '0');
  const t = `${p(d.getUTCDate())}.${p(d.getUTCMonth() + 1)}.${d.getUTCFullYear()}, ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
  return lang === 'ru' ? `до ${t} (МСК)` : `until ${t} (Moscow time)`;
}
/** текст уведомления в Telegram */
function tgNotifyText(lang, kind, p) {
  const ru = lang !== 'en';
  const why = p.reason ? (ru ? `\nПричина: ${p.reason}` : `\nReason: ${p.reason}`) : '';
  const badge = (x) => (x === 'moderator' ? (ru ? 'Модератор' : 'Moderator') : ru ? 'Тестер' : 'Tester');
  switch (kind) {
    case 'friend_req':
      return ru ? `👋 ${p.name} хочет добавить вас в друзья. Ответить — в Neo Launcher, вкладка «Друзья».` : `👋 ${p.name} wants to be your friend. Answer in Neo Launcher, Friends tab.`;
    case 'pack':
      return ru ? `📦 ${p.name} поделился(-ась) с вами сборкой «${p.pack}». Установить — в Neo Launcher, вкладка «Друзья».` : `📦 ${p.name} shared the modpack “${p.pack}” with you. Install it in Neo Launcher, Friends tab.`;
    case 'msg':
      if (p.text === 'IMG') return ru ? `🖼 ${p.name} прислал(а) изображение в чат — Neo Launcher, «Друзья».` : `🖼 ${p.name} sent you an image in chat — Neo Launcher, Friends.`;
      if (p.text === 'VOICE') return ru ? `🎤 ${p.name} прислал(а) аудио в чат — Neo Launcher, «Друзья».` : `🎤 ${p.name} sent you audio in chat — Neo Launcher, Friends.`;
      return ru ? `💬 ${p.name}: ${p.text}` : `💬 ${p.name}: ${p.text}`;
    case 'friend_ok':
      return ru ? `🤝 ${p.name} теперь ваш друг в Neo Launcher.` : `🤝 ${p.name} is now your friend in Neo Launcher.`;
    case 'comment':
      return ru ? `💬 ${p.name} прокомментировал(а) ваш пост «${p.post}»:\n${p.text}` : `💬 ${p.name} commented on your post “${p.post}”:\n${p.text}`;
    case 'like': {
      const more = p.more > 0 ? (ru ? ` и ещё ${p.more}` : ` and ${p.more} more`) : '';
      return ru ? `❤️ ${p.name}${more} оценили ваш пост «${p.post}».` : `❤️ ${p.name}${more} liked your post “${p.post}”.`;
    }
    case 'ban':
      return (ru ? `⛔ Вы забанены в Ленте Neo Launcher ${tgUntil(lang, p.until)}.` : `⛔ You are banned from the Neo Launcher Feed ${tgUntil(lang, p.until)}.`) + why;
    case 'mute':
      return (ru ? `🔇 Вам запрещено публиковать в Ленте Neo Launcher ${tgUntil(lang, p.until)}. Читать Ленту можно.` : `🔇 You can't publish in the Neo Launcher Feed ${tgUntil(lang, p.until)}. You can still read it.`) + why;
    case 'unban':
      return ru ? '✅ Бан в Ленте снят — добро пожаловать обратно!' : '✅ Your Feed ban has been lifted — welcome back!';
    case 'unmute':
      return ru ? '✅ Запрет на публикации в Ленте снят.' : '✅ You can publish in the Feed again.';
    case 'badge':
      return ru ? `🏅 Вам выдан значок «${badge(p.text)}» в Ленте Neo Launcher.` : `🏅 You've been given the “${badge(p.text)}” badge in the Neo Launcher Feed.`;
    case 'deleted_post':
      return (ru ? `🗑 Ваш пост «${p.text}» удалён администрацией.` : `🗑 Your post “${p.text}” was removed by the admins.`) + why;
    case 'deleted_article':
      return (ru ? `🗑 Ваша статья «${p.text}» удалена администрацией.` : `🗑 Your article “${p.text}” was removed by the admins.`) + why;
    default:
      return '';
  }
}
/** POST /v1/tg/hook — сообщения боту от Telegram */
export async function tgRoute(request, env) {
  if (!env.TG_BOT_TOKEN || !env.FEED || request.method !== 'POST') return new Response('not found', { status: 404 });
  if ((request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '') !== (await tgSecret(env.TG_BOT_TOKEN))) return new Response('forbidden', { status: 403 });
  let u;
  try {
    u = await request.json();
  } catch {
    return new Response('ok');
  }
  const m = u && u.message;
  if (!m || !m.from || !m.chat || m.chat.type !== 'private' || m.from.is_bot) return new Response('ok');
  const L = TG_TEXT[/^(ru|uk|be|kk)/.test(String(m.from.language_code || '')) ? 'ru' : 'en'];
  const lang = /^(ru|uk|be|kk)/.test(String(m.from.language_code || '')) ? 'ru' : 'en';
  // код: «/start ABCD2345» (ссылка из лаунчера) или просто «ABCD2345» (набран вручную, регистр и пробелы не важны)
  const raw = String(m.text || '').trim();
  const mm = /^\/start(?:\s+(\S+))?$/i.exec(raw);
  const typed = (mm ? mm[1] || '' : raw).replace(/[\s-]/g, '').toUpperCase();
  let text = L.help;
  if (typed && (mm || typed.length === 8)) {
    const name = m.from.username ? `@${m.from.username}` : [m.from.first_name, m.from.last_name].filter(Boolean).join(' ');
    const r = await stub(env).fetch('https://feed/tg', { method: 'POST', body: JSON.stringify({ code: typed, tg: String(m.from.id), name, lang }) });
    const d = await r.json().catch(() => ({}));
    const t = d.ok ? L[d.kind] : L[d.error] || L.expired;
    text = typeof t === 'function' ? t(d.name || '') : t;
  }
  try {
    await tgApi(env, 'sendMessage', { chat_id: m.chat.id, text });
  } catch {
    /* ответ боту не ушёл — вход всё равно засчитан */
  }
  return new Response('ok');
}
