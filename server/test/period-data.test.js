import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";

let t, u, org;
before(async () => {
  t = await setup(); u = await t.signup("pd@example.com", "Period Brand");
  org = (await u.req("GET", "/api/me")).json().org.id;
  // 10:30 IST on 1 Nov (two units, Maharashtra) and 20:00 IST on 15 Nov (one unit, Karnataka, business buyer); 1 Dec is outside the range
  await t.db.q(`insert into order_items (org_id, order_id, sku, purchased_at, status, fulfillment, quantity, item_price, ship_state, is_business) values
    ($1,'A1','SKU-1','2026-11-01T05:00:00Z','Shipped','Amazon',2,800,'Maharashtra',false),
    ($1,'A2','SKU-1','2026-11-15T14:30:00Z','Shipped','Merchant',1,400,'Karnataka',true),
    ($1,'A3','SKU-1','2026-12-01T05:00:00Z','Shipped','Amazon',5,2000,'Maharashtra',false)`, [org]);
  await t.db.q(`insert into ad_daily (org_id, campaign_id, day, impressions, clicks, spend, sales, orders) values ($1,'C1','2026-11-10',100,10,250,900,2), ($1,'C1','2026-12-02',100,10,999,0,0)`, [org]);
});
after(async () => { await t.close(); });

test("Analytics › figures for custom dates: hours, states, channel split, ad spend", async () => {
  const d = (await u.req("GET", "/api/data/period?from=2026-11-01&to=2026-11-30")).json();
  assert.equal(d.days, 30); assert.equal(d.custom, true);
  assert.deepEqual(d.hourly.sort((a, b) => a.h - b.h), [{ h: 10, units: 2 }, { h: 20, units: 1 }]);
  assert.deepEqual(d.heat.map(x => x.d).sort(), ["2026-11-01", "2026-11-15"]);
  assert.deepEqual(d.geo.map(g => [g.state, g.orders, g.rev]), [["Maharashtra", 1, 800], ["Karnataka", 1, 400]]);
  assert.equal(d.splits.find(x => x.is_business).orders, 1);
  assert.equal(d.ads.spend, 250); assert.equal(d.txBuckets.length, 0);
  assert.equal((await u.req("GET", "/api/data/period?from=2026-11-30&to=2026-11-01")).statusCode, 400);
});
