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
