"use strict";
/* Connections: every sales channel, store and shipping partner in one place, with API credentials and webhooks. */

const ACCESS = {
  live: ["Live sync", "ok", "Data syncs automatically."],
  api: ["API", "info", "Credentials are checked against the platform's API."],
  keys: ["API keys", "mut", "Credentials are stored securely. Automatic data sync for this platform is coming later."],
  partner: ["Partner API", "warn", "This platform gives API access to approved partners only."],
  webhook: ["Webhook", "info", "Receives events from any system."]
};

function intLoad() {
  if (S.intCat && S.ints && S.conns) return true;
  if (!S.intLoading) {
    S.intLoading = true;
    Promise.all([S.intCat || api("GET", "/api/integrations/catalog"), S.ints || api("GET", "/api/integrations"), S.conns || api("GET", "/api/connections")])
      .then(([c, i, a]) => { S.intCat = c; S.ints = i; S.conns = a; })
      .catch(e => toast(e.message)).finally(() => { S.intLoading = false; render(); });
  }
  return false;
}
const intOf = id => (S.ints?.integrations || []).find(i => i.platform === id);
function logoTile(p, size = 44) {
  if (p.logo) return `<span class="clogo" style="width:${size}px;height:${size}px"><img src="${esc(p.logo)}" alt="" loading="lazy"></span>`;
  const c = p.color.replace("#", ""), [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16)), light = (r * 299 + g * 587 + b * 114) / 1000 > 160;
  return `<span class="clogo" aria-hidden="true" style="width:${size}px;height:${size}px;background:${esc(p.color)};color:${light ? "#1B1F1E" : "#fff"};font-size:${Math.round(size * (p.letters.length > 1 ? .36 : .46))}px">${esc(p.letters)}</span>`;
}
// Amazon and Shopify sync fully and live on the Account › Amazon and Shopify page
function liveStatus(id) {
  const c = S.conns?.connections || [], mine = c.filter(x => (id === "amazon" ? ["sp_api", "ads_api"] : [id]).includes(x.kind));
  if (!mine.length) return null;
  return mine.some(x => x.last_error) ? "error" : "connected";
}
function statusPill(st) {
  return st === "connected" ? `<span class="pill ok">Connected</span>` : st === "error" ? `<span class="pill bad">Needs attention</span>` : st === "saved" ? `<span class="pill info">Saved</span>` : `<span class="pill mut">Not connected</span>`;
}

VIEWS["connections"] = arg => {
  if (!intLoad()) return `<div class="empty">Loading connections…</div>`;
  if (arg) return connectionPage(arg);
  const P = S.intCat.platforms, st = p => p.access === "live" ? liveStatus(p.id) : intOf(p.id)?.status;
  const q = (S.intQ || "").toLowerCase(), shown = P.filter(p => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q));
  const counts = { connected: P.filter(p => st(p) === "connected").length, saved: P.filter(p => st(p) === "saved").length, error: P.filter(p => st(p) === "error").length };
  const events = (S.ints.integrations || []).reduce((n, i) => n + i.events, 0);
  return head("Connections", "Connect your marketplaces, own store and shipping partners. API credentials are stored encrypted, and webhooks bring events in as they happen.")
    + `<div class="kpis">${[["Connected", counts.connected, "checked and working"], ["Saved", counts.saved, "waiting for API access or sync"], ["Need attention", counts.error, counts.error ? "open them to fix" : "all good"], ["Webhook events", events, `<a href="#connections-events">see all</a>`]]
      .map(([l, v, s]) => `<div class="kpi"><span>${l}</span><b>${num(v)}</b><small>${s}</small></div>`).join("")}</div>`
    + `<div class="card" style="padding:12px"><input class="inp" id="intSearch" type="search" placeholder="Search platforms, e.g. Flipkart, Shopify, quick commerce" aria-label="Search platforms" value="${esc(S.intQ || "")}"></div>`
    + S.intCat.categories.map(cat => {
      const list = shown.filter(p => p.category === cat);
      if (!list.length) return "";
      return `<h3 class="csec">${esc(cat)}</h3><div class="ctiles">${list.map(p => {
        const [al, ac] = ACCESS[p.access];
        return `<a class="ctile" href="#connections-${p.id}">${logoTile(p)}<span class="cname"><b>${esc(p.name)}</b><span class="cpills"><span class="pill ${ac}">${al}</span>${statusPill(st(p))}</span></span></a>`;
      }).join("")}</div>`;
    }).join("")
    + (shown.length ? "" : `<div class="empty">No platform matches “${esc(S.intQ)}”. Use <a href="#connections-webhook_in">Incoming webhook</a> to connect any other system.</div>`)
    + `<p class="note" style="margin-top:18px">Logos: brand logos are shown when the official logo file is added to the app (web/public/logos/&lt;platform&gt;.svg). Until then each platform shows its initials.</p>`;
};

