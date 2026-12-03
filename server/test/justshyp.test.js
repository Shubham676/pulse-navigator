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
        { waybill_number: "JS1002", client_order_id: "#2002", status: "delivered", courier_name: "Xpressbees", updated_on: "2026-12-02T18:00:00+05:30" }] });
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
