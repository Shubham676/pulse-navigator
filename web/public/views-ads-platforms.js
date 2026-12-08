/* Ads › Meta Ads, Google Ads and All ad channels. Data: /api/ads/platform and /api/ads/channels (synced from the platforms' APIs). */
const ADP = {
  meta: { name: "Meta Ads", conn: "meta_ads", conv: "Purchases", per: "Cost per purchase", who: "Meta", sub: "Facebook and Instagram ads: spend, reach and results per campaign, from the Meta Ads API." },
  google: { name: "Google Ads", conn: "google_ads", conv: "Conversions", per: "Cost per conversion", who: "Google", sub: "Search, Shopping, Performance Max and YouTube ads: spend, clicks and conversions per campaign, from the Google Ads API." }
};
const adpDays = () => S.adpDays || 30;
function adpLoad(key, url) {
  const d = adpDays(); S.adp = S.adp || {};
  S.adp[key] = { loading: true, days: d };
  api("GET", url + (url.includes("?") ? "&" : "?") + "days=" + d).then(r => { S.adp[key] = { ...r, days: d }; render(); }).catch(e => { S.adp[key] = { error: e.message, days: d }; render(); });
}
const adpGet = (key, url) => { const x = S.adp?.[key]; if (!x || x.days !== adpDays()) { adpLoad(key, url); return S.adp[key]; } return x; };
const adpPeriod = () => `<select class="inp" id="adpDays" aria-label="Period">${[[7, "Last 7 days"], [14, "Last 14 days"], [30, "Last 30 days"], [60, "Last 60 days"], [90, "Last 90 days"]].map(([v, l]) => `<option value="${v}"${adpDays() === v ? " selected" : ""}>${l}</option>`).join("")}</select>`;
const ratio = (a, b) => b ? a / b : null;
const xr = v => v == null ? "–" : v.toFixed(2) + "×";
const dfmt = d => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });
const whenFmt = v => v ? new Date(v).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;

