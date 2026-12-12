import { VERSION, RELEASED } from "../version.js";
import { z } from "zod";
import { one, many, q, tx } from "../db.js";
import { config } from "../config.js";
import { randomToken, encrypt, decrypt, hmacHex, safeEqual, sha256 } from "../lib/crypto.js";
import { DUMMY_HASH, HttpError, hashPassword, checkPassword, createSession, destroySession, requireAuth, canAdmin, requireOrg, audit, passwordProblem, logLogin, optionalUser, COOKIE } from "../lib/auth.js";
import { newSecret, verifyCode, otpauthUri, recoveryCodes } from "../lib/totp.js";

const LOCK_AFTER = 5, LOCK_MINUTES = 15;
// A short-lived, signed pass from the password step to the code step. It dies if the password changes.
const ticketFor = (u, ms = Date.now() + 5 * 6e4) => { const body = `${u.id}.${ms}.${u.password_changed_at ? new Date(u.password_changed_at).getTime() : 0}`; return body + "." + hmacHex(config.encKey, "2fa:" + body).slice(0, 40); };
function readTicket(t) {
  const p = String(t || "").split("."); if (p.length !== 4) return null;
  if (!safeEqual(p[3], hmacHex(config.encKey, "2fa:" + p.slice(0, 3).join(".")).slice(0, 40)) || Number(p[1]) < Date.now()) return null;
  return { userId: Number(p[0]), pwStamp: Number(p[2]) };
}
async function failLogin(req, u, email, outcome) {
  await logLogin(req, u?.id, email, outcome);
  if (!u) return;
  const r = await one(`update users set failed_logins = failed_logins + 1,
      locked_until = case when failed_logins + 1 >= $2 then now() + ($3 || ' minutes')::interval else locked_until end where id=$1 returning failed_logins, locked_until`, [u.id, LOCK_AFTER, String(LOCK_MINUTES)]);
  if (r && r.failed_logins >= LOCK_AFTER) await q("update users set failed_logins=0 where id=$1", [u.id]);
}
function lockedMessage(until) {
  const m = Math.max(1, Math.ceil((new Date(until).getTime() - Date.now()) / 6e4));
  return `Too many wrong attempts. For your safety this account is locked for ${m} more minute${m === 1 ? "" : "s"}.`;
}

const email = z.string().trim().toLowerCase().email("Enter a valid email address.");
const password = z.string().min(12, "Use at least 12 characters for the password.").max(200);
const name = z.string().trim().min(1, "Enter your name.").max(120);
const brand = z.string().trim().min(1, "Enter the brand name.").max(120);

const DEFAULT_MEMORY = ["Target ACoS is 30%", "Reply in simple English"];

async function newOrg(client, userId, orgName) {
  const o = (await client.query("insert into orgs (name) values ($1) returning id", [orgName])).rows[0];
  await client.query("insert into memberships (org_id, user_id, role) values ($1,$2,'owner')", [o.id, userId]);
  for (const f of DEFAULT_MEMORY) await client.query("insert into copilot_memory (org_id, fact) values ($1,$2)", [o.id, f]);
  return o.id;
}

