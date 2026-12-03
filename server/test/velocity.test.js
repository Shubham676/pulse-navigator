import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { setup } from "./helpers.js";

// Mock Velocity Shipping API
let authCalls = 0;
const mock = http.createServer((req, res) => {
  let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    const body = b ? JSON.parse(b) : {};
    res.setHeader("content-type", "application/json");
    if (req.url === "/custom/api/v1/auth-token") {
      authCalls++;
      if (body.username === "api_user" && body.password === "right") return res.end(JSON.stringify({ token: "tok123" }));
      res.writeHead(401); return res.end(JSON.stringify({ message: "Invalid credentials" }));
    }
    if (req.url === "/custom/api/v1/order-tracking") {
      if (req.headers.authorization !== "Bearer tok123") { res.writeHead(401); return res.end("{}"); }
      const result = {};
      for (const a of body.awbs) if (a === "AWB111") result[a] = { tracking_data: { current_status: "In Transit", courier_name: "Delhivery", shipment_track_activities: [{ date: "2026-12-03 10:00", activity: "Reached hub", location: "Mumbai" }] } };
      return res.end(JSON.stringify({ status: "SUCCESS", result }));
    }
    res.writeHead(404); res.end("{}");
  });
});
let t, u;
before(async () => {
  await new Promise(r => mock.listen(0, "127.0.0.1", r));
  process.env.VELOCITY_BASE_URL = `http://127.0.0.1:${mock.address().port}/`;
  t = await setup();
  u = await t.signup("vel@example.com", "Vel Brand");
});
after(async () => { mock.close(); await t.close(); });

test("Velocity: listed, wrong password rejected, right one connects, AWBs tracked", async () => {
  const c = (await u.req("GET", "/api/integrations/catalog")).json();
  const p = c.platforms.find(x => x.id === "velocity");
  assert.ok(p && p.testable && p.category === "Shipping and order management");

  let r = await u.req("PUT", "/api/integrations/velocity", { fields: { username: "api_user", password: "wrong" } });
  assert.equal(r.json().status, "error", r.body);

  r = await u.req("PUT", "/api/integrations/velocity", { fields: { username: "api_user", password: "right" } });
  assert.equal(r.json().status, "connected", r.body);

  r = await u.req("POST", "/api/integrations/velocity/track", { awbs: "AWB111, AWB222 bad!awb" });
  assert.equal(r.statusCode, 200, r.body);
  const res = r.json().results;
  assert.equal(res.length, 2);
  assert.deepEqual({ ...res[0], raw: undefined }, { awb: "AWB111", found: true, status: "In Transit", location: "Mumbai", updatedAt: "2026-12-03 10:00", courier: "Delhivery", raw: undefined });
  assert.equal(res[1].found, false);
  assert.ok(authCalls <= 3, "token is reused");
  assert.equal((await u.req("POST", "/api/integrations/velocity/track", { awbs: "" })).statusCode, 400);
});

test("Velocity webhooks: API key verified, shipments built, duplicates and old events ignored", async () => {
  const it = (await u.req("GET", "/api/integrations")).json().integrations.find(x => x.platform === "velocity");
  const path = new URL(it.webhookUrl).pathname, key = it.signingSecret;
  const send = (body, headers = {}) => t.app.inject({ method: "POST", url: path, headers: { "content-type": "application/json", ...headers }, payload: JSON.stringify(body) });
  const ev = (id, at, status, extra = {}) => ({ event: "status_change", event_id: id, event_timestamp: at,
    data: { shipment_id: "SH1", tracking_number: "AWB900", order_id: "ORD1", order_external_id: "1001", order_display_id: "#1001", status, sub_status: status, carrier_name: "Delhivery Standard",
      estimated_delivery_date: "2026-12-01T00:00:00+05:30", shipment_type: "forward", tracking_url: "https://www.velocityshipping.in/track/AWB900", ...extra } });

  assert.equal((await send(ev("e0", "2026-12-02T09:00:00+05:30", "in_transit"), { "x-api-key": "wrong" })).statusCode, 401);
  assert.equal((await send(ev("e1", "2026-12-02T10:00:00+05:30", "in_transit"), { "x-api-key": key })).statusCode, 200);
  assert.equal((await send(ev("e2", "2026-12-03T09:00:00+05:30", "out_for_delivery"), { authorization: "Bearer " + key })).statusCode, 200);
  assert.equal((await send(ev("e2", "2026-12-03T09:00:00+05:30", "out_for_delivery"), { "x-api-key": key })).statusCode, 200);   // duplicate delivery
  assert.equal((await send(ev("e0b", "2026-12-01T08:00:00+05:30", "pickup_scheduled"), { "x-api-key": key })).statusCode, 200);  // arrives late
  await send({ event: "status_change", event_id: "n1", event_timestamp: "2026-12-03T11:00:00+05:30", data: { tracking_number: "AWB901", status: "ndr_raised", carrier_name: "Xpressbees", shipment_type: "forward" } }, { "x-api-key": key });
  await send({ event: "status_change", event_id: "u1", event_timestamp: "2026-12-03T12:00:00+05:30", data: { tracking_number: "AWB902", status: "rto_initiated", shipment_type: "rto" } });   // no key: saved, flagged unverified

  const d = (await u.req("GET", "/api/integrations/velocity/shipments")).json();
  assert.equal(d.total, 3);
  const a = d.shipments.find(x => x.awb === "AWB900");
  assert.equal(a.status, "out_for_delivery", "older event does not overwrite the newer status");
  assert.equal(a.history.length, 3, "duplicate event stored once");
  assert.equal(a.history[0].status, "out_for_delivery");
  assert.equal(a.order_display_id, "#1001");
  assert.equal(a.late, true, "past the expected date and not delivered");
  assert.equal(d.counts.out_for_delivery, 1);
  assert.equal(d.counts.ndr, 1);
  assert.equal(d.counts.rto, 1);
  assert.equal(d.counts.late, 1);
  assert.equal(d.unverified, 1);
  const f = (await u.req("GET", "/api/integrations/velocity/shipments?group=ndr")).json();
  assert.deepEqual(f.shipments.map(x => x.awb), ["AWB901"]);
  assert.equal((await u.req("GET", "/api/integrations/velocity/shipments?q=1001")).json().shipments.length, 1);

  await send(ev("e3", "2026-12-03T15:00:00+05:30", "delivered", { delivered_at: "2026-12-03T14:58:00+05:30" }), { "x-api-key": key });
  const after = (await u.req("GET", "/api/integrations/velocity/shipments")).json();
  assert.equal(after.counts.delivered, 1);
  assert.equal(after.counts.late || 0, 0);
});
