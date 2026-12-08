// Help and support chat: answers "how do I…" questions about Pulse Navigator, with links to the right page.
import { z } from "zod";
import { many } from "../db.js";
import { requireAuth } from "../lib/auth.js";
import { aiEnabled, complete } from "../lib/ai.js";
import { GUIDE, PAGES, keywordAnswer, sectionLink } from "../help/guide.js";

const SYSTEM = `You are the help and support assistant inside Pulse Navigator, a sales, ads and profit platform for e-commerce brands in India (Amazon, Shopify, Meta and Google Ads, shipping partners, Razorpay).
Your job: help the user find their way around and use the platform. Answer from the guide below only. If the guide doesn't cover something, say you're not sure and suggest where to look or to contact support at the email in Account settings; never invent features, menus or numbers.
Style: plain English, short. Lead with the answer. Use numbered steps for how-tos (at most 6), short bullets otherwise, and **bold** for button and menu names. Keep it under about 140 words unless the user asks for more.
Link to pages with markdown links whose target is one of these page addresses exactly, e.g. [Profit and loss](#analytics-pnl):
${PAGES.map(([h, t]) => `#${h} = ${t}`).join("\n")}
You can't see the user's figures or change settings; for questions about their own sales or numbers, point them to the right page or to Copilot (#copilot), which answers questions about their data. Never ask for or repeat passwords, tokens, API keys or secrets; tell them to paste those only into the connection form.

GUIDE
${GUIDE}`;

export default async function helpRoutes(app) {
  app.post("/api/help/chat", { preHandler: requireAuth, config: { rateLimit: { max: 20, timeWindow: "1 minute" } } }, async req => {
    const b = z.object({
      messages: z.array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().trim().min(1).max(2000) })).min(1).max(12),
      page: z.object({ hash: z.string().max(80).optional(), title: z.string().max(120).optional() }).optional()
    }).parse(req.body || {});
    const msgs = b.messages.slice(-10);
    if (msgs[msgs.length - 1].role !== "user") msgs.push({ role: "user", content: "Continue." });
    while (msgs[0].role !== "user") msgs.shift();
    const question = msgs[msgs.length - 1].content;

    if (aiEnabled()) {
      // Which platforms are connected, so answers can say "already connected" or "connect it first"
      let conns = "";
      if (req.org) {
        const rows = await many("select platform, status from integrations where org_id=$1", [req.org.id]).catch(() => []);
        const shop = await many("select kind, status from connections where org_id=$1", [req.org.id]).catch(() => []);
        conns = [...rows.map(r => `${r.platform}: ${r.status}`), ...shop.map(r => `${r.kind}: ${r.status}`)].join(", ") || "none";
      }
      const where = b.page?.hash ? `The user is on the page #${b.page.hash}${b.page.title ? ` (${b.page.title})` : ""}.` : "";
      try {
        const r = await complete({ system: `${SYSTEM}\n\n${where}\nTheir connections right now: ${conns}. Their role: ${req.org?.role || "unknown"}.`, messages: msgs, maxTokens: 600, temperature: 0.2, timeoutMs: 45000 });
        if (r.text) return { reply: r.text, ai: true };
      } catch (e) { req.log.warn({ err: e.message }, "help chat AI failed; using the guide"); }
    }
    const s = keywordAnswer(question);
    if (!s) return { reply: "I couldn't find that in the help guide. Try asking with different words, for example \"How do I connect Meta Ads?\", \"What does ROAS mean?\" or \"How do I add product costs?\".", ai: false };
    const link = sectionLink(s.title);
    return { reply: `**${s.title}**\n\n${s.body}${link ? `\n\nOpen [${link[1]}](#${link[0]}).` : ""}`, ai: false };
  });
}
