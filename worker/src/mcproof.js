// Проверка аккаунта Minecraft без запросов к Mojang.
// Mojang (Azure Front Door) отвечает 403 на любые запросы с адресов Cloudflare Workers,
// поэтому hasJoined отсюда не работает. Вместо него — сертификат игрока, который Mojang
// выдаёт для подписанного чата (/player/certificates): Mojang подписывает (SHA1withRSA)
// байты UUID(16) + срок действия в мс(8) + открытый ключ игрока (X.509 SPKI).
// Лаунчер подписывает этим ключом (SHA256withRSA) наш вызов, мы проверяем обе подписи офлайн.

// playerCertificateKeys из https://api.minecraftservices.com/publickeys (сохранено 2026-11-30)
export const MOJANG_CERT_KEYS = [
  "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAylB4B6m5lz7jwrcFz6Fd/fnfUhcvlxsTSn5kIK/2aGG1C3kMy4VjhwlxF6BFUSnfxhNswPjh3ZitkBxEAFY25uzkJFRwHwVA9mdwjashXILtR6OqdLXXFVyUPIURLOSWqGNBtb08EN5fMnG8iFLgEJIBMxs9BvF3s3/FhuHyPKiVTZmXY0WY4ZyYqvoKR+XjaTRPPvBsDa4WI2u1zxXMeHlodT3lnCzVvyOYBLXL6CJgByuOxccJ8hnXfF9yY4F0aeL080Jz/3+EBNG8RO4ByhtBf4Ny8NQ6stWsjfeUIvH7bU/4zCYcYOq4WrInXHqS8qruDmIl7P5XXGcabuzQstPf/h2CRAUpP/PlHXcMlvewjmGU6MfDK+lifScNYwjPxRo4nKTGFZf/0aqHCh/EAsQyLKrOIYRE0lDG3bzBh8ogIMLAugsAfBb6M3mqCqKaTMAf/VAjh5FFJnjS+7bE+bZEV0qwax1CEoPPJL1fIQjOS8zj086gjpGRCtSy9+bTPTfTR/SJ+VUB5G2IeCItkNHpJX2ygojFZ9n5Fnj7R9ZnOM+L8nyIjPu3aePvtcrXlyLhH/hvOfIOjPxOlqW+O5QwSFP4OEcyLAUgDdUgyW36Z5mB285uKW/ighzZsOTevVUG2QwDItObIV6i8RCxFbN2oDHyPaO5j1tTaBNyVt8CAwEAAQ==",
  "MIICIjANBgkqhkiG9w0BAQEFAAOCAg8AMIICCgKCAgEAt4t9NPuu7cktclnaH7eZj0omkLcJHeLz5MKsyJEntHZ0INtuBjSSul3Pp3pBeJN8k3ADdcdBLUN90bcAi7WsQqTx3Ft363q3W7TbM8j2iTEdp/0uVspoRt/DP1tkaWFs/w2WwUv9jbVoBUzfUc4pSTIxRwdjmqjZQfvjwKNDbOx3IhP2H0WXodbISejPi1wBZqNW4m1rnZAXp/EpUguxA8mobCa4vUCBkyFDyXdl69/wUSJHyCPmgcMJ364OlAhIqtwVPShBZObvrK/f0BYk6ShJD3N7TFDatSYsIIdcTKRknaIm91s+EsMrdB9U4Yw+ZJ/pyCB4S3vk8zfDCnb0DWIxYH3/EMzaxl77djmTmMzi/JDITup5z3jfWtRZmrAhU2/+W5IO5hEpo3/bCS9PXIY5xb41Lmp2ZO8dXKtyD66Chchy0W129n8vPl2GIruOdrxsjZAHnneyAb9jm0uaGaphwnEnuecX/qgHY6ZMtayvLLsPst8PO6R1vufMy8WqjK+j7LnC1krL7CPDg0NEhyQTmw5l+NCNjSlvB1juM9V4PARg0bYCOkGXm7ydRCjSSH8CJXZpwnd5cBB5WKAX3KPzutRgMi/LFwNSMZzFuUyXaYOZPpD259yqph1LmGqegEdDriACVU+dVEONFMm8eIuBofe7ljmsAFKW9BINwK0CAwEAAQ=="
];

const b64 = (s) => Uint8Array.from(atob(String(s || '').replace(/\s+/g, '')), (c) => c.charCodeAt(0));
const keyCache = new Map();

async function importKey(spki, hash) {
  const k = `${hash}|${spki}`;
  if (!keyCache.has(k)) keyCache.set(k, crypto.subtle.importKey('spki', b64(spki), { name: 'RSASSA-PKCS1-v1_5', hash }, false, ['verify']));
  try {
    return await keyCache.get(k);
  } catch (e) {
    keyCache.delete(k);
    throw e;
  }
}

/** текст, который подписывает лаунчер */
export const linkMessage = (me, nonce, uuid) => `neo-link-v2:${me}:${nonce}:${uuid}`;

/**
 * p = { uuid (32 hex), pub (base64 SPKI), exp (мс), cert (base64 publicKeySignatureV2), sig (base64) }
 * → '' если всё сходится, иначе причина
 */
export async function verifyMcProof(p, me, nonce, keys = MOJANG_CERT_KEYS) {
  if (!p || typeof p !== 'object') return 'no certificate';
  const uuid = String(p.uuid || '').toLowerCase();
  const exp = Number(p.exp);
  if (!/^[0-9a-f]{32}$/.test(uuid)) return 'bad uuid';
  if (!Number.isSafeInteger(exp) || exp <= 0) return 'bad expiry';
  if (exp < Date.now()) return 'certificate expired';
  let pub, cert, sig;
  try {
    pub = b64(p.pub);
    cert = b64(p.cert);
    sig = b64(p.sig);
  } catch {
    return 'bad base64';
  }
  if (pub.length < 200 || pub.length > 800 || cert.length < 64 || cert.length > 1024 || sig.length < 64 || sig.length > 1024) return 'bad sizes';
  // подписанные Mojang байты
  const data = new Uint8Array(24 + pub.length);
  for (let i = 0; i < 16; i++) data[i] = parseInt(uuid.slice(i * 2, i * 2 + 2), 16);
  new DataView(data.buffer).setBigUint64(16, BigInt(exp));
  data.set(pub, 24);
  let ok = false;
  for (const k of keys) {
    try {
      if (await crypto.subtle.verify('RSASSA-PKCS1-v1_5', await importKey(k, 'SHA-1'), cert, data)) {
        ok = true;
        break;
      }
    } catch {
      /* следующий ключ */
    }
  }
  if (!ok) return 'certificate not signed by Mojang';
  try {
    const key = await crypto.subtle.importKey('spki', pub, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
    const msg = new TextEncoder().encode(linkMessage(me, nonce, uuid));
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, sig, msg))) return 'bad signature';
  } catch {
    return 'bad player key';
  }
  return '';
}
