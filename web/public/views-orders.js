"use strict";
/* Orders section: Amazon and Shopify orders in one list, filtered and paged on the server, with each order's shipment
   from the shipping partners (Velocity, JustShyp, Shiprocket, Delhivery or an uploaded charges report): AWB, courier, status, location and charges. */

const ORD_PERIODS = [["all", "All time"], ["today", "Today"], ["7", "Last 7 days"], ["30", "Last 30 days"], ["90", "Last 90 days"], ["month", "This month"], ["lastmonth", "Last month"], ["custom", "Custom dates"]];
const ORD_STATUS = { open: ["Open", "info"], shipped: ["Shipped", "ok"], cancelled: ["Cancelled", "mut"], returned: ["Returned or refunded", "bad"] };
const SHIP_STATUS = { pending_pickup: ["Pickup pending", "mut"], in_transit: ["In transit", "info"], out_for_delivery: ["Out for delivery", "info"], delivered: ["Delivered", "ok"],
  ndr: ["NDR", "bad"], rto: ["RTO", "bad"], returns: ["Return pickup", "warn"], cancelled: ["Cancelled", "mut"] };
const ORD_SHIP = [["all", "All shipments"], ["none", "No AWB yet"], ["pending_pickup", "Pickup pending"], ["in_transit", "In transit"], ["out_for_delivery", "Out for delivery"], ["delivered", "Delivered"], ["ndr", "NDR"], ["rto", "RTO"], ["late", "Past delivery date"]];
const SHIP_SRC = { velocity: "Velocity", shiprocket: "Shiprocket", delhivery: "Delhivery", justshyp: "JustShyp", upload: "Uploaded report" };
const shipPill = (g, late, status = true) => !status ? `<span class="pill mut" title="Only charges are known for this AWB; tracking updates arrive from the partner's webhook">No tracking yet</span>` : g ? `<span class="pill ${SHIP_STATUS[g]?.[1] || "mut"}">${SHIP_STATUS[g]?.[0] || esc(g)}</span>${late ? ` <span class="pill warn" title="Past the expected delivery date">Late</span>` : ""}` : "";
const words = s => String(s || "").replace(/_/g, " ");
const ordDT = d => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

function ordRange(f) {
  const t = new Date(), day = n => { const d = new Date(t); d.setDate(d.getDate() - n); return ymd(d); };
  switch (f.period) {
    case "today": return [ymd(t), ymd(t)];
    case "7": return [day(6), ymd(t)];
    case "30": return [day(29), ymd(t)];
    case "90": return [day(89), ymd(t)];
    case "month": return [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(t)];
    case "lastmonth": return [ymd(new Date(t.getFullYear(), t.getMonth() - 1, 1)), ymd(new Date(t.getFullYear(), t.getMonth(), 0))];
    case "custom": return [f.from || "", f.to || ""];
    default: return ["", ""];
  }
}
function ordQuery(f, extra = {}) {
  const [from, to] = ordRange(f), p = new URLSearchParams({ channel: f.channel, status: f.status, ship: f.ship || "all", page: f.page, size: 50, ...extra });
  if (from) p.set("from", from); if (to) p.set("to", to); if (f.q) p.set("q", f.q);
  return p.toString();
}
function ordLoad() {
  const qs = ordQuery(S.ordF);
  if (S.ordD && S.ordKey === qs) return true;
  if (S.ordLoading !== qs) {
    S.ordLoading = qs;
    api("GET", "/api/orders?" + qs).then(r => { if (S.ordLoading === qs) { S.ordD = r; S.ordKey = qs; } }).catch(e => toast(e.message)).finally(() => { if (S.ordLoading === qs) S.ordLoading = null; render(); });
  }
  return !!S.ordD;   // keep showing the previous page while the next one loads
}

