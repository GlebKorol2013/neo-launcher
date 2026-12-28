/*
 * Лента: запросы к серверу Neo Launcher (тот же воркер, что у помощника).
 * Запросы и ответы — сжатые и маленькие; картинки качаются и загружаются кусками по 12 КБ,
 * каждый кусок — отдельным соединением (в России соединения с Cloudflare обрываются примерно после 16 КБ).
 * Скачанные картинки хранятся на диске (cache/feed) — второй раз не качаются.
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const zlib = require('zlib');
const U = require('./util.cjs');
const P = require('./paths.cjs');
const store = require('./store.cjs');
const AI = require('./assistant.cjs');
const crypto = require('crypto');

const PART = 12 * 1024;
/** свои загрузки режем на куски вдвое меньше: тела по 12+ КБ на пути к Cloudflare из России доезжают не всегда */
const PART_UPLOAD = 6 * 1024;

function base() {
  const b = AI.serverUrl();
  if (!b) throw U.err('feed.noServer');
  return b;
}

/* профиль, перенесённый с другого ПК через Telegram: токен сессии хранится зашифрованным (safeStorage),
   отдельно от настроек — в окно лаунчера он не попадает */
const sessFile = () => path.join(P.root(), 'feed-session.dat');
let sess = null;
function session() {
  if (sess === null) {
    try {
      sess = store.dec(fs.readFileSync(sessFile(), 'utf8').trim());
    } catch {
      sess = '';
    }
    if (!/^[0-9a-f]{64}$/.test(sess)) sess = '';
  }
  return sess;
}
function setSession(token) {
  sess = token || '';
  try {
    if (sess) fs.writeFileSync(sessFile(), store.enc(sess));
    else fs.rmSync(sessFile(), { force: true });
  } catch {
    /* не удалось сохранить — профиль продержится до перезапуска */
  }
}

async function headers() {
  const conf = await store.getConfig();
  const h = { 'X-Neo-Client': await AI.clientId() };
  const key = String(conf.feedAdminKey || '').trim();
  if (key) h['X-Neo-Admin'] = key;
  if (session()) h['X-Neo-Session'] = session();
  return h;
}

/** служебные операции сервера — окну лаунчера напрямую недоступны (есть отдельные функции ниже) */
const INTERNAL = ['tg_poll', 'tg_start', 'logout', 'logout_all'];
/** ответы бота, которые окно показывает само (не исключение) */
const TG_ERR = ['no_tg', 'no_mc', 'no_profile', 'expired', 'tg_taken', 'no_link', 'same_pc', 'limit'];

/** Один запрос к ленте: { op, ... } → ответ сервера (ошибка сервера — исключение с кодом feed.*) */
async function call(body, attempt = 0) {
  if (!body || typeof body.op !== 'string') throw U.err('feed.failed', { reason: 'bad request' });
  if (INTERNAL.includes(body.op)) throw U.err('feed.failed', { reason: 'bad request' });
  return raw(body, attempt);
}

