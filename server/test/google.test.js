import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { setup } from "./helpers.js";

const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = JSON.stringify({ type: "service_account", client_email: "pulse@proj.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
const today = new Date().toISOString().slice(0, 10), ymd = today.replace(/-/g, "");
let tokenCalls = [], adsCalls = [];
const mock = http.createServer((req, res) => {
  let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    res.setHeader("content-type", "application/json");
    const u = new URL(req.url, "http://x");
    if (u.pathname === "/token") {
      const f = Object.fromEntries(new URLSearchParams(b)); tokenCalls.push(f);
      if (f.grant_type === "authorization_code") return f.code === "goodcode" ? res.end(JSON.stringify({ access_token: "at", refresh_token: "rt-1", expires_in: 3600 })) : (res.writeHead(400), res.end('{"error":"invalid_grant"}'));
      if (f.grant_type === "refresh_token") return f.refresh_token === "rt-1" ? res.end(JSON.stringify({ access_token: "ads-at", expires_in: 3600 })) : (res.writeHead(400), res.end('{"error":"invalid_grant","error_description":"Token has been expired or revoked."}'));
      if (f.grant_type.includes("jwt-bearer")) return res.end(JSON.stringify({ access_token: "ga-at", expires_in: 3600 }));
    }
    if (u.pathname === "/v26/customers/1234567890/googleAds:searchStream") {
      adsCalls.push({ dev: req.headers["developer-token"], login: req.headers["login-customer-id"], auth: req.headers.authorization, q: JSON.parse(b).query });
      if (req.headers.authorization !== "Bearer ads-at") { res.writeHead(401); return res.end(JSON.stringify([{ error: { code: 401, message: "Request had invalid authentication credentials.", status: "UNAUTHENTICATED" } }])); }
      if (/FROM search_term_view/.test(JSON.parse(b).query)) return res.end(JSON.stringify([{ results: [
        { campaign: { id: "777", name: "Search - Brand" }, adGroup: { name: "Diapers" }, searchTermView: { searchTerm: "Cloth Diaper India" }, segments: { date: today, searchTermMatchType: "PHRASE" }, metrics: { costMicros: "600000000", impressions: "900", clicks: "40", conversions: 3, conversionsValue: 3600 } },
        { campaign: { id: "777", name: "Search - Brand" }, adGroup: { name: "Diapers" }, searchTermView: { searchTerm: "free diaper samples" }, segments: { date: today, searchTermMatchType: "BROAD" }, metrics: { costMicros: "300000000", impressions: "700", clicks: "25", conversions: 0, conversionsValue: 0 } }] }]));
      if (/FROM customer/.test(JSON.parse(b).query)) return res.end(JSON.stringify([{ results: [{ customer: { descriptiveName: "Dumbledo", currencyCode: "INR" } }] }]));
      return res.end(JSON.stringify([{ results: [
        { campaign: { id: "777", name: "Search - Brand" }, segments: { date: today }, metrics: { costMicros: "1500000000", impressions: "4000", clicks: "250", conversions: 6, conversionsValue: 7200 } },
        { campaign: { id: "888", name: "PMax - Diapers" }, segments: { date: today }, metrics: { costMicros: "500000000", impressions: "9000", clicks: "120", conversions: 1.5, conversionsValue: 1800 } }] }]));
    }
    if (u.pathname === "/v1beta/properties/314159265:runReport") {
      if (req.headers.authorization !== "Bearer ga-at") { res.writeHead(401); return res.end("{}"); }
      const body = JSON.parse(b);
      if (!body.dimensions) return res.end(JSON.stringify({ rows: [{ metricValues: [{ value: "1234" }] }], rowCount: 1 }));
      const row = (g, s, m, n) => ({ dimensionValues: [{ value: ymd }, { value: g }, { value: s }, { value: m }], metricValues: [n, n - 10, n - 20, 2, 3000].map(v => ({ value: String(v) })) });
      return res.end(JSON.stringify({ rowCount: 3, rows: [row("Paid Social", "facebook", "paid", 400), row("Paid Search", "google", "cpc", 300), row("Direct", "(direct)", "(none)", 200)] }));
    }
    res.writeHead(404); res.end("{}");
  });
});
let t, u;
before(async () => {
  await new Promise(r => mock.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${mock.address().port}`;
  Object.assign(process.env, { GOOGLE_TOKEN_URL: base + "/token", GOOGLE_ADS_URL: base, GA4_DATA_URL: base, GOOGLE_AUTH_URL: base + "/auth" });
  t = await setup(); u = await t.signup("goog@example.com", "Google Brand");
});
after(async () => { mock.close(); await t.close(); });

test("Google Ads: saved until sign-in, OAuth sign-in stores the refresh token, spend synced per campaign", async () => {
  let r = await u.req("PUT", "/api/integrations/google_ads", { fields: { customer_id: "123-456-7890", client_id: "cid.apps.googleusercontent.com", client_secret: "csecret" } });
  assert.equal(r.json().status, "saved", r.body);
  assert.match(r.json().message, /Sign in with Google/);

  r = await u.req("GET", "/api/integrations/google_ads/oauth/start");
  assert.equal(r.statusCode, 302);
  const loc = new URL(r.headers.location);
  assert.equal(loc.searchParams.get("client_id"), "cid.apps.googleusercontent.com");
  assert.equal(loc.searchParams.get("scope"), "https://www.googleapis.com/auth/adwords");
  assert.equal(loc.searchParams.get("access_type"), "offline");
  const state = loc.searchParams.get("state"), nonce = /pulse_goauth=([^;]+)/.exec(r.headers["set-cookie"])[1];

  // wrong nonce cookie: refused
  r = await t.app.inject({ method: "GET", url: `/api/integrations/google_ads/oauth/callback?code=goodcode&state=${encodeURIComponent(state)}`, headers: { cookie: "pulse_goauth=nope" } });
  assert.match(decodeURIComponent(r.headers.location), /expired/);
  r = await t.app.inject({ method: "GET", url: `/api/integrations/google_ads/oauth/callback?code=goodcode&state=${encodeURIComponent(state)}`, headers: { cookie: `pulse_goauth=${nonce}` } });
  assert.equal(r.statusCode, 302);
  assert.match(decodeURIComponent(r.headers.location), /Connected to Dumbledo/);
  const it = (await u.req("GET", "/api/integrations")).json().integrations.find(x => x.platform === "google_ads");
  assert.equal(it.status, "connected"); assert.ok(it.secrets.refresh_token, "refresh token saved (masked)");
  assert.equal(tokenCalls.find(c => c.grant_type === "authorization_code").redirect_uri, "http://localhost:8080/api/integrations/google_ads/oauth/callback");

  r = await u.req("POST", "/api/integrations/google_ads/sync", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().message, /Dumbledo: 2 campaign-day rows, 2,000 spent.*2 search term rows/);
  const st = await t.db.many("select search_term, match_type, spend::float, conversions::float from search_terms_ext where platform='google' order by spend desc");
  assert.deepEqual(st.map(x => [x.search_term, x.match_type, x.spend, x.conversions]), [["cloth diaper india", "phrase", 600, 3], ["free diaper samples", "broad", 300, 0]]);
  assert.equal(adsCalls.at(-1).dev, undefined, "no developer token sent"); assert.equal(adsCalls.at(-1).auth, "Bearer ads-at"); assert.equal(adsCalls.at(-1).login, undefined);
  assert.ok(adsCalls.some(c => /FROM campaign WHERE segments.date BETWEEN/.test(c.q)));
  assert.match(adsCalls.at(-1).q, /FROM search_term_view/);
});

test("GA4: service account signs in, sessions by channel synced; ROI shows Google spend, sessions and conversion rate", async () => {
  assert.equal((await u.req("PUT", "/api/integrations/ga4", { fields: { property_id: "G-ABC123", service_account_json: SA } })).json().status, "error");
  assert.equal((await u.req("PUT", "/api/integrations/ga4", { fields: { property_id: "314159265", service_account_json: "{not json" } })).json().status, "error");
  let r = await u.req("PUT", "/api/integrations/ga4", { fields: { property_id: "314159265", service_account_json: SA } });
  assert.equal(r.json().status, "connected", r.body);
  assert.match(r.json().message, /1,234 sessions/);
  const jwt = tokenCalls.find(c => c.grant_type.includes("jwt-bearer")).assertion.split(".");
  const claims = JSON.parse(Buffer.from(jwt[1], "base64url"));
  assert.equal(claims.iss, "pulse@proj.iam.gserviceaccount.com"); assert.equal(claims.scope, "https://www.googleapis.com/auth/analytics.readonly");
  r = await u.req("POST", "/api/integrations/ga4/sync", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().message, /3 rows, 900 sessions/);

  const org = (await u.req("GET", "/api/me")).json().org.id;
  await t.db.q(`insert into shopify_orders (org_id, order_id, name, created_at, updated_at, subtotal, total, customer_key, utm_campaign, channel)
    values ($1,'g1','#1',now(),now(),5000,5000,'k1','777','google_ads'), ($1,'g2','#2',now(),now(),2000,2000,'k2','777','google_ads'), ($1,'g3','#3',now(),now(),1000,1000,'k3',null,'meta_ads')`, [org]);
  await u.req("POST", "/api/expenses", { date: today, category: "Google ads", amount: 4321 });   // ignored once the API is connected
  const d = (await u.req("GET", "/api/roi?days=30")).json();
  const g = d.channels.find(c => c.key === "google_ads"), m = d.channels.find(c => c.key === "meta_ads");
  assert.equal(g.spend, 2000); assert.equal(g.spendSource, "Google Ads API"); assert.equal(g.revenue, 7000); assert.equal(g.platformValue, 9000);
  assert.equal(g.sessions, 300); assert.equal(m.sessions, 400);
  assert.equal(d.channels.find(c => c.key === "direct").sessions, 200);
  assert.equal(d.ga4.hasData, true); assert.equal(d.ga4.sessions, 900);
  const c777 = d.googleCampaigns.find(c => c.id === "777");
  assert.equal(c777.spend, 1500); assert.equal(c777.orders, 2); assert.equal(c777.revenue, 7000); assert.equal(c777.purchases, 6);
  assert.equal(Math.round(d.daily.at(-1).spend), 2000);
});
