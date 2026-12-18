"use strict";
/* Pulse Navigator: shared state, API calls, data shaping, navigation and UI helpers. */
const $ = id => document.getElementById(id);
const sum = a => a.reduce((x, y) => x + (Number(y) || 0), 0);
const S = { me: null, D: null, period: "W", favs: {}, agentFilter: "All", agentQ: "", insFilter: "All", campFilter: "All", campQ: "", rep: { type: "SP", tab: "Campaign" },
  trendMetric: "Ad spend", splitBy: "Sales", bidRun: null, kwQuery: "", projFrom: 30, projTo: 7, stdType: "units", thinking: true, chatId: null, chats: [], chatMsgs: [], uploadOpts: {} };
try { S.favs = JSON.parse(localStorage.getItem("pulse.favs") || "{}"); } catch (e) { /* storage unavailable */ }

/* ---------- API ---------- */
async function api(method, url, body, { raw } = {}) {
  const opts = { method, headers: { "x-pulse": "1" }, credentials: "same-origin" };
  if (body instanceof FormData) opts.body = body;
  else if (body !== undefined) { opts.headers["content-type"] = "application/json"; opts.body = JSON.stringify(body); }
  const res = await fetch(url.replace(/^\//, ""), opts); // relative: works at / and under a path such as /pulse-navigator/
  if (raw) return res;
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !url.startsWith("/api/auth")) { showAuth("login"); throw new Error(data.error || "Please sign in."); }
  if (!res.ok) { const e = new Error(data.error || ([502, 503, 504].includes(res.status) ? "Pulse Navigator is starting up. Please try again in a minute." : `Request failed (${res.status})`)); e.code = data.code; e.status = res.status; throw e; }
  return data;
}

/* ---------- formatting ---------- */
const fmtD = d => new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const fmtDT = d => new Date(d).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
const ymdIST = d => new Date(new Date(d).getTime() + 330 * 6e4).toISOString().slice(0, 10);
const colorOf = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return `hsl(${h % 360} 45% 55%)`; };

/* ---------- data shaping: turns the API payload into the arrays the pages use ---------- */
let SKUS = [], DAILY = [], LONG = [], CAMPAIGNS = [], SEARCH_TERMS = [], HOURLY = Array(24).fill(0), DAYS = 400, TODAY = new Date();
const FEE = () => S.D?.org.feeRate ?? 0.2;
/* Cost sheets (Profit and loss > Product costs): per-unit raw material, packaging and marketing, and bundles of other
   products. A SKU with a sheet uses the sheet's total as its cost (cogs) everywhere; costParts holds the split. */
