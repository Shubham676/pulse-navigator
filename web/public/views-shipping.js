"use strict";
/* Orders › Shipping partners: every shipment from Velocity, JustShyp, Shiprocket, Delhivery and uploaded charges reports,
   and Metrics: how each courier company performs (delivery, RTO, NDR, speed, on-time and cost). */

const SHP_GROUPS = [["all", "All"], ["pending_pickup", "Pickup pending"], ["in_transit", "In transit"], ["out_for_delivery", "Out for delivery"], ["delivered", "Delivered"], ["ndr", "NDR"], ["rto", "RTO"], ["returns", "Return pickups"], ["cancelled", "Cancelled"], ["late", "Past delivery date"]];
const SHP_DAYS = [[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [180, "Last 6 months"], [365, "Last year"]];
const shpSel = (id, label, opts, val) => `<label class="f">${label}<select class="inp" id="${id}">${opts.map(([v, t]) => `<option value="${esc(v)}"${String(v) === String(val) ? " selected" : ""}>${esc(t)}</option>`).join("")}</select></label>`;

// Loads a page's data once per filter set; keeps showing the old data while new data loads
function shpFetch(key, url) {
  const st = S[key] || (S[key] = {});
  if (st.data && st.url === url) return st.data;
  if (st.loading !== url) {
    st.loading = url;
    api("GET", url).then(r => { if (st.loading === url) { st.data = r; st.url = url; st.error = null; } })
      .catch(e => { if (st.loading === url) st.error = e.message; }).finally(() => { if (st.loading === url) st.loading = null; render(); });
  }
  return st.data || null;
}
const shpNoData = title => head(title, "Shipments from your shipping partners.") + `<section class="card empty-state"><h3>No shipments yet</h3>
  <p style="margin:0;color:var(--ink2);max-width:66ch">Connect Velocity, JustShyp, Shiprocket or Delhivery under Connections (JustShyp syncs on its own; for the others add the webhook address in the partner's dashboard): every status change then shows here with the courier, location and AWB. For freight and RTO charges, upload the shipping charges report from your partner's billing section.</p>
  <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><a class="btn pri" href="#connections-velocity">Connect Velocity</a><a class="btn" href="#connections-justshyp">Connect JustShyp</a><a class="btn" href="#connections-shiprocket">Connect Shiprocket</a><a class="btn" href="#account-data">Upload shipping charges</a></div></section>`;

VIEWS["orders-shipments"] = () => {
  const f = S.shpF || (S.shpF = { days: 30, group: "all", source: "all", courier: "", q: "", page: 1 });
  const url = "/api/shipping/shipments?" + new URLSearchParams({ days: f.days, group: f.group, source: f.source, courier: f.courier, q: f.q, page: f.page });
  const D = shpFetch("shpD", url), st = S.shpD || {};
  if (!D) return head("Shipments", "") + `<div class="empty">${st.error ? esc(st.error) : "Loading shipments…"}</div>`;
  if (!D.sources.length) return shpNoData("Shipments");
  const c = D.counts, money = v => v == null ? "–" : inr(Number(v), 2);
  const filters = `<form id="shpForm" class="card ordbar">
      ${shpSel("shpSource", "Shipping partner", [["all", "All partners"], ...D.sources.map(s => [s.id, s.name])], f.source)}
      ${shpSel("shpCourier", "Courier", [["", "All couriers"], ...D.couriers.map(x => [x, x])], f.courier)}
      ${shpSel("shpDays", "Shipped in", SHP_DAYS, f.days)}
      <label class="f grow">Search<input class="inp" id="shpQ" type="search" value="${esc(f.q)}" placeholder="AWB, order number, courier or location"></label>
      <button class="btn pri" type="submit">Search</button></form>`;
  const kpis = `<div class="kpis">${[["Shipments", num(c.total), `${num(c.in_transit + c.out_for_delivery + c.pending_pickup)} on the way`], ["Delivered", num(c.delivered), c.delivered + c.rto ? pct(c.delivered / (c.delivered + c.rto)) + " of completed" : ""],
    ["NDR", num(c.ndr), "delivery attempt failed, needs action"], ["RTO", num(c.rto), c.delivered + c.rto ? pct(c.rto / (c.delivered + c.rto)) + " of completed · " + inr(c.rto_cost) : ""], ["Shipping cost", inr(c.ship_cost), "freight, COD, RTO and other charges"]]
    .map(([l, v, sub]) => `<div class="kpi"><span>${l}</span><b>${v}</b><small>${sub}</small></div>`).join("")}</div>`;
  const chips = `<div class="chips" style="margin:14px 0 0">${SHP_GROUPS.map(([k, l]) => `<button type="button" class="chip" aria-pressed="${f.group === k}" data-act="shpgroup" data-g="${k}">${l} <b>${num(k === "all" ? c.total : c[k] || 0)}</b></button>`).join("")}</div>`;
  const rows = D.shipments.map(x => [
    { v: new Date(x.last_event_at).getTime(), h: ordDT(x.last_event_at) },
    { v: x.awb, h: `<b>${esc(x.awb)}</b><br><small class="note">${esc(SHIP_SRC[x.source] || x.source)}</small>` },
    { v: x.order_no || x.order_display_id || x.order_ref || "", h: x.order_no ? `<button type="button" class="btn sm ghost" data-act="ordview" data-ch="${x.channel}" data-id="${esc(x.order_key)}">${esc(x.order_no)}</button><br><small class="note">${x.channel === "amazon" ? "Amazon" : "Shopify"}</small>`
      : `<span class="note" title="No Amazon or Shopify order with this number">${esc(x.order_display_id || x.order_ref || "–")}</span>` },
    { v: x.carrier || "", h: `${esc(x.company)}${x.carrier && x.carrier !== x.company ? `<br><small class="note">${esc(x.carrier)}</small>` : ""}` },
    { v: x.grp, h: shipPill(x.grp, x.late, x.status) + (x.sub_status && x.sub_status !== x.status ? `<br><small class="note">${esc(words(x.sub_status))}</small>` : x.status ? `<br><small class="note">${esc(words(x.status))}</small>` : "") },
    { v: x.location || "", h: x.location ? `${esc(x.location)}${x.location_at ? `<br><small class="note">${esc(ordDT(x.location_at))}</small>` : ""}` : "–" },
    { v: x.delivered_at || x.edd || "", h: x.delivered_at ? `Delivered ${esc(fmtD(x.delivered_at))}` : x.edd ? `Expected ${esc(fmtD(x.edd))}` : "–" },
    N(x.freight_charge == null ? null : Number(x.freight_charge), v => inr(v, 2)),
    { v: x.rto_cost == null ? "" : Number(x.rto_cost), h: x.rto_cost == null ? "–" : money(x.rto_cost) + (x.rto_estimated ? `<br><small class="note" title="Estimated as the forward freight">est.</small>` : "") },
    N(x.ship_cost == null ? null : Number(x.ship_cost), v => inr(v, 2)),
    { v: "", h: x.tracking_url && /^https:\/\//.test(x.tracking_url) ? `<a class="btn sm ghost" href="${esc(x.tracking_url)}" target="_blank" rel="noopener noreferrer">Track</a>` : "" }
  ]);
  const pages = Math.max(1, Math.ceil(D.total / D.size));
  const pager = D.total > D.size ? `<div class="pager"><span class="note" style="margin:0">Showing ${num((D.page - 1) * D.size + 1)}–${num(Math.min(D.page * D.size, D.total))} of ${num(D.total)}</span><span class="grow"></span>
    <button type="button" class="btn sm" data-act="shppage" data-p="${D.page - 1}"${D.page <= 1 ? " disabled" : ""}>← Newer</button><span class="note" style="margin:0">Page ${num(D.page)} of ${num(pages)}</span>
    <button type="button" class="btn sm" data-act="shppage" data-p="${D.page + 1}"${D.page >= pages ? " disabled" : ""}>Older →</button></div>` : "";
  return head("Shipments", "Every shipment from your shipping partners, with where it is now and what it cost. Click an order number to open the order.", `<a class="btn" href="#orders-metrics">Courier metrics</a>`)
    + filters + kpis + chips
    + card("Shipments", table([{ l: "Last update", left: true }, { l: "AWB", left: true }, { l: "Order", left: true }, { l: "Courier", left: true }, { l: "Status", left: true }, { l: "Location", left: true }, { l: "Delivery", left: true }, "Freight", "RTO charge", "Total cost", ""],
      rows, { name: "shipments", empty: "No shipments match these filters." }) + pager, { sub: st.loading ? "Updating…" : "RTO charges marked est. are the forward freight, until your partner's charges report says otherwise." });
};

VIEWS["orders-metrics"] = () => {
  const f = S.metF || (S.metF = { days: 30, source: "all", by: "company" });
  const url = "/api/shipping/metrics?" + new URLSearchParams({ days: f.days, source: f.source, by: f.by });
  const D = shpFetch("metD", url), st = S.metD || {};
  if (!D) return head("Courier metrics", "") + `<div class="empty">${st.error ? esc(st.error) : "Working out courier performance…"}</div>`;
  if (!D.sources.length) return shpNoData("Courier metrics");
  const T = D.total, C = D.couriers, days = v => v == null ? "–" : v.toFixed(1) + " days", rupees = v => v == null ? "–" : inr(v, 0);
  const controls = `<div class="card ordbar">
      <div class="f"><span class="note" style="margin:0 0 4px;display:block">Shipped in</span><div class="seg" role="group" aria-label="Period">${[[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "1 year"]].map(([v, l]) => `<button type="button" data-act="metdays" data-v="${v}" aria-pressed="${f.days === v}">${l}</button>`).join("")}</div></div>
      ${shpSel("metSource", "Shipping partner", [["all", "All partners"], ...D.sources.map(s => [s.id, s.name])], f.source)}
      <div class="f"><span class="note" style="margin:0 0 4px;display:block">Group by</span><div class="seg" role="group" aria-label="Group by">${[["company", "Courier company"], ["service", "Courier service"]].map(([v, l]) => `<button type="button" data-act="metby" data-v="${v}" aria-pressed="${f.by === v}">${l}</button>`).join("")}</div></div></div>`;
  if (!T.shipments) return head("Courier metrics", "How each courier performs for you.") + controls + `<section class="card empty-state"><h3>No shipments in this period</h3><p style="margin:0;color:var(--ink2)">Pick a longer period or another partner.</p></section>`;

  const kpis = `<div class="kpis">${[["Shipments", num(T.shipments), `${num(T.in_flight)} on the way · ${num(T.returns)} return pickups`], ["Delivered", pct(T.deliveredPct), `${num(T.delivered)} of ${num(T.delivered + T.rto)} completed`],
    ["RTO rate", pct(T.rtoPct), `${num(T.rto)} RTO · ${inr(T.rto_cost)} charges`], ["NDR rate", pct(T.ndrPct), `${num(T.ndr_any)} shipments had a failed attempt`],
    ["Average delivery time", days(T.avgDays), "pickup to delivery"], ["On time", pct(T.onTimePct), `delivered by the expected date (${num(T.n_edd)} with a date)`],
    ["Average freight", rupees(T.avgFreight), "per shipment"], ["Cost per delivered order", rupees(T.costPerDelivered), `${inr(T.ship_cost)} total shipping cost`]]
    .map(([l, v, sub]) => `<div class="kpi"><span>${l}</span><b>${v}</b><small>${sub}</small></div>`).join("")}</div>`;

  // Best and worst: among couriers with enough completed shipments to judge
  const judged = C.filter(x => x.delivered + x.rto >= 5);
  const best = judged.length > 1 ? judged.reduce((a, b) => (b.rtoPct < a.rtoPct ? b : a)) : null, worst = judged.length > 1 ? judged.reduce((a, b) => (b.rtoPct > a.rtoPct ? b : a)) : null;
  const fastest = C.filter(x => x.n_days >= 5).sort((a, b) => a.avgDays - b.avgDays)[0];
  const tips = `<div style="margin-top:14px">${strip([
    best && best !== worst && { t: "ok", h: `${esc(best.name)} has your lowest RTO rate`, p: `${pct(best.rtoPct)} RTO on ${num(best.delivered + best.rto)} completed shipments.` },
    worst && best !== worst && worst.rtoPct > 0 && { t: "bad", h: `${esc(worst.name)} has your highest RTO rate`, p: `${pct(worst.rtoPct)} RTO, ${inr(worst.rto_cost)} in RTO charges. Consider moving COD orders for weak pincodes to another courier.` },
    fastest && C.filter(x => x.n_days >= 5).length > 1 && { t: "info", h: `${esc(fastest.name)} delivers fastest`, p: `${days(fastest.avgDays)} on average from pickup.` },
    T.cod && { t: T.codRtoPct > 0.2 ? "bad" : "info", h: `COD orders: ${pct(T.codRtoPct)} go RTO`, p: `${num(T.cod_rto)} of ${num(T.cod)} cash on delivery shipments came back.` }
  ])}</div>`;

  const rows = C.map(x => [
    { v: x.name, h: `<b>${esc(x.name)}</b>${x === best && best !== worst ? ` <span class="pill ok">Lowest RTO</span>` : ""}${x === worst && best !== worst && x.rtoPct > 0 ? ` <span class="pill bad">Highest RTO</span>` : ""}<br><small class="note">${esc(f.by === "company" ? (x.services.join(", ") || "") : x.company)}${x.partners.length ? " · via " + esc(x.partners.join(", ")) : ""}</small>` },
    N(x.shipments), N(x.delivered), N(x.in_flight),
    { v: x.rto, h: num(x.rto) }, { v: x.rtoPct ?? "", h: x.rtoPct == null ? "–" : x.rtoPct > 0.15 ? `<b style="color:var(--bad)">${pct(x.rtoPct)}</b>` : pct(x.rtoPct) },
    { v: x.ndrPct ?? "", h: pct(x.ndrPct) }, N(x.late),
    { v: x.avgDays ?? "", h: days(x.avgDays) }, { v: x.onTimePct ?? "", h: pct(x.onTimePct) },
    N(x.avgFreight, v => inr(v, 0)), { v: x.rto_cost, h: inr(x.rto_cost) + (x.rto_estimated ? `<br><small class="note">${num(x.rto_estimated)} est.</small>` : "") },
    N(x.costPerDelivered, v => inr(v, 0)), { v: x.codRtoPct ?? "", h: x.cod ? pct(x.codRtoPct) : "–" }
  ]);
  const top = C.filter(x => x.delivered + x.rto > 0).slice(0, 10);
  const charts = top.length ? `<div class="grid g2">${card("RTO rate by courier", hbars(top.map(x => ({ l: x.name, v: (x.rtoPct || 0) * 100 })), v => v.toFixed(1) + "%", "var(--bad)"), { sub: "of completed shipments" })}
      ${card("Average delivery time", hbars(top.filter(x => x.avgDays != null).map(x => ({ l: x.name, v: x.avgDays })), v => v.toFixed(1) + " d"), { sub: "days from pickup to delivery" })}</div>` : "";
  const partners = D.partners.length > 1 ? card("By shipping partner", table([{ l: "Partner", left: true }, "Shipments", "Delivered", "RTO %", "NDR %", "Avg days", "On time", "Avg freight", "Shipping cost"],
    D.partners.map(p => [p.name, N(p.shipments), N(p.delivered), N(p.rtoPct, pct), N(p.ndrPct, pct), N(p.avgDays, days), N(p.onTimePct, pct), N(p.avgFreight, v => inr(v, 0)), N(p.ship_cost, inr)]), { name: "shipping-partners" })) : "";

  return head("Courier metrics", "How each courier and logistics company performs for you: deliveries, RTO, failed attempts, speed and cost.", `<a class="btn" href="#orders-shipments">All shipments</a>`)
    + controls + kpis + tips + (charts ? `<div style="margin-top:14px">${charts}</div>` : "")
    + card(f.by === "company" ? "Courier companies" : "Courier services", table([{ l: f.by === "company" ? "Courier" : "Service", left: true }, "Shipments", "Delivered", "On the way", "RTO", "RTO %", "NDR %", "Late now", "Avg days", "On time", "Avg freight", "RTO charges", "Cost per delivery", "COD RTO %"],
      rows, { name: "courier-metrics" }), { sub: st.loading ? "Updating…" : "Rates are of completed shipments (delivered or RTO). NDR % counts shipments with at least one failed delivery attempt.", right: copyBtn() })
    + partners
    + `<p class="note">Shipping cost per delivered order spreads freight, COD, RTO and other charges over delivered orders. Where a partner hasn't sent an RTO charge, it is taken as the forward freight (est.). Upload the partner's shipping charges report to replace estimates with billed amounts.</p>`;
};