export default async function authRoutes(app) {
  const authLimit = { config: { rateLimit: { max: 10, timeWindow: "15 minutes" } } };

  app.post("/api/auth/signup", authLimit, async (req, reply) => {
    if (!config.allowSignup) throw new HttpError(403, "Sign-up is closed. Ask an existing user for an invite.");
    const b = z.object({ name, email, password, brand }).parse(req.body);
    const bad = passwordProblem(b.password, b.email); if (bad) throw new HttpError(400, bad, "weak_password");
    if (await one("select 1 from users where email=$1", [b.email])) throw new HttpError(409, "An account with this email already exists. Sign in instead.");
    const hash = await hashPassword(b.password);
    const { userId, orgId } = await tx(async c => {
      const u = (await c.query("insert into users (email, name, password_hash, password_changed_at) values ($1,$2,$3,now()) returning id", [b.email, b.name, hash])).rows[0];
      return { userId: u.id, orgId: await newOrg(c, u.id, b.brand) };
    });
    await createSession(reply, userId, orgId);
    await logLogin(req, userId, b.email, "success");
    return { ok: true };
  });

  app.post("/api/auth/login", authLimit, async (req, reply) => {
    const b = z.object({ email, password: z.string().min(1, "Enter your password.") }).parse(req.body);
    const u = await one("select id, password_hash, locked_until, totp_enabled_at, password_changed_at from users where email=$1", [b.email]);
    if (u && u.locked_until && new Date(u.locked_until) > new Date()) { await logLogin(req, u.id, b.email, "locked"); throw new HttpError(429, lockedMessage(u.locked_until), "locked"); }
    // compare against a dummy hash when the user does not exist, so timing does not reveal registered emails
    const ok = await checkPassword(b.password, u ? u.password_hash : DUMMY_HASH);
    if (!u || !ok) { await failLogin(req, u, b.email, "wrong_password"); throw new HttpError(401, "Email or password is wrong."); }
    if (u.totp_enabled_at) { await logLogin(req, u.id, b.email, "code_needed"); return { ok: true, twoStep: true, ticket: ticketFor(u) }; }
    await q("update users set failed_logins=0 where id=$1", [u.id]);
    await createSession(reply, u.id, null);
    await logLogin(req, u.id, b.email, "success");
    return { ok: true };
  });

  // Second step: the 6-digit code from the authenticator app, or a one-time recovery code.
  app.post("/api/auth/2fa", authLimit, async (req, reply) => {
    const b = z.object({ ticket: z.string().min(10).max(200), code: z.string().trim().min(6, "Enter the 6-digit code from your authenticator app.").max(20) }).parse(req.body);
    const t = readTicket(b.ticket);
    if (!t) throw new HttpError(401, "That took too long. Sign in again.", "ticket");
    const u = await one("select id, email, locked_until, totp_secret_enc, totp_last_step, recovery_codes, password_changed_at from users where id=$1", [t.userId]);
    if (!u || !u.totp_secret_enc || (u.password_changed_at ? new Date(u.password_changed_at).getTime() : 0) !== t.pwStamp) throw new HttpError(401, "Sign in again.", "ticket");
    if (u.locked_until && new Date(u.locked_until) > new Date()) throw new HttpError(429, lockedMessage(u.locked_until), "locked");
    const code = b.code.replace(/\s+/g, "").toLowerCase();
    let via = null;
    if (/^\d{6}$/.test(code)) {
      const step = verifyCode(decrypt(u.totp_secret_enc).secret, code, u.totp_last_step);
      if (step != null) { await q("update users set totp_last_step=$2 where id=$1", [u.id, step]); via = "success"; }
    } else {
      const h = sha256(code.replace(/[^a-z0-9]/g, "")), left = u.recovery_codes || [];
      if (left.includes(h)) { await q("update users set recovery_codes=$2 where id=$1", [u.id, JSON.stringify(left.filter(x => x !== h))]); via = "recovery_code"; }
    }
    if (!via) { await failLogin(req, u, u.email, "wrong_code"); throw new HttpError(401, "That code didn't work. Check the time on your phone is set automatically, and try the newest code."); }
    await q("update users set failed_logins=0 where id=$1", [u.id]);
    await createSession(reply, u.id, null, { mfa: true });
    await logLogin(req, u.id, u.email, via);
    return { ok: true, recoveryLeft: via === "recovery_code" ? (u.recovery_codes || []).length - 1 : undefined };
  });

  app.post("/api/auth/logout", async (req, reply) => { await destroySession(req, reply); return { ok: true }; });

  app.get("/api/me", { preHandler: requireAuth }, async req => {
    const orgs = await many("select o.id, o.name, m.role from memberships m join orgs o on o.id=m.org_id where m.user_id=$1 order by o.name", [req.user.id]);
    const sec = await one("select totp_enabled_at from users where id=$1", [req.user.id]);
    return { user: req.user, org: req.org, orgs, security: { twoStep: !!sec?.totp_enabled_at }, features: { ai: !!config.ai.apiKey, payments: !!config.razorpay.keyId, amazonApp: !!config.amazon.lwaClientId }, app: { version: VERSION, released: RELEASED } };
  });

  app.post("/api/orgs", { preHandler: requireAuth }, async req => {
    const b = z.object({ name: brand }).parse(req.body);
    const id = await tx(c => newOrg(c, req.user.id, b.name));
    await q("update sessions set org_id=$1 where token_hash=$2", [id, req.sessionHash]);
    return { id };
  });

  app.post("/api/orgs/switch", { preHandler: requireAuth }, async req => {
    const b = z.object({ orgId: z.number().int() }).parse(req.body);
    if (!await one("select 1 from memberships where org_id=$1 and user_id=$2", [b.orgId, req.user.id])) throw new HttpError(404, "You are not part of that brand.");
    await q("update sessions set org_id=$1 where token_hash=$2", [b.orgId, req.sessionHash]);
    return { ok: true };
  });

  app.patch("/api/org", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const b = z.object({ name: brand.optional(), targetAcos: z.number().min(1, "Target ACoS must be at least 1%.").max(200).optional(), feeRate: z.number().min(0).max(0.6, "Fee rate cannot be above 60%.").optional(), marketplace: z.string().max(40).optional(),
      billing: z.object({ name: z.string().max(200), gstin: z.string().regex(/^$|^[0-9]{2}[A-Z0-9]{13}$/, "GSTIN should be 15 characters, starting with the state code."), stateCode: z.string().regex(/^$|^[0-9]{2}$/, "State code is two digits."), address: z.string().max(400) }).optional() }).parse(req.body);
    await q(`update orgs set name=coalesce($2,name), target_acos=coalesce($3,target_acos), fee_rate=coalesce($4,fee_rate), marketplace=coalesce($5,marketplace) where id=$1`,
      [req.org.id, b.name ?? null, b.targetAcos ?? null, b.feeRate ?? null, b.marketplace ?? null]);
    if (b.billing) await q("update orgs set billing_name=nullif($2,''), billing_gstin=nullif($3,''), billing_state_code=nullif($4,''), billing_address=nullif($5,'') where id=$1", [req.org.id, b.billing.name, b.billing.gstin, b.billing.stateCode, b.billing.address]);
    await audit(req, "org.update", b);
    return { ok: true };
  });

  // Team
  app.get("/api/team", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const members = await many("select u.id, u.name, u.email, m.role from memberships m join users u on u.id=m.user_id where m.org_id=$1 order by u.name", [req.org.id]);
    const invites = await many("select email, role, created_at from invites where org_id=$1 and accepted_at is null order by created_at desc", [req.org.id]);
    return { members, invites };
  });

  app.post("/api/team/invite", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const b = z.object({ email, role: z.enum(["admin", "member", "viewer"]) }).parse(req.body);
    const token = randomToken(24);
    await q("insert into invites (token, org_id, email, role, invited_by) values ($1,$2,$3,$4,$5)", [token, req.org.id, b.email, b.role, req.user.id]);
    await audit(req, "team.invite", { email: b.email, role: b.role });
    return { link: `${config.publicUrl}/#invite=${token}` };
  });

  app.delete("/api/team/:userId", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const id = Number(req.params.userId);
    const m = await one("select role from memberships where org_id=$1 and user_id=$2", [req.org.id, id]);
    if (!m) throw new HttpError(404, "That person is not on this brand.");
    if (m.role === "owner") throw new HttpError(400, "The owner cannot be removed.");
    await q("delete from memberships where org_id=$1 and user_id=$2", [req.org.id, id]);
    await audit(req, "team.remove", { userId: id });
    return { ok: true };
  });

  // Accept an invite: signed-in users join directly; new people create an account at the same time.
  app.post("/api/invites/accept", authLimit, async (req, reply) => {
    const b = z.object({ token: z.string().min(10), name: name.optional(), password: password.optional() }).parse(req.body);
    const inv = await one("select * from invites where token=$1 and accepted_at is null and created_at > now() - interval '14 days'", [b.token]);
    if (!inv) throw new HttpError(404, "This invite link has expired or was already used.");
    const existing = await one("select id, password_hash, totp_enabled_at from users where email=$1", [inv.email]);
    const me = await optionalUser(req);
    let userId = existing?.id, signedIn = false;
    if (me && me.email.toLowerCase() === String(inv.email).toLowerCase()) { userId = me.id; signedIn = true; }
    else if (!existing) {
      if (!b.name || !b.password) throw new HttpError(400, "Enter your name and a password to create your account.", "needs_account");
      const bad = passwordProblem(b.password, inv.email); if (bad) throw new HttpError(400, bad, "weak_password");
      userId = (await one("insert into users (email, name, password_hash, password_changed_at) values ($1,$2,$3,now()) returning id", [inv.email, b.name, await hashPassword(b.password)])).id;
    } else if (b.password && !existing.totp_enabled_at) {
      if (!await checkPassword(b.password, existing.password_hash)) throw new HttpError(401, "Password is wrong for this email.");
    } else throw new HttpError(400, `Sign in as ${inv.email} to accept.`, "needs_login");
    await q("insert into memberships (org_id, user_id, role) values ($1,$2,$3) on conflict do nothing", [inv.org_id, userId, inv.role]);
    await q("update invites set accepted_at=now() where token=$1", [b.token]);
    if (signedIn) await q("update sessions set org_id=$1 where token_hash=$2", [inv.org_id, req.sessionHash]);
    else await createSession(reply, userId, inv.org_id);
    return { ok: true };
  });

  // ---------- Account security ----------
  const meRow = id => one("select id, email, password_hash, totp_enabled_at, totp_pending_enc, totp_secret_enc, recovery_codes, password_changed_at from users where id=$1", [id]);
  const pwBody = z.string().min(1, "Enter your password.").max(200);

  app.get("/api/account/security", { preHandler: requireAuth }, async req => {
    const u = await meRow(req.user.id);
    const sessions = await many("select token_hash, created_at, last_seen_at, ip, user_agent, mfa from sessions where user_id=$1 and expires_at > now() order by last_seen_at desc", [req.user.id]);
    const events = await many("select outcome, ip, user_agent, created_at from login_events where user_id=$1 order by created_at desc limit 25", [req.user.id]);
    return { twoStep: !!u.totp_enabled_at, twoStepSince: u.totp_enabled_at, recoveryLeft: (u.recovery_codes || []).length, passwordChangedAt: u.password_changed_at,
      sessions: sessions.map(s => ({ id: s.token_hash.slice(0, 16), current: s.token_hash === req.sessionHash, createdAt: s.created_at, lastSeenAt: s.last_seen_at, ip: s.ip, device: s.user_agent, twoStep: s.mfa })),
      events, idleHours: config.sessionIdleHours };
  });

  app.post("/api/account/2fa/setup", { preHandler: requireAuth }, async req => {
    const u = await meRow(req.user.id);
    if (u.totp_enabled_at) throw new HttpError(400, "Two-step verification is already on.");
    const secret = newSecret();
    await q("update users set totp_pending_enc=$2 where id=$1", [u.id, encrypt({ secret })]);
    return { secret: secret.match(/.{1,4}/g).join(" "), uri: otpauthUri(secret, u.email) };
  });

  app.post("/api/account/2fa/enable", { preHandler: requireAuth }, async req => {
    const b = z.object({ code: z.string().trim().min(6).max(10) }).parse(req.body);
    const u = await meRow(req.user.id);
    if (!u.totp_pending_enc) throw new HttpError(400, "Start the set-up again.");
    const secret = decrypt(u.totp_pending_enc).secret, step = verifyCode(secret, b.code);
    if (step == null) throw new HttpError(400, "That code didn't match. Type the newest 6-digit code from the app.");
    const codes = recoveryCodes();
    await q("update users set totp_secret_enc=$2, totp_pending_enc=null, totp_enabled_at=now(), totp_last_step=$3, recovery_codes=$4 where id=$1",
      [u.id, encrypt({ secret }), step, JSON.stringify(codes.map(c => sha256(c.replace(/[^a-z0-9]/g, ""))))]);
    await q("update sessions set mfa=true where token_hash=$1", [req.sessionHash]);
    // other devices signed in with only a password are signed out
    await q("delete from sessions where user_id=$1 and token_hash <> $2", [u.id, req.sessionHash]);
    await logLogin(req, u.id, u.email, "two_step_on");
    return { ok: true, recoveryCodes: codes };
  });

  app.post("/api/account/2fa/disable", { preHandler: requireAuth }, async req => {
    const b = z.object({ password: pwBody, code: z.string().trim().min(6).max(20) }).parse(req.body);
    const u = await meRow(req.user.id);
    if (!u.totp_enabled_at) return { ok: true };
    if (!await checkPassword(b.password, u.password_hash)) throw new HttpError(401, "Password is wrong.");
    const c = b.code.replace(/\s+/g, "").toLowerCase();
    const okCode = /^\d{6}$/.test(c) ? verifyCode(decrypt(u.totp_secret_enc).secret, c) != null : (u.recovery_codes || []).includes(sha256(c.replace(/[^a-z0-9]/g, "")));
    if (!okCode) throw new HttpError(401, "That code didn't work.");
    await q("update users set totp_secret_enc=null, totp_pending_enc=null, totp_enabled_at=null, totp_last_step=null, recovery_codes='[]' where id=$1", [u.id]);
    await logLogin(req, u.id, u.email, "two_step_off");
    return { ok: true };
  });

  app.post("/api/account/2fa/recovery", { preHandler: requireAuth }, async req => {
    const b = z.object({ password: pwBody }).parse(req.body);
    const u = await meRow(req.user.id);
    if (!u.totp_enabled_at) throw new HttpError(400, "Turn on two-step verification first.");
    if (!await checkPassword(b.password, u.password_hash)) throw new HttpError(401, "Password is wrong.");
    const codes = recoveryCodes();
    await q("update users set recovery_codes=$2 where id=$1", [u.id, JSON.stringify(codes.map(c => sha256(c.replace(/[^a-z0-9]/g, ""))))]);
    return { ok: true, recoveryCodes: codes };
  });

  app.post("/api/account/password", { preHandler: requireAuth, ...authLimit }, async req => {
    const b = z.object({ current: pwBody, next: password }).parse(req.body);
    const u = await meRow(req.user.id);
    if (!await checkPassword(b.current, u.password_hash)) throw new HttpError(401, "Current password is wrong.");
    const bad = passwordProblem(b.next, u.email); if (bad) throw new HttpError(400, bad, "weak_password");
    if (await checkPassword(b.next, u.password_hash)) throw new HttpError(400, "Choose a password you haven't used here.");
    await q("update users set password_hash=$2, password_changed_at=now() where id=$1", [u.id, await hashPassword(b.next)]);
    await q("delete from sessions where user_id=$1 and token_hash <> $2", [u.id, req.sessionHash]);
    await logLogin(req, u.id, u.email, "password_changed");
    return { ok: true };
  });

  app.delete("/api/account/sessions/:id", { preHandler: requireAuth }, async req => {
    const id = String(req.params.id || "");
    if (!/^[0-9a-f]{16}$/.test(id)) throw new HttpError(400, "Unknown session.");
    await q("delete from sessions where user_id=$1 and left(token_hash, 16)=$2", [req.user.id, id]);
    return { ok: true };
  });
  app.post("/api/account/sessions/others", { preHandler: requireAuth }, async req => {
    const r = await q("delete from sessions where user_id=$1 and token_hash <> $2", [req.user.id, req.sessionHash]);
    return { ok: true, signedOut: r.rowCount || 0 };
  });
}