let COST_SHEETS = new Map();
function costOf(sku, base, depth = 0) {
  const sh = COST_SHEETS.get(sku);
  if (!sh) return base.has(sku) && base.get(sku) != null ? { raw: 0, pack: 0, mkt: 0, other: base.get(sku), total: base.get(sku), missing: [] } : null;
  const c = { raw: sh.raw, pack: sh.pack, mkt: sh.mkt, other: 0, missing: [] };
  if (sh.kind === "bundle") for (const it of sh.items || []) {
    const x = depth < 5 ? costOf(it.sku, base, depth + 1) : null;
    if (!x) { c.missing.push(it.sku); continue; }
    c.raw += x.raw * it.qty; c.pack += x.pack * it.qty; c.mkt += x.mkt * it.qty; c.other += x.other * it.qty; c.missing.push(...x.missing);
  }
  c.total = c.raw + c.pack + c.mkt + c.other;
  return c;
}
function applyCostSheets(sheets) {
  COST_SHEETS = new Map(sheets.map(x => [x.sku, x]));
  const base = new Map(SKUS.map(s => [s.sku, s.cogs]));
  for (const s of SKUS) { s.cogsEntered = s.cogs; if (COST_SHEETS.has(s.sku)) { const c = costOf(s.sku, base); s.costParts = c; s.cogs = c.total; } }
}
function shape(D) {
  TODAY = new Date(ymdIST(new Date()) + "T00:00:00+05:30");
  const key = (d, sku) => d + "|" + sku, byDaySku = new Map(), ret = new Map(), ord = new Map(D.dayOrders.map(r => [r.d, r]));
  D.daily.forEach(r => byDaySku.set(key(r.d, r.sku), r));
  D.dayReturns.forEach(r => ret.set(key(r.d, r.sku), r.qty));
  const skuSet = new Set([...D.products.map(p => p.sku), ...D.daily.map(r => r.sku)]);
  const mk = n => Array.from({ length: n }, (_, i) => {
    const date = new Date(TODAY.getTime() - (n - 1 - i) * 864e5), ds = ymdIST(date);
    const rows = [...skuSet].map(sku => { const r = byDaySku.get(key(ds, sku)); return { sku, units: r?.units || 0, rev: r?.rev || 0, canc: r?.canc || 0, ret: ret.get(key(ds, sku)) || 0 }; });
    return { date, ds, rows, units: sum(rows.map(r => r.units)), rev: sum(rows.map(r => r.rev)), ret: sum(rows.map(r => r.ret)), canc: sum(rows.map(r => r.canc)), orders: ord.get(ds)?.orders || 0, cancelled: ord.get(ds)?.cancelled || 0, shopRev: ord.get(ds)?.shopRev || 0 };
  });
  DAILY = LONG = mk(DAYS);   // 400 days, so custom dates can reach back that far
  const last30 = new Map(); DAILY.slice(-30).forEach(d => d.rows.forEach(r => { const x = last30.get(r.sku) || { u: 0, rev: 0, ret: 0, canc: 0 }; x.u += r.units; x.rev += r.rev; x.ret += r.ret; x.canc += r.canc; last30.set(r.sku, x); }));
  const traffic = new Map(D.traffic.map(t => [t.sku, t])), links = new Map(); D.links.forEach(l => links.set(l.sku, [...(links.get(l.sku) || []), l.marketplace]));
  SKUS = [...skuSet].map(sku => {
    const p = D.products.find(x => x.sku === sku) || { sku, name: sku }, m = last30.get(sku) || { u: 0, rev: 0, ret: 0, canc: 0 };
    const price = p.price || (m.u ? m.rev / m.u : null);
    return { sku, asin: p.asin, name: p.name || sku, cat: p.category || "Uncategorised", price, cogs: p.cogs, img: colorOf(sku), fba: p.fba_qty || 0, fbm: p.fbm_qty || 0, daily: m.u / 30,
      retRate: m.u ? m.ret / m.u : 0, cancelRate: m.u + m.canc ? m.canc / (m.u + m.canc) : 0, rating: p.rating, reviews: p.reviews, images: p.images, bullets: p.bullets, aplus: p.has_aplus,
      mapped: [D.org.marketplace, ...(links.get(sku) || [])], suppressed: p.status === "Suppressed" ? (p.suppressed_reason || "Suppressed") : null, status: p.status, inventoryAsOf: p.inventory_as_of,
      sessions: traffic.get(sku)?.sessions ?? null, buyBox: traffic.get(sku)?.buy_box ?? null, titleLength: p.title_length, channel: p.channel || "amazon" };
  });
  applyCostSheets(D.costSheets || []);
  CAMPAIGNS = D.campaigns.map(c => ({ ...c, budget: c.budget || 0, start: c.start ? new Date(c.start) : null }));
  SEARCH_TERMS = D.terms.map(t => ({ ...t, bid: t.clicks ? t.spend / t.clicks : 0 }));
  HOURLY = Array(24).fill(0); D.hourly.forEach(h => (HOURLY[h.h] = h.units));
}
const skuOf = id => SKUS.find(s => s.sku === id) || { sku: id, name: id || "Unknown product", price: null, cogs: null, img: "#999", cat: "" };
const margin = s => s && s.cogs != null && s.price ? 1 - s.cogs / s.price - FEE() : null;
const hasData = () => !!S.D && (S.D.daily.length > 0 || S.D.campaigns.length > 0 || S.D.products.length > 0);
const PER = { D: [1, "the day before"], W: [7, "previous 7 days"], M: [30, "previous 30 days"], Q: [60, "previous 60 days"] };
/* The period the D/W/M/Q switch shows. "C" is custom dates (S.cust.from/to, YYYY-MM-DD, Indian days, both included).
   n = days in the window, back = days between its end and today; the previous period is the same length just before. */