async function raw(body, attempt = 0, soft = false) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const r = await AI.post(`${base()}/v1/feed`, await headers(), body, ctrl.signal, true);
    // ответ не дошёл целиком / не распаковался — не выдаём его за пустой: повторяем один раз, потом ошибка
    if (!r.data || typeof r.data !== 'object' || Array.isArray(r.data)) {
      // повторяем только чтение: пост/лайк мог уже пройти, повтор дал бы дубль
      if (attempt < 1 && ['me', 'list', 'get', 'side', 'comments'].includes(body.op)) {
        clearTimeout(timer);
        await U.sleep(400);
        return raw(body, attempt + 1, soft);
      }
      throw U.err('feed.failed', { reason: `bad response (HTTP ${r.status})` });
    }
    const d = r.data;
    if (d.error === 'bad_op') throw U.err('feed.e.old_server', { op: body.op });
    // перенесённый профиль отвязан или вышли на другом ПК: возвращаемся к своему профилю и повторяем
    // (сервер отклонил запрос до выполнения — повтор безопасен)
    if (d.error === 'session' && session() && attempt < 2) {
      setSession('');
      clearTimeout(timer);
      return raw(body, attempt + 1, soft);
    }
    if (soft && TG_ERR.includes(d.error)) return d;
    if (d.error) {
      const known = ['link_failed', 'no_profile', 'name_taken', 'bad_name', 'limit', 'banned', 'muted', 'empty', 'no_title', 'img_size', 'img_type', 'forbidden', 'not_found', 'rate', 'no_feed', 'no_user', 'self', 'already', 'not_friend', 'no_pack', 'bad_pack', 'no_user', 'no_upload', 'rate'];
      const e = U.err(known.includes(d.error) ? `feed.e.${d.error}` : 'feed.failed', { reason: String(d.message || d.error).slice(0, 160) });
      if (d.until) e.until = d.until;
      throw e;
    }
    if (!r.ok) throw U.err('feed.failed', { reason: `HTTP ${r.status}` });
    return d;
  } catch (e) {
    if (ctrl.signal.aborted) throw U.err('err.timeout', { sec: 30, url: 'feed' });
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** сбой, который имеет смысл повторить: сеть или таймаут; ошибки сервера (feed.*) детерминированные */
const transient = (e) => U.isNetworkError(e) || U.isTimeout(e) || e.i18nKey === 'err.timeout';

/** call с тихими повторами при сетевых сбоях */
async function callRetry(body, tries = 3) {
  for (let t = 0; ; t++) {
    try {
      return await call(body);
    } catch (e) {
      if (t >= tries - 1 || !transient(e)) throw e;
      await U.sleep(800 * (t + 1));
    }
  }
}

/** Небольшой запрос новым соединением (без keep-alive): GET куска картинки или POST куска загрузки */
function fresh(url, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method, agent: false, headers: { 'User-Agent': U.UA, Connection: 'close', ...headers, ...(body ? { 'Content-Length': body.length } : {}) }, timeout: 20000 }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode || 0, headers: res.headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      await U.sleep(400 * (i + 1));
    }
  }
  throw last;
}

const cacheDir = () => path.join(P.cache(), 'feed');
const inflight = new Map();