function connectionPage(id) {
  const p = S.intCat.platforms.find(x => x.id === id);
  if (!p) return head("Not found", "") + `<a href="#connections">Back to connections</a>`;
  const [al, ac, ad] = ACCESS[p.access];
  const top = `<p style="margin:0 0 10px"><a href="#connections">← All connections</a></p>`
    + `<div class="ph"><div class="grow" style="display:flex;gap:14px;align-items:center">${logoTile(p, 56)}<div><h2 style="margin:0">${esc(p.name)}</h2><p style="margin:4px 0 0"><span class="pill ${ac}">${al}</span> <span class="note">${esc(ad)}</span></p></div></div></div>`;
  if (p.access === "live") return top + (p.note ? `<div class="lcd" style="margin-bottom:14px">${esc(p.note)}</div>` : "") + liveConnectionPage(p.id);
  const it = intOf(p.id), admin = isAdmin();
  if (it && p.webhook && canEdit() && !(S.intEvents || {})[p.id]) {
    S.intEvents = S.intEvents || {}; S.intEvents[p.id] = { loading: true };
    api("GET", "/api/integrations/events?platform=" + encodeURIComponent(p.id)).then(r => { S.intEvents[p.id] = r; render(); }).catch(() => { S.intEvents[p.id] = { events: [] }; });
  }
  const field = f => {
    const saved = f.type === "secret" ? it?.secrets?.[f.key] : it?.settings?.[f.key];
    const ph = f.type === "secret" && saved ? `Saved (${saved}). Leave blank to keep it.` : f.placeholder;
    return `<label class="f">${esc(f.label)}${f.required ? "" : ` <small style="font-weight:500;color:var(--muted)">optional</small>`}<input class="inp" name="${esc(f.key)}" ${f.type === "secret" ? 'type="password" autocomplete="new-password" data-lpignore="true" data-1p-ignore' : (f.type === "url" ? 'type="url"' : 'type="text"') + ' autocomplete="off"'} spellcheck="false" placeholder="${esc(ph || "")}" value="${f.type === "secret" ? "" : esc(saved || "")}"${admin ? "" : " disabled"}></label>`;
  };
  const statusLine = it ? `<div class="metric"><span>Status</span>${statusPill(it.status)}</div>${it.message ? `<p class="note" style="${it.status === "error" ? "color:var(--bad)" : ""}">${esc(it.message)}</p>` : ""}${it.lastTestAt ? `<p class="note">Last checked ${fmtDT(it.lastTestAt)}</p>` : ""}` : "";
  const actions = it && admin ? `<div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px">${p.testable ? `<button type="button" class="btn sm" data-act="inttest" data-id="${p.id}" data-busy="Testing">Test connection</button>` : ""}<button type="button" class="btn sm ghost" data-act="intdel" data-id="${p.id}">Disconnect</button></div>` : "";
  const form = `<form id="intForm" data-platform="${p.id}" style="display:flex;flex-direction:column;gap:12px">${p.fields.length ? `<div class="form">${p.fields.map(field).join("")}</div>` : ""}
    <div><button class="btn pri" type="submit" data-busy="${p.testable ? "Checking" : "Saving"}"${admin ? "" : " disabled"}>${!p.fields.length ? (it ? "Save" : "Turn on") : p.testable ? (it ? "Save and test again" : "Save and test") : "Save"}</button></div></form>
    ${admin ? "" : `<p class="note">Only the brand owner or an admin can change connections.</p>`}`;
  const secretRow = it && admin ? `<div class="lcd" style="margin-top:12px"><b>Signing secret</b><div style="display:flex;gap:8px;margin-top:6px"><input class="inp" id="intSecret" type="password" readonly value="${esc(it.signingSecret || "")}" aria-label="Signing secret"><button type="button" class="btn" data-act="intshow">Show</button><button type="button" class="btn" data-act="copy" data-copy="intSecret">Copy</button></div></div>` : "";
  const how = {
    shopify: `In Shopify admin go to <b>Settings → Notifications → Webhooks</b>, click <b>Create webhook</b>, choose an event (for example Order creation), format <b>JSON</b>, and paste the address above. Paste the key Shopify signs webhooks with into <b>API secret key</b> above so Pulse Navigator can verify each event.`,
    razorpay: `In Razorpay go to <b>Account &amp; Settings › Webhooks › Add new webhook</b>. Paste the address above as the Webhook URL, type a <b>secret</b> of your choice, and tick <b>payment.captured</b>, <b>payment.failed</b>, <b>refund.processed</b> and <b>settlement.processed</b>. Put the same secret in <b>Webhook secret</b> on the left and save. Updates are only applied when the signature matches.`,
    woocommerce: `In WordPress go to <b>WooCommerce → Settings → Advanced → Webhooks → Add webhook</b>. Set the delivery URL to the address above and use the same <b>Secret</b> as the webhook secret saved above.`,
    generic: `Send a <b>POST</b> with a JSON body to the address above. Put the event name in the <b>X-Event-Type</b> header or an <code>event</code> field. To prove it came from you, add the header <b>X-Pulse-Signature: sha256=&lt;HMAC-SHA256 of the body, hex, using the signing secret&gt;</b>, or send the signing secret itself as <b>X-API-Key</b> (or <b>Authorization: Bearer</b>). Unsigned events are kept but marked unverified.`
  }[p.webhook];
  const ev = (S.intEvents || {})[p.id];
  const webhookCard = !p.webhook ? "" : card("Webhooks", !it ? `<p class="note" style="margin-top:0">${p.fields.length ? "Save the connection above" : "Turn this on"} to get a webhook address for ${esc(p.name)}.</p>` : `
      <label class="f">Webhook address<div style="display:flex;gap:8px"><input class="inp" id="intHook" readonly value="${esc(it.webhookUrl)}"><button type="button" class="btn" data-act="copy" data-copy="intHook">Copy</button></div></label>
      ${p.webhook === "generic" ? secretRow : ""}
      <p class="note">${how}</p>
      ${admin ? `<p class="note">Address leaked? <button type="button" class="linkbtn" data-act="introtate" data-id="${p.id}">Get a new address and secret</button>. The old one stops working at once.</p>` : ""}
      <h4 style="margin:18px 0 6px">Recent events</h4>${!canEdit() ? `<p class="note">Members and above can see events.</p>` : !ev || ev.loading ? `<p class="note">Loading…</p>` : eventsTable(ev.events, false)}`, { right: it ? `<span class="pill info">${num(it.events)} received</span>` : "" });
  return top
    + (p.note ? `<div class="lcd" style="margin-bottom:14px">${esc(p.note)}</div>` : "")
    + `<div class="grid g2">${card(p.id === "webhook_out" ? "Where to send events" : p.fields.length ? "API connection" : "Connection", form + statusLine + actions + (p.id === "webhook_out" ? secretRow : ""))}${webhookCard}</div>`
    + (p.id === "justshyp" ? justshypSyncCard(it) : "")
    + (p.id === "google_ads" ? googleSignInCard(it) : "")
    + adSyncCard(p, it)
    + (p.id === "razorpay" ? razorpayCard(it) : "")
    + (p.id === "velocity" || p.id === "justshyp" ? velocityShipmentsCard(it, p) + velocityTrackCard(it, p) : "");
}
const VEL_GROUPS = [["", "All"], ["pending_pickup", "Pickup pending"], ["in_transit", "In transit"], ["out_for_delivery", "Out for delivery"], ["delivered", "Delivered"], ["ndr", "NDR"], ["rto", "RTO"], ["returns", "Returns"], ["cancelled", "Cancelled"], ["late", "Past delivery date"]];
// Live shipments and AWB tracking are shared by Velocity and JustShyp; S.velPlat says which partner's page is open.
function velLoad() {
  const f = S.velF || (S.velF = { group: "", q: "", days: 30 }), plat = S.velPlat || "velocity";
  S.velShip = { loading: true, platform: plat };
  api("GET", `/api/integrations/${plat}/shipments?days=${f.days}&group=${encodeURIComponent(f.group)}&q=${encodeURIComponent(f.q)}`)
    .then(r => { if ((S.velPlat || "velocity") === plat) { S.velShip = r; render(); } }).catch(e => { S.velShip = { error: e.message, platform: plat }; render(); });
}
function velocityShipmentsCard(it, p) {
  if (!it) return "";
  if (S.velPlat !== p.id) { S.velPlat = p.id; S.velShip = null; S.velTrack = null; S.velF = null; }
  if (!S.velShip) velLoad();
  const js = p.id === "justshyp";
  const d = S.velShip || { loading: true }, f = S.velF || {};
  const dt = v => v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "–";
  const day = v => v ? new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short" }) : "–";
  const label = r => esc(String(r.status || "–").replace(/_/g, " ")) + (r.sub_status && r.sub_status !== r.status ? `<br><small class="note">${esc(String(r.sub_status).replace(/_/g, " "))}</small>` : "");
  const tone = { delivered: "ok", ndr: "bad", rto: "bad", late: "warn", out_for_delivery: "info", in_transit: "info", cancelled: "", returns: "warn", pending_pickup: "" };
  const chips = d.counts ? `<div class="chips" style="margin:0 0 12px">${VEL_GROUPS.map(([k, l]) => { const n = k ? d.counts[k] || 0 : d.total; return `<button type="button" class="chip" aria-pressed="${(f.group || "") === k}" data-act="velgroup" data-g="${k}">${l} <b>${num(n)}</b></button>`; }).join("")}</div>` : "";
  const filters = `<form id="velShipForm" class="form" style="margin-bottom:10px"><label class="f" style="flex:1">Search<input class="inp" id="velQ" value="${esc(f.q || "")}" placeholder="AWB, order number or courier"></label>
    <label class="f">Period<select class="inp" id="velDays">${[[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [365, "Last year"]].map(([v, l]) => `<option value="${v}"${Number(f.days) === v ? " selected" : ""}>${l}</option>`).join("")}</select></label><button class="btn" type="submit">Show</button></form>`;
  let body;
  if (d.loading) body = `<p class="note">Loading…</p>`;
  else if (d.error) body = `<p class="note">${esc(d.error)}</p>`;
  else if (!d.total && !f.q && !f.group && js) body = `<div class="lcd"><b>No shipments yet.</b> Press <b>Sync now</b> above to pull your JustShyp shipments. They also sync every few hours.</div>`;
  else if (!d.total && !f.q && !f.group) body = `<div class="lcd"><b>No shipment updates yet.</b> In the Velocity dashboard go to Settings › Webhooks, add the webhook address shown above, choose the <b>API Key</b> authentication method and paste this connection's signing secret as the key. Updates appear here as soon as a shipment's status changes.</div>`;
  else body = (d.unverified && !js ? `<div class="lcd" style="margin-bottom:10px">${num(d.unverified)} update${d.unverified > 1 ? "s" : ""} in the last 7 days came without the API key. In Velocity's webhook settings choose <b>API Key</b> and paste the signing secret, so Pulse Navigator can tell the updates really come from Velocity.</div>` : "")
    + (d.shipments.length ? `<div class="tw" style="max-height:560px"><table><thead><tr><th class="l">AWB</th><th class="l">Order</th><th class="l">Status</th><th class="l">Courier</th><th class="l">Type</th><th class="l">Expected</th><th class="l">Last update</th><th></th></tr></thead><tbody>${d.shipments.map((r, i) =>
      `<tr><td class="l"><b>${esc(r.awb)}</b></td><td class="l">${esc(r.order_display_id || r.order_ref || "–")}</td><td class="l"><span class="pill ${tone[r.late ? "late" : r.group] || ""}">${label(r)}</span>${r.late ? `<br><small style="color:var(--bad)">Past expected date</small>` : ""}</td>
       <td class="l">${esc(r.carrier || "–")}</td><td class="l">${esc(r.shipment_type || "forward")}</td><td class="l">${r.delivered_at ? "Delivered " + day(r.delivered_at) : day(r.edd)}</td><td class="l">${dt(r.last_event_at)}</td>
       <td style="white-space:nowrap"><button type="button" class="btn sm ghost" data-act="velhist" data-i="${i}">History</button>${r.tracking_url && /^https:\/\//.test(r.tracking_url) ? ` <a class="btn sm ghost" href="${esc(r.tracking_url)}" target="_blank" rel="noopener noreferrer">Track</a>` : ""}</td></tr>`).join("")}</tbody></table></div>${d.shipments.length >= 500 ? `<p class="note">Showing the 500 most recent. Search or filter to narrow down.</p>` : ""}` : `<p class="note">No shipments match.</p>`);
  return `<div style="margin-top:16px">${card("Live shipments", chips + filters + body, { sub: `${js ? "Pulled from JustShyp every few hours and when you press Sync now." : "Updated the moment Velocity sends a status change."}${d.lastEventAt ? ` Last update ${dt(d.lastEventAt)}.` : ""}`, right: `<button type="button" class="btn sm ghost" data-act="velrefresh">Refresh</button>` })}</div>`;
}
function velocityTrackCard(it, p) {
  if (!it) return "";
  const t = S.velTrack || {}, rows = t.results || [];
  const tbl = !rows.length ? "" : `<div class="tw" style="margin-top:12px"><table><thead><tr><th class="l">AWB</th><th class="l">Status</th><th class="l">Courier</th><th class="l">Last location</th><th class="l">Updated</th><th></th></tr></thead><tbody>${rows.map((r, i) =>
    `<tr><td class="l"><b>${esc(r.awb)}</b></td><td class="l">${r.found ? esc(r.status || "–") : `<span class="note">Not found</span>`}</td><td class="l">${esc(r.courier || "–")}</td><td class="l">${esc(r.location || "–")}</td><td class="l">${esc(r.updatedAt || "–")}</td><td>${r.raw ? `<button type="button" class="btn sm ghost" data-act="veldetail" data-i="${i}">Details</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
  return `<div style="margin-top:16px">${card("Track shipments", `<form id="velTrackForm" class="form"><label class="f" style="flex:1">AWB numbers<input class="inp" id="velAwbs" placeholder="Up to 50, separated by commas or spaces" value="${esc(t.q || "")}"></label><button class="btn pri" type="submit">Track</button></form>${tbl}`, { sub: `Live status from ${esc(p.name)} for shipments booked through your ${esc(p.name)} account.` })}</div>`;
}

function eventsTable(events, showPlatform) {
  if (!events.length) return `<p class="note">No events yet.</p>`;
  const name = id => S.intCat?.platforms.find(p => p.id === id)?.name || id;
  return table([{ l: "Received", left: true }, ...(showPlatform ? [{ l: "From", left: true }] : []), { l: "Event", left: true }, "Verified", { l: "Content", left: true }, ""],
    events.map(e => {
      const preview = e.body ? JSON.stringify(e.body) : e.body_text || "";
      return [{ v: new Date(e.received_at).getTime(), h: fmtDT(e.received_at) }, ...(showPlatform ? [name(e.platform)] : []), e.topic || "—",
        { v: e.verified ? 1 : 0, h: e.verified ? `<span class="pill ok">Yes</span>` : `<span class="pill mut">No</span>` },
        { v: preview, h: `<code class="trunc">${esc(preview.slice(0, 90))}</code>` }, { v: "", h: `<button type="button" class="btn sm" data-act="viewevent" data-id="${e.id}">View</button>` }];
    }), { name: "webhook-events" });
}

VIEWS["connections-events"] = () => {
  if (!intLoad()) return `<div class="empty">Loading…</div>`;
  if (!canEdit()) return head("Webhook events", "") + `<p class="note">Members and above can see webhook events.</p>`;
  if (!S.intAllEvents) { S.intAllEvents = { loading: true }; api("GET", "/api/integrations/events").then(r => { S.intAllEvents = r; render(); }).catch(e => { S.intAllEvents = { events: [] }; toast(e.message); }); }
  return head("Webhook events", "The latest 50 events sent to Pulse Navigator by your connected platforms.", `<button type="button" class="btn" data-act="intrefresh">Refresh</button>`)
    + card("Events", S.intAllEvents.loading ? `<p class="note">Loading…</p>` : eventsTable(S.intAllEvents.events, true));
};

function justshypSyncCard(it) {
  if (!it) return "";
  const when = it.lastSyncAt ? new Date(it.lastSyncAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return `<div style="margin-top:16px">${card("Shipment sync", `<p class="note" style="margin-top:0">${when ? `Last sync ${esc(when)}${it.syncMessage ? `: ${esc(it.syncMessage)}` : ""}` : "Not synced yet. The first sync starts a minute or so after connecting."}</p>
    <p class="note">Pulls every shipment and the last 30 days of NDRs and RTOs from JustShyp every few hours. Shipments show under Orders with their AWB, courier and status.</p>`,
    { right: canEdit() ? `<button type="button" class="btn sm pri" data-act="jssync">Sync now</button>` : "" })}</div>`;
}

function razorpayCard(it) {
  if (!it) return "";
  const days = S.rzpDays || 30;
  if (!S.rzp || S.rzp.days !== days) { S.rzp = { loading: true, days }; api("GET", "/api/integrations/razorpay/summary?days=" + days).then(r => { S.rzp = r; render(); }).catch(e => { S.rzp = { error: e.message, days }; render(); }); }
  const R = S.rzp, sel = `<select class="inp" id="rzpDays" aria-label="Period">${[[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"]].map(([v, l]) => `<option value="${v}"${days === v ? " selected" : ""}>${l}</option>`).join("")}</select>`;
  if (R.loading || R.error) return `<div style="margin-top:16px">${card("Payments", `<p class="note">${R.error ? esc(R.error) : "Loading…"}</p>`, { right: sel })}</div>`;
  if (!R.captured_n && !R.failed_n) return `<div style="margin-top:16px">${card("Payments", `<p class="note">No payments pulled yet. The first sync brings in the last 90 days a minute or so after connecting.</p>`, { right: sel })}</div>`;
  const fmtD = v => new Date(v).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
  const k = `<div class="kpis">${kpi("Collected", R.captured, null, inr, false, `${num(R.captured_n)} payments${R.failed_n ? `, ${num(R.failed_n)} failed` : ""}`)}${kpi("Razorpay fees", R.fees, null, inr, false, `${pct(R.captured ? R.fees / R.captured : 0, 2)} of payments, incl. ${inr(R.tax)} GST`)}${kpi("Refunded", R.refunded, null, inr, false, "")}${kpi("Settled to bank", R.settled, null, inr, false, `${num(R.settlementsN)} settlements`)}</div>`;
  const m = R.byMethod.length ? `<h4 style="margin:16px 0 6px">By payment method</h4><div class="tw"><table><thead><tr><th class="l">Method</th><th>Payments</th><th>Amount</th><th>Fees</th><th>Fee %</th></tr></thead><tbody>${R.byMethod.map(x => `<tr><td class="l">${esc(String(x.method).toUpperCase() === "UPI" ? "UPI" : x.method[0].toUpperCase() + x.method.slice(1))}</td><td>${num(x.n)}</td><td>${inr(x.amount)}</td><td>${inr(x.fees, 2)}</td><td>${pct(x.amount ? x.fees / x.amount : 0, 2)}</td></tr>`).join("")}</tbody></table></div>` : "";
  const st = R.settlements.length ? `<h4 style="margin:16px 0 6px">Recent settlements</h4><div class="tw"><table><thead><tr><th class="l">Date</th><th>Amount</th><th>Fees</th><th class="l">Status</th><th class="l">UTR</th></tr></thead><tbody>${R.settlements.map(x => `<tr><td class="l">${fmtD(x.created_at)}</td><td>${inr(x.amount, 2)}</td><td>${inr(x.fees, 2)}</td><td class="l">${esc(x.status || "–")}</td><td class="l">${esc(x.utr || "–")}</td></tr>`).join("")}</tbody></table></div>` : "";
  const rc = R.recon.with_ref ? `<p class="note" style="margin-top:12px">${num(R.recon.matched)} of ${num(R.recon.with_ref)} Shopify orders paid through Razorpay match a Razorpay payment.${R.recon.missing ? ` ${num(R.recon.missing)} don't yet; they usually appear after the next sync.` : ""}</p>` : "";
  return `<div style="margin-top:16px">${card("Payments", k + m + st + rc, { sub: "Profit and loss uses these fees instead of the 2% estimate.", right: sel })}</div>`;
}
const AD_SYNC = {
  razorpay: ["Payments sync", "Pulls payments, fees, refunds and settlements every few hours, and at once through the webhook if you add it."],
  meta_ads: ["Ad spend sync", "Pulls daily spend, impressions, clicks and Meta-reported purchases per campaign every few hours."],
  google_ads: ["Ad spend sync", "Pulls daily spend, clicks, conversions and conversion value per campaign every few hours."],
  ga4: ["Traffic sync", "Pulls daily sessions, users and purchases by channel (source and medium) every few hours."]
};
function adSyncCard(p, it) {
  if (!it || !AD_SYNC[p.id]) return "";
  const [title, what] = AD_SYNC[p.id];
  const when = it.lastSyncAt ? new Date(it.lastSyncAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
  return `<div style="margin-top:16px">${card(title, `<p class="note" style="margin-top:0">${when ? `Last sync ${esc(when)}${it.syncMessage ? `: ${esc(it.syncMessage)}` : ""}` : it.status === "connected" ? "Not synced yet. The first pull (last 90 days) starts a minute or so after connecting." : "Starts once the connection works."}</p>
    <p class="note">${what} See the results in ${p.id === "razorpay" ? "Analytics › Profit and loss" : "Analytics › Marketing ROI"}.</p>`,
    { right: `${canEdit() && it.status === "connected" ? `<button type="button" class="btn sm pri" data-act="adsync" data-p="${p.id}">Sync now</button> ` : ""}${p.id === "razorpay" ? `<a class="btn sm ghost" href="#analytics-pnl">Profit and loss</a>` : `<a class="btn sm ghost" href="#analytics-roi">Marketing ROI</a>`}` })}</div>`;
}
function googleSignInCard(it) {
  const redirect = new URL("api/integrations/google_ads/oauth/callback", location.href.split("#")[0]).href;
  const signed = it && it.secrets && it.secrets.refresh_token;
  const msg = (location.hash.match(/[?&]msg=([^&]+)/) || [])[1];
  return `<div style="margin-top:16px">${card("Sign in with Google", `${msg ? `<div class="lcd" style="margin-bottom:10px">${esc(decodeURIComponent(msg))}</div>` : ""}
    <p class="note" style="margin-top:0">In your OAuth client (Google Cloud console › APIs &amp; Services › Credentials), add this as an <b>Authorised redirect URI</b>:</p>
    <div style="display:flex;gap:8px;margin-bottom:10px"><input class="inp" id="gRedirect" readonly value="${esc(redirect)}" style="flex:1" aria-label="Redirect URI"><button type="button" class="btn" data-act="copy" data-copy="gRedirect">Copy</button></div>
    <p class="note">Save the form above with your client ID, client secret, developer token and customer ID first. Then sign in with a Google account that can see the Google Ads account; Pulse Navigator only asks to read it.</p>
    ${!it ? `<p class="note">Save the connection first.</p>` : isAdmin() ? `<a class="btn ${signed ? "" : "pri"}" href="api/integrations/google_ads/oauth/start">${signed ? "Sign in again" : "Sign in with Google"}</a>${signed ? ` <span class="pill ok" style="margin-left:8px">Signed in</span>` : ""}` : `<p class="note">An admin needs to sign in.</p>`}`)}</div>`;
}
function intReset() { S.ints = null; S.intEvents = {}; S.intAllEvents = null; S.velShip = null; S.velTrack = null; S.rzp = null; }