const dsDiff = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 864e5);
function win() {
  const last = DAILY[DAYS - 1]?.ds || ymdIST(Date.now()), c = S.cust;
  if (S.period === "C" && c?.from && c?.to && c.from <= c.to) {
    const to = c.to > last ? last : c.to, back = Math.max(0, Math.min(DAYS - 1, dsDiff(to, last))), n = Math.max(1, Math.min(DAYS - back, dsDiff(c.from, to) + 1));
    return { n, back, from: DAILY[DAYS - back - n]?.ds || c.from, to, custom: true };
  }
  const n = PER[S.period]?.[0] || 7;
  return { n, back: 0, from: DAILY[DAYS - n]?.ds, to: last, custom: false };
}
const PN = () => win().n, PB = () => win().back;
function perLabel() { const w = win(); return w.custom ? `previous ${w.n} day${w.n === 1 ? "" : "s"}` : PER[S.period][1]; }
/* "1 Dec – 14 Dec" for custom dates, "" otherwise: for page subtitles */
function perRange() { const w = win(); return w.custom ? (w.from === w.to ? fmtD(w.from + "T00:00:00+05:30") : `${fmtD(w.from + "T00:00:00+05:30")} – ${fmtD(w.to + "T00:00:00+05:30")}`) : ""; }
function range(n, back = 0) { const a = DAILY.slice(Math.max(0, DAYS - n - back), Math.max(0, DAYS - back)); return { days: a, units: sum(a.map(d => d.units)), rev: sum(a.map(d => d.rev)), ret: sum(a.map(d => d.ret)), canc: sum(a.map(d => d.canc)), orders: sum(a.map(d => d.orders)), cancelled: sum(a.map(d => d.cancelled)) }; }
function skuRange(sku, n, back = 0) { const a = DAILY.slice(Math.max(0, DAYS - n - back), Math.max(0, DAYS - back)).map(d => d.rows.find(r => r.sku === sku) || { units: 0, rev: 0, ret: 0, canc: 0 }); return { units: sum(a.map(r => r.units)), rev: sum(a.map(r => r.rev)), ret: sum(a.map(r => r.ret)), canc: sum(a.map(r => r.canc)), series: a.map(r => r.units) }; }
const cur = () => { const w = win(); return range(w.n, w.back); }, prev = () => { const w = win(); return range(w.n, w.n + w.back); };
const geoFor = n => { const w = [1, 7, 30, 60].find(x => x >= n) || 60; return S.D.geo.filter(g => g.days === w).sort((a, b) => b.rev - a.rev); };

/* ---------- ads maths ---------- */
function cm(c) { const s = skuOf(c.sku), acos = c.sales ? c.spend / c.sales : null, mg = c.sku ? margin(s) : null; return { s, acos, roas: c.spend ? c.sales / c.spend : 0, ctr: c.impressions ? c.clicks / c.impressions : 0, cpc: c.clicks ? c.spend / c.clicks : 0, cvr: c.clicks ? c.orders / c.clicks : 0, be: mg, profit: mg == null ? null : c.sales * mg - c.spend }; }
function adTotals(list = CAMPAIGNS) { const t = k => sum(list.map(c => c[k])); const spend = t("spend"), sales = t("sales"), clicks = t("clicks"), imp = t("impressions"), orders = t("orders"); return { spend, sales, clicks, imp, orders, acos: sales ? spend / sales : 0, roas: spend ? sales / spend : 0, ctr: imp ? clicks / imp : 0, cpc: clicks ? spend / clicks : 0 }; }
function insights() {
  const out = [], target = (S.D.org.targetAcos || 30) / 100, negSet = new Set(S.D.negatives.map(n => n.camp + "|" + n.keyword));
  CAMPAIGNS.forEach(c => {
    const m = cm(c), id = k => c.id + k;
    if (c.status !== "Live") return;
    const limit = m.be ?? target;
    if (c.spend > 300 && m.roas < .8) out.push({ id: id("w"), type: "Waste", c, title: `Pause or cap ${c.name}`, why: `${inr(c.spend)} spent in 31 days for ${inr(c.sales)} in sales (ROAS ${m.roas.toFixed(2)}).`, act: "pause", label: "Pause campaign", val: c.spend - c.sales * (m.be ?? target) });
    else if (m.acos != null && m.acos > limit && c.spend > 200) out.push({ id: id("r"), type: "Risk", c, title: m.be != null ? `${c.name} loses money on every sale` : `${c.name} is above your target ACoS`, why: `ACoS ${pct(m.acos)} against ${m.be != null ? "break-even " + pct(m.be) : "target " + pct(target)}.`, act: "bid", v: -Math.min(40, Math.round((1 - limit / m.acos) * 100)), label: `Lower bids ${Math.min(40, Math.round((1 - limit / m.acos) * 100))}%`, val: c.spend - c.sales * limit });
    else if (m.roas >= 3 && c.orders >= 3 && (m.acos ?? 1) < limit * .8) out.push({ id: id("o"), type: "Opportunity", c, title: `Scale ${c.name}`, why: `ROAS ${m.roas.toFixed(1)} with ${c.orders} orders, well under your ACoS limit.`, act: "budget", v: 25, label: "Raise budget 25%", val: c.sales * .25 });
    const negs = SEARCH_TERMS.filter(t => t.camp === c.id && t.orders === 0 && t.clicks >= 6 && !negSet.has(c.id + "|" + t.term));
    if (negs.length) out.push({ id: id("s"), type: "Suggestion", c, title: `Add ${negs.length} negative keyword${negs.length > 1 ? "s" : ""} to ${c.name}`, why: negs.slice(0, 4).map(t => `“${t.term}”`).join(", ") + (negs.length > 4 ? ` and ${negs.length - 4} more` : "") + " took clicks without orders.", act: "neg", terms: negs.map(t => t.term), label: "Add negatives", val: sum(negs.map(t => t.spend)) });
    if (c.budget && c.spend / 31 > c.budget * .9) out.push({ id: id("i"), type: "Info", c, title: `${c.name} runs out of budget most days`, why: `Average spend ${inr(c.spend / 31)} a day against a ${inr(c.budget)} budget.`, act: "budget", v: 20, label: "Raise budget 20%", val: 0 });
  });
  return out.sort((a, b) => b.val - a.val);
}
const openInsights = () => insights();