/** Картинка поста → data:URL (с диска, иначе кусками с сервера) */
/** MIME по первым байтам: PNG, JPEG, WebM, OGG, MP3, WAV или MP4/M4A */
function sniffMime(b) {
  if (b.length > 4 && b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b.length > 2 && b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'audio/webm';
  if (b.length > 4 && b[0] === 0x4f && b[1] === 0x67 && b[2] === 0x67 && b[3] === 0x53) return 'audio/ogg';
  if (b.length > 3 && b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) return 'audio/mpeg';
  if (b.length > 2 && b[0] === 0xff && (b[1] & 0xe0) === 0xe0) return 'audio/mpeg';
  if (b.length > 12 && b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WAVE') return 'audio/wav';
  if (b.length > 12 && b.toString('ascii', 4, 8) === 'ftyp') return 'audio/mp4';
  return 'application/octet-stream';
}

async function image({ id, parts }) {
  id = String(id || '').replace(/[^a-f0-9]/g, '').slice(0, 20);
  parts = Math.max(1, Math.min(700, Number(parts) | 0));
  if (!id) throw U.err('feed.failed', { reason: 'bad image' });
  const file = path.join(cacheDir(), `${id}.img`);
  try {
    const b = await fs.promises.readFile(file);
    return `data:${sniffMime(b)};base64,${b.toString('base64')}`;
  } catch {
    /* качаем */
  }
  if (inflight.has(id)) return inflight.get(id);
  const job = (async () => {
    const b0 = base();
    const out = new Array(parts);
    let next = 0;
    // три куска одновременно
    await Promise.all(
      Array.from({ length: Math.min(6, parts) }, async () => {
        while (next < parts) {
          const i = next++;
          out[i] = await withRetry(async () => {
            const r = await fresh(`${b0}/v1/feed/img?id=${id}&part=${i}`);
            if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
            return r.body;
          });
        }
      }),
    );
    const b = Buffer.concat(out);
    await fs.promises.mkdir(cacheDir(), { recursive: true });
    await fs.promises.writeFile(file, b);
    return `data:${sniffMime(b)};base64,${b.toString('base64')}`;
  })();
  inflight.set(id, job);
  try {
    return await job;
  } finally {
    inflight.delete(id);
  }
}

/** отправить файл кусками по 12 КБ (картинки и аудио идут одним путём); onProgress(готово, всего) — для полосы прогресса */
async function sendParts(start, buf, onProgress) {
  const b0 = base();
  const hdr = await headers();
  const parts = Number(start.parts) || Math.ceil(buf.length / PART);
  const size = Number(start.part) || PART;
  let next = 0;
  let done = 0;
  const worker = async () => {
    while (next < parts) {
      const i = next++;
      const data = buf.subarray(i * size, (i + 1) * size).toString('base64');
      // «rate» (старый сервер без послабления для кусков): ждём скольжения минутного окна, а не долбимся впустую
      let rate = false;
      let lastErr = null;
      let ok = false;
      for (let t = 0; t < 5 && !ok; t++) {
        try {
          const body = zlib.gzipSync(Buffer.from(JSON.stringify({ op: 'part', upload: start.upload, idx: i, data })));
          const r = await fresh(`${b0}/v1/feed`, { method: 'POST', headers: { ...hdr, 'Content-Type': 'application/octet-stream', 'X-Neo-Body': 'gzip' }, body });
          let d = {};
          try {
            d = JSON.parse(zlib.gunzipSync(r.body).toString('utf8'));
          } catch {
            /* не JSON */
          }
          rate = d.error === 'rate';
          if (r.status !== 200 || !d.ok) throw U.err('feed.failed', { reason: String(d.error || `HTTP ${r.status}`) });
          ok = true;
        } catch (e) {
          lastErr = e;
          if (t < 4) await U.sleep(rate ? 6100 : 400 * (t + 1));
        }
      }
      if (!ok) throw lastErr;
      done++;
      try {
        if (onProgress) onProgress(done, parts);
      } catch {
        /* окно закрылось — не важно */
      }
    }
  };
  // четыре куска одновременно: медиа из десятков мелких кусков больше не едет по одному
  const runners = Array.from({ length: Math.min(4, parts) }, () => worker().catch((e) => e));
  const results = await Promise.all(runners);
  const firstErr = results.find((x) => x instanceof Error);
  if (firstErr) throw firstErr;
}

/** Загрузка картинки (data:URL JPEG/PNG, уже уменьшенной в окне) → id загрузки для поста */
async function upload({ dataUrl, w, h }, onProgress) {
  const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) throw U.err('feed.e.img_type');
  const buf = Buffer.from(m[2], 'base64');
  const start = await callRetry({ op: 'upload', size: buf.length, w: Number(w) | 0, h: Number(h) | 0, partSize: PART_UPLOAD });
  await sendParts(start, buf, onProgress);
  // своя картинка — сразу в кэш (после публикации не качается заново)
  return { upload: start.upload, size: buf.length };
}

/**
 * Медиа для чата: kind 'img' — JPEG/PNG до 420 КБ (с размерами), 'voice'/'audio' — аудио до 4 МБ.
 * name — имя файла для аудиофайла; dur — длительность голосового в секундах.
 */
async function uploadMedia({ dataUrl, kind, name, w, h, dur }) {
  const m = /^data:(image\/(jpeg|png)|audio\/[\w.+-]*);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) throw U.err('feed.e.img_type');
  const isImg = !!m[2];
  const want = String(kind) === 'img' ? 'img' : 'voice';
  if ((want === 'img') !== isImg) throw U.err('feed.e.img_type');
  const buf = Buffer.from(m[3], 'base64');
  const start = await callRetry({ op: 'upload', size: buf.length, w: isImg ? Number(w) | 0 : 0, h: isImg ? Number(h) | 0 : 0, voice: !isImg, partSize: PART_UPLOAD });
  await sendParts(start, buf);
  return { upload: start.upload, size: buf.length, kind: want, dur: Math.max(0, Math.min(3600, Number(dur) | 0)), name: String(name || '').slice(0, 100) };
}

/** после публикации: картинка уже есть локально */
async function remember({ id, dataUrl }) {
  const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(String(dataUrl || ''));
  id = String(id || '').replace(/[^a-f0-9]/g, '').slice(0, 20);
  if (!m || !id) return false;
  await fs.promises.mkdir(cacheDir(), { recursive: true });
  await fs.promises.writeFile(path.join(cacheDir(), `${id}.img`), Buffer.from(m[2], 'base64'));
  return true;
}

/** медиа чата (картинка или аудио) — тот же путь, что у картинок ленты */
const fetchMedia = ({ id, parts }) => image({ id, parts });

