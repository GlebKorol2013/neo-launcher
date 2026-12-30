'use strict';
const crypto = require('crypto');
const { BrowserWindow, session, app } = require('electron');
const store = require('./store.cjs');
const U = require('./util.cjs');
const MT = require('./i18n-main.cjs');

const NET_TIMEOUT = 20000;

const CLASSIC_ID = '00000000402b5328'; // публичный клиент официального лаунчера Minecraft

function cfg(clientId) {
  if (clientId && clientId !== CLASSIC_ID) {
    return {
      clientId,
      azure: true,
      authorize: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize',
      token: 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token',
      redirect: 'https://login.microsoftonline.com/common/oauth2/nativeclient',
      scope: 'XboxLive.signin offline_access',
      prefixes: ['d='],
    };
  }
  return {
    clientId: CLASSIC_ID,
    azure: false,
    authorize: 'https://login.live.com/oauth20_authorize.srf',
    token: 'https://login.live.com/oauth20_token.srf',
    redirect: 'https://login.live.com/oauth20_desktop.srf',
    scope: 'service::user.auth.xboxlive.com::MBI_SSL',
    prefixes: ['t=', '', 'd='],
  };
}

const b64url = (b) => b.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function uiLang() {
  try {
    return MT.resolve((await store.getConfig()).locale, app && app.getLocale ? app.getLocale() : 'en');
  } catch {
    return 'en';
  }
}

/**
 * Запрос к Microsoft/Xbox/Mojang с таймаутом (сервер, который не отвечает, больше не «вешает» запуск).
 * Транспорт выбирается как для остальных запросов (U.pickTransport), при сбое — второй.
 * retries — сколько раз повторить при сетевом сбое, таймауте, 429 или 5xx. Используется только
 * для повторяемых запросов (GET профиля, PUT/DELETE плаща, загрузка скина, цепочка Xbox);
 * одноразовый обмен OAuth-кода/refresh-токена не повторяется.
 */