/* ---------- UI helpers ---------- */
function delta(a, b, inverse) { if (!b) return `<span class="delta flat">${a ? "new" : "–"}</span>`; const x = (a - b) / b, good = inverse ? x <= 0 : x >= 0; return `<span class="delta ${Math.abs(x) < .005 ? "flat" : good ? "up" : "down"}">${x >= 0 ? "▲" : "▼"} ${Math.abs(x * 100).toFixed(1)}%</span>`; }
function kpi(label, a, b, fmt = num, inverse = false, foot) { return `<div class="kpi"><span>${label}</span><b>${fmt(a)}</b><small>${b == null ? (foot || "") : delta(a, b, inverse) + (foot || fmt(b) + " " + perLabel())}</small></div>`; }
function periodSeg() {
  const seg = `<div class="seg" role="group" aria-label="Compare period">${["D", "W", "M", "Q", "C"].map(p => `<button type="button" data-period="${p}" aria-pressed="${S.period === p}" title="${{ D: "Day", W: "Week", M: "30 days", Q: "60 days", C: "Custom dates" }[p]}">${p === "C" ? "Custom" : p}</button>`).join("")}</div>`;
  if (S.period !== "C") return seg;
  const c = S.cust || {}, min = DAILY[0]?.ds || "", max = DAILY[DAYS - 1]?.ds || ymdIST(Date.now());
  return `<div class="pp-row">${seg}<label class="f pp-d">From<input class="inp" type="date" id="perFrom" value="${esc(c.from || "")}" min="${min}" max="${max}"></label><label class="f pp-d">To<input class="inp" type="date" id="perTo" value="${esc(c.to || "")}" min="${min}" max="${max}"></label></div>`;
}

/* ---------- period pickers for pages whose figures come from the server ----------
   S.pp[id] is the choice: a number of days or "custom"; S.pd[id] the custom { from, to }.
   ppQS gives the query string; a custom choice without both dates (or with them the wrong way round) keeps the preset. */
const ppGet = (id, def) => S.pp?.[id] ?? def;
const ppDates = id => { const c = S.pd?.[id]; return c?.from && c?.to && c.from <= c.to ? c : null; };
function ppQS(id, def) { const v = ppGet(id, def), c = ppDates(id); return v === "custom" && c ? `from=${c.from}&to=${c.to}` : `days=${v === "custom" ? def : v}`; }
function ppDays(id, def) { const v = ppGet(id, def), c = ppDates(id); return v === "custom" ? (c ? dsDiff(c.from, c.to) + 1 : def) : v; }
/* "last 30 days" or "1 Dec – 14 Dec", for notes */
function ppText(id, def) { const v = ppGet(id, def), c = ppDates(id); if (v !== "custom" || !c) return `last ${v === "custom" ? def : v} days`; const f = x => fmtD(x + "T00:00:00+05:30"); return c.from === c.to ? f(c.from) : `${f(c.from)} – ${f(c.to)}`; }
/* Client-side window for a picker (pages that work from DAILY): n days ending `back` days before the last day. 0 means all time. */
function ppWin(id, def) {
  const v = ppGet(id, def), c = ppDates(id), last = DAILY[DAYS - 1]?.ds || ymdIST(Date.now());
  if (v === "custom" && c) { const to = c.to > last ? last : c.to, back = Math.max(0, Math.min(DAYS - 1, dsDiff(to, last))), n = Math.max(1, Math.min(DAYS - back, dsDiff(c.from, to) + 1)); return { n, back, from: DAILY[DAYS - back - n]?.ds || c.from, to, custom: true }; }
  const n = v === "custom" ? def : v; if (!n) return { n: 0, back: 0, from: "0000-01-01", to: "9999-12-31", all: true };
  return { n, back: 0, from: DAILY[DAYS - n]?.ds || ymdIST(Date.now() - (n - 1) * 864e5), to: last, custom: false };
}
/* Figures for a date range from /api/data/period (P&L fees, ad spend, orders by hour, states, channel split), cached by
   query string. Returns null while loading; { error } if it failed. */
