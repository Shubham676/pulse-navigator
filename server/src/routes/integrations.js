// Connections hub: platform catalog, saved connections (credentials encrypted), connection tests and inbound webhooks.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { one, many, q } from "../db.js";
import { config } from "../config.js";
import { encrypt, decrypt, randomToken, hmacHex, safeEqual } from "../lib/crypto.js";
import { requireAuth, requireOrg, canAdmin, canEdit, HttpError, audit, basePath } from "../lib/auth.js";
import { period } from "../lib/period.js";
import { signState, checkState } from "../lib/oauth-state.js";
import { PLATFORMS, CATEGORIES, byId } from "../integrations/catalog.js";
import { TESTERS } from "../integrations/testers.js";
import { SHIPPING_PLATFORMS, applyShipmentEvent, statusGroup } from "../integrations/shipments.js";

const TRACKERS = {
  velocity: async () => (await import("../integrations/velocity.js")).velocityTrack,
  justshyp: async () => (await import("../integrations/justshyp.js")).justshypTrack
};
const logosDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../web/public/logos");
const MAX_EVENT_TEXT = 64 * 1024, KEEP_EVENTS = 500;

function logoFor(id) {
  for (const ext of ["svg", "png", "webp"]) if (fs.existsSync(path.join(logosDir, `${id}.${ext}`))) return `logos/${id}.${ext}`;
  return null;
}
const webhookUrl = token => `${config.publicUrl}/api/webhooks/in/${token}`;
const mask = v => { const s = String(v || ""); return s.length <= 4 ? "••••" : "••••" + s.slice(-4); };

function platformOr404(id) {
  const p = byId[id];
  if (!p || p.access === "live") throw new HttpError(404, "Unknown platform.");
  return p;
}

// What the browser may see about a saved connection: never the secrets themselves.
function present(row, p, { admin }) {
  const secrets = row.secrets_enc ? decrypt(row.secrets_enc) : {};
  return {
    platform: row.platform, status: row.status, message: row.message, lastTestAt: row.last_test_at, updatedAt: row.updated_at,
    lastSyncAt: row.last_sync_at || null, syncMessage: row.sync_message || null,
    settings: row.settings,
    secrets: Object.fromEntries(p.fields.filter(f => f.type === "secret" && secrets[f.key]).map(f => [f.key, mask(secrets[f.key])])),
    webhookUrl: p.webhook ? webhookUrl(row.webhook_token) : null,
    signingSecret: admin ? decrypt(row.signing_enc).secret : null
  };
}

