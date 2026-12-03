import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { setup } from "./helpers.js";

// Mock JustShyp seller API (envelope { status, data, responsemsg }; header access-token)
const seen = [];
const mock = http.createServer((req, res) => {
  let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    const u = new URL(req.url, "http://x"), body = b ? JSON.parse(b) : {};
    seen.push(u.pathname);
    res.setHeader("content-type", "application/json");
    const ok = data => res.end(JSON.stringify({ status: true, data, responsemsg: "ok" }));
    if (u.pathname === "/api/v3/generate-token") {
      if (body.email === "me@brand.in" && body.password === "right") return ok({ "access-token": "tok-from-login" });
      res.writeHead(400); return res.end(JSON.stringify({ status: false, data: null, responsemsg: "Invalid credentials" }));
    }
    if (!["tok-good", "tok-from-login"].includes(req.headers["access-token"])) { res.writeHead(401); return res.end(JSON.stringify({ status: false, responsemsg: "Invalid token" })); }
    if (u.pathname === "/api/v3/warehouse-list") return ok([{ warehouse_id: 1, title: "Nerul" }]);
    if (u.pathname === "/api/v3/shipment-list") {
      const page = Number(u.searchParams.get("page") || 1);
      if (page === 1) return ok({ total_pages: 2, results: [
        { waybill_number: "JS1001", client_order_id: "#2001", status: "in_transit", courier_name: "Delhivery Surface", payment_mode: "COD", cod_amount: 799, updated_on: "2026-12-03T10:00:00+05:30" },
        { waybill_number: "JS1002", client_order_id: "#1099#45790", status: "delivered", courier_name: "Xpressbees", updated_on: "2026-12-02T18:00:00+05:30" }] });
      return ok({ total_pages: 2, results: [{ waybill_number: "JS1003", client_order_id: "#2003", status: "pickup_scheduled", order_type: "reverse" }] });
    }
    if (u.pathname === "/api/v3/ndr-shipments") {
      const rows = u.searchParams.get("ndr_type") === "initiated" ? [{ waybill_number: "JS1001", channel_order_id: "#2001", ndr_reason: "Customer not available", ndr_time: "2026-12-03T14:00:00+05:30" }] : [];
      return res.end(JSON.stringify({ status: true, response: rows, responsemsg: "ok" }));
    }
    if (u.pathname === "/api/v3/tracking") {
      if (u.searchParams.get("awb") !== "JS1001") { res.writeHead(400); return res.end(JSON.stringify({ status: false, responsemsg: "AWB not found" })); }
      return ok({ current_status: "Out for delivery", courier_name: "Delhivery", scans: [{ status: "Out for delivery", location: "Navi Mumbai", date: "2026-12-03 16:00" }] });
    }
    res.writeHead(404); res.end("{}");
  });
});
let t, u;
before(async () => {
  await new Promise(r => mock.listen(0, "127.0.0.1", r));
  process.env.JUSTSHYP_BASE_URL = `http://127.0.0.1:${mock.address().port}/`;
  t = await setup();
  u = await t.signup("js@example.com", "JS Brand");
});
after(async () => { mock.close(); await t.close(); });

test("JustShyp: listed, bad token rejected, token or email/password connects", async () => {
  const p = (await u.req("GET", "/api/integrations/catalog")).json().platforms.find(x => x.id === "justshyp");
  assert.ok(p && p.testable && p.category === "Shipping and order management");

  let r = await u.req("PUT", "/api/integrations/justshyp", { fields: { access_token: "tok-bad" } });
  assert.equal(r.json().status, "error", r.body);
  r = await u.req("PUT", "/api/integrations/justshyp", { fields: { access_token: "", email: "me@brand.in", password: "wrong" } });
  assert.equal(r.json().status, "error", r.body);   // the saved bad token is kept, so still an error
  await u.req("DELETE", "/api/integrations/justshyp", {});
  r = await u.req("PUT", "/api/integrations/justshyp", { fields: { email: "me@brand.in", password: "right" } });
  assert.equal(r.json().status, "connected", r.body);
  r = await u.req("PUT", "/api/integrations/justshyp", { fields: { access_token: "tok-good" } });
  assert.equal(r.json().status, "connected", r.body);
  assert.match(r.json().message, /1 pickup warehouse/);
  assert.equal(r.json().integration.secrets.access_token, "••••good");
});