async function net(url, init = {}, timeout = NET_TIMEOUT, retries = 0) {
  const host = U.hostOf(url);
  let alt = false;
  for (let i = 0; ; i++) {
    let res;
    try {
      res = await U.rawFetch(url, { ...init, signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': U.UA, ...(init.headers || {}) } }, U.pickTransport(alt));
    } catch (e) {
      const wrapped = U.isTimeout(e) ? U.err('err.ms.timeout', { host, sec: Math.round(timeout / 1000) }, e) : U.err('err.ms.network', { host, reason: U.networkErrorDetails(e) }, e);
      if (i >= retries) {
        U.logNet('auth', url, e);
        const hint = U.isTimeout(e) ? '' : U.netHint(e);
        if (hint) wrapped.message += '\n' + hint;
        throw wrapped;
      }
      alt = !alt; // сбой или зависание — следующая попытка через другой транспорт
      await U.sleep(U.retryDelay(i));
      continue;
    }
    if (i < retries && (res.status === 429 || res.status >= 500)) {
      const ra = U.parseRetryAfter(res.headers.get('retry-after'));
      if (ra == null || ra <= 15) {
        res.body?.cancel().catch(() => {});
        await U.sleep(U.retryDelay(i, ra));
        continue;
      }
    }
    return res;
  }
}

/** Понятная ошибка «слишком много запросов» с временем ожидания из Retry-After */
function rateLimited(res, url) {
  const ra = U.parseRetryAfter(res.headers.get('retry-after'));
  const e = U.err('err.rateLimited', { host: U.hostOf(url), sec: Math.ceil(ra == null ? 30 : Math.max(1, ra)) });
  e.status = 429;
  return e;
}

function getCode(c, parent, title) {
  return new Promise((resolve, reject) => {
    const verifier = b64url(crypto.randomBytes(32));
    const params = new URLSearchParams({
      client_id: c.clientId,
      response_type: 'code',
      redirect_uri: c.redirect,
      scope: c.scope,
    });
    params.set('prompt', 'select_account');
    if (c.azure) {
      params.set('code_challenge', b64url(crypto.createHash('sha256').update(verifier).digest()));
      params.set('code_challenge_method', 'S256');
    }
    const ses = session.fromPartition('neo-ms-' + Date.now());
    const win = new BrowserWindow({
      width: 500,
      height: 700,
      title,
      autoHideMenuBar: true,
      parent: parent || undefined,
      modal: !!parent,
      backgroundColor: '#ffffff',
      webPreferences: { session: ses, nodeIntegration: false, contextIsolation: true, sandbox: true },
    });
    win.setMenuBarVisibility(false);
    let finished = false;
    const finish = (err, code) => {
      if (finished) return;
      finished = true;
      try {
        win.destroy();
      } catch {
        /* ignore */
      }
      if (err) reject(err);
      else resolve({ code, verifier });
    };
    const handle = (url) => {
      if (!url.startsWith(c.redirect)) return false;
      const u = new URL(url);
      const code = u.searchParams.get('code');
      const error = u.searchParams.get('error_description') || u.searchParams.get('error');
      if (code) finish(null, code);
      else finish(error ? U.err('err.ms.loginError', { reason: error }) : U.err('err.ms.cancelled'));
      return true;
    };
    ses.webRequest.onBeforeRequest({ urls: [c.redirect + '*'] }, (d, cb) => {
      cb({ cancel: true });
      handle(d.url);
    });
    win.webContents.on('will-redirect', (e, url) => {
      if (handle(url)) e.preventDefault();
    });
    win.webContents.on('will-navigate', (e, url) => {
      if (handle(url)) e.preventDefault();
    });
    win.webContents.on('did-fail-load', (_e, code, desc, url, isMain) => {
      if (isMain && code !== -3 && !String(url).startsWith(c.redirect)) finish(U.err('err.ms.network', { host: (() => { try { return new URL(url).hostname; } catch { return url; } })(), reason: desc }));
    });
    win.on('closed', () => finish(U.err('err.ms.windowClosed')));
    win.loadURL(`${c.authorize}?${params.toString()}`);
  });
}

async function postForm(url, data) {
  const res = await net(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(data).toString(),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.error) {
    const e = U.err('err.ms.token', { reason: json.error_description || json.error || 'HTTP ' + res.status });
    e.oauthError = json.error || '';
    e.status = res.status;
    throw e;
  }
  return json;
}

async function postJson(url, body, headers = {}) {
  const res = await net(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
    body: JSON.stringify(body),
  }, NET_TIMEOUT, 2);
  const json = await res.json().catch(() => ({}));
  return { res, json };
}

const XERR = {
  2148916233: 'err.xbox.noProfile',
  2148916235: 'err.xbox.region',
  2148916236: 'err.xbox.age',
  2148916237: 'err.xbox.age',
  2148916238: 'err.xbox.child',
};

async function xboxChain(msToken, c, step = () => {}) {
  // 1. Xbox Live
  step(U.msg('p.auth.xbox'));
  let xbl = null;
  let lastErr = null;
  for (const prefix of c.prefixes) {
    const { res, json } = await postJson('https://user.auth.xboxlive.com/user/authenticate', {
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: prefix + msToken },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    });
    if (res.ok && json.Token) {
      xbl = json;
      break;
    }
    lastErr = U.err('err.xbox.rejected', { status: res.status });
  }
  if (!xbl) throw lastErr;
  const uhs = xbl.DisplayClaims.xui[0].uhs;

  // 2. XSTS
  const xs = await postJson('https://xsts.auth.xboxlive.com/xsts/authorize', {
    Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
    RelyingParty: 'rp://api.minecraftservices.com/',
    TokenType: 'JWT',
  });
  if (!xs.res.ok) throw XERR[xs.json.XErr] ? U.err(XERR[xs.json.XErr]) : U.err('err.xbox.xsts', { status: xs.res.status, xerr: String(xs.json.XErr || '') });

  // 3. Minecraft
  step(U.msg('p.auth.minecraft'));
  const mc = await postJson('https://api.minecraftservices.com/authentication/login_with_xbox', {
    identityToken: `XBL3.0 x=${uhs};${xs.json.Token}`,
  });
  if (!mc.res.ok || !mc.json.access_token) {
    throw mc.res.status === 403 ? U.err('err.mc.forbidden') : U.err('err.mc.login', { status: mc.res.status });
  }
  return { mcToken: mc.json.access_token, mcExpires: Date.now() + (mc.json.expires_in || 86400) * 1000 - 60000 };
}