function adpPlatformPage(p) {
  const C = ADP[p], R = adpGet(p, "/api/ads/platform?platform=" + p);
  const right = `<div style="display:flex;gap:8px;align-items:center">${adpPeriod()}${R?.connection?.status === "connected" && canEdit() ? `<button type="button" class="btn" data-act="adsync" data-p="${C.conn}">Sync now</button>` : ""}<a class="btn ghost" href="#connections-${C.conn}">Connection</a></div>`;
  const top = head(C.name, C.sub, right);
  if (!R || R.loading) return top + `<p class="note">Loading…</p>`;
  if (R.error) return top + card("Couldn't load", `<p class="note">${esc(R.error)}</p>`);
  const T = R.totals, P = R.prev, conn = R.connection;
  if (!conn && !T.spend && !R.campaigns.length) return top + card(`Connect ${C.name}`, `<p class="note" style="margin-top:0">${C.name} isn't connected yet. Once it is, spend, clicks and ${C.conv.toLowerCase()} per campaign appear here and update every few hours.</p><a class="btn pri" href="#connections-${C.conn}">Connect ${C.name}</a> <button type="button" class="btn ghost" data-act="helpopen" data-q="How do I connect ${C.name}?">How to connect</button>`);
  const days = R.days, vs = ` the ${days} days before`;
  const k = (l, a, b, f, inv, foot) => kpi(l, a, b || null, f, inv, b ? ` vs ${f(b)}${vs}` : foot || "");
  const status = conn ? `${conn.status === "connected" ? "" : `<div class="lcd" style="margin-bottom:12px"><b>Connection needs attention:</b> ${esc(conn.message || "")} <a href="#connections-${C.conn}">Open connection</a></div>`}` : "";
  const cpm = T.impressions ? T.spend / T.impressions * 1000 : null;
  const kpis1 = `<div class="kpis">${k("Spend", T.spend, P.spend, inr, true)}${kpi("Impressions", T.impressions, null, compact, false, cpm != null ? `${inr(cpm, 2)} per 1,000 views` : "")}${k("Clicks", T.clicks, P.clicks, num)}
    ${kpi("Click-through rate", ratio(T.clicks, T.impressions), null, v => v == null ? "–" : pct(v, 2), false, P.impressions ? `${pct(ratio(P.clicks, P.impressions) || 0, 2)}${vs}` : "clicks ÷ impressions")}
    ${kpi("Cost per click", ratio(T.spend, T.clicks), null, v => v == null ? "–" : inr(v, 2), false, P.clicks ? `${inr(ratio(P.spend, P.clicks) || 0, 2)}${vs}` : "")}
</div>`;
  const kpis2 = `<div class="kpis">${k(C.conv, T.purchases, P.purchases, v => num(Math.round(v)), false, `as ${C.who} reports them`)}
    ${kpi(C.per, ratio(T.spend, T.purchases), null, v => v == null ? "–" : inr(v), false, "")}
    ${k(`${C.who}-reported sales`, T.value, P.value, inr, false, "")}
    ${kpi(`ROAS (${C.who})`, ratio(T.value, T.spend), null, xr, false, P.spend ? `${xr(ratio(P.value, P.spend))}${vs}` : "")}
    ${kpi("ROAS (your store)", ratio(R.shop.revenue, T.spend), null, xr, false, `${num(R.shop.orders)} Shopify order${R.shop.orders === 1 ? "" : "s"}, ${inr(R.shop.revenue)}`)}</div>`;
  const lbl = R.daily.map(d => dfmt(d.d));
  const chart = card("By day", lineChart([{ name: "Spend", values: R.daily.map(d => Math.round(d.spend)) }, { name: `${C.who}-reported sales`, values: R.daily.map(d => Math.round(d.value)), area: false }], lbl, { fmt: compact, label: `${C.name} spend and sales by day` }));
  const total = T.spend || 1;
  const rows = R.campaigns.map(c => [
    { v: c.name || c.id, h: `<b>${esc(c.name || c.id)}</b><br><small class="note">${esc(c.id)}</small>`, csv: c.name || c.id },
    N(c.spend, inr), N(c.spend / total, v => pct(v, 0)), N(c.impressions, compact), N(c.clicks, num), N(ratio(c.clicks, c.impressions), v => pct(v, 2)), N(ratio(c.spend, c.clicks), v => inr(v, 2)),
    N(c.purchases, v => num(Math.round(v))), N(ratio(c.spend, c.purchases), inr), N(c.value, inr), N(ratio(c.value, c.spend), xr),
    N(c.orders, num), N(c.revenue, inr), N(ratio(c.revenue, c.spend), xr), { v: c.last_day || "", h: c.last_day ? dfmt(c.last_day) : "–" }
  ]);
  const camp = card("Campaigns", table([{ l: "Campaign", left: true }, "Spend", "Share", "Impressions", "Clicks", "CTR", "CPC", C.conv, C.per, `${C.who} sales`, `ROAS (${C.who})`, "Shopify orders", "Shopify sales", "ROAS (store)", "Last spend"], rows,
    { name: p + "-campaigns", empty: "No campaign spend in this period." }), { right: copyBtn(), sub: `${R.campaigns.length} campaign${R.campaigns.length === 1 ? "" : "s"} with spend. Shopify columns count orders whose utm_campaign is the campaign ID.` });
  const sync = conn ? `<p class="note">Last sync ${esc(whenFmt(conn.lastSyncAt) || "not yet")}${conn.syncMessage ? `: ${esc(conn.syncMessage)}` : ""}. ${R.dataRange?.first_day ? `Data from ${dfmt(R.dataRange.first_day)}.` : ""}</p>` : "";
  const why = card(`Why ${C.who} and your store don't match`, `<p class="note" style="margin-top:0">${C.who} counts a sale when someone saw or clicked an ad and bought within its attribution window (up to 7 days after a click${p === "meta" ? " or 1 day after a view" : ""}), including on other devices. Your store only credits an order when it carries the ad's UTM tags. ${p === "meta" ? "Set every ad's URL parameters to <code>utm_source=facebook&amp;utm_medium=paid&amp;utm_campaign={{campaign.id}}&amp;utm_content={{ad.id}}</code>." : "Add the final URL suffix <code>utm_source=google&amp;utm_medium=cpc&amp;utm_campaign={campaignid}</code> and turn on auto-tagging."} For overall profitability see <a href="#analytics-roi">Marketing ROI</a>.</p>`);
  return top + status + kpis1 + kpis2 + chart + camp + `<div class="grid g2">${why}${card("Data", sync || `<p class="note">Not connected.</p>`)}</div>`;
}
VIEWS["ads-meta"] = () => adpPlatformPage("meta");
VIEWS["ads-google"] = () => adpPlatformPage("google");

