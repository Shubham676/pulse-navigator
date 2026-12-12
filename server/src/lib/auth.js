import bcrypt from "bcryptjs";
import { one, q } from "../db.js";
import { config } from "../config.js";
import { randomToken, sha256 } from "./crypto.js";

export const COOKIE = "pulse_session";

// When served under a path (e.g. www.dumbledo.com/pulse-navigator), the Cloudflare Worker sends that prefix in this header.
export function basePath(req) {
  const p = req && req.headers ? String(req.headers["x-forwarded-prefix"] || "") : "";
  return /^\/[A-Za-z0-9_-]+(\/[A-Za-z0-9_-]+)*$/.test(p) ? p : "";
}
const ROLE_RANK = { viewer: 0, member: 1, admin: 2, owner: 3 };

export const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 12);
export const hashPassword = pw => bcrypt.hash(pw, 12);
export const checkPassword = (pw, hash) => bcrypt.compare(pw, hash);

export class HttpError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

// Passwords people pick most often, and ones that are easy to guess for this product. Checked on sign-up and password change.
const COMMON = new Set(["password", "password1", "password12", "password123", "password1234", "passw0rd", "123456789", "1234567890", "12345678910", "qwerty123", "qwertyuiop",
  "iloveyou", "welcome123", "admin12345", "letmein123", "abcdefghij", "1q2w3e4r5t", "1qaz2wsx3edc", "india12345", "pulsenavigator", "dumbledo123", "changeme123"]);
export function passwordProblem(pw, email = "") {
  const p = String(pw || ""), low = p.toLowerCase(), local = String(email).toLowerCase().split("@")[0];
  if (p.length < 12) return "Use at least 12 characters for the password.";
  if (COMMON.has(low) || /^(.)\1+$/.test(p) || /^\d+$/.test(p)) return "That password is too easy to guess. Try a few unrelated words together.";
  if (local.length >= 4 && low.includes(local)) return "Don't use your email name in the password.";
  if (/pulse|dumbledo/.test(low) && p.length < 16) return "Don't base the password on the app or brand name.";
  return null;
}

export const clientIp = req => String(req.ip || "").slice(0, 64);
export const clientAgent = req => String(req.headers["user-agent"] || "").slice(0, 200);
export async function logLogin(req, userId, email, outcome) {
  await q("insert into login_events (user_id, email, outcome, ip, user_agent) values ($1,$2,$3,$4,$5)", [userId || null, email || null, outcome, clientIp(req), clientAgent(req)]);
}

export async function createSession(reply, userId, orgId, { mfa = false } = {}) {
  const token = randomToken(32), expires = new Date(Date.now() + config.sessionDays * 864e5), req = reply.request;
  await q("insert into sessions (token_hash, user_id, org_id, expires_at, ip, user_agent, mfa) values ($1,$2,$3,$4,$5,$6,$7)",
    [sha256(token), userId, orgId, expires, req ? clientIp(req) : null, req ? clientAgent(req) : null, mfa]);
  await q("delete from sessions where expires_at < now()");
  reply.setCookie(COOKIE, token, { path: basePath(reply.request) || "/", httpOnly: true, sameSite: "lax", secure: config.isProd, expires });
}

export async function destroySession(req, reply) {
  const t = req.cookies[COOKIE];
  if (t) await q("delete from sessions where token_hash=$1", [sha256(t)]);
  reply.clearCookie(COOKIE, { path: basePath(req) || "/" });
}

// Fastify preHandler: loads the user, the current org and the user's role in it.
export async function requireAuth(req) {
  const t = req.cookies[COOKIE];
  if (!t) throw new HttpError(401, "Please sign in.", "auth");
  const s = await one(
    `select s.token_hash, s.org_id, s.last_seen_at, u.id as user_id, u.email, u.name
       from sessions s join users u on u.id = s.user_id
      where s.token_hash = $1 and s.expires_at > now()`, [sha256(t)]);
  if (!s) throw new HttpError(401, "Your session has ended. Please sign in again.", "auth");
  // sign out sessions left unused for too long
  if (Date.now() - new Date(s.last_seen_at).getTime() > config.sessionIdleHours * 36e5) {
    await q("delete from sessions where token_hash=$1", [s.token_hash]);
    throw new HttpError(401, "You were signed out after a period of no activity. Please sign in again.", "auth");
  }
  if (Date.now() - new Date(s.last_seen_at).getTime() > 5 * 6e4) await q("update sessions set last_seen_at=now() where token_hash=$1", [s.token_hash]);
  req.user = { id: s.user_id, email: s.email, name: s.name };
  req.sessionHash = s.token_hash;
  let m = s.org_id ? await one("select m.role, o.* from memberships m join orgs o on o.id=m.org_id where m.user_id=$1 and m.org_id=$2", [s.user_id, s.org_id]) : null;
  if (!m) { // fall back to any org the user belongs to
    m = await one("select m.role, o.* from memberships m join orgs o on o.id=m.org_id where m.user_id=$1 order by o.id limit 1", [s.user_id]);
    if (m) await q("update sessions set org_id=$1 where token_hash=$2", [m.id, s.token_hash]);
  }
  req.org = m ? { id: m.id, name: m.name, role: m.role, marketplace: m.marketplace, targetAcos: m.target_acos, feeRate: m.fee_rate, walletPaise: m.wallet_paise } : null;
}

export function requireOrg(req) { if (!req.org) throw new HttpError(403, "Create or join a brand first.", "no_org"); }
export function requireRole(req, min) {
  requireOrg(req);
  if (ROLE_RANK[req.org.role] < ROLE_RANK[min]) throw new HttpError(403, `This needs ${min} access. Ask the brand owner.`, "role");
}
export const canEdit = req => requireRole(req, "member");
export const canAdmin = req => requireRole(req, "admin");

export async function audit(req, action, detail = {}) {
  await q("insert into audit_log (org_id, user_id, action, detail) values ($1,$2,$3,$4)", [req.org?.id || null, req.user?.id || null, action, detail]);
}

// The signed-in user for routes that also work signed out (e.g. accepting an invite). Never throws.
export async function optionalUser(req) {
  try { await requireAuth(req); return req.user; } catch { return null; }
}