export default async function integrationRoutes(app) {
  // The platform list, with logos found on disk
  app.get("/api/integrations/catalog", { preHandler: requireAuth }, async () => ({
    categories: CATEGORIES,
    platforms: PLATFORMS.map(p => ({ id: p.id, name: p.name, category: p.category, color: p.color, letters: p.letters, access: p.access, note: p.note || "",
      webhook: p.webhook, testable: !!TESTERS[p.id], logo: logoFor(p.id),
      fields: p.fields.map(({ key, label, type, required, placeholder }) => ({ key, label, type, required, placeholder: placeholder || "" })) }))
  }));

  app.get("/api/integrations", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const admin = ["owner", "admin"].includes(req.org.role);
    const rows = await many("select * from integrations where org_id=$1 order by platform", [req.org.id]);
    const counts = await many("select integration_id, count(*)::int n, max(received_at) last from webhook_events where org_id=$1 group by integration_id", [req.org.id]);
    const byInt = Object.fromEntries(counts.map(c => [c.integration_id, c]));
    return { integrations: rows.filter(r => byId[r.platform]).map(r => ({ ...present(r, byId[r.platform], { admin }), events: byInt[r.id]?.n || 0, lastEventAt: byInt[r.id]?.last || null })) };
  });

  async function runTest(req, row, p) {
    const tester = TESTERS[p.id];
    if (!tester) {
      const msg = p.access === "partner" ? "Saved. API sync starts once the platform gives partner API access." : p.access === "webhook" ? "Ready to receive webhooks." : "Saved securely. Data sync for this platform is not built yet.";
      await q("update integrations set status='saved', message=$2, updated_at=now() where id=$1", [row.id, msg]);
      return { ok: true, status: "saved", message: msg };
    }
    const fields = { ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) };
    try {
      const msg = await tester(fields, { orgName: req.org.name, signingSecret: decrypt(row.signing_enc).secret });
      await q("update integrations set status='connected', message=$2, last_test_at=now(), updated_at=now() where id=$1", [row.id, msg]);
      return { ok: true, status: "connected", message: msg };
    } catch (e) {
      const msg = String(e.message || e).slice(0, 300);
      if (e.saved) {   // saved, waiting on a next step (e.g. Sign in with Google)
        await q("update integrations set status='saved', message=$2, last_test_at=now(), updated_at=now() where id=$1", [row.id, msg]);
        return { ok: true, status: "saved", message: msg };
      }
      await q("update integrations set status='error', message=$2, last_test_at=now(), updated_at=now() where id=$1", [row.id, msg]);
      return { ok: false, status: "error", message: msg };
    }
  }

  // Save credentials (blank secret fields keep the saved value), then test
  app.put("/api/integrations/:platform", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const p = platformOr404(req.params.platform);
    const input = z.object({ fields: z.record(z.string(), z.string().max(4000)).default({}) }).parse(req.body || {}).fields;
    const existing = await one("select * from integrations where org_id=$1 and platform=$2", [req.org.id, p.id]);
    const oldSecrets = existing?.secrets_enc ? decrypt(existing.secrets_enc) : {};
    const settings = {}, secrets = {};
    for (const f of p.fields) {
      const v = (input[f.key] ?? "").trim();
      if (f.type === "secret") { if (v) secrets[f.key] = v; else if (oldSecrets[f.key]) secrets[f.key] = oldSecrets[f.key]; }
      else if (v) settings[f.key] = v;
      if (f.required && !(f.type === "secret" ? secrets[f.key] : settings[f.key])) throw new HttpError(400, `Enter ${f.label.toLowerCase()}.`);
    }
    const secretsEnc = Object.keys(secrets).length ? encrypt(secrets) : null;
    const row = existing
      ? await one("update integrations set settings=$2, secrets_enc=$3, updated_at=now() where id=$1 returning *", [existing.id, settings, secretsEnc])
      : await one(`insert into integrations (org_id, platform, settings, secrets_enc, webhook_token, signing_enc, created_by)
                   values ($1,$2,$3,$4,$5,$6,$7) returning *`, [req.org.id, p.id, settings, secretsEnc, randomToken(24), encrypt({ secret: "whsec_" + randomToken(24) }), req.user.id]);
    await audit(req, "integration.save", { platform: p.id });
    const result = await runTest(req, row, p);
    if (p.id === "justshyp" && result.ok) { const { enqueue } = await import("../jobs/worker.js"); await enqueue(req.org.id, "justshyp_sync"); }
    if (["meta_ads", "google_ads", "ga4", "razorpay"].includes(p.id) && result.ok && result.status === "connected") { await q("update integrations set last_sync_at=null where org_id=$1 and platform=$2", [req.org.id, p.id]); const { enqueue } = await import("../jobs/worker.js"); await enqueue(req.org.id, p.id + "_sync"); }
    const fresh = await one("select * from integrations where id=$1", [row.id]);
    return { ...result, integration: present(fresh, p, { admin: true }) };
  });

  // Velocity and JustShyp: track shipments by AWB with the saved credentials
  app.post("/api/integrations/:platform/track", { preHandler: requireAuth }, async req => {
    requireOrg(req); canEdit(req);
    const awbs = [...new Set(String(req.body?.awbs || "").split(/[\s,;]+/).map(x => x.trim()).filter(x => /^[A-Za-z0-9-]{4,40}$/.test(x)))].slice(0, 50);
    if (!awbs.length) throw new HttpError(400, "Enter one or more AWB numbers.");
    const platform = req.params.platform;
    if (!TRACKERS[platform]) throw new HttpError(404, "Tracking is not available for this platform.");
    const row = await one("select * from integrations where org_id=$1 and platform=$2", [req.org.id, platform]);
    if (!row) throw new HttpError(400, `Connect ${byId[platform].name} first.`);
    const fields = { ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) };
    try { return { results: await (await TRACKERS[platform]())(fields, awbs) }; }
    catch (e) { throw new HttpError(502, e.message); }
  });

  // Razorpay: payments, fees, refunds and settlements for the connection page
  app.get("/api/integrations/razorpay/summary", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const PR = period(req.query, { presets: [7, 30, 90], max: 730 }), days = PR.days, org = req.org.id;
    const W = `(created_at at time zone 'Asia/Kolkata')::date between $2::date and $3::date`;
    const [tot, byMethod, setl, setlTot, recon] = await Promise.all([
      one(`select count(*) filter (where status in ('captured','refunded'))::int as captured_n, count(*) filter (where status = 'failed')::int as failed_n,
             coalesce(sum(amount) filter (where status in ('captured','refunded')), 0)::float8 as captured, coalesce(sum(fee) filter (where status in ('captured','refunded')), 0)::float8 as fees,
             coalesce(sum(tax) filter (where status in ('captured','refunded')), 0)::float8 as tax, coalesce(sum(amount_refunded), 0)::float8 as refunded
           from razorpay_payments where org_id=$1 and ${W}`, [org, PR.from, PR.to]),
      many(`select coalesce(method, 'other') as method, count(*)::int as n, sum(amount)::float8 as amount, sum(fee)::float8 as fees
              from razorpay_payments where org_id=$1 and status in ('captured','refunded') and ${W} group by 1 order by 3 desc`, [org, PR.from, PR.to]),
      many(`select id, amount::float8 as amount, fees::float8 as fees, tax::float8 as tax, status, utr, created_at from razorpay_settlements where org_id=$1 order by created_at desc limit 10`, [org]),
      one(`select coalesce(sum(amount), 0)::float8 as amount, count(*)::int as n from razorpay_settlements where org_id=$1 and ${W}`, [org, PR.from, PR.to]),
      one(`select count(*) filter (where o.payment_ref is not null)::int as with_ref, count(p.id)::int as matched,
             count(*) filter (where o.payment_ref is not null and p.id is null)::int as missing
           from shopify_orders o left join razorpay_payments p on p.org_id = o.org_id and p.id = o.payment_ref
          where o.org_id=$1 and o.cancelled_at is null and (o.created_at at time zone 'Asia/Kolkata')::date between $2::date and $3::date`, [org, PR.from, PR.to])
    ]);
    return { days, from: PR.from, to: PR.to, custom: PR.custom, ...tot, byMethod, settlements: setl, settled: setlTot.amount, settlementsN: setlTot.n, recon };
  });

  // Ad and analytics platforms (Meta Ads, Google Ads, GA4): pull now (also runs every few hours)
  app.post("/api/integrations/:platform/sync", { preHandler: requireAuth }, async req => {
    requireOrg(req); canEdit(req);
    const platform = req.params.platform;
    if (!["meta_ads", "google_ads", "ga4", "razorpay"].includes(platform)) throw new HttpError(404, "Unknown platform.");
    const row = await one("select id from integrations where org_id=$1 and platform=$2", [req.org.id, platform]);
    if (!row) throw new HttpError(400, "Connect it first.");
    const r = await (await import("../marketing/sync.js")).runAdSync(platform, req.org.id);
    if (!r.ok) throw new HttpError(502, r.message);
    return r;
  });

  // Google Ads: "Sign in with Google" gets a refresh token with the client ID and secret saved on the connection
  // The redirect address is the one the user is on (www.dumbledo.com/pulse-navigator through the Cloudflare Worker), so it
  // matches what the connection page shows; PUBLIC_URL when the request carries no forwarded host.
  const googleRedirect = req => {
    const host = String(req.headers["x-forwarded-host"] || "").split(",")[0].trim(), proto = String(req.headers["x-forwarded-proto"] || "https").split(",")[0].trim();
    const origin = /^[a-z0-9.-]+(:\d+)?$/i.test(host) && /^https?$/.test(proto) ? `${proto}://${host}${basePath(req)}` : config.publicUrl;
    return `${origin}/api/integrations/google_ads/oauth/callback`;
  };
  app.get("/api/integrations/google_ads/oauth/start", { preHandler: requireAuth }, async (req, reply) => {
    requireOrg(req); canAdmin(req);
    const row = await one("select * from integrations where org_id=$1 and platform='google_ads'", [req.org.id]);
    const f = row ? { ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) } : {};
    if (!f.client_id || !f.client_secret) return reply.redirect(basePath(req) + "/#connections-google_ads");
    const nonce = randomToken(12), state = signState(req.org.id, req.user.id, nonce);
    reply.setCookie("pulse_goauth", nonce, { path: basePath(req) + "/api/integrations/google_ads", httpOnly: true, sameSite: "lax", secure: config.isProd, maxAge: 900 });
    const { ADS_SCOPE } = await import("../marketing/google.js");
    return reply.redirect(`${process.env.GOOGLE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth"}?${new URLSearchParams({ client_id: f.client_id, redirect_uri: googleRedirect(req), response_type: "code", scope: ADS_SCOPE, access_type: "offline", prompt: "consent", include_granted_scopes: "true", state })}`);
  });
  app.get("/api/integrations/google_ads/oauth/callback", async (req, reply) => {
    const back = (msg) => reply.redirect(basePath(req) + "/#connections-google_ads" + (msg ? "?msg=" + encodeURIComponent(msg) : ""));
    const s = checkState(req.query.state, req.cookies.pulse_goauth);
    reply.clearCookie("pulse_goauth", { path: basePath(req) + "/api/integrations/google_ads" });
    if (!s) return back("The sign-in expired. Try again.");
    if (req.query.error || !req.query.code) return back("Google sign-in was cancelled.");
    if (!await one("select 1 from memberships where org_id=$1 and user_id=$2 and role in ('owner','admin')", [s.orgId, s.userId])) return back();
    const row = await one("select * from integrations where org_id=$1 and platform='google_ads'", [s.orgId]);
    if (!row) return back();
    const secrets = row.secrets_enc ? decrypt(row.secrets_enc) : {}, f = { ...row.settings, ...secrets };
    try {
      const { exchangeGoogleCode } = await import("../marketing/google.js");
      const refresh = await exchangeGoogleCode({ client_id: f.client_id, client_secret: f.client_secret, code: String(req.query.code), redirect_uri: googleRedirect(req) });
      await q("update integrations set secrets_enc=$2, updated_at=now() where id=$1", [row.id, encrypt({ ...secrets, refresh_token: refresh })]);
      let msg = "Signed in with Google.";
      try {
        msg = await TESTERS.google_ads({ ...f, refresh_token: refresh });
        await q("update integrations set status='connected', message=$2, last_test_at=now(), last_sync_at=null where id=$1", [row.id, msg]);
        const { enqueue } = await import("../jobs/worker.js"); await enqueue(s.orgId, "google_ads_sync");
      } catch (e) { msg = "Signed in, but: " + e.message; await q("update integrations set status='error', message=$2, last_test_at=now() where id=$1", [row.id, e.message.slice(0, 500)]); }
      return back(msg);
    } catch (e) { return back(e.message); }
  });

  // JustShyp: pull shipments now (also runs every few hours)
  app.post("/api/integrations/justshyp/sync", { preHandler: requireAuth }, async req => {
    requireOrg(req); canEdit(req);
    const row = await one("select * from integrations where org_id=$1 and platform='justshyp'", [req.org.id]);
    if (!row) throw new HttpError(400, "Connect JustShyp first.");
    const { runJustShypSync } = await import("../integrations/justshyp-sync.js");
    const r = await runJustShypSync(req.org.id);
    if (!r.ok) throw new HttpError(502, r.message);
    return r;
  });

  // Shipping partners: live shipments from webhooks (and, for JustShyp, scheduled pulls)
  app.get("/api/integrations/:platform/shipments", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const platform = req.params.platform;
    if (!SHIPPING_PLATFORMS.includes(platform)) throw new HttpError(404, "Unknown shipping partner.");
    const PR = period(req.query, { def: 30, max: 365 }), days = PR.days;
    const rows = await many(`select awb, shipment_id, order_id, order_ref, order_display_id, status, sub_status, carrier, shipment_type, edd, original_edd, delivered_at, tracking_url, first_event_at, last_event_at, history, location
      from shipments where org_id=$1 and source=$3 and (last_event_at at time zone 'Asia/Kolkata')::date between $2::date and $4::date order by last_event_at desc limit 5000`, [req.org.id, PR.from, platform, PR.to]);
    const counts = {};
    for (const r of rows) { r.group = statusGroup(r.status, r.shipment_type); counts[r.group] = (counts[r.group] || 0) + 1; r.late = !r.delivered_at && r.edd && new Date(r.edd) < new Date() && !["delivered", "rto", "cancelled"].includes(r.group); }
    const g = String(req.query.group || ""), qq = String(req.query.q || "").trim().toLowerCase();
    const list = rows.filter(r => (!g || (g === "late" ? r.late : r.group === g)) && (!qq || [r.awb, r.order_ref, r.order_display_id, r.order_id, r.carrier].some(v => v && v.toLowerCase().includes(qq))));
    const last = await one("select max(received_at) last, count(*) filter (where not verified)::int unverified from webhook_events where org_id=$1 and platform=$2 and received_at >= now() - interval '7 days'", [req.org.id, platform]);
    const integ = await one("select last_sync_at, sync_message from integrations where org_id=$1 and platform=$2", [req.org.id, platform]);
    return { days, from: PR.from, to: PR.to, custom: PR.custom, platform, lastSyncAt: integ?.last_sync_at || null, syncMessage: integ?.sync_message || null, total: rows.length, counts: { ...counts, late: rows.filter(r => r.late).length }, shipments: list.slice(0, 500), lastEventAt: last?.last || null, unverified: last?.unverified || 0 };
  });

  app.post("/api/integrations/:platform/test", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const p = platformOr404(req.params.platform);
    const row = await one("select * from integrations where org_id=$1 and platform=$2", [req.org.id, p.id]);
    if (!row) throw new HttpError(404, "Save the connection first.");
    return runTest(req, row, p);
  });

  // New webhook address and signing secret (the old address stops working)
  app.post("/api/integrations/:platform/rotate", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const p = platformOr404(req.params.platform);
    const row = await one("update integrations set webhook_token=$3, signing_enc=$4, updated_at=now() where org_id=$1 and platform=$2 returning *",
      [req.org.id, p.id, randomToken(24), encrypt({ secret: "whsec_" + randomToken(24) })]);
    if (!row) throw new HttpError(404, "Save the connection first.");
    await audit(req, "integration.rotate", { platform: p.id });
    return { integration: present(row, p, { admin: true }) };
  });

  app.delete("/api/integrations/:platform", { preHandler: requireAuth }, async req => {
    canAdmin(req);
    const p = platformOr404(req.params.platform);
    await q("delete from integrations where org_id=$1 and platform=$2", [req.org.id, p.id]);
    await audit(req, "integration.delete", { platform: p.id });
    return { ok: true };
  });

  // Recent webhook events (may contain customer details, so members and above only)
  app.get("/api/integrations/events", { preHandler: requireAuth }, async req => {
    canEdit(req);
    const platform = typeof req.query.platform === "string" ? req.query.platform : null;
    const rows = await many(`select id, platform, topic, verified, body, body_text, received_at from webhook_events
      where org_id=$1 and ($2::text is null or platform=$2) order by id desc limit 50`, [req.org.id, platform]);
    return { events: rows };
  });

  // Public inbound webhook: /api/webhooks/in/<token>. Keeps the raw body to check signatures.
  app.register(async scoped => {
    const keepRaw = (req, body, done) => { req.rawBody = body; done(null, body); };
    scoped.removeAllContentTypeParsers();
    scoped.addContentTypeParser("*", { parseAs: "string" }, keepRaw);
    scoped.post("/api/webhooks/in/:token", { config: { rateLimit: { max: 300, timeWindow: "1 minute" } } }, async (req, reply) => {
      const row = await one("select * from integrations where webhook_token=$1", [String(req.params.token)]);
      const p = row && byId[row.platform];
      if (!row || !p?.webhook) return reply.status(404).send({ error: "Unknown webhook address." });
      const raw = typeof req.rawBody === "string" ? req.rawBody : "";
      const secrets = row.secrets_enc ? decrypt(row.secrets_enc) : {};
      const h = req.headers;
      const b64 = s => crypto.createHmac("sha256", s).update(raw).digest("base64");
      let verified = false, topic = null;
      if (p.webhook === "shopify") {
        topic = h["x-shopify-topic"] || null;
        if (secrets.api_secret) { if (!safeEqual(b64(secrets.api_secret), h["x-shopify-hmac-sha256"] || "")) return reply.status(401).send({ error: "Bad signature." }); verified = true; }
      } else if (p.webhook === "razorpay") {
        topic = null;
        const sig = String(h["x-razorpay-signature"] || "");
        if (secrets.webhook_secret) { if (!sig || !safeEqual(hmacHex(secrets.webhook_secret, raw), sig)) return reply.status(401).send({ error: "Bad signature." }); verified = true; }
      } else if (p.webhook === "woocommerce") {
        topic = h["x-wc-webhook-topic"] || (raw.startsWith("webhook_id=") ? "ping" : null);
        if (secrets.webhook_secret && h["x-wc-webhook-signature"]) { if (!safeEqual(b64(secrets.webhook_secret), h["x-wc-webhook-signature"])) return reply.status(401).send({ error: "Bad signature." }); verified = true; }
      } else {
        const signing = decrypt(row.signing_enc).secret;
        const sig = String(h["x-pulse-signature"] || "");
        const key = String(h["x-api-key"] || (/^Bearer\s+/i.test(h.authorization || "") ? h.authorization.replace(/^Bearer\s+/i, "") : ""));
        if (sig) { if (!safeEqual("sha256=" + hmacHex(signing, raw), sig)) return reply.status(401).send({ error: "Bad signature." }); verified = true; }
        else if (key) { if (!safeEqual(signing, key)) return reply.status(401).send({ error: "Bad API key." }); verified = true; }   // e.g. Velocity "API Key" or "Bearer Token" auth
        topic = h["x-event-type"] || h["x-topic"] || null;
      }
      let body = null;
      try { body = raw ? JSON.parse(raw) : null; } catch { /* not JSON */ }
      if (!topic && body && typeof body === "object") topic = body.event || body.topic || body.type || null;
      if (row.platform === "razorpay" && body?.payload) {   // keep buyers' contact and card details out of the event log
        for (const k of ["payment", "refund", "order"]) { const e = body.payload[k]?.entity; if (e) for (const f of ["email", "contact", "card", "vpa", "bank_account", "customer_details", "upi"]) delete e[f]; }
      }
      const ins = await one(`insert into webhook_events (org_id, integration_id, platform, topic, verified, body, body_text) values ($1,$2,$3,$4,$5,$6,$7) returning id`,
        [row.org_id, row.id, row.platform, topic ? String(topic).slice(0, 200) : null, verified, body && typeof body === "object" ? body : null, body && typeof body === "object" ? null : raw.slice(0, MAX_EVENT_TEXT)]);
      await q(`delete from webhook_events where integration_id=$1 and id < (select id from webhook_events where integration_id=$1 order by id desc offset ${KEEP_EVENTS} limit 1)`, [row.id]);
      if (SHIPPING_PLATFORMS.includes(row.platform) && body && typeof body === "object") {
        try { await applyShipmentEvent({ q }, row.org_id, row.platform, body); } catch (e) { req.log.warn({ err: e.message, platform: row.platform }, "shipment webhook not applied"); }
      }
      if (row.platform === "razorpay" && verified && body && typeof body === "object") {
        try { await (await import("../integrations/razorpay.js")).applyRazorpayEvent({ q }, row.org_id, body); } catch (e) { req.log.warn({ err: e.message }, "razorpay webhook not applied"); }
      }
      return { ok: true, id: Number(ins.id) };
    });
  });
}
