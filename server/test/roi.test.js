import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { setup } from "./helpers.js";
import { attributeOrder, classify } from "../src/marketing/attribution.js";

test("attribution: checkout UTM attributes, rzp_3p_utm, Shopify visits, referrers", () => {
  const meta = { sourceName: "436535984129", customAttributes: [{ key: "utm_source", value: "facebook" }, { key: "utm_medium", value: "paid" }, { key: "utm_campaign", value: "120252764169920506" }, { key: "fbclid", value: "x" }] };
  assert.deepEqual(attributeOrder(meta), { utm_source: "facebook", utm_medium: "paid", utm_campaign: "120252764169920506", utm_content: null, utm_term: null, referrer: null, channel: "meta_ads" });
  assert.equal(attributeOrder({ customAttributes: [{ key: "rzp_3p_utm", value: "utm_source:google||utm_medium:cpc||utm_campaign:999" }] }).channel, "google_ads");
  assert.equal(attributeOrder({ customAttributes: [{ key: "rzp_3p_utm", value: "utm_source:(direct)||utm_medium:(none)" }], sourceName: "436535984129" }).channel, "direct");
  assert.equal(attributeOrder({ sourceName: "web", customerJourneySummary: { lastVisit: { source: "Instagram", referrerUrl: "https://instagram.com/", utmParameters: { source: "facebook", medium: "paid", campaign: "1" } } } }).channel, "meta_ads");
  assert.equal(attributeOrder({ sourceName: "web", customerJourneySummary: { lastVisit: { source: "Instagram", referrerUrl: "https://instagram.com/" } } }).channel, "social");
  assert.equal(attributeOrder({ sourceName: "web", customerJourneySummary: { lastVisit: { source: "Google", referrerUrl: "https://www.google.com/" } } }).channel, "organic_search");
  assert.equal(classify({ source: "whatsapp", medium: "broadcast" }), "email_sms");
  assert.equal(classify({ referrer: "https://someblog.in/post" }), "referral");
  assert.equal(classify({ shopSource: "pos" }), "other");
  assert.equal(classify({ gclid: true }), "google_ads");
});

// Mock Meta Graph API
let seen = [];
const mock = http.createServer((req, res) => {
  const u = new URL(req.url, "http://x"); seen.push(u.pathname);
  res.setHeader("content-type", "application/json");
  if (u.searchParams.get("access_token") !== "good") { res.writeHead(400); return res.end(JSON.stringify({ error: { message: "Invalid OAuth access token.", type: "OAuthException", code: 190 } })); }
  if (u.pathname === "/v26.0/act_1112223334") return res.end(JSON.stringify({ id: "act_1112223334", name: "Dumbledo Ads", currency: "INR", account_status: 1 }));
  if (u.pathname === "/v26.0/act_1112223334/insights") {
    const today = new Date().toISOString().slice(0, 10);
    if (!u.searchParams.get("after")) return res.end(JSON.stringify({ data: [
      { campaign_id: "C1", campaign_name: "Diapers - Sales", date_start: today, spend: "1000.50", impressions: "20000", clicks: "300", actions: [{ action_type: "purchase", value: "3" }, { action_type: "omni_purchase", value: "4" }], action_values: [{ action_type: "omni_purchase", value: "5200" }] }
    ], paging: { next: `${u.origin.replace("x", req.headers.host)}/v26.0/act_1112223334/insights?access_token=good&after=p2` } }));
    return res.end(JSON.stringify({ data: [{ campaign_id: "C2", campaign_name: "Retargeting", date_start: today, spend: "499.50", impressions: "5000", clicks: "80", actions: [], action_values: [] }] }));
  }
  res.writeHead(404); res.end("{}");
});
let t, u;
before(async () => {
  await new Promise(r => mock.listen(0, "127.0.0.1", r));
  process.env.META_GRAPH_URL = `http://127.0.0.1:${mock.address().port}`;
  t = await setup(); u = await t.signup("roi@example.com", "ROI Brand");
});
after(async () => { mock.close(); await t.close(); });

test("Meta Ads: bad token refused, good token connects, sync saves campaign spend; ROI page joins it to Shopify orders", async () => {
  let r = await u.req("PUT", "/api/integrations/meta_ads", { fields: { ad_account_id: "act_1112223334", access_token: "bad" } });
  assert.equal(r.json().status, "error", r.body);
  assert.equal((await u.req("PUT", "/api/integrations/meta_ads", { fields: { ad_account_id: "nonsense", access_token: "good" } })).json().status, "error");
  r = await u.req("PUT", "/api/integrations/meta_ads", { fields: { ad_account_id: "act_1112223334", access_token: "good" } });
  assert.equal(r.json().status, "connected", r.body);
  r = await u.req("POST", "/api/integrations/meta_ads/sync", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().message, /2 campaign-day rows/);

  // two Shopify orders: one from Meta campaign C1 (new customer), one direct
  const org = (await u.req("GET", "/api/me")).json().org.id;
  await t.db.q(`insert into shopify_orders (org_id, order_id, name, created_at, updated_at, subtotal, total, customer_key, utm_source, utm_medium, utm_campaign, channel)
    values ($1,'o1','#1',now(),now(),3000,3000,'c1','facebook','paid','C1','meta_ads'), ($1,'o2','#2',now(),now(),1000,1000,'c2',null,null,null,'direct')`, [org]);
  await u.req("POST", "/api/expenses", { date: new Date().toISOString().slice(0, 10), category: "Google ads", amount: 500 });
  await u.req("POST", "/api/expenses", { date: new Date().toISOString().slice(0, 10), category: "Meta ads", amount: 999 });   // ignored: Meta API is connected

  const d = (await u.req("GET", "/api/roi?days=30")).json();
  const m = d.channels.find(c => c.key === "meta_ads"), g = d.channels.find(c => c.key === "google_ads");
  assert.equal(m.spend, 1500); assert.equal(m.revenue, 3000); assert.equal(m.orders, 1); assert.equal(m.newCustomers, 1); assert.equal(m.platformValue, 5200); assert.equal(m.spendSource, "Meta Ads API");
  assert.equal(g.spend, 500); assert.equal(g.spendSource, "Your expenses");
  assert.equal(d.totals.spend, 2000); assert.equal(d.totals.revenue, 4000); assert.equal(d.totals.newCustomers, 2);
  const c1 = d.metaCampaigns.find(c => c.id === "C1");
  assert.equal(c1.purchases, 4, "omni_purchase preferred"); assert.equal(c1.orders, 1); assert.equal(c1.revenue, 3000);
  assert.equal(d.attribution.tagged, 1); assert.equal(d.attribution.direct, 1);
  assert.equal(d.daily.length, 30);
  assert.equal(Math.round(d.daily.at(-1).spend), 2000);
});
