// Time-based one-time passwords (RFC 6238, the codes authenticator apps show): 6 digits, 30-second steps, SHA-1.
import crypto from "node:crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export function base32Encode(buf) {
  let bits = 0, value = 0, out = "";
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function base32Decode(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, ""), out = [];
  let bits = 0, value = 0;
  for (const ch of clean) { value = (value << 5) | B32.indexOf(ch); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export const newSecret = () => base32Encode(crypto.randomBytes(20));   // 160-bit secret
export const stepAt = (ms = Date.now()) => Math.floor(ms / 30000);
export function codeAt(secret, step) {
  const msg = Buffer.alloc(8); msg.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac("sha1", base32Decode(secret)).update(msg).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, "0");
}
// Returns the matching step (allowing one step of clock drift either way), or null. Steps at or before lastStep are refused (no replays).
export function verifyCode(secret, code, lastStep = null, now = Date.now()) {
  const c = String(code || "").replace(/\s+/g, "");
  if (!/^\d{6}$/.test(c)) return null;
  const s = stepAt(now);
  for (const st of [s, s - 1, s + 1]) {
    if (lastStep != null && st <= Number(lastStep)) continue;
    const want = codeAt(secret, st);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(c))) return st;
  }
  return null;
}
export const otpauthUri = (secret, email, issuer = "Pulse Navigator") =>
  `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(email)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
export function recoveryCodes(n = 8) {
  return Array.from({ length: n }, () => { const s = base32Encode(crypto.randomBytes(7)).slice(0, 10).toLowerCase(); return s.slice(0, 5) + "-" + s.slice(5); });
}
