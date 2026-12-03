import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";

let t, u, org;
const hooks = {};
before(async () => {
  t = await setup();
  u = await t.signup("ship@example.com", "Ship Brand");
  org = (await t.db.one("select org_id from memberships m join users x on x.id = m.user_id where x.email = 'ship@example.com'")).org_id;
  const { encrypt } = await import("../src/lib/crypto.js");
  for (const p of ["velocity", "shiprocket", "delhivery"]) {
    await t.db.q(`insert into integrations (org_id, platform, settings, webhook_token, signing_enc) values ($1,$2,'{}',$3,$4)`, [org, p, "tok_" + p, encrypt({ secret: "whsec_" + p })]);
    hooks[p] = (body) => t.app.inject({ method: "POST", url: "/api/webhooks/in/tok_" + p, headers: { "content-type": "application/json", "x-api-key": "whsec_" + p }, payload: JSON.stringify(body) });
  }
  const sh = (id, name, at) => t.db.q(`insert into shopify_orders (org_id, order_id, name, created_at, updated_at, financial_status, fulfillment_status, is_cod, subtotal, total, refunded, ship_city, ship_state)
    values ($1,$2,$3,$4,$4,'PAID','FULFILLED',true,999,999,0,'Pune','MH')`, [org, id, name, at]);
  await sh("gid://shopify/Order/5551", "#1001", "2026-11-20T06:00:00Z");
  await sh("gid://shopify/Order/5552", "#1002", "2026-11-21T06:00:00Z");
  await sh("gid://shopify/Order/5553", "#1004", "2026-11-22T06:00:00Z");
  await t.db.q(`insert into order_items (org_id, order_id, sku, purchased_at, status, fulfillment, quantity, item_price, ship_city, ship_state) values ($1,'402-9','DIAPER-S','2026-11-23T05:00:00Z','Shipped','Merchant',1,399,'Delhi','DL')`, [org]);
});
after(async () => { await t.close(); });

const vel = (id, at, awb, status, data = {}) => ({ event: "status_change", event_id: id, event_timestamp: at, data: { tracking_number: awb, status, shipment_type: "forward", ...data } });

test("shipping partner webhooks build shipments with location, charges, RTO and NDR", async () => {
  // Velocity: order #1001 delivered, charges sent on the webhook
  assert.equal((await hooks.velocity(vel("a1", "2026-11-21T10:00:00+05:30", "V1", "picked_up", { order_external_id: "5551", carrier_name: "Delhivery Surface", location: "Pune Hub",
    freight_charges: "62.50", cod_charges: 25, payment_mode: "COD", estimated_delivery_date: "2026-11-24T00:00:00+05:30" }))).statusCode, 200);
  await hooks.velocity(vel("a2", "2026-11-23T15:00:00+05:30", "V1", "delivered", { delivered_at: "2026-11-23T15:00:00+05:30" }));
  // Velocity: order #1002 goes RTO; no RTO charge sent, so it is estimated from the freight
  await hooks.velocity(vel("b1", "2026-11-22T10:00:00+05:30", "V2", "in_transit", { order_display_id: "#1002", carrier_name: "Delhivery Express", freight_charges: 70, payment_mode: "COD" }));
  await hooks.velocity(vel("b2", "2026-11-24T10:00:00+05:30", "V2", "ndr_raised", { location: "Nagpur" }));
  await hooks.velocity(vel("b3", "2026-11-26T10:00:00+05:30", "V2", "rto_initiated", { shipment_type: "rto" }));
  await hooks.velocity(vel("b3", "2026-11-26T10:00:00+05:30", "V2", "rto_initiated", { shipment_type: "rto" }));   // repeated delivery
  // Shiprocket: Amazon order 402-9 out for delivery
  assert.equal((await hooks.shiprocket({ awb: "S1", courier_name: "Xpressbees Surface", current_status: "OUT FOR DELIVERY", current_timestamp: "24 11 2026 09:15:00", order_id: "402-9", sr_order_id: 77,
    etd: "2026-11-24 18:00:00", scans: [{ date: "2026-11-23 10:00:00", activity: "Picked", location: "Gurgaon" }, { date: "2026-11-24 09:15:00", activity: "Out for delivery", location: "Delhi_Okhla" }] })).statusCode, 200);
  // Delhivery: a shipment for an order Pulse Navigator doesn't know
  await hooks.delhivery({ Shipment: { AWB: "D1", ReferenceNo: "#9999", Status: { Status: "In Transit", StatusType: "UD", StatusDateTime: "2026-11-25T08:00:00", StatusLocation: "Mumbai_Bhiwandi_HB" } } });
  // Not a shipment: stored as an event only
  await hooks.delhivery({ hello: "world" });

  const rows = await t.db.many("select * from shipment_costs where org_id = $1 order by awb", [org]);
  assert.deepEqual(rows.map(r => r.awb), ["D1", "S1", "V1", "V2"]);
  const [d1, s1, v1, v2] = rows;
  assert.equal(v1.grp, "delivered"); assert.equal(v1.location, "Pune Hub", "location kept when a later event has none");
  assert.equal(Number(v1.ship_cost), 87.5); assert.equal(v1.rto_cost, null); assert.ok(v1.pickup_at);
  assert.equal(v2.grp, "rto"); assert.equal(Number(v2.rto_cost), 70); assert.equal(v2.rto_estimated, true); assert.equal(Number(v2.ship_cost), 140);
  assert.equal(v2.ndr_count, 1); assert.equal(v2.history.length, 3, "repeated event stored once"); assert.equal(v2.location, "Nagpur"); assert.ok(v2.rto_at);
  assert.equal(s1.source, "shiprocket"); assert.equal(s1.grp, "out_for_delivery"); assert.equal(s1.location, "Delhi_Okhla"); assert.equal(s1.carrier, "Xpressbees Surface");
  assert.equal(new Date(s1.last_event_at).toISOString(), "2026-11-24T03:45:00.000Z", "Shiprocket times read as Indian time");
  assert.equal(d1.source, "delhivery"); assert.equal(d1.grp, "in_transit"); assert.equal(d1.location, "Mumbai_Bhiwandi_HB"); assert.deepEqual(d1.order_keys, ["9999"]);
});