VIEWS["orders"] = () => {
  S.ordF = S.ordF || { channel: "all", status: "all", ship: "all", period: "all", q: "", page: 1, from: "", to: "" };
  const f = S.ordF;
  if (!ordLoad()) return head("All orders", "") + `<div class="empty">Loading orders…</div>`;
  const D = S.ordD, s = D.summary;
  if (!D.channels.amazon && !D.channels.shopify) return head("All orders", "Every order from Amazon and Shopify in one list.")
    + `<section class="card empty-state"><h3>No orders yet</h3><p style="margin:0;color:var(--ink2)">Upload your Amazon order report, or connect Amazon or Shopify so orders sync automatically.</p>
       <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:12px"><a class="btn pri" href="#account-data">Upload reports</a><a class="btn" href="#connections-amazon">Connect Amazon</a><a class="btn" href="#connections-shopify">Connect Shopify</a></div></section>`;
  const sel = (id, label, opts, val) => `<label class="f">${label}<select class="inp" id="${id}">${opts.map(([v, t]) => `<option value="${v}"${v === val ? " selected" : ""}>${t}</option>`).join("")}</select></label>`;
  const loading = !!S.ordLoading;
  const filters = `<form id="ordForm" class="card ordbar">
      ${sel("ordChannel", "Channel", [["all", "All channels"], ["amazon", "Amazon"], ["shopify", "Shopify"]], f.channel)}
      ${sel("ordStatus", "Status", [["all", "All statuses"], ...Object.entries(ORD_STATUS).map(([k, [t]]) => [k, t])], f.status)}
      ${sel("ordShip", "Shipment", ORD_SHIP, f.ship || "all")}
      ${sel("ordPeriod", "Period", ORD_PERIODS, f.period)}
      ${f.period === "custom" ? `<label class="f">From<input class="inp" type="date" id="ordFrom" value="${esc(f.from)}"></label><label class="f">To<input class="inp" type="date" id="ordTo" value="${esc(f.to)}"></label>` : ""}
      <label class="f grow">Search<input class="inp" id="ordQ" type="search" value="${esc(f.q)}" placeholder="Order number, AWB, courier, SKU, product, city or state"></label>
      <button class="btn pri" type="submit">Search</button></form>`;
  const kpis = `<div class="kpis">${[["Orders", num(s.orders), `${num(s.units)} units · ${num(s.amazon)} Amazon · ${num(s.shopify)} Shopify`], ["Sales", inr(s.amount), "excludes cancelled and returned"],
    ["Open", num(s.open), "not shipped yet"], ["Cancelled", num(s.cancelled), s.orders ? pct(s.cancelled / s.orders) + " of orders" : ""], ["Returned or refunded", num(s.returned), s.orders ? pct(s.returned / s.orders) + " of orders" : ""],
    ...(D.channels.shipments ? [["Shipping cost", inr(s.ship_cost), `${num(s.with_awb)} orders with an AWB · ${num(s.delivered)} delivered`],
      ["RTO", num(s.rto), `${s.with_awb ? pct(s.rto / s.with_awb) + " of shipped · " : ""}${inr(s.rto_cost)} RTO charges`], ["In transit or NDR", num(s.moving + s.ndr), `${num(s.ndr)} NDR · ${num(s.late)} past delivery date`]] : [])]
    .map(([l, v, sub]) => `<div class="kpi"><span>${l}</span><b>${v}</b><small>${sub}</small></div>`).join("")}</div>`;
  const chPill = c => c === "amazon" ? `<span class="pill warn">Amazon</span>` : `<span class="pill ok">Shopify</span>`;
  const rows = D.orders.map(o => {
    const how = o.channel === "amazon" ? (o.fulfillment === "Amazon" ? "FBA" : o.fulfillment === "Merchant" ? "Self-ship" : o.fulfillment || "") : (o.payment || "");
    const cost = o.ship_cost == null ? { v: "", h: o.awb ? `<span class="note" title="Upload the shipping charges report from your shipping partner to see charges">–</span>` : "–" }
      : { v: Number(o.ship_cost), h: inr(o.ship_cost, 2) + (Number(o.rto_cost) ? `<br><small class="note" title="${o.rto_estimated ? "Estimated: the partner hasn't sent the RTO charge, so it is taken as the forward freight" : "RTO charge from your shipping partner"}">RTO ${inr(o.rto_cost, 2)}${o.rto_estimated ? " est." : ""}</small>` : "") };
    return [
      { v: new Date(o.placed_at).getTime(), h: ordDT(o.placed_at) },
      { v: o.channel, h: chPill(o.channel) },
      { v: o.order_no, h: `<b>${esc(o.order_no)}</b>${how ? `<br><small class="note">${esc(how)}</small>` : ""}` },
      { v: o.items || "", h: `<span class="trunc" title="${esc(o.items || "")}">${esc(o.items || "–")}</span>` },
      N(o.units),
      o.status === "open" && !Number(o.amount) ? { v: 0, h: `<span class="note" title="Amazon adds the price once the order is confirmed">–</span>` } : N(o.amount, v => inr(v, 2)),
      { v: o.status, h: `<span class="pill ${ORD_STATUS[o.status][1]}" title="${esc(o.detail || "")}">${ORD_STATUS[o.status][0]}</span>` },
      { v: o.awb || "", h: o.awb ? `<b>${esc(o.awb)}</b><br><small class="note">${esc(o.carrier || SHIP_SRC[o.ship_source] || "")}${o.shipments > 1 ? ` · ${o.shipments} shipments` : ""}</small>` : `<span class="note">No AWB yet</span>` },
      { v: o.ship_group || "", h: o.awb ? shipPill(o.ship_group, o.late, o.ship_status) + (o.location ? `<br><small class="note" title="${o.location_at ? "As of " + esc(ordDT(o.location_at)) : ""}">📍 ${esc(o.location)}</small>` : o.delivered_at ? `<br><small class="note">${esc(ordDT(o.delivered_at))}</small>` : o.edd ? `<br><small class="note">Expected ${esc(fmtD(o.edd))}</small>` : "") : "–" },
      cost,
      [o.city, o.state].filter(Boolean).join(", ") || "–",
      { v: "", h: `<button type="button" class="btn sm" data-act="ordview" data-ch="${o.channel}" data-id="${esc(o.id)}">View</button>` }
    ];
  });
  const first = (D.page - 1) * D.size + 1, last = Math.min(D.page * D.size, D.total), pages = Math.max(1, Math.ceil(D.total / D.size));
  const pager = D.total ? `<div class="pager"><span class="note" style="margin:0">Showing ${num(first)}–${num(last)} of ${num(D.total)} orders${loading ? " · loading…" : ""}</span><span class="grow"></span>
      <button type="button" class="btn sm" data-act="ordpage" data-p="${D.page - 1}"${D.page <= 1 ? " disabled" : ""}>← Newer</button><span class="note" style="margin:0">Page ${num(D.page)} of ${num(pages)}</span>
      <button type="button" class="btn sm" data-act="ordpage" data-p="${D.page + 1}"${D.page >= pages ? " disabled" : ""}>Older →</button></div>` : "";
  return head("All orders", "Every order from Amazon and Shopify in one list, newest first, with its shipment from your shipping partners. Click View for items, tracking and charges.",
      `<a class="btn" href="api/orders?${esc(ordQuery(f, { format: "csv" }))}" download>Download CSV</a>`)
    + filters + kpis + (D.channels.shipments ? "" : `<div class="need" style="margin-top:12px"><span>Connect Velocity, JustShyp, Shiprocket or Delhivery, or upload a shipping charges report, to see AWB, courier, location and shipping charges on each order.</span><a href="#connections">Connect a shipping partner</a></div>`)
    + card("Orders", table([{ l: "Placed", left: true }, { l: "Channel", left: true }, { l: "Order", left: true }, { l: "Items", left: true }, "Units", "Amount", { l: "Status", left: true }, { l: "AWB / courier", left: true }, { l: "Shipment", left: true }, "Shipping cost", { l: "Ship to", left: true }, ""],
        rows, { name: "orders", empty: "No orders match these filters." }) + pager, { sub: loading ? "Updating…" : "" });
};