function mapCapes(list) {
  return (list || []).map((c) => ({
    id: c.id,
    alias: c.alias || '',
    url: String(c.url || '').replace(/^http:\/\//i, 'https://'),
    active: c.state === 'ACTIVE',
  }));
}

async function rawProfile(mcToken) {
  const url = 'https://api.minecraftservices.com/minecraft/profile';
  const res = await net(url, {
    headers: { Authorization: 'Bearer ' + mcToken, Accept: 'application/json' },
  }, NET_TIMEOUT, 3);
  if (res.status === 404) throw U.err('err.mc.noJava');
  if (res.status === 429) throw rateLimited(res, url);
  if (res.status === 401) {
    const e = U.err('err.mc.unauthorized');
    e.status = 401;
    throw e;
  }
  if (!res.ok) throw U.err('err.mc.profile', { status: res.status });
  return res.json();
}

function profileFrom(p) {
  const skin = (p.skins || []).find((s) => s.state === 'ACTIVE') || (p.skins || [])[0];
  const capes = mapCapes(p.capes);
  const active = capes.find((c) => c.active);
  return {
    uuid: p.id,
    name: p.name,
    skinUrl: String(skin?.url || '').replace(/^http:\/\//i, 'https://'),
    model: skin?.variant === 'SLIM' ? 'slim' : 'classic',
    capes,
    capeId: active ? active.id : '',
  };
}

async function fetchProfile(mcToken) {
  return profileFrom(await rawProfile(mcToken));
}

async function signIn(parentWin) {
  const conf = await store.getConfig();
  const c = cfg(conf.msClientId.trim());
  const { code, verifier } = await getCode(c, parentWin, MT.t(await uiLang(), 'msTitle'));
  const body = { client_id: c.clientId, code, grant_type: 'authorization_code', redirect_uri: c.redirect, scope: c.scope };
  if (c.azure) body.code_verifier = verifier;
  const tok = await postForm(c.token, body);
  const x = await xboxChain(tok.access_token, c);
  const profile = await fetchProfile(x.mcToken);
  return store.addMicrosoft({
    uuid: profile.uuid,
    name: profile.name,
    skinUrl: profile.skinUrl,
    model: profile.model,
    mcToken: x.mcToken,
    mcExpires: x.mcExpires,
    refreshToken: tok.refresh_token || '',
    clientId: c.azure ? c.clientId : '',
  });
}

// OAuth-ошибки, означающие, что refresh-токен отозван и нужен повторный вход
const DEAD_TOKEN = new Set(['invalid_grant', 'interaction_required', 'consent_required', 'unauthorized_client']);

/**
 * Возвращает актуальные данные аккаунта (при необходимости обновляет токен).
 * step(text) — сообщения о ходе проверки для экрана запуска.
 */
async function ensureFresh(id, step = () => {}, { force = false } = {}) {
  // всегда читаем с диска, мимо кэша в памяти: другой экземпляр лаунчера мог уже ротировать
  // refresh-токен, а повтор старого Microsoft считает повторным использованием и отзывает всю сессию
  const acc = await store.getRawFresh(id);
  if (!acc) throw U.err('err.acc.notFound');
  if (acc.type !== 'microsoft') return acc;
  if (!force && acc.mcToken && acc.mcExpires > Date.now() + 30000) return acc;
  if (!acc.refreshToken) throw U.err('err.ms.expired');
  const c = cfg(acc.clientId);
  step(U.msg('p.auth.refresh'));
  let tok = null;
  let deadErr = null;
  let used = acc.refreshToken;
  for (let attempt = 0; attempt < 2 && !tok; attempt++) {
    if (attempt > 0) {
      // первая попытка умерла «мёртвой» ошибкой: возможно, другой экземпляр уже ротировал токен —
      // пробуем ровно тот, что сейчас на диске; если это тот же мёртвый — сессия действительно кончилась
      const disk = await store.getRawFresh(id);
      const rt = disk?.refreshToken || '';
      if (!rt || rt === used) break;
      used = rt;
    }
    try {
      tok = await postForm(c.token, { client_id: c.clientId, refresh_token: used, grant_type: 'refresh_token', scope: c.scope, redirect_uri: c.redirect });
    } catch (e) {
      if (!DEAD_TOKEN.has(e.oauthError)) {
        // сеть/таймаут/временная ошибка сервера — токен сохраняем, можно повторить позже
        throw U.err('err.ms.refreshFailed', { reason: e.message }, e);
      }
      deadErr = e;
    }
  }
  if (!tok) {
    await store.updateMicrosoft(id, { refreshToken: '' }, used);
    throw U.err('err.ms.refreshDead', { reason: deadErr?.message || 'invalid_grant' }, deadErr);
  }
  // refresh-токен одноразовый: сохраняем новый сразу, чтобы не потерять его при сбое на следующих шагах;
  // rtUsed защищает от отката: пока мы обновлялись, другой экземпляр мог записать более новый токен — его не трогаем
  await store.updateMicrosoft(id, { refreshToken: tok.refresh_token || used }, used);
  const x = await xboxChain(tok.access_token, c, step);
  const upd = { mcToken: x.mcToken, mcExpires: x.mcExpires, refreshToken: tok.refresh_token || used };
  step(U.msg('p.auth.profile'));
  try {
    const p = await fetchProfile(x.mcToken);
    Object.assign(upd, { name: p.name, skinUrl: p.skinUrl, model: p.model });
  } catch (e) {
    if (e.i18nKey === 'err.mc.noJava') throw e;
    /* профиль не критичен */
  }
  await store.updateMicrosoft(id, upd, used);
  return store.getRaw(id);
}

/** Выполнить запрос к Minecraft Services; при 401 один раз обновить токен и повторить */
async function withToken(id, fn) {
  let acc = await ensureFresh(id);
  if (acc.type !== 'microsoft') throw U.err('err.ms.only');
  try {
    return await fn(acc);
  } catch (e) {
    if (e.status !== 401) throw e;
    acc = await ensureFresh(id, () => {}, { force: true });
    return fn(acc);
  }
}

/**
 * Сертификат игрока от Mojang (тот же, что игра берёт для подписанного чата) — для привязки аккаунта к Ленте.
 * Ключ остаётся в лаунчере; на сервер ленты уходят только открытый ключ, подпись Mojang и наша подпись.
 */
async function playerCertificate(id) {
  return withToken(id, async (acc) => {
    const url = 'https://api.minecraftservices.com/player/certificates';
    const res = await net(url, { method: 'POST', headers: { Authorization: 'Bearer ' + acc.mcToken, Accept: 'application/json' } }, NET_TIMEOUT, 2);
    const json = await res.json().catch(() => null);
    if (res.ok && json?.keyPair?.privateKey && json?.publicKeySignatureV2 && json?.expiresAt) return { acc, cert: json };
    if (res.status === 429) throw rateLimited(res, url);
    const kind = String(json?.error || json?.errorType || '');
    const reason = `Mojang certificates: HTTP ${res.status}${kind ? ` ${kind}` : ''}${json?.errorMessage ? ` — ${String(json.errorMessage).slice(0, 120)}` : ''}`;
    if (res.status === 401) throw Object.assign(U.err('feed.e.link_failed', { reason }), { status: 401 });
    if (res.status === 403) throw U.err('feed.e.link_mp', { reason });
    throw U.err('feed.e.link_failed', { reason });
  });
}

async function uploadSkin(id, png, model) {
  await withToken(id, async (acc) => {
    const fd = new FormData();
    fd.append('variant', model === 'slim' ? 'slim' : 'classic');
    fd.append('file', new Blob([png], { type: 'image/png' }), 'skin.png');
    const url = 'https://api.minecraftservices.com/minecraft/profile/skins';
    const res = await net(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + acc.mcToken },
      body: fd,
    }, 60000, 2);
    if (res.status === 429) throw rateLimited(res, url);
    if (res.status === 401) {
      const e = U.err('err.mc.unauthorized');
      e.status = 401;
      throw e;
    }
    if (!res.ok) {
      const t = await res.text().catch(() => '');
      throw U.err('err.skin.rejected', { status: res.status, reason: t.slice(0, 160) });
    }
  });
  const acc = await store.getRaw(id);
  const p = await fetchProfile(acc.mcToken);
  await store.updateMicrosoft(id, { skinUrl: p.skinUrl, model: p.model });
  return store.listAccounts();
}