test("JustShyp: Sync now pulls all pages and NDRs into shipments; tracking and locate work", async () => {
  let r = await u.req("POST", "/api/integrations/justshyp/sync", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().message, /^3 shipments synced from JustShyp \(2 pages\), 1 NDR/);

  const d = (await u.req("GET", "/api/integrations/justshyp/shipments")).json();
  assert.equal(d.total, 3);
  assert.ok(d.lastSyncAt);
  const a = d.shipments.find(x => x.awb === "JS1001");
  assert.equal(a.status, "ndr_raised", "the later NDR wins over in transit");
  assert.equal(a.sub_status, "customer_not_available");
  assert.equal(a.order_ref, "#2001");
  assert.equal(d.counts.delivered, 1);
  assert.equal(d.shipments.find(x => x.awb === "JS1002").order_ref, "#1099", "JustShyp's own ID after the order number is dropped");
  assert.equal(d.shipments.find(x => x.awb === "JS1003").shipment_type, "return");

  // A second sync doesn't duplicate history
  await u.req("POST", "/api/integrations/justshyp/sync", {});
  const again = (await u.req("GET", "/api/integrations/justshyp/shipments")).json().shipments.find(x => x.awb === "JS1001");
  assert.equal(again.history.length, 2);

  // Shows under Shipping partners with the JustShyp name
  const all = (await u.req("GET", "/api/shipping/shipments?days=365")).json();
  assert.ok(all.sources.some(s => s.id === "justshyp" && s.name === "JustShyp"), JSON.stringify(all.sources));

  r = await u.req("POST", "/api/integrations/justshyp/track", { awbs: "JS1001 NOPE123" });
  assert.equal(r.statusCode, 200, r.body);
  const [x, y] = r.json().results;
  assert.equal(x.status, "Out for delivery"); assert.equal(x.location, "Navi Mumbai"); assert.equal(x.courier, "Delhivery");
  assert.equal(y.found, false);

  r = await u.req("POST", "/api/shipments/JS1001/locate", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().location, "Navi Mumbai");

  assert.equal((await u.req("GET", "/api/integrations/amazon/shipments")).statusCode, 404);
});

test("JustShyp: scheduled sync job runs from the queue", async () => {
  const { enqueue } = await import("../src/jobs/worker.js");
  const org = await t.db.one("select org_id from integrations where platform='justshyp'");
  await t.db.q("delete from jobs");
  assert.equal(await enqueue(org.org_id, "justshyp_sync"), true);
  assert.equal(await enqueue(org.org_id, "justshyp_sync"), false, "one pending job per brand");
});

test("JustShyp Passbook CSV: charges per AWB reach the Shopify order next to the shipping the customer paid", async () => {
  const org = (await t.db.one("select org_id from integrations where platform='justshyp'")).org_id;
  await t.db.q(`insert into shopify_orders (org_id, order_id, name, created_at, updated_at, financial_status, fulfillment_status, is_cod, subtotal, shipping, total, refunded)
    values ($1,'gid://shopify/Order/9099','#1099','2026-12-01T13:59:00Z','2026-12-01T13:59:00Z','PAID','FULFILLED',false,168.30,45,213.30,0)`, [org]);
  const csv = "Date / Time,Type,AWB / Ref,Order,Description,Amount,Running balance\r\n"
    + "1 Dec 2026 19:40,Freight,JS1002,#45790,Freight + GST for AWB JS1002,-₹43.66,-₹1021.47\r\n"
    + "2 Dec 2026 10:00,Freight,JS1003,#47192,Freight + GST for AWB JS1003,-₹43.66,-₹1065.13\r\n"
    + "2 Dec 2026 10:05,Refund,JS1003,#47192,Freight refund for cancelled AWB JS1003,+₹43.66,-₹1021.47\r\n"
    + "2 Dec 2026 11:00,Freight,JS1001,#2001,RTO freight + GST for AWB JS1001,-₹55.46,-₹1076.93\r\n"
    + "2 Dec 2026 11:00,Freight,JS1001,#2001,COD charges refund for RTO AWB JS1001,+₹23,-₹1053.93\r\n"
    + "26 Nov 2026 09:00,COD adjustment,—,—,Freight charges deducted against COD available,+₹1082,-₹390.55\r\n";
  const boundary = "----pulse";
  const body = Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="passbook.csv"\r\nContent-Type: text/csv\r\n\r\n${csv}\r\n--${boundary}--\r\n`);
  const r = await t.app.inject({ method: "POST", url: "/api/imports", headers: { "content-type": `multipart/form-data; boundary=${boundary}`, "x-pulse": "1", cookie: u.cookie }, payload: body });
  assert.equal(r.statusCode, 200, r.body);
  assert.equal(r.json().results[0].report, "justshyp_passbook", r.body);

  const o = (await u.req("GET", "/api/orders/shopify/" + encodeURIComponent("gid://shopify/Order/9099"))).json();
  assert.equal(Number(o.order.shipping), 45);
  assert.equal(o.shipments.length, 1);
  assert.equal(o.shipments[0].source, "justshyp", "synced source kept");
  assert.equal(Number(o.shipments[0].ship_cost), 43.66);
  const c = await t.db.one("select * from shipment_costs where org_id=$1 and awb='JS1003'", [org]);
  assert.equal(Number(c.ship_cost), 0, "cancelled AWB: freight refunded");
  const rto = await t.db.one("select * from shipment_costs where org_id=$1 and awb='JS1001'", [org]);
  assert.equal(Number(rto.rto_charge), 55.46); assert.equal(Number(rto.cod_charge), -23); assert.equal(Number(rto.ship_cost), 32.46);
});
