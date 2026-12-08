import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";

let seen;
const mock = http.createServer((req, res) => {
  let b = ""; req.on("data", c => (b += c)); req.on("end", () => {
    seen = JSON.parse(b); res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: "Go to [Meta Ads](#connections-meta_ads) and click **Save and test**." } }], usage: { prompt_tokens: 900, completion_tokens: 20 } }));
  });
});
let t, u;
before(async () => {
  await new Promise(r => mock.listen(0, "127.0.0.1", r));
  Object.assign(process.env, { ANTHROPIC_API_KEY: "", DEEPSEEK_API_KEY: "sk-test", AI_BASE_URL: `http://127.0.0.1:${mock.address().port}` });
  const { setup } = await import("./helpers.js");
  t = await setup(); u = await t.signup("helpai@example.com", "Help AI Brand");
});
after(async () => { mock.close(); await t.close(); });

test("help chat with AI: guide, page list, current page and connections go to the model; history is sent", async () => {
  const r = await u.req("POST", "/api/help/chat", { messages: [{ role: "user", content: "hi" }, { role: "assistant", content: "Hello! How can I help?" }, { role: "user", content: "How do I connect Meta?" }], page: { hash: "connections", title: "Connections › All platforms" } });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual(r.json(), { reply: "Go to [Meta Ads](#connections-meta_ads) and click **Save and test**.", ai: true });
  const sys = seen.messages[0];
  assert.equal(sys.role, "system");
  assert.match(sys.content, /## Connect Meta Ads/);
  assert.match(sys.content, /#analytics-roi = Analytics › Marketing ROI/);
  assert.match(sys.content, /The user is on the page #connections \(Connections › All platforms\)/);
  assert.match(sys.content, /Their connections right now: none/);
  assert.match(sys.content, /Never ask for or repeat passwords, tokens/);
  assert.deepEqual(seen.messages.slice(1).map(m => m.role), ["user", "assistant", "user"]);
});