VIEWS["ads-channels"] = () => {
  const R = adpGet("channels", "/api/ads/channels");
  const top = head("All ad channels", "Amazon, Meta and Google ads side by side: where the money goes and what each channel brings back.", `<div>${adpPeriod()}</div>`);
  if (!R || R.loading) return top + `<p class="note">Loading…</p>`;
  if (R.error) return top + card("Couldn't load", `<p class="note">${esc(R.error)}</p>`);
  const ch = R.channels, spend = sum(ch.map(c => c.spend)), prevSpend = sum(ch.map(c => c.prevSpend)), value = sum(ch.map(c => c.value));
  const storeRev = sum(ch.filter(c => c.store).map(c => c.store.revenue)) + (ch.find(c => c.key === "amazon")?.value || 0);
  const kp = `<div class="kpis">${kpi("Total ad spend", spend, prevSpend || null, inr, true, prevSpend ? ` vs ${inr(prevSpend)} the ${R.days} days before` : "all channels")}
    ${ch.map(c => kpi(c.name, c.spend, null, inr, false, spend ? `${pct(c.spend / spend, 0)} of spend` : (c.connected ? "no spend" : "not connected"))).join("")}
    ${kpi("ROAS", ratio(storeRev, spend), null, xr, false, `sales you can see; ${xr(ratio(value, spend))} as the platforms report it`)}</div>`;
  const lbl = R.daily.map(d => dfmt(d.d));
  const chart = card("Spend by day", lineChart([{ name: "Amazon", values: R.daily.map(d => Math.round(d.amazon)) }, { name: "Meta", values: R.daily.map(d => Math.round(d.meta)), area: false }, { name: "Google", values: R.daily.map(d => Math.round(d.google)), area: false }], lbl, { fmt: compact, label: "Ad spend by channel and day" }));
  const share = spend ? card("Share of spend", donut(ch.filter(c => c.spend > 0).map(c => ({ l: c.name, v: c.spend, f: inr })), { center: inr(spend), sub: `${R.days} days`, label: "Share of ad spend" })) : "";
  const rows = ch.map(c => [
    { v: c.name, h: `<a href="#${c.page}"><b>${esc(c.name)}</b></a><br><small class="note">${c.connected ? esc(c.source) : "Not connected"}</small>` },
    N(c.spend, inr), { v: c.prevSpend ? (c.spend - c.prevSpend) / c.prevSpend : "", h: c.prevSpend ? delta(c.spend, c.prevSpend, true) : "–" },
    N(c.impressions, compact), N(c.clicks, num), N(ratio(c.clicks, c.impressions), v => pct(v, 2)), N(ratio(c.spend, c.clicks), v => inr(v, 2)),
    N(c.purchases, v => num(Math.round(v))), N(c.value, inr), N(ratio(c.value, c.spend), xr),
    c.store ? N(c.store.revenue, inr) : { v: c.value, h: `<span class="note">same</span>` }, N(ratio(c.store ? c.store.revenue : c.value, c.spend), xr),
    { v: c.connected ? 1 : 0, h: c.connected ? `<span class="pill ok">Connected</span>` : `<a class="btn sm" href="#connections-${c.key === "amazon" ? "amazon" : c.key + "_ads"}">Connect</a>` }
  ]);
  const tbl = card("By channel", table([{ l: "Channel", left: true }, "Spend", "Change", "Impressions", "Clicks", "CTR", "CPC", "Orders / purchases", "Platform sales", "ROAS (platform)", "Sales you can see", "ROAS (seen)", "Status"], rows, { name: "ad-channels" }),
    { right: copyBtn(), sub: "Platform sales are what each ad platform claims. \"Sales you can see\" is Amazon ads sales from Amazon's reports, and Shopify orders carrying Meta or Google UTM tags." });
  return top + kp + `<div class="grid g2">${chart}${share || card("Share of spend", `<p class="note">No ad spend in this period.</p>`)}</div>` + tbl
    + `<p class="note">Amazon ads detail is in <a href="#ads-overview">Ads overview</a> and <a href="#ads-campaigns">Campaign manager</a>; Meta and Google in <a href="#ads-meta">Meta Ads</a> and <a href="#ads-google">Google Ads</a>; profit after product cost in <a href="#analytics-roi">Marketing ROI</a>.</p>`;
};
