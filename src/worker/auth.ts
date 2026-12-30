// Admin session tokens: "<expiry-ms>.<hmac>" signed with a key derived from ADMIN_PIN.
// Changing ADMIN_PIN invalidates every issued token.

const encoder = new TextEncoder();
// Three days: sign in while setting up and stay signed in through the night, even if someone on
// the same Wi-Fi later trips the wrong-PIN limit.
const TOKEN_TTL_MS = 3 * 24 * 60 * 60 * 1000;

async function hmacKey(pin: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(`quiz-night-admin:${pin}`),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

function toBase64Url(bytes: ArrayBuffer): string {
  let s = "";
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(s: string): Uint8Array | null {
  try {
    const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** Constant-time string comparison (compares SHA-256 digests, so lengths never leak). */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", encoder.encode(a)),
    crypto.subtle.digest("SHA-256", encoder.encode(b)),
  ]);
  const x = new Uint8Array(da);
  const y = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export async function issueAdminToken(pin: string, now = Date.now()): Promise<string> {
  const expiry = String(now + TOKEN_TTL_MS);
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(pin), encoder.encode(expiry));
  return `${expiry}.${toBase64Url(sig)}`;
}

export async function verifyAdminToken(
  pin: string,
  token: string | null | undefined,
  now = Date.now(),
): Promise<boolean> {
  if (!token) return false;
  const [expiry, sig] = token.split(".");
  if (!expiry || !sig || !/^\d+$/.test(expiry) || Number(expiry) < now) return false;
  const sigBytes = fromBase64Url(sig);
  if (!sigBytes) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(pin), sigBytes, encoder.encode(expiry));
}

// Trusted devices: a browser that has signed in before keeps a long-lived "device" token. It is not
// a login (the PIN is still needed) but it lets that browser try the PIN even while the wrong-PIN
// lockout is on, so a guest spamming guesses can't lock the quiz master out. Signed separately from
// admin tokens, so one can never stand in for the other.
const DEVICE_TTL_MS = 180 * 24 * 60 * 60 * 1000;

export async function issueDeviceToken(pin: string, now = Date.now()): Promise<string> {
  const expiry = String(now + DEVICE_TTL_MS);
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(pin), encoder.encode(`device:${expiry}`));
  return `${expiry}.${toBase64Url(sig)}`;
}

export async function verifyDeviceToken(pin: string, token: unknown, now = Date.now()): Promise<boolean> {
  if (typeof token !== "string") return false;
  const [expiry, sig] = token.split(".");
  if (!expiry || !sig || !/^\d+$/.test(expiry) || Number(expiry) < now) return false;
  const sigBytes = fromBase64Url(sig);
  if (!sigBytes) return false;
  return crypto.subtle.verify("HMAC", await hmacKey(pin), sigBytes, encoder.encode(`device:${expiry}`));
}

export function bearerToken(request: Request): string | null {
  const h = request.headers.get("Authorization");
  return h?.startsWith("Bearer ") ? h.slice(7) : null;
}