test("uploaded shipping charges report fills in RTO and freight charges", async () => {
  const csv = "AWB Number,Order ID,Courier Name,Freight Charges,RTO Charges,COD Charges,Charged Weight\r\nV2,#1002,Delhivery Express,70,65,0,0.5\r\nS1,402-9,Xpressbees Surface,55.20,,0,0.5\r\nU9,#1004,Ekart Surface,48,,,1\r\n";
  const boundary = "----pulse";
  const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="velocity-billing.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`);
  const r = await t.app.inject({ method: "POST", url: "/api/imports", headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-pulse": "1", cookie: u.cookie }, payload: body });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().results[0].report, "shipping_charges", r.body);
  const v2 = await t.db.one("select * from shipment_costs where org_id = $1 and awb = 'V2'", [org]);
  assert.equal(Number(v2.rto_cost), 65); assert.equal(v2.rto_estimated, false); assert.equal(v2.source, "velocity", "webhook source kept");
  assert.equal(v2.grp, "rto", "tracking status kept");
  const u9 = await t.db.one("select * from shipment_costs where org_id = $1 and awb = 'U9'", [org]);
  assert.equal(u9.source, "upload"); assert.equal(Number(u9.ship_cost), 48); assert.equal(u9.carrier, "Ekart Surface");
});

test("orders list carries shipping partner data, filters by shipment status, exports it", async () => {
  let d = (await u.req("GET", "/api/orders")).json();
  const by = Object.fromEntries(d.orders.map(o => [o.order_no, o]));
  assert.equal(by["#1001"].awb, "V1"); assert.equal(by["#1001"].ship_group, "delivered"); assert.equal(Number(by["#1001"].ship_cost), 87.5); assert.equal(by["#1001"].ship_source, "velocity");
  assert.equal(by["#1002"].ship_group, "rto"); assert.equal(Number(by["#1002"].rto_cost), 65); assert.equal(by["#1002"].location, "Nagpur");
  assert.equal(by["402-9"].awb, "S1"); assert.equal(by["402-9"].carrier, "Xpressbees Surface"); assert.equal(Number(by["402-9"].ship_cost), 55.2);
  assert.equal(by["#1004"].awb, "U9");
  assert.equal(d.summary.rto, 1); assert.equal(d.summary.delivered, 1); assert.equal(d.summary.with_awb, 4);
  assert.equal(Number(d.summary.ship_cost), 87.5 + 135 + 55.2 + 48); assert.equal(Number(d.summary.rto_cost), 65);
  assert.equal(d.channels.shipments, true);

  d = (await u.req("GET", "/api/orders?ship=rto")).json();
  assert.deepEqual(d.orders.map(o => o.order_no), ["#1002"]);
  d = (await u.req("GET", "/api/orders?q=xpressbees")).json();
  assert.deepEqual(d.orders.map(o => o.order_no), ["402-9"]);

  const det = (await u.req("GET", "/api/orders/shopify/" + encodeURIComponent("gid://shopify/Order/5552"))).json();
  assert.equal(det.shipments.length, 1); assert.equal(det.shipments[0].awb, "V2"); assert.equal(det.shipments[0].ndr_count, 1); assert.equal(det.shipments[0].history.length, 3);
  const amz = (await u.req("GET", "/api/orders/amazon/402-9")).json();
  assert.equal(amz.shipments[0].awb, "S1"); assert.equal(amz.shipTo.city, "Delhi");

  const csv = (await u.req("GET", "/api/orders?format=csv")).body;
  assert.match(csv, /AWB,Shipping partner,Courier/);
  assert.match(csv, /#1002,.*V2,Velocity,Delhivery Express,rto initiated,Nagpur,.*,70\.00,65\.00,,135\.00,1/);
});

test("shipments page lists every partner's shipments with their orders", async () => {
  const d = (await u.req("GET", "/api/shipping/shipments?days=730")).json();
  assert.equal(d.total, 5);
  const by = Object.fromEntries(d.shipments.map(s => [s.awb, s]));
  assert.equal(by.V1.order_no, "#1001"); assert.equal(by.V1.channel, "shopify"); assert.equal(by.S1.channel, "amazon"); assert.equal(by.D1.order_no, null);
  assert.equal(by.S1.company, "Xpressbees");
  assert.deepEqual(d.sources.map(s => s.id), ["delhivery", "shiprocket", "upload", "velocity"]);
  assert.equal(d.counts.rto, 1);
  const only = (await u.req("GET", "/api/shipping/shipments?days=730&courier=Delhivery")).json();
  assert.deepEqual(only.shipments.map(s => s.awb).sort(), ["D1", "V1", "V2"]);
  const vel = (await u.req("GET", "/api/shipping/shipments?days=730&source=velocity&group=rto")).json();
  assert.deepEqual(vel.shipments.map(s => s.awb), ["V2"]);
});

test("courier metrics: delivery, RTO, NDR, speed and cost per courier company", async () => {
  const m = (await u.req("GET", "/api/shipping/metrics?days=730")).json();
  const c = Object.fromEntries(m.couriers.map(x => [x.name, x]));
  const del = c.Delhivery;
  assert.equal(del.shipments, 3); assert.equal(del.delivered, 1); assert.equal(del.rto, 1); assert.equal(del.rtoPct, 0.5); assert.equal(del.in_flight, 1);
  assert.equal(del.ndr_any, 1); assert.equal(del.onTimePct, 1, "delivered on 23 Nov, expected 24 Nov");
  assert.ok(Math.abs(del.avgDays - (53 / 24)) < 0.01, "picked up 21 Nov 10:00, delivered 23 Nov 15:00");
  assert.equal(del.cod, 2); assert.equal(del.cod_rto, 1);
  assert.deepEqual(del.services, ["Delhivery", "Delhivery Express", "Delhivery Surface"]);
  assert.equal(c.Xpressbees.shipments, 1); assert.equal(c.Ekart.shipments, 1);
  assert.equal(m.total.shipments, 5); assert.equal(m.total.rto, 1);
  const s = (await u.req("GET", "/api/shipping/metrics?days=730&by=service")).json();
  assert.ok(s.couriers.some(x => x.name === "Delhivery Express"));
  const v = (await u.req("GET", "/api/shipping/metrics?days=730&source=velocity")).json();
  assert.equal(v.total.shipments, 2);
  assert.equal((await u.req("GET", "/api/shipping/metrics?source=nope")).statusCode, 400);
});
