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

test("Ads › custom dates: exact window, previous window of the same length, bad ranges refused", async () => {
  const { todayIST, addDays } = await import("../src/lib/period.js");
  const y = addDays(todayIST(), -1);
  const d = (await u.req("GET", `/api/ads/platform?platform=meta&from=${y}&to=${y}`)).json();
  assert.equal(d.custom, true); assert.equal(d.days, 1); assert.equal(d.from, y); assert.equal(d.to, y);
  assert.equal(d.totals.spend, 500); assert.equal(d.daily.length, 1);
  const two = (await u.req("GET", `/api/ads/platform?platform=meta&from=${y}&to=${todayIST()}`)).json();
  assert.equal(two.totals.spend, 1750); assert.equal(two.daily.length, 2);
  const ch = (await u.req("GET", `/api/ads/channels?from=${addDays(todayIST(), -45)}&to=${addDays(todayIST(), -35)}`)).json();
  assert.equal(ch.channels.find(c => c.key === "meta").spend, 800); assert.equal(ch.daily.length, 11);
  assert.equal((await u.req("GET", `/api/ads/channels?from=${todayIST()}&to=${y}`)).statusCode, 400);
  assert.equal((await u.req("GET", `/api/ads/channels?from=2026-02-30&to=${y}`)).statusCode, 400);
  assert.equal((await u.req("GET", `/api/ads/channels?from=2020-01-01&to=${y}`)).statusCode, 400);
});

test("period(): presets, custom dates, future end clipped to today", async () => {
  const { period, todayIST, addDays } = await import("../src/lib/period.js");
  const t0 = todayIST();
  assert.deepEqual(period({ days: "7" }, { presets: [7, 30] }), { days: 7, from: addDays(t0, -6), to: t0, prevFrom: addDays(t0, -13), prevTo: addDays(t0, -7), custom: false });
  assert.equal(period({ days: "9" }, { presets: [7, 30] }).days, 30);
  const c = period({ from: "2026-03-01", to: "2026-03-31" });
  assert.equal(c.days, 31); assert.equal(c.prevFrom, "2026-01-29"); assert.equal(c.prevTo, "2026-02-28");
  assert.equal(period({ from: addDays(t0, -2), to: addDays(t0, 5) }).to, t0);
});
