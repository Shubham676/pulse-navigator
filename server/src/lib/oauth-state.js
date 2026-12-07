// Signed, short-lived OAuth "state" values: org, user and a nonce that must match a cookie.
import { config } from "../config.js";
import { hmacHex, safeEqual } from "./crypto.js";

export function signState(orgId, userId, nonce) {
  const body = `${orgId}.${userId}.${nonce}.${Date.now() + 15 * 6e4}`;
  return body + "." + hmacHex(config.encKey, body).slice(0, 32);
}
export function checkState(state, nonce) {
  const parts = String(state || "").split(".");
  if (parts.length !== 5) return null;
  const [orgId, userId, n, exp, sig] = parts;
  if (!safeEqual(sig, hmacHex(config.encKey, parts.slice(0, 4).join(".")).slice(0, 32)) || n !== nonce || Number(exp) < Date.now()) return null;
  return { orgId: Number(orgId), userId: Number(userId) };
}
