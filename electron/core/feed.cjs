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

function base() {
  const b = AI.serverUrl();
  if (!b) throw U.err('feed.noServer');
  return b;
}

async function headers() {
  const conf = await store.getConfig();
  const h = { 'X-Neo-Client': await AI.clientId() };
  const key = String(conf.feedAdminKey || '').trim();
  if (key) h['X-Neo-Admin'] = key;
  return h;
}

/** Один запрос к ленте: { op, ... } → ответ сервера (ошибка сервера — исключение с кодом feed.*) */
async function call(body, attempt = 0) {
  if (!body || typeof body.op !== 'string') throw U.err('feed.failed', { reason: 'bad request' });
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
        return call(body, attempt + 1);
      }
      throw U.err('feed.failed', { reason: `bad response (HTTP ${r.status})` });
    }
    const d = r.data;
    if (d.error === 'bad_op') throw U.err('feed.e.old_server', { op: body.op });
    if (d.error) {
      const known = ['link_failed', 'no_profile', 'name_taken', 'bad_name', 'limit', 'banned', 'empty', 'no_title', 'img_size', 'img_type', 'forbidden', 'not_found', 'rate', 'no_feed'];
      throw U.err(known.includes(d.error) ? `feed.e.${d.error}` : 'feed.failed', { reason: String(d.message || d.error).slice(0, 160) });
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
async function image({ id, parts }) {
  id = String(id || '').replace(/[^a-f0-9]/g, '').slice(0, 20);
  parts = Math.max(1, Math.min(60, Number(parts) | 0));
  if (!id) throw U.err('feed.failed', { reason: 'bad image' });
  const file = path.join(cacheDir(), `${id}.img`);
  const mime = (b) => (b[0] === 0x89 ? 'image/png' : 'image/jpeg');
  try {
    const b = await fs.promises.readFile(file);
    return `data:${mime(b)};base64,${b.toString('base64')}`;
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
      Array.from({ length: Math.min(3, parts) }, async () => {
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
    return `data:${mime(b)};base64,${b.toString('base64')}`;
  })();
  inflight.set(id, job);
  try {
    return await job;
  } finally {
    inflight.delete(id);
  }
}

/** Загрузка картинки (data:URL JPEG/PNG, уже уменьшенной в окне) → id загрузки для поста */
async function upload({ dataUrl, w, h }) {
  const m = /^data:image\/(jpeg|png);base64,(.+)$/.exec(String(dataUrl || ''));
  if (!m) throw U.err('feed.e.img_type');
  const buf = Buffer.from(m[2], 'base64');
  const start = await call({ op: 'upload', size: buf.length, w: Number(w) | 0, h: Number(h) | 0 });
  const b0 = base();
  const hdr = await headers();
  const parts = Number(start.parts) || Math.ceil(buf.length / PART);
  const size = Number(start.part) || PART;
  for (let i = 0; i < parts; i++) {
    const data = buf.subarray(i * size, (i + 1) * size).toString('base64');
    await withRetry(async () => {
      const body = zlib.gzipSync(Buffer.from(JSON.stringify({ op: 'part', upload: start.upload, idx: i, data })));
      const r = await fresh(`${b0}/v1/feed`, { method: 'POST', headers: { ...hdr, 'Content-Type': 'application/octet-stream', 'X-Neo-Body': 'gzip' }, body });
      let d = {};
      try {
        d = JSON.parse(zlib.gunzipSync(r.body).toString('utf8'));
      } catch {
        /* не JSON */
      }
      if (r.status !== 200 || !d.ok) throw U.err('feed.failed', { reason: String(d.error || `HTTP ${r.status}`) });
    });
  }
  // своя картинка — сразу в кэш (после публикации не качается заново)
  return { upload: start.upload, size: buf.length };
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

module.exports = { call, image, upload, remember, link };
