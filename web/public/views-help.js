/* Help and support: a round "?" button at the bottom right of every page that opens a chat about how to use Pulse Navigator.
   Answers come from /api/help/chat (AI with the help guide, or the guide alone when no AI key is set). */
(function () {
  const KEY = "pulse.help.v1";
  const H = { open: false, busy: false, msgs: [] };
  try { const saved = JSON.parse(sessionStorage.getItem(KEY) || "null"); if (saved && Array.isArray(saved.msgs)) H.msgs = saved.msgs.slice(-20); } catch { /* storage unavailable */ }
  const save = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ msgs: H.msgs.slice(-20) })); } catch { /* ignore */ } };

  const SUGGEST = {
    connections: ["How do I connect Meta Ads?", "How do I connect Google Ads?", "What does Save and test do?"],
    "analytics-pnl": ["How do I add product costs?", "How do bundles work?", "Why are Shopify fees 2%?"],
    "analytics-roi": ["What is MER?", "What is break-even ROAS?", "Why does Meta show more sales than Shopify?"],
    orders: ["How do I download orders as CSV?", "Where do I see shipments?"],
    ads: ["How do I pause an Amazon campaign?", "Where do ads numbers come from?"],
    agents: ["How much does an AI agent cost?", "What's the difference between Copilot and AI agents?"],
    account: ["How do I invite a teammate?", "Which Amazon reports can I upload?"],
    _: ["How do I get my data in?", "Where is Profit and loss?", "How do I connect Shopify?", "What can Copilot do?"]
  };
  const pageNow = () => (location.hash.slice(1) || "analytics-home").split("?")[0];
  const suggestions = () => { const p = pageNow(); return SUGGEST[p] || SUGGEST[p.split("-")[0]] || SUGGEST._; };

  // Small, safe markdown: escape everything, then allow **bold**, `code`, [text](#page) links, bullets and numbered lists
  function md(text) {
    const inline = s => esc(s)
      .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/\[([^\]]+)\]\((#[a-z0-9_-]+)\)/gi, (m, t, h) => `<a href="${h}" data-act="helpgo">${t}</a>`);
    const out = []; let list = null;
    for (const raw of String(text).split("\n")) {
      const line = raw.trimEnd(), ul = line.match(/^\s*[-•*]\s+(.*)/), ol = line.match(/^\s*\d+[.)]\s+(.*)/);
      if (ul || ol) { const tag = ul ? "ul" : "ol"; if (!list || list.tag !== tag) { if (list) out.push(`</${list.tag}>`); out.push(`<${tag}>`); list = { tag }; } out.push(`<li>${inline((ul || ol)[1])}</li>`); continue; }
      if (list) { out.push(`</${list.tag}>`); list = null; }
      if (line.trim()) out.push(`<p>${inline(line)}</p>`);
    }
    if (list) out.push(`</${list.tag}>`);
    return out.join("");
  }

  const root = document.createElement("div");
  root.id = "help";
  root.innerHTML = `
    <section class="help-panel" id="helpPanel" role="dialog" aria-modal="false" aria-labelledby="helpTitle" hidden>
      <header><div><b id="helpTitle">Help and support</b><small>Ask how to do anything in Pulse Navigator</small></div>
        <span><button type="button" class="iconbtn" data-act="helpclear" aria-label="Start a new conversation" title="New conversation"><svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/></svg></button>
        <button type="button" class="iconbtn" data-act="helpclose" aria-label="Close help"><svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6 6 18"/></svg></button></span></header>
      <div class="help-msgs" id="helpMsgs" aria-live="polite"></div>
      <form id="helpForm" class="help-form"><textarea id="helpIn" rows="1" maxlength="1000" placeholder="Ask a question…" aria-label="Your question"></textarea><button class="btn pri" type="submit" aria-label="Send">Send</button></form>
    </section>
    <button type="button" class="help-fab" id="helpFab" data-act="helptoggle" aria-label="Help and support" aria-expanded="false" aria-controls="helpPanel"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.3a2.8 2.8 0 0 1 5.4 1c0 1.9-2.7 2.4-2.7 4"/><path d="M12 17.6v.1"/></svg></button>`;
  (document.getElementById("appRoot") || document.body).appendChild(root);

  function draw() {
    const box = $("helpMsgs"); if (!box) return;
    const intro = `<div class="hm bot"><p>Hi${S.me?.user?.name ? " " + esc(S.me.user.name.split(" ")[0]) : ""}! I can help you find your way around Pulse Navigator: connecting platforms, reading reports, costs, ROI and more. What would you like to do?</p></div>`;
    const chips = !H.msgs.length || (!H.busy && H.msgs[H.msgs.length - 1].role === "assistant") ? `<div class="help-chips">${suggestions().map(s => `<button type="button" class="chip" data-act="helpask" data-q="${esc(s)}">${esc(s)}</button>`).join("")}</div>` : "";
    box.innerHTML = intro + H.msgs.map(m => m.role === "user" ? `<div class="hm me">${esc(m.content).replace(/\n/g, "<br>")}</div>` : `<div class="hm bot">${md(m.content)}${m.err ? "" : ""}</div>`).join("")
      + (H.busy ? `<div class="hm bot typing" aria-label="Typing"><i></i><i></i><i></i></div>` : "") + chips;
    box.scrollTop = box.scrollHeight;
  }
  function setOpen(open) {
    H.open = open;
    $("helpPanel").hidden = !open; $("helpFab").setAttribute("aria-expanded", String(open)); $("helpFab").classList.toggle("on", open);
    if (open) { draw(); setTimeout(() => $("helpIn")?.focus(), 30); } else $("helpFab").focus();
  }
  async function ask(text) {
    text = String(text || "").trim(); if (!text || H.busy) return;
    H.msgs.push({ role: "user", content: text }); H.busy = true; draw(); save();
    try {
      const r = await api("POST", "/api/help/chat", { messages: H.msgs.filter(m => !m.err).slice(-10).map(({ role, content }) => ({ role, content })), page: { hash: pageNow(), title: document.getElementById("crumb")?.textContent?.trim().slice(0, 100) || "" } });
      H.msgs.push({ role: "assistant", content: r.reply });
    } catch (e) { H.msgs.push({ role: "assistant", content: "Sorry, I couldn't answer just now: " + (e.message || "please try again."), err: true }); }
    H.busy = false; draw(); save();
  }
  window.helpOpen = q => { setOpen(true); if (q) ask(q); };

  document.addEventListener("click", e => {
    const t = e.target.closest("[data-act]"); if (!t || !root.contains(t)) return;
    const a = t.dataset.act;
    if (a === "helptoggle") setOpen(!H.open);
    else if (a === "helpclose") setOpen(false);
    else if (a === "helpclear") { H.msgs = []; save(); draw(); $("helpIn").focus(); }
    else if (a === "helpask") ask(t.dataset.q);
    else if (a === "helpgo" && innerWidth < 700) setTimeout(() => setOpen(false), 50);   // on phones, show the page the link opened
  });
  $("helpForm").addEventListener("submit", e => { e.preventDefault(); const v = $("helpIn").value; $("helpIn").value = ""; $("helpIn").style.height = ""; ask(v); });
  $("helpIn").addEventListener("keydown", e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("helpForm").requestSubmit(); } });
  $("helpIn").addEventListener("input", e => { const el = e.target; el.style.height = "auto"; el.style.height = Math.min(120, el.scrollHeight) + "px"; });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && H.open && !document.getElementById("scrim")?.offsetParent) setOpen(false); });
  addEventListener("hashchange", () => { if (H.open && !H.busy) draw(); });
})();