/** PEM от Mojang → DER (заголовки у Mojang «RSA …», а внутри обычно PKCS#8 / X.509 — пробуем оба) */
const pemDer = (pem) => Buffer.from(String(pem || '').replace(/-----[^-]+-----/g, '').replace(/\s+/g, ''), 'base64');
function pemKey(pem, priv) {
  const der = pemDer(pem);
  const types = priv ? ['pkcs8', 'pkcs1'] : ['spki', 'pkcs1'];
  for (const type of types) {
    try {
      return priv ? crypto.createPrivateKey({ key: der, format: 'der', type }) : crypto.createPublicKey({ key: der, format: 'der', type });
    } catch {
      /* другой формат */
    }
  }
  throw U.err('feed.e.link_failed', { reason: 'bad Mojang key' });
}
/** «2026-12-01T10:00:00.123456Z» → мс (как Instant.toEpochMilli в Java: лишние знаки отбрасываются) */
function isoMs(s) {
  const m = /^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.(\d+))?(Z|[+-]\d\d:?\d\d)$/.exec(String(s || ''));
  if (!m) return NaN;
  return Date.parse(m[1] + m[3]) + Number(((m[2] || '') + '000').slice(0, 3));
}

/**
 * Привязать аккаунт Microsoft (Minecraft) к профилю ленты — по нему ставится синяя галочка.
 * Mojang не отвечает серверам Cloudflare, поэтому проверка офлайн: лаунчер берёт сертификат игрока у Mojang
 * и подписывает им вызов; сервер ленты сверяет подпись Mojang по её открытым ключам. Токен никуда не уходит.
 */
async function link(accountId) {
  const acc = accountId ? await store.getRaw(String(accountId)) : null;
  if (!acc || acc.type !== 'microsoft') throw U.err('feed.e.link_ms');
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex');
  const me = 'u' + sha(`neo-feed:${(await AI.clientId()).toLowerCase()}`).slice(0, 16);
  const nonce = `${Date.now()}.${crypto.randomBytes(16).toString('hex')}`;
  const Auth = require('./auth.cjs');
  const { acc: fresh, cert } = await Auth.playerCertificate(acc.id);
  const uuid = String(fresh.uuid || '').replace(/-/g, '').toLowerCase();
  const priv = pemKey(cert.keyPair.privateKey, true);
  const pub = pemKey(cert.keyPair.publicKey || '', false);
  const spki = pub.export({ format: 'der', type: 'spki' });
  const exp = isoMs(cert.expiresAt);
  if (!/^[0-9a-f]{32}$/.test(uuid) || !Number.isFinite(exp)) throw U.err('feed.e.link_failed', { reason: 'bad certificate' });
  const sig = crypto.sign('sha256', Buffer.from(`neo-link-v2:${me}:${nonce}:${uuid}`), priv);
  const proof = { uuid, pub: spki.toString('base64'), exp, cert: String(cert.publicKeySignatureV2), sig: sig.toString('base64') };
  return call({ op: 'link', nonce, name: fresh.name, proof });
}

/* ---------- Telegram: привязка (уведомления) и перенос профиля на другой ПК ---------- */
/** mode: 'link' — привязать Telegram к своему профилю; 'restore' — перенести профиль сюда.
 *  Открывает приложение Telegram сразу (tg://), без сайта t.me; код можно и отправить боту вручную. */
async function tgStart(mode) {
  const d = await raw({ op: 'tg_start', mode: mode === 'link' ? 'link' : 'restore' }, 0, true);
  if (d.error) return { error: d.error };
  return { code: String(d.code || ''), bot: String(d.bot || ''), deep: String(d.deep || ''), url: String(d.url || '') };
}
/** ждём ответа бота: { wait } | { linked, tg } | { moved, me } | { error } */
async function tgPoll(code) {
  if (!/^[A-Z2-9]{8}$/.test(String(code || ''))) return { error: 'expired' };
  const d = await raw({ op: 'tg_poll', code }, 0, true);
  if (d.error) return { error: d.error };
  if (d.token && /^[0-9a-f]{64}$/.test(d.token)) {
    setSession(d.token);
    return { moved: true, me: d.me || null };
  }
  if (d.linked) return { linked: true, tg: d.tg || null };
  return { wait: true };
}
/** выйти из перенесённого профиля на этом ПК (вернётся свой) */
async function tgLogout() {
  if (!session()) return { ok: true };
  try {
    await raw({ op: 'logout' }, 0, true);
  } catch {
    /* сеть — всё равно забываем токен */
  }
  setSession('');
  return { ok: true };
}

module.exports = { call, image, upload, uploadMedia, fetchMedia, remember, link, tgStart, tgPoll, tgLogout };