function pdata(qs) {
  S.PD = S.PD || {}; const x = S.PD[qs];
  if (x) return x.loading ? null : x;
  S.PD[qs] = { loading: true };
  api("GET", "/api/data/period?" + qs).then(r => { S.PD[qs] = r; render(); }).catch(e => { S.PD[qs] = { error: e.message }; render(); });
  return null;
}
const winQS = w => `from=${w.from}&to=${w.to}`;
function ppSel(id, presets, def, { label = "", maxDays = 730 } = {}) {
  const v = ppGet(id, def), c = S.pd?.[id] || {}, today = ymdIST(Date.now()), min = ymdIST(Date.now() - (maxDays - 1) * 864e5);
  const sel = `<select class="inp" data-pp="${id}" data-def="${def}" aria-label="${esc(label || "Period")}" style="width:auto">${presets.map(([d, l]) => `<option value="${d}"${v === d ? " selected" : ""}>${l}</option>`).join("")}<option value="custom"${v === "custom" ? " selected" : ""}>Custom dates</option></select>`;
  const dates = v === "custom" ? `<label class="f pp-d">From<input class="inp" type="date" data-pp-from="${id}" value="${esc(c.from || "")}" min="${min}" max="${today}"></label><label class="f pp-d">To<input class="inp" type="date" data-pp-to="${id}" value="${esc(c.to || "")}" min="${min}" max="${today}"></label>` : "";
  return `<div class="pp-row">${label ? `<label class="f">${esc(label)}${sel}</label>` : sel}${dates}</div>`;
}
function head(title, sub, right = "") { return `<div class="ph"><div class="grow"><h2>${title}</h2>${sub ? `<p>${sub}</p>` : ""}</div>${right}</div>`; }
function card(title, body, { sub = "", right = "", id = "" } = {}) { return `<section class="card"${id ? ` id="${id}"` : ""}><div class="hd"><h3>${title}</h3>${sub ? `<span class="sub">${sub}</span>` : ""}<div class="r">${right}</div></div>${body}</section>`; }
function strip(items) { items = items.filter(Boolean); return items.length ? `<div class="strip">${items.map(i => `<div class="it ${i.t || ""}"><div><b>${i.h}</b><span>${i.p}</span></div></div>`).join("")}</div>` : ""; }
// A note shown where a page needs a report that has not been uploaded yet
function need(what, report) { return `<div class="need"><span>${what}</span><a href="#account-data${report ? "-" + report : ""}">Add data</a></div>`; }
let TBL = {}, tblN = 0;
function table(cols, rows, { empty = "No rows for this filter.", name = "report", max } = {}) {
  const id = "t" + (++tblN); TBL[id] = { cols: cols.map(c => c.l || c), rows: rows.map(r => r.map(c => typeof c === "object" && c !== null ? c.csv ?? c.v : c)), name };
  const body = rows.length ? rows.map(r => `<tr>${r.map((c, i) => { const o = typeof c === "object" && c !== null ? c : { v: c, h: esc(c) }; const cls = cols[i] && cols[i].left ? ' class="l"' : ""; return `<td${cls} data-v="${esc(o.s ?? o.v)}">${o.h ?? esc(o.v)}</td>`; }).join("")}</tr>`).join("") : `<tr><td colspan="${cols.length}" class="empty">${empty}</td></tr>`;
  return `<div class="tw"${max ? ` style="max-height:${max}px"` : ""}><table data-tbl="${id}"><thead><tr>${cols.map(c => `<th${c.left ? ' class="l"' : ""}>${esc(c.l || c)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}
const copyBtn = () => `<button type="button" class="btn sm" data-act="copycsv"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/></svg>Copy CSV</button>`;
const prod = s => ({ v: s.name, s: s.name, csv: s.sku, h: `<div class="prod"><i style="background:linear-gradient(135deg,${s.img},color-mix(in srgb,${s.img} 55%,#000))"></i><div>${esc(s.name)}<small>${esc(s.sku)}</small></div></div>` });
const N = (v, f = num) => ({ v: v ?? "", h: v == null ? "–" : f(v) });
const pill = (t, cls) => ({ v: t, h: `<span class="pill ${cls}">${esc(t)}</span>` });
function toast(t) { const el = $("toast"); el.textContent = t; el.hidden = false; clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 3200); }
function modal(html) { $("modal").innerHTML = html; $("scrim").hidden = false; const f = $("modal").querySelector("input,select,textarea,button:not(.x)"); if (f) f.focus(); }
function closeModal() { $("scrim").hidden = true; $("modal").innerHTML = ""; }
const busy = (btn, on) => { if (!btn) return; if (on) { btn.dataset.label = btn.innerHTML; btn.disabled = true; btn.innerHTML = `<span class="spin"></span> ${btn.dataset.busy || "Working"}`; } else { btn.disabled = false; if (btn.dataset.label) btn.innerHTML = btn.dataset.label; } };
const canEdit = () => S.me && ["owner", "admin", "member"].includes(S.me.org?.role);
const isAdmin = () => S.me && ["owner", "admin"].includes(S.me.org?.role);
function emptyPage(title, sub) {
  return head(title, sub) + `<section class="card empty-state"><h3>No data yet for ${esc(S.D.org.name)}</h3><p style="margin:0;color:var(--ink2);max-width:62ch">Upload your Amazon reports or connect your Amazon seller account, and this page fills in. Most sellers start with the All Orders report and the Sponsored Products campaign report.</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn pri" href="#account-data">Upload reports</a><a class="btn" href="#connections">Connect Amazon</a>${isAdmin() && !hasData() ? `<button type="button" class="btn" data-act="loadsample">Try with sample data</button>` : ""}</div></section>`;
}

