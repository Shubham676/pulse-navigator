import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";
import { codeAt, stepAt, verifyCode, base32Encode, base32Decode } from "../src/lib/totp.js";
import { passwordProblem } from "../src/lib/auth.js";

let t, u;
const H = { "content-type": "application/json", "x-pulse": "1" };
const post = (url, payload, extra = {}) => t.app.inject({ method: "POST", url, headers: { ...H, ...extra }, payload });
before(async () => { t = await setup(); u = await t.signup("sec@example.com", "Secure Brand"); });
after(async () => { await t.close(); });

test("TOTP matches the RFC 6238 test vector and refuses replays", () => {
  const secret = base32Encode(Buffer.from("12345678901234567890"));
  assert.equal(base32Decode(secret).toString(), "12345678901234567890");
  assert.equal(codeAt(secret, Math.floor(59 / 30)), "287082");          // RFC 6238, T = 59s, last 6 digits of 94287082
  assert.equal(codeAt(secret, Math.floor(1111111109 / 30)), "081804");
  const now = Date.now(), c = codeAt(secret, stepAt(now));
  const st = verifyCode(secret, c, null, now); assert.equal(st, stepAt(now));
  assert.equal(verifyCode(secret, c, st, now), null);
  assert.equal(verifyCode(secret, "12345", null, now), null);
});

test("password rules", () => {
  assert.match(passwordProblem("short-pw", "a@b.com"), /12 characters/);
  assert.match(passwordProblem("password1234", "a@b.com"), /too easy/);
  assert.match(passwordProblem("shubham-is-great-1", "shubham@x.com"), /email name/);
  assert.equal(passwordProblem("quiet-river-lamp-7", "a@b.com"), null);
  return post("/api/auth/signup", { name: "W", email: "weak@example.com", password: "123456789012", brand: "B" }).then(r => { assert.equal(r.statusCode, 400); assert.match(r.json().error, /too easy/); });
});

test("security headers: no framing, no caching of API data", async () => {
  const r = await t.app.inject({ method: "GET", url: "/api/me", headers: { cookie: u.cookie } });
  assert.match(r.headers["content-security-policy"], /frame-ancestors 'none'/);
  assert.equal(r.headers["x-frame-options"], "DENY");
  assert.equal(r.headers["cache-control"], "no-store");
  assert.match(r.headers["permissions-policy"], /camera=\(\)/);
  assert.equal(r.json().security.twoStep, false);
});

test("requests from another site are refused", async () => {
  const bad = await t.app.inject({ method: "POST", url: "/api/expenses", headers: { ...H, cookie: u.cookie, origin: "https://dumbledo-login.example" }, payload: {} });
  assert.equal(bad.statusCode, 403);
  const own = await t.app.inject({ method: "POST", url: "/api/auth/logout", headers: { ...H, origin: "http://localhost:80", host: "localhost:80" }, payload: {} });
  assert.equal(own.statusCode, 200);
});

test("account locks after 5 wrong passwords", async () => {
  await t.signup("lock@example.com", "Lock Brand");
  for (let i = 0; i < 5; i++) assert.equal((await post("/api/auth/login", { email: "lock@example.com", password: "wrong-password-xx" }, { "x-forwarded-for": "10.0.0." + i })).statusCode, 401);
  const r = await post("/api/auth/login", { email: "lock@example.com", password: "a-long-password-1" }, { "x-forwarded-for": "10.0.1.1" });
  assert.equal(r.statusCode, 429); assert.match(r.json().error, /locked/);
  const ev = await t.db.many("select outcome from login_events where email='lock@example.com' order by id");
  assert.deepEqual(ev.map(e => e.outcome).slice(-2), ["wrong_password", "locked"]);
});

