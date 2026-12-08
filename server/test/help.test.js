import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { setup } from "./helpers.js";
import { keywordAnswer } from "../src/help/guide.js";

let t, u;
before(async () => { t = await setup(); u = await t.signup("help@example.com", "Help Brand"); });
after(async () => { await t.close(); });

test("help guide: keyword answers find the right section", () => {
  assert.equal(keywordAnswer("how do I connect meta ads token")?.title, "Connect Meta Ads");
  assert.equal(keywordAnswer("what is break-even ROAS")?.title, "Marketing ROI");
  assert.equal(keywordAnswer("add product costs and bundles")?.title, "Profit and loss");
  assert.equal(keywordAnswer("razorpay webhook secret")?.title, "Connect Razorpay");
  assert.equal(keywordAnswer("zzzz qqqq"), null);
});

test("help chat without AI: answers from the guide with a link, validates input, needs sign-in", async () => {
  const r = await u.req("POST", "/api/help/chat", { messages: [{ role: "user", content: "How do I connect Google Ads?" }], page: { hash: "connections" } });
  assert.equal(r.statusCode, 200, r.body);
  const d = r.json();
  assert.equal(d.ai, false);
  assert.match(d.reply, /^\*\*Connect Google Ads\*\*/);
  assert.match(d.reply, /\[Google Ads connection\]\(#connections-google_ads\)/);
  assert.match((await u.req("POST", "/api/help/chat", { messages: [{ role: "user", content: "blorp" }] })).json().reply, /couldn't find that/);
  assert.equal((await u.req("POST", "/api/help/chat", { messages: [] })).statusCode, 400);
  assert.equal((await t.app.inject({ method: "POST", url: "/api/help/chat", headers: { "content-type": "application/json", "x-pulse": "1" }, payload: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }) })).statusCode, 401);
});