/* ---------- navigation ---------- */
const NAV = {
  copilot: { title: "Copilot", groups: [["", [["copilot", "Chat"]]]] },
  agents: { title: "AI agents", groups: [["", [["agents", "All agents"], ["agents-history", "Run history"]]]] },
  analytics: { title: "Analytics", groups: [["", [["analytics-home", "Overview"]]], ["Sales", [["analytics-shipped", "Shipped orders"], ["analytics-cancelled", "Cancellations"], ["analytics-returns", "Returns"], ["analytics-coupons", "Coupons"], ["analytics-promotions", "Deals and promotions"], ["analytics-analysis", "Sales analysis"], ["analytics-projection", "Sales projection"], ["analytics-repeat", "Repeat purchase"]]], ["Inventory", [["analytics-inventory", "Inventory dashboard"], ["analytics-invproj", "Inventory projection"], ["analytics-suppressed", "Suppressed listings"], ["analytics-pim", "Product master"]]], ["Business", [["analytics-standard", "Standard report"], ["analytics-weekly", "Weekly comparison"], ["analytics-timesheet", "Time sheet"], ["analytics-pnl", "Profit and loss"], ["analytics-roi", "Marketing ROI"]]], ["Own store", [["analytics-shopify", "Shopify store"]]]] },
  orders: { title: "Orders", groups: [["", [["orders", "All orders"]]], ["Shipping partners", [["orders-shipments", "Shipments"], ["orders-metrics", "Metrics"]]]] },
  ads: { title: "Ads", groups: [["", [["ads-overview", "Ads overview"], ["ads-campaigns", "Campaign manager"], ["ads-reports", "Reports"]]], ["Tools", [["ads-tracker", "Performance tracker"], ["ads-dayparting", "Dayparting"], ["ads-bids", "Bid analysis"], ["ads-keywords", "Keyword intelligence"]]], ["Competitors", [["ads-competitors", "Competitor analysis"], ["ads-negatives", "Negative targeting"], ["ads-kwanalysis", "Keyword analysis"]]], ["Meta and Google", [["ads-channels", "All ad channels"], ["ads-meta", "Meta Ads"], ["ads-google", "Google Ads"]]]] },
  connections: { title: "Connections", groups: [["", [["connections", "All platforms"], ["connections-events", "Webhook events"]]]] },
  account: { title: "Data and account", groups: [["", [["account-data", "Upload reports"], ["account-wallet", "Wallet and invoices"], ["account-memory", "Copilot memory"], ["account-settings", "Brand and team"], ["account-security", "Security"]]]] }
};
const VIEWS = {};
const OLD_PAGES = { "analytics-orders": "orders" };   // pages that moved
function route() { let h = (location.hash.slice(1) || "analytics-home").split("?")[0]; h = OLD_PAGES[h] || h; const base = VIEWS[h] ? h : h.replace(/-[a-z0-9_]+$/, ""), sec = base.split("-")[0]; return NAV[sec] && VIEWS[base] ? { h: base, sec, arg: h !== base ? h.slice(base.length + 1) : "" } : { h: "analytics-home", sec: "analytics", arg: "" }; }
function renderSide(r) {
  const n = NAV[r.sec], badge = { "ads-overview": hasData() ? openInsights().length : 0, "analytics-suppressed": SKUS.filter(s => s.suppressed).length };
  const lastOrders = S.D.imports.find(i => i.report === "orders"), lastAds = S.D.imports.find(i => i.report === "ads_campaigns");
  $("side").innerHTML = `<h1>${n.title}</h1>` + n.groups.map(([g, items]) => (g ? `<div class="grp">${g}</div>` : "") + items.map(([k, t]) => `<a href="#${k}"${k === r.h ? ' aria-current="page"' : ""}>${t}${badge[k] ? `<span class="n">${badge[k]}</span>` : ""}</a>`).join("")).join("")
    + `<div class="card"><b>${esc(S.D.org.name)}</b><br>${lastOrders ? "Orders updated " + fmtDT(lastOrders.created_at) : "No orders data yet"}<br>${lastAds ? "Ads updated " + fmtDT(lastAds.created_at) : "No ads data yet"}<br><a href="#account-data">Add data</a></div>`
    + (S.me && S.me.app ? `<div class="ver">Pulse Navigator<br>Version ${esc(S.me.app.version)}<br>Updated ${esc(new Date(S.me.app.released).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }))}</div>` : "");
  document.querySelectorAll(".rail a").forEach(a => a.dataset.sec === r.sec ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  const t = n.groups.flatMap(g => g[1]).find(x => x[0] === r.h);
  $("crumb").innerHTML = `${n.title}${t && t[1] !== n.title ? ` <span aria-hidden="true">›</span> <b>${t[1]}</b>` : ""}`;
}
function render() {
  if (!S.D) return;
  const r = route(); tblN = 0; TBL = {};
  renderSide(r);
  try { $("page").innerHTML = VIEWS[r.h](r.arg); }
  catch (e) { console.error(e); $("page").innerHTML = `<section class="card empty-state"><h3>This page could not be shown</h3><p>${esc(e.message)}</p></section>`; }
  $("walBal").textContent = inr(S.D.org.wallet);
  const o = S.D.imports.find(i => i.report === "orders");
  $("fresh").textContent = (o || S.D.channels?.shopify) && S.D.daily.length ? `Data to ${fmtD(S.D.daily.reduce((m, r) => r.d > m ? r.d : m, "2000-01-01"))}` : "No data yet";
  if (r.h === "copilot") { const m = $("msgs"); if (m) m.scrollTop = m.scrollHeight; }
}
addEventListener("hashchange", () => { render(); $("work").scrollTop = 0; });

async function reload(silent) {
  try { S.D = await api("GET", "/api/data"); shape(S.D); S.ordD = null; S.ordKey = null; S.shpD = null; S.shpKey = null; S.metD = null; S.metKey = null; S.roi = null; S.adp = null; S.PD = null; render(); }
  catch (e) { if (!silent) toast(e.message); }
}

/* ---------- sign in / sign up ---------- */
function showAuth(mode, extra = {}) {
  $("appRoot").hidden = true; $("boot").hidden = true; const a = $("auth"); a.hidden = false;
  const inviteNote = extra.invite ? `<p>You've been invited to a brand on Pulse Navigator. ${mode === "invite-new" ? "Create your account to join." : "Sign in to accept."}</p>` : "";
  const f = (id, label, type = "text", ac = "") => `<label class="f">${label}<input class="inp" id="${id}" type="${type}" autocomplete="${ac}" required></label>`;
  const safe = `<p class="note" style="margin:14px 0 0;font-size:12.5px">Only sign in at <b>www.dumbledo.com/pulse-navigator</b>: check the address bar first. Pulse Navigator never asks for your password or codes by phone, email or WhatsApp.</p>`;
  const body = mode === "code" ? `<h1>Enter your sign-in code</h1><p>Open your authenticator app and type the 6-digit code for Pulse Navigator. Lost your phone? Use one of your recovery codes.</p><label class="f">Code<input class="inp" id="auCode" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required></label><p class="err" id="auErr"></p><button class="btn pri" type="submit">Verify</button><p class="note" style="margin-top:10px"><a href="#" data-act="authback">Back to sign in</a></p>${safe}`
    : mode === "signup" ? `<h1>Create your Pulse Navigator account</h1><p>Free to start. You can add your team later.</p>${f("auName", "Your name", "text", "name")}${f("auBrand", "Brand name")}${f("auEmail", "Work email", "email", "email")}${f("auPw", "Password (12+ characters)", "password", "new-password")}<p class="err" id="auErr"></p><button class="btn pri" type="submit">Create account</button><p>Already have an account? <a href="#" data-auth="login">Sign in</a></p>`
    : mode === "invite-new" ? `<h1>Join your team</h1>${inviteNote}${f("auName", "Your name", "text", "name")}${f("auPw", "Choose a password (12+ characters)", "password", "new-password")}<p class="err" id="auErr"></p><button class="btn pri" type="submit">Join</button><p>Already have an account? <a href="#" data-auth="invite-login">Sign in</a></p>`
      : `<h1>Sign in to Pulse Navigator</h1>${inviteNote}${f("auEmail", "Email", "email", "email")}${f("auPw", "Password", "password", "current-password")}<p class="err" id="auErr"></p><button class="btn pri" type="submit">Sign in</button>${extra.invite ? "" : `<p>New to Pulse Navigator? <a href="#" data-auth="signup">Create an account</a></p>`}${safe}`;
  a.innerHTML = `<form class="authcard" id="authForm" data-mode="${mode}" novalidate><div class="logo" aria-hidden="true" style="width:40px;height:40px;border-radius:12px;background:var(--accent);display:grid;place-items:center"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2-6 4 12 2-6h6"/></svg></div>${body}</form>`;
  const first = a.querySelector("input"); if (first) first.focus();
}
async function submitAuth(form) {
  const v = id => ($(id) ? $(id).value.trim() : ""), mode = form.dataset.mode, err = $("auErr"), btn = form.querySelector("button[type=submit]");
  err.textContent = ""; busy(btn, true);
  try {
    const invite = S.invite;
    if (mode === "signup") await api("POST", "/api/auth/signup", { name: v("auName"), brand: v("auBrand"), email: v("auEmail"), password: $("auPw").value });
    else if (mode === "invite-new") await api("POST", "/api/invites/accept", { token: invite, name: v("auName"), password: $("auPw").value });
    else if (mode === "code") {
      const r = await api("POST", "/api/auth/2fa", { ticket: S.ticket, code: v("auCode") });
      S.ticket = null;
      if (r.recoveryLeft != null) setTimeout(() => toast(`Recovery code used. ${r.recoveryLeft} left; make new ones under Account › Security.`), 1500);
    } else {
      const r = await api("POST", "/api/auth/login", { email: v("auEmail"), password: $("auPw").value });
      if (r.twoStep) { S.ticket = r.ticket; showAuth("code", { invite: !!invite }); return; }
    }
    if (!invite) history.replaceState(null, "", location.pathname + "#analytics-home");
    await boot();
  } catch (e) {
    if (e.code === "needs_account") { showAuth("invite-new", { invite: true }); return; }
    if (e.code === "ticket") { S.ticket = null; showAuth("login", { invite: !!S.invite }); setTimeout(() => { const x = $("auErr"); if (x) x.textContent = e.message; }); return; }
    err.textContent = e.message; busy(btn, false);
  }
}

async function boot() {
  const inv = location.hash.match(/invite=([\w-]+)/);
  if (inv) { S.invite = inv[1]; }
  try { S.me = await api("GET", "/api/me"); }
  catch (e) { showAuth(S.invite ? "invite-new" : "login", { invite: !!S.invite }); return; }
  if (S.invite) { try { await api("POST", "/api/invites/accept", { token: S.invite }); } catch (e) { if (e.code === "needs_login") { await api("POST", "/api/auth/logout"); showAuth("login", { invite: true }); return; } toast(e.message); } S.invite = null; S.me = await api("GET", "/api/me"); history.replaceState(null, "", location.pathname + "#analytics-home"); }
  $("auth").hidden = true; $("boot").hidden = true; $("appRoot").hidden = false;
  $("orgSel").innerHTML = S.me.orgs.map(o => `<option value="${o.id}"${o.id === S.me.org?.id ? " selected" : ""}>${esc(o.name)}</option>`).join("") + `<option value="new">+ Add a brand</option>`;
  $("userBtn").textContent = (S.me.user.name || "?").split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase();
  if (!S.me.org) { $("page").innerHTML = head("Add your first brand", "") + `<section class="card"><button class="btn pri" data-act="neworg">Add a brand</button></section>`; return; }
  await reload();
  api("GET", "/api/copilot/chats").then(r => { S.chats = r.chats; }).catch(() => {});
}
