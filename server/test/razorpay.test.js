import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import crypto from "node:crypto";
import { setup } from "./helpers.js";

const now = Math.floor(Date.now() / 1000);
const pay = (id, amount, fee, tax, status = "captured", method = "upi") => ({ id, entity: "payment", amount, currency: "INR", status, method, fee, tax, amount_refunded: 0, order_id: "order_" + id, created_at: now - 3600, email: "buyer@example.com", contact: "+919999999999" });
const PAYMENTS = [...Array.from({ length: 100 }, (_, i) => pay("pay_A" + i, 100000, 2360, 360)), pay("pay_B1", 250000, 5900, 900, "captured", "card"), pay("pay_F1", 99900, 0, 0, "failed")];
const mock = http.createServer((req, res) => {
  res.setHeader("content-type", "application/json");
  if (req.headers.authorization !== "Basic " + Buffer.from("rzp_live_abc123:sekret").toString("base64")) { res.writeHead(401); return res.end(JSON.stringify({ error: { code: "BAD_REQUEST_ERROR", description: "The api key provided is invalid" } })); }
  const u = new URL(req.url, "http://x"), count = Number(u.searchParams.get("count") || 10), skip = Number(u.searchParams.get("skip") || 0);
  if (u.pathname === "/v1/payments") return res.end(JSON.stringify({ entity: "collection", items: PAYMENTS.slice(skip, skip + count) }));
  if (u.pathname === "/v1/settlements") return res.end(JSON.stringify({ items: skip ? [] : [{ id: "setl_1", amount: 9500000, fees: 236000, tax: 36000, status: "processed", utr: "UTR123", created_at: now - 1800 }] }));
  res.writeHead(404); res.end("{}");
});
let t, u;
before(async () => {
  await new Promise(r => mock.listen(0, "127.0.0.1", r));
  process.env.RAZORPAY_API_URL = `http://127.0.0.1:${mock.address().port}`;
  t = await setup(); u = await t.signup("rzp@example.com", "Rzp Brand");
});
after(async () => { mock.close(); await t.close(); });

test("Razorpay: keys checked, payments (paged) and settlements pulled with exact fees, summary, P&L data", async () => {
  assert.equal((await u.req("PUT", "/api/integrations/razorpay", { fields: { key_id: "abc", key_secret: "sekret" } })).json().status, "error");
  assert.match((await u.req("PUT", "/api/integrations/razorpay", { fields: { key_id: "rzp_live_abc123", key_secret: "wrong" } })).json().message, /refused the key/);
  let r = await u.req("PUT", "/api/integrations/razorpay", { fields: { key_id: "rzp_live_abc123", key_secret: "sekret", webhook_secret: "whs" } });
  assert.equal(r.json().status, "connected", r.body);
  r = await u.req("POST", "/api/integrations/razorpay/sync", {});
  assert.equal(r.statusCode, 200, r.body);
  assert.match(r.json().message, /102 payments \(101 captured, ₹2,419 in fees\) and 1 settlement/);

  const s = (await u.req("GET", "/api/integrations/razorpay/summary?days=30")).json();
  assert.equal(s.captured_n, 101); assert.equal(s.failed_n, 1);
  assert.equal(s.captured, 102500); assert.equal(Math.round(s.fees * 100) / 100, 2419); assert.equal(Math.round(s.tax), 369);
  assert.equal(s.settled, 95000); assert.equal(s.settlements[0].utr, "UTR123");
  assert.deepEqual(s.byMethod.map(m => m.method), ["upi", "card"]);

  const d = (await u.req("GET", "/api/data")).json();
  assert.equal(d.razorpay.connected, true); assert.equal(d.razorpay.payments, 101); assert.equal(Math.round(d.razorpay.fees), 2419);
});

test("Razorpay webhook: signature required when a secret is set, payment saved without contact details", async () => {
  const it = (await u.req("GET", "/api/integrations")).json().integrations.find(x => x.platform === "razorpay");
  const path = new URL(it.webhookUrl).pathname;
  const body = JSON.stringify({ entity: "event", event: "payment.captured", payload: { payment: { entity: pay("pay_W1", 50000, 1180, 180, "captured", "card") } } });
  const send = sig => t.app.inject({ method: "POST", url: path, headers: { "content-type": "application/json", ...(sig ? { "x-razorpay-signature": sig } : {}) }, payload: body });
  assert.equal((await send("deadbeef")).statusCode, 401);
  assert.equal((await send(null)).statusCode, 401);
  assert.equal((await send(crypto.createHmac("sha256", "whs").update(body).digest("hex"))).statusCode, 200);
  const org = (await u.req("GET", "/api/me")).json().org.id;
  const p = await t.db.one("select amount::float8, fee::float8, method from razorpay_payments where org_id=$1 and id='pay_W1'", [org]);
  assert.deepEqual(p, { amount: 500, fee: 11.8, method: "card" });
  const ev = await t.db.one("select body from webhook_events where org_id=$1 and platform='razorpay' order by id desc limit 1", [org]);
  assert.equal(ev.body.payload.payment.entity.email, undefined); assert.equal(ev.body.payload.payment.entity.contact, undefined);
});
