import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";

let t, u, org;
before(async () => {
  t = await setup(); u = await t.signup("adp@example.com", "Ads Brand");
  org = (await u.req("GET", "/api/me")).json().org.id;
  // today and 40 days ago (previous period for 30 days)
  await t.db.q(`insert into ad_spend_daily (org_id, platform, day, campaign_id, campaign_name, spend, impressions, clicks, purchases, purchase_value, currency) values
    ($1,'meta',current_date,'C1','Advantage+ Sales',1000,50000,500,5,6000,'INR'), ($1,'meta',current_date - 1,'C1','Advantage+ Sales',500,20000,200,2,2000,'INR'),
    ($1,'meta',current_date,'C2','Retargeting',250,5000,100,1,900,'INR'), ($1,'meta',current_date - 40,'C1','Advantage+ Sales',800,30000,300,3,3000,'INR'),
    ($1,'google',current_date,'G1','Brand search',300,1000,90,2,1500,'INR')`, [org]);
  await t.db.q(`insert into ad_daily (org_id, campaign_id, day, impressions, clicks, spend, sales, orders) values ($1,'A1',current_date,8000,120,400,2000,4)`, [org]);
  await t.db.q(`insert into shopify_orders (org_id, order_id, name, created_at, updated_at, subtotal, total, utm_campaign, channel) values
    ($1,'s1','#1',now(),now(),3000,3000,'C1','meta_ads'), ($1,'s2','#2',now(),now(),1200,1200,'G1','google_ads')`, [org]);
});
after(async () => { await t.close(); });

test("Ads › Meta Ads: totals, previous period, daily series, campaigns with Shopify matches", async () => {
  const d = (await u.req("GET", "/api/ads/platform?platform=meta&days=30")).json();
  assert.equal(d.totals.spend, 1750); assert.equal(d.totals.clicks, 800); assert.equal(d.totals.purchases, 8); assert.equal(d.totals.value, 8900);
  assert.equal(d.prev.spend, 800);
  assert.equal(d.daily.length, 30); assert.equal(d.daily.at(-1).spend, 1250);
  assert.deepEqual(d.campaigns.map(c => c.id), ["C1", "C2"]);
  assert.equal(d.campaigns[0].orders, 1); assert.equal(d.campaigns[0].revenue, 3000);
  assert.deepEqual(d.shop, { orders: 1, revenue: 3000 });
  assert.equal(d.connection, null);
  assert.equal((await u.req("GET", "/api/ads/platform?platform=tiktok")).json().error, "Unknown platform.");
});

test("Ads › All ad channels: Amazon, Meta and Google side by side", async () => {
  const d = (await u.req("GET", "/api/ads/channels?days=30")).json();
  const by = Object.fromEntries(d.channels.map(c => [c.key, c]));
  assert.equal(by.amazon.spend, 400); assert.equal(by.amazon.value, 2000); assert.equal(by.amazon.connected, true);
  assert.equal(by.meta.spend, 1750); assert.equal(by.meta.prevSpend, 800); assert.deepEqual(by.meta.store, { orders: 1, revenue: 3000 });
  assert.equal(by.google.spend, 300); assert.deepEqual(by.google.store, { orders: 1, revenue: 1200 });
  const today = d.daily.at(-1);
  assert.deepEqual([today.amazon, today.meta, today.google], [400, 1250, 300]);
});