// Order detail
async function ordView(ch, id) {
  S.lastOrd = { ch, id };
  let r;
  try { r = await api("GET", `/api/orders/${ch}/${encodeURIComponent(id)}`); } catch (e) { return toast(e.message); }
  const close = `<button type="button" class="btn sm ghost x" data-act="close" aria-label="Close">✕</button>`;
  if (ch === "amazon") {
    const L = r.lines, at = L[0]?.purchased_at;
    return modal(`<div class="ordmodal"></div>${close}<h3 id="mTitle">Amazon order ${esc(r.orderNo)}</h3><p class="note" style="margin-top:0">${at ? fmtDT(at) : ""} · ${esc(L[0]?.fulfillment === "Amazon" ? "Fulfilled by Amazon" : L[0]?.fulfillment === "Merchant" ? "Self-shipped" : L[0]?.fulfillment || "")}</p>`
      + table([{ l: "SKU", left: true }, { l: "Product", left: true }, "Qty", "Item price", "Tax", "Shipping", "Promo", { l: "Status", left: true }],
        L.map(l => [l.sku, l.title || "–", N(l.quantity), N(l.amount, v => inr(v, 2)), N(l.tax, v => inr(v, 2)), N(l.shipping, v => inr(v, 2)), N(l.discount, v => inr(v, 2)), l.status]), { name: "order-" + r.orderNo })
      + (r.returns.length ? `<h4 style="margin:16px 0 6px">Returns</h4>` + table([{ l: "SKU", left: true }, "Returned on", "Qty", "Refund", { l: "Reason", left: true }],
        r.returns.map(x => [x.sku, fmtD(x.returned_at), N(x.quantity), N(x.refund_amount, v => inr(v, 2)), x.reason || "–"]), { name: "returns-" + r.orderNo }) : "")
      + (r.shipTo && (r.shipTo.city || r.shipTo.state) ? `<div class="lcd" style="margin-top:12px"><div class="metric"><span>Ship to</span><b>${esc([r.shipTo.city, r.shipTo.state, r.shipTo.postal].filter(Boolean).join(", "))}</b></div></div>` : "")
      + (r.shipments?.length ? `<div class="lcd" style="margin-top:12px">${[["Shipping charged (Amazon)", inr(L.reduce((a, l) => a + Number(l.shipping || 0), 0), 2)], ...shipCostRows(r.shipments, L.reduce((a, l) => a + Number(l.shipping || 0), 0))].map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`).join("")}</div>` : "")
      + shipBlock(r.shipments, L[0]?.fulfillment === "Amazon"));
  }
  const o = r.order, money = v => inr(Number(v || 0), 2);
  modal(`<div class="ordmodal"></div>${close}<h3 id="mTitle">Shopify order ${esc(r.orderNo)}</h3><p class="note" style="margin-top:0">${fmtDT(o.created_at)} · ${o.is_cod ? "Cash on delivery" : "Prepaid"}${o.payment ? " (" + esc(o.payment) + ")" : ""} · ${esc([o.financial_status, o.fulfillment_status].filter(Boolean).join(", ").toLowerCase().replace(/_/g, " "))}${o.cancelled_at ? " · cancelled " + fmtDT(o.cancelled_at) : ""}</p>`
    + table([{ l: "SKU", left: true }, { l: "Product", left: true }, "Qty", "Unit price", "Discount", "Line total"], r.lines.map(l => [l.sku || "–", l.title || "–", N(l.quantity), N(l.unit_price, v => inr(v, 2)), N(l.discount, v => inr(v, 2)), N(l.amount, v => inr(v, 2))]), { name: "order-" + r.orderNo })
    + `<div class="grid g2" style="margin-top:12px"><div class="lcd">${[["Subtotal", money(o.subtotal)], ["Discounts", money(o.discounts)], ["Shipping charged (Shopify)", money(o.shipping)], ...shipCostRows(r.shipments, o.shipping),
        ["Tax", money(o.tax)], ["Total", money(o.total)], ["Refunded", money(o.refunded)]].map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`).join("")}</div>
       <div class="lcd"><div class="metric"><span>Ship to</span><b>${esc([o.ship_city, o.ship_state, o.ship_postal].filter(Boolean).join(", ") || "–")}</b></div>${o.discount_codes ? `<div class="metric"><span>Discount codes</span><b>${esc(o.discount_codes)}</b></div>` : ""}</div></div>`
    + shipBlock(r.shipments, false));
}

// Order totals: what the shipping partner (JustShyp, Velocity…) charged for this order's shipments, next to what the customer paid
function shipCostRows(list, charged) {
  const money = v => inr(Number(v || 0), 2);
  const partners = [...new Set((list || []).map(x => SHIP_SRC[x.source] || x.source).filter(n => n !== "Uploaded report"))];
  const label = `Shipping cost (${partners.length ? partners.map(esc).join(", ") : "shipping partner"})`;
  if (!list || !list.length) return [[label, `<small class="note" style="display:inline">No shipment yet</small>`]];
  const known = list.filter(x => x.ship_cost != null);
  if (!known.length) return [[label, `<small class="note" style="display:inline" title="Upload the JustShyp Passbook CSV or your partner's charges report (Account › Upload reports)">Not billed yet</small>`]];
  const cost = known.reduce((a, x) => a + Number(x.ship_cost), 0), net = Number(charged || 0) - cost;
  const est = known.some(x => x.rto_estimated) ? ` <small class="note" style="display:inline">est.</small>` : "";
  return [[label, `− ${money(cost)}${est}`], ["Shipping profit / loss", `<span style="color:var(--${net < 0 ? "bad" : "ok"})">${net < 0 ? "−" : "+"} ${money(Math.abs(net))}</span>`]];
}

// Shipments of one order: tracking, location, timeline and charges from the shipping partner
function shipBlock(list, fba) {
  if (!list || !list.length) return `<h4 style="margin:18px 0 6px">Shipping</h4><div class="lcd">${fba ? "Fulfilled by Amazon: Amazon ships this order, so there is no shipping partner AWB."
    : `No shipment from a shipping partner yet. Shipments appear here once Velocity, JustShyp, Shiprocket or Delhivery sends a status update for this order number, or when you upload a shipping charges report. <a href="#connections">Connections</a>`}</div>`;
  const money = v => v == null ? "–" : inr(Number(v), 2), d = v => v ? ordDT(v) : "–";
  return list.map(x => {
    const rto = x.rto_cost == null ? "–" : money(x.rto_cost) + (x.rto_estimated ? ` <small class="note" style="display:inline" title="Your partner hasn't sent the RTO charge; most partners bill RTO at the forward freight rate">est.</small>` : "");
    const kg = v => v == null ? null : `${Number(v)} kg`;
    const facts = [["Shipping partner", SHIP_SRC[x.source] || x.source], ["Courier", x.carrier], ["Type", x.shipment_type ? words(x.shipment_type) : "Forward"], ["Payment", x.payment_mode && words(x.payment_mode) + (x.cod_amount ? ` · collect ${inr(x.cod_amount, 2)}` : "")],
      ["Picked up", x.pickup_at && d(x.pickup_at)], ["Expected delivery", x.edd && fmtD(x.edd) + (x.original_edd && fmtD(x.original_edd) !== fmtD(x.edd) ? ` (first promised ${fmtD(x.original_edd)})` : "")],
      ["Delivered", x.delivered_at && d(x.delivered_at)], ["Turned RTO", x.rto_at && d(x.rto_at)], ["Delivery attempts failed (NDR)", x.ndr_count ? String(x.ndr_count) : null],
      ["Weight", [kg(x.weight_kg), x.charged_weight_kg != null ? "charged " + kg(x.charged_weight_kg) : null].filter(Boolean).join(" · ") || null], ["Zone", x.zone]].filter(f => f[1]);
    const charges = [["Forward freight", money(x.freight_charge)], ["COD charge", money(x.cod_charge)], ["RTO charge", rto], ["Other (weight discrepancy etc.)", money(x.other_charge)],
      ["Total shipping cost", x.ship_cost == null ? "–" : `<b>${money(x.ship_cost)}</b>`]];
    const hist = (x.history || []).map(h => [{ v: h.at, h: esc(d(h.at)) }, words(h.status) || "–", words(h.sub_status && h.sub_status !== h.status ? h.sub_status : "") || "–", h.location || "–"]);
    return `<h4 style="margin:18px 0 6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">Shipment <code>${esc(x.awb)}</code> ${shipPill(x.grp, x.late, x.status)}<span class="grow" style="flex:1"></span>
        ${x.tracking_url && /^https:\/\//.test(x.tracking_url) ? `<a class="btn sm ghost" href="${esc(x.tracking_url)}" target="_blank" rel="noopener noreferrer">Track</a>` : ""}
        ${(x.source === "velocity" || x.source === "justshyp") && canEdit() ? `<button type="button" class="btn sm ghost" data-act="shiplocate" data-awb="${esc(x.awb)}">Refresh location</button>` : ""}</h4>
      <div class="lcd" style="margin-bottom:10px"><div class="metric"><span>Where it is now</span><b>${x.location ? "📍 " + esc(x.location) : "Location not sent yet"}${x.location_at ? `<small>as of ${esc(d(x.location_at))}</small>` : ""}</b></div>
        <div class="metric"><span>Latest status</span><b>${esc(words(x.status) || "–")}${x.sub_status && x.sub_status !== x.status ? `<small>${esc(words(x.sub_status))}</small>` : ""}<small>updated ${esc(d(x.last_event_at))}</small></b></div></div>
      <div class="grid g2"><div class="lcd">${facts.map(([k, v]) => `<div class="metric"><span>${k}</span><b>${esc(v)}</b></div>`).join("")}</div>
        <div class="lcd">${charges.map(([k, v]) => `<div class="metric"><span>${k}</span><b>${v}</b></div>`).join("")}${x.charges_source ? `<p class="note" style="margin:6px 0 0">Charges from ${x.charges_source === "upload" ? "your uploaded shipping charges report" : "the partner's webhook"}${x.charges_at ? ", " + esc(d(x.charges_at)) : ""}.</p>` : `<p class="note" style="margin:6px 0 0">No charges yet. Upload the JustShyp Passbook CSV or your partner's shipping charges report (Account › Upload reports).</p>`}</div></div>
      ${hist.length ? `<div style="margin-top:10px">${table([{ l: "When", left: true }, { l: "Status", left: true }, { l: "Detail", left: true }, { l: "Location", left: true }], hist, { name: "tracking-" + x.awb, max: 260 })}</div>` : ""}`;
  }).join("");
}