test("two-step verification: set up, sign in with a code, recovery code, sessions", async () => {
  const s = (await u.req("POST", "/api/account/2fa/setup", {})).json();
  assert.match(s.uri, /^otpauth:\/\/totp\/Pulse%20Navigator:sec%40example.com\?secret=/);
  const secret = s.secret.replace(/ /g, "");
  const enc = await t.db.one("select totp_pending_enc from users where email='sec@example.com'");
  assert.ok(enc.totp_pending_enc && !enc.totp_pending_enc.includes(secret), "secret stored encrypted");
  assert.equal((await u.req("POST", "/api/account/2fa/enable", { code: "000000" })).statusCode, 400);
  const on = await u.req("POST", "/api/account/2fa/enable", { code: codeAt(secret, stepAt()) });
  assert.equal(on.statusCode, 200, on.body);
  const recovery = on.json().recoveryCodes; assert.equal(recovery.length, 8);

  // password alone no longer signs in
  const p = (await post("/api/auth/login", { email: "sec@example.com", password: "a-long-password-1" }, { "x-forwarded-for": "10.1.0.1" })).json();
  assert.equal(p.twoStep, true); assert.ok(p.ticket);
  assert.equal((await post("/api/auth/2fa", { ticket: p.ticket, code: "111111" }, { "x-forwarded-for": "10.1.0.2" })).statusCode, 401);
  assert.equal((await post("/api/auth/2fa", { ticket: p.ticket.replace(/.$/, "x"), code: "111111" }, { "x-forwarded-for": "10.1.0.3" })).statusCode, 401);
  const ok = await post("/api/auth/2fa", { ticket: p.ticket, code: codeAt(secret, stepAt() + 1) }, { "x-forwarded-for": "10.1.0.4" });
  assert.equal(ok.statusCode, 200, ok.body);
  const cookie2 = ok.headers["set-cookie"].split(";")[0];
  // a recovery code works once
  const p2 = (await post("/api/auth/login", { email: "sec@example.com", password: "a-long-password-1" }, { "x-forwarded-for": "10.1.0.5" })).json();
  const rc = await post("/api/auth/2fa", { ticket: p2.ticket, code: recovery[0].toUpperCase() }, { "x-forwarded-for": "10.1.0.6" });
  assert.equal(rc.statusCode, 200, rc.body); assert.equal(rc.json().recoveryLeft, 7);
  const p3 = (await post("/api/auth/login", { email: "sec@example.com", password: "a-long-password-1" }, { "x-forwarded-for": "10.1.0.7" })).json();
  assert.equal((await post("/api/auth/2fa", { ticket: p3.ticket, code: recovery[0] }, { "x-forwarded-for": "10.1.0.8" })).statusCode, 401);

  const me2 = (m, url, body) => t.app.inject({ method: m, url, headers: { ...H, cookie: cookie2 }, payload: body });
  const sec = (await me2("GET", "/api/account/security")).json();
  assert.equal(sec.twoStep, true); assert.equal(sec.recoveryLeft, 7);
  assert.ok(sec.sessions.find(x => x.current).twoStep);
  assert.ok(sec.events.some(e => e.outcome === "recovery_code"));
  const out = (await me2("POST", "/api/account/sessions/others", {})).json();
  assert.ok(out.signedOut >= 1);
  assert.equal((await me2("GET", "/api/account/security")).json().sessions.length, 1);

  // change password: weak refused, others signed out
  assert.equal((await me2("POST", "/api/account/password", { current: "a-long-password-1", next: "password1234" })).statusCode, 400);
  assert.equal((await me2("POST", "/api/account/password", { current: "a-long-password-1", next: "calm-orbit-teapot-42" })).statusCode, 200);
  // turn off needs password and a code
  assert.equal((await me2("POST", "/api/account/2fa/disable", { password: "calm-orbit-teapot-42", code: "000000" })).statusCode, 401);
  assert.equal((await me2("POST", "/api/account/2fa/disable", { password: "calm-orbit-teapot-42", code: recovery[1] })).statusCode, 200);
  assert.equal((await me2("GET", "/api/account/security")).json().twoStep, false);
});

test("idle sessions are signed out", async () => {
  const v = await t.signup("idle@example.com", "Idle Brand");
  await t.db.q("update sessions set last_seen_at = now() - interval '10 days' where user_id=(select id from users where email='idle@example.com')");
  const r = await v.req("GET", "/api/me");
  assert.equal(r.statusCode, 401); assert.match(r.json().error, /no activity/);
});
