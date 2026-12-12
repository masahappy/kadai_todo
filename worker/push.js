// ===== Web Push の送信（Cloudflare Workers 用） =====
// 外部ライブラリを使わず、WebCrypto だけで次の2つを実装しています。
//   ・VAPID署名（RFC 8292）… 「このサーバーから送った通知です」という証明
//   ・本文の暗号化（RFC 8291 / RFC 8188 の aes128gcm）
//
// 必要な環境変数（Cloudflareの画面で設定。ファイルには書きません）
//   VAPID_PUBLIC_KEY   … 公開キー（base64url、65バイト）
//   VAPID_PRIVATE_KEY  … 秘密キー（base64url、32バイト）※秘密
//   VAPID_SUBJECT      … 連絡先（例：mailto:あなたのメール）。省略時は下の既定値

const DEFAULT_SUBJECT = 'mailto:admin@example.com';

// 通知の宛先として許可するホスト（Apple・Google・Mozilla・Microsoftのプッシュ基盤）。
// 悪意ある購読情報で、Workerから任意のURLへ送信させないための制限。
const ALLOWED_PUSH_HOSTS = [
  /^web\.push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /\.push\.services\.mozilla\.com$/,
  /\.notify\.windows\.com$/,
];

const encoder = new TextEncoder();

// ===== base64url の変換 =====
export function b64urlToBytes(str) {
  const base64 = String(str).replace(/-/g, '+').replace(/_/g, '/');
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToB64url(bytes) {
  let bin = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function concat(...parts) {
  const total = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

// ===== 宛先（endpoint）が許可されたものか確認 =====
export function isAllowedEndpoint(endpoint) {
  let url;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  return ALLOWED_PUSH_HOSTS.some((re) => re.test(url.hostname));
}

// ===== VAPID署名つきのJWTを作る =====
async function importVapidPrivateKey(publicKeyB64, privateKeyB64) {
  const pub = b64urlToBytes(publicKeyB64);
  if (pub.length !== 65 || pub[0] !== 4) throw new Error('VAPID公開キーの形式が正しくありません');
  const jwk = {
    kty: 'EC',
    crv: 'P-256',
    x: bytesToB64url(pub.slice(1, 33)),
    y: bytesToB64url(pub.slice(33, 65)),
    d: privateKeyB64,
    ext: true,
  };
  return crypto.subtle.importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

export async function createVapidJwt(endpoint, env, nowSec = Math.floor(Date.now() / 1000)) {
  const audience = new URL(endpoint).origin;
  const header = { typ: 'JWT', alg: 'ES256' };
  const payload = {
    aud: audience,
    exp: nowSec + 12 * 60 * 60, // 12時間（上限は24時間）
    sub: env.VAPID_SUBJECT || DEFAULT_SUBJECT,
  };
  const unsigned =
    bytesToB64url(encoder.encode(JSON.stringify(header))) +
    '.' +
    bytesToB64url(encoder.encode(JSON.stringify(payload)));

  const key = await importVapidPrivateKey(env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  // WebCryptoのECDSAは r||s（64バイト）で返すので、JWTにそのまま使える
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, encoder.encode(unsigned));
  return unsigned + '.' + bytesToB64url(new Uint8Array(sig));
}

// ===== HKDF（WebCryptoのHKDFは「抽出＋展開」を1回で行う） =====
async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8);
  return new Uint8Array(bits);
}

// ===== 本文の暗号化（aes128gcm） =====
// subscription: { p256dh, auth }（どちらもbase64url）、payload: 文字列またはUint8Array
// testing: テスト用に、ソルトと一時キーを固定するための引数
export async function encryptPayload(subscription, payload, testing = {}) {
  const uaPublic = b64urlToBytes(subscription.p256dh);
  const authSecret = b64urlToBytes(subscription.auth);
  if (uaPublic.length !== 65 || uaPublic[0] !== 4) throw new Error('p256dhの形式が正しくありません');
  if (authSecret.length < 16) throw new Error('authの形式が正しくありません');

  const plaintext = typeof payload === 'string' ? encoder.encode(payload) : payload;
  // 1レコード（4096バイト）に収める。末尾の区切り1バイトと認証タグ16バイトを引く
  if (plaintext.length > 4096 - 86 - 17) throw new Error('通知の本文が長すぎます');

  // 一時的な鍵ペア（この通知1回きり）
  const asKeys = testing.asKeys || (await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']));
  const asPublic = new Uint8Array(await crypto.subtle.exportKey('raw', asKeys.publicKey));

  const uaKey = await crypto.subtle.importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaKey }, asKeys.privateKey, 256)
  );

  // RFC 8291: 認証シークレットを混ぜて、入力鍵（IKM）を作る
  const keyInfo = concat(encoder.encode('WebPush: info\0'), uaPublic, asPublic);
  const ikm = await hkdf(authSecret, ecdhSecret, keyInfo, 32);

  // RFC 8188: ソルトから、暗号鍵（CEK）とノンスを作る
  const salt = testing.salt || crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, encoder.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, encoder.encode('Content-Encoding: nonce\0'), 12);

  // 末尾に区切り（0x02 = 最後のレコード）を付けて暗号化
  const padded = concat(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded));

  // ヘッダー：ソルト(16) + レコードサイズ(4) + 鍵ID長(1) + 送信側の公開鍵(65)
  const header = new Uint8Array(16 + 4 + 1 + asPublic.length);
  header.set(salt, 0);
  new DataView(header.buffer).setUint32(16, 4096, false);
  header[20] = asPublic.length;
  header.set(asPublic, 21);

  return concat(header, ciphertext);
}

// ===== 通知を1件送る =====
// 戻り値: { ok, status, gone }
//   gone が true のときは、その購読はもう使えない（アプリ削除・許可取り消しなど）ので、DBから消す
export async function sendPush(subscription, payload, env, options = {}) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) {
    throw new Error('VAPIDキーが設定されていません');
  }
  if (!isAllowedEndpoint(subscription.endpoint)) {
    throw new Error('許可されていない通知の宛先です');
  }

  const body = await encryptPayload(subscription, payload);
  const jwt = await createVapidJwt(subscription.endpoint, env);

  const response = await fetch(subscription.endpoint, {
    method: 'POST',
    headers: {
      Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
      'Content-Encoding': 'aes128gcm',
      'Content-Type': 'application/octet-stream',
      TTL: String(options.ttl ?? 3600),
      Urgency: options.urgency || 'normal',
    },
    body,
  });

  return {
    ok: response.ok,
    status: response.status,
    gone: response.status === 404 || response.status === 410,
  };
}