/** Плащи, реально принадлежащие аккаунту (данные Minecraft Services) */
async function listCapes(id) {
  return withToken(id, async (acc) => {
    const p = await fetchProfile(acc.mcToken);
    return { capes: p.capes, activeId: p.capeId };
  });
}

/**
 * Выбрать плащ (capeId) или скрыть его (пустой capeId).
 * PUT/DELETE идемпотентны, поэтому сетевые сбои, 429 и 5xx повторяются автоматически.
 * После успешного ответа проверяем по профилю, что плащ действительно стал активным:
 * Minecraft Services иногда отвечает 200/204 без тела или с ещё не обновлённым состоянием.
 */
async function setCape(id, capeId) {
  capeId = String(capeId || '');
  const p = await withToken(id, async (acc) => {
    const url = 'https://api.minecraftservices.com/minecraft/profile/capes/active';
    const headers = { Authorization: 'Bearer ' + acc.mcToken, Accept: 'application/json' };
    const res = capeId
      ? await net(url, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify({ capeId }) }, NET_TIMEOUT, 3)
      : await net(url, { method: 'DELETE', headers }, NET_TIMEOUT, 3);
    if (res.status === 401) {
      const e = U.err('err.mc.unauthorized');
      e.status = 401;
      throw e;
    }
    if (res.status === 429) throw rateLimited(res, url);
    if (res.status === 400 || res.status === 404) throw U.err('err.cape.notOwned');
    if (!res.ok) throw U.err('err.cape.failed', { status: res.status });
    const json = await res.json().catch(() => null);
    let prof = json && json.id && Array.isArray(json.capes) ? profileFrom(json) : null;
    for (let i = 0; (!prof || prof.capeId !== capeId) && i < 3; i++) {
      if (prof || i > 0) await U.sleep(800 * (i + 1));
      try {
        prof = await fetchProfile(acc.mcToken);
      } catch (e) {
        if (e.status === 401) throw e;
        if (i === 2 && !prof) throw e;
      }
    }
    return prof;
  });
  // запрос принят, но профиль ещё не обновился — показываем выбранный плащ и честно сообщаем об этом
  const pending = p.capeId !== capeId;
  const capes = pending ? p.capes.map((c) => ({ ...c, active: c.id === capeId })) : p.capes;
  return { capes, activeId: pending ? capeId : p.capeId, pending };
}

async function refreshProfile(id) {
  const acc = await ensureFresh(id);
  const p = await fetchProfile(acc.mcToken);
  await store.updateMicrosoft(id, { name: p.name, skinUrl: p.skinUrl, model: p.model });
  return store.listAccounts();
}

module.exports = { signIn, ensureFresh, playerCertificate, uploadSkin, refreshProfile, listCapes, setCape, CLASSIC_ID };
