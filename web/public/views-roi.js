/* Analytics › Marketing ROI: ad spend by channel against the sales each channel brought in. Data: /api/roi. */
function roiLoad() {
  const days = S.roiDays || 30;
  S.roi = { loading: true, days };
  api("GET", "/api/roi?days=" + days).then(r => { S.roi = r; render(); }).catch(e => { S.roi = { error: e.message, days }; render(); });
}
VIEWS["analytics-roi"] = () => {
  if (!S.roi || S.roi.days !== (S.roiDays || 30)) roiLoad();
  const R = S.roi, days = S.roiDays || 30;
  const periodSel = `<label class="f" style="flex-direction:row;align-items:center;gap:8px">Period <select class="inp" id="roiDays">${[[7, "Last 7 days"], [30, "Last 30 days"], [90, "Last 90 days"], [180, "Last 6 months"], [365, "Last year"]].map(([v, l]) => `<option value="${v}"${days === v ? " selected" : ""}>${l}</option>`).join("")}</select></label>`;
  const top = head("Marketing ROI", "What you spend on ads and marketing against the sales it brings in, by channel and campaign.", periodSel);
  if (!R || R.loading) return top + `<p class="note">Loading…</p>`;
  if (R.error) return top + card("Couldn't load", `<p class="note">${esc(R.error)}</p>`);
  const T = R.totals;

  // Product cost share of sales, from the last 30 days (same data as Profit and loss), to turn sales into gross profit
  const units30 = new Map(SKUS.map(s => [s.sku, skuRange(s.sku, 30).units])), rev30 = range(30).rev;
  const cogs30 = sum(SKUS.map(s => (units30.get(s.sku) || 0) * (s.cogs || 0)));
  const costed = rev30 ? sum(SKUS.filter(s => s.cogs != null).map(s => skuRange(s.sku, 30).rev)) / rev30 : 0;
  const margin = rev30 && cogs30 > 0 ? Math.max(0.01, 1 - cogs30 / rev30) : null;     // gross margin after product cost
  const roas = (rev, sp) => sp ? rev / sp : null, roi = (rev, sp) => sp && margin != null ? (rev * margin - sp) / sp : null;
  const x = v => v == null ? "–" : v.toFixed(2) + "×";
  const roiFmt = v => v == null ? "–" : `<span style="color:var(${v >= 0 ? "--ok" : "--bad"})">${v >= 0 ? "+" : ""}${(v * 100).toFixed(0)}%</span>`;
  const breakEven = margin ? 1 / margin : null;
  const cac = T.newCustomers ? T.spend / T.newCustomers : null;

  const kpis = `<div class="kpis">
    ${kpi("Marketing spend", T.spend, T.prevSpend || null, inr, true, T.prevSpend ? ` vs ${inr(T.prevSpend)} the ${days} days before` : T.otherMarketing ? `incl. ${inr(T.otherMarketing)} other marketing` : "ads and marketing")}
    ${kpi("Sales", T.revenue, T.prevRevenue || null, inr, false, T.prevRevenue ? ` vs ${inr(T.prevRevenue)} the ${days} days before` : "Shopify and Amazon")}
    ${kpi("Sales per ₹1 spent (MER)", T.spend ? T.revenue / T.spend : null, null, x, false, T.spend ? "all sales ÷ all marketing" : "no spend recorded")}
    <div class="kpi"><span>ROI after product cost</span><b>${roiFmt(roi(T.revenue, T.spend))}</b><small>${margin == null ? "add product costs" : `gross margin ${pct(margin, 0)}`}</small></div>
    ${kpi("Cost per new customer", cac, null, inr, false, `${num(T.newCustomers)} new Shopify customers`)}
    ${kpi("Break-even ROAS", breakEven, null, x, false, breakEven ? "below this, ads lose money" : "needs product costs")}
  </div>`;

  const notes = [];
  if (margin == null) notes.push(`Add product costs in <a href="#analytics-pnl">Profit and loss › Product costs</a> to see ROI after product cost and your break-even ROAS. Until then only ROAS is shown.`);
  else if (costed < 0.8) notes.push(`Only ${pct(costed, 0)} of sales have a product cost, so ROI is an estimate. Add the rest in <a href="#analytics-pnl">Profit and loss › Product costs</a>.`);
  if (R.attribution.pending) notes.push(`${num(R.attribution.pending)} Shopify order${R.attribution.pending > 1 ? "s" : ""} in this period haven't been given a traffic source yet. Pulse Navigator re-reads them on the next Shopify sync.`);
  if (!R.google.connected && R.channels.find(c => c.key === "google_ads")?.spend) notes.push(`Google ad spend comes from Your expenses. <a href="#connections-google_ads">Connect Google Ads</a> to pull it per campaign.`);
  if (!R.meta.connected) notes.push(`Meta ad spend ${R.channels.find(c => c.key === "meta_ads")?.spend ? "comes from Your expenses" : "isn't recorded yet"}. <a href="#connections-meta_ads">Connect Meta Ads</a> to pull it per campaign every few hours.`);

  const days_ = R.daily, lbl = days_.map(d => new Date(d.d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" }));
  const chart = card("Sales and marketing spend by day", lineChart([{ name: "Sales", values: days_.map(d => Math.round(d.revenue)) }, { name: "Marketing spend", values: days_.map(d => Math.round(Math.max(0, d.spend))), area: false }], lbl, { fmt: compact, label: "Daily sales and spend" }));

  const ga = R.ga4.hasData, says = { meta_ads: "Meta says", google_ads: "Google says" };
  const ch = R.channels.map(c => `<tr><td class="l"><b>${esc(c.name)}</b>${c.spendSource ? `<br><small class="note">Spend: ${esc(c.spendSource)}</small>` : ""}</td>
      <td>${c.spend ? inr(c.spend) : "–"}</td>${ga ? `<td>${c.sessions == null ? "–" : num(c.sessions)}</td>` : ""}<td>${num(c.orders)}</td>${ga ? `<td>${c.sessions ? pct(c.orders / c.sessions, 1) : "–"}</td>` : ""}<td>${inr(c.revenue)}</td><td>${pct(T.revenue ? c.revenue / T.revenue : 0, 0)}</td>
      <td>${c.spend ? x(roas(c.revenue, c.spend)) : "–"}${c.platformValue != null && c.spend ? `<br><small class="note">${says[c.key] || "Platform says"} ${x(c.platformValue / c.spend)}</small>` : ""}</td>
      <td>${c.spend ? roiFmt(roi(c.revenue, c.spend)) : "–"}</td><td>${num(c.newCustomers)}</td><td>${c.spend && c.newCustomers ? inr(c.spend / c.newCustomers) : "–"}</td></tr>`).join("");
  const chTable = card("By channel", `<div class="tw"><table><thead><tr><th class="l">Channel</th><th>Spend</th>${ga ? "<th>Sessions</th>" : ""}<th>Orders</th>${ga ? "<th>Conversion rate</th>" : ""}<th>Sales</th><th>Share of sales</th><th>ROAS</th><th>ROI</th><th>New customers</th><th>Cost per new customer</th></tr></thead><tbody>${ch}</tbody></table></div>`,
    { sub: "Shopify orders are credited to the channel in their UTM tags (saved by your checkout) or the site that sent the visitor. Amazon ads sales come from your Amazon ads reports; other Amazon sales are shown as Amazon (organic)." });

  const campTable = (list, who, conv, tag) => `<div class="tw"><table><thead><tr><th class="l">Campaign</th><th>Spend</th><th>Clicks</th><th>${who}: ${conv}</th><th>${who}: ROAS</th><th>Shopify orders</th><th>Shopify sales</th><th>ROAS (store)</th><th>ROI</th></tr></thead><tbody>${list.map(c =>
    `<tr><td class="l"><b>${esc(c.name || c.id)}</b><br><small class="note">${esc(c.id)}</small></td><td>${inr(c.spend)}</td><td>${num(c.clicks)}</td><td>${num(Math.round(c.purchases))}</td><td>${x(roas(c.value, c.spend))}</td>
     <td>${num(c.orders)}</td><td>${inr(c.revenue)}</td><td>${x(roas(c.revenue, c.spend))}</td><td>${roiFmt(roi(c.revenue, c.spend))}</td></tr>`).join("")}</tbody></table></div>`;
  let camps = "";
  if (R.metaCampaigns.length) camps += card("Meta campaigns", campTable(R.metaCampaigns, "Meta", "purchases"),
    { sub: "\"Meta\" columns are what Meta's pixel reports; \"Shopify\" columns are orders whose utm_campaign is the campaign ID, so they only match if your ads use utm_campaign={{campaign.id}}." });
  if (R.googleCampaigns.length) camps += card("Google Ads campaigns", campTable(R.googleCampaigns, "Google", "conversions"),
    { sub: "\"Google\" columns are Google Ads conversions; \"Shopify\" columns are orders whose utm_campaign is the campaign ID, so use utm_campaign={campaignid} in the final URL suffix." });
  if (!camps && R.utmCampaigns.length) camps = card("Campaigns in your UTM tags", `<div class="tw"><table><thead><tr><th class="l">Campaign</th><th class="l">Source</th><th class="l">Channel</th><th>Orders</th><th>Sales</th></tr></thead><tbody>${R.utmCampaigns.map(c =>
    `<tr><td class="l">${esc(c.campaign)}</td><td class="l">${esc(c.source || "–")}</td><td class="l">${esc((R.channels.find(k => k.key === c.channel) || {}).name || c.channel)}</td><td>${num(c.orders)}</td><td>${inr(c.revenue)}</td></tr>`).join("")}</tbody></table></div>`,
    { sub: "Connect Meta Ads to add spend and ROI per campaign. Meta campaign IDs in utm_campaign are matched automatically." });

  const A = R.attribution, cover = A.shopOrders ? (A.tagged) / A.shopOrders : 0;
  const attr = card("Where Shopify orders come from", `<div class="kpis">${kpi("Orders with a known source", cover, null, v => pct(v, 0), false, `${num(A.tagged)} of ${num(A.shopOrders)}`)}${kpi("Direct or unknown", A.direct, null, num, false, "no UTM tag or referrer")}</div>
    <p class="note">The more orders carry UTM tags, the more exact ROI by channel gets. "Direct or unknown" includes people who typed your address, but also ads without UTM tags.</p>`);

  const st = (on, ok = "Connected") => on === "connected" || on === true ? `<span class="pill ok">${ok}</span>` : on === "saved" ? `<span class="pill info">Saved</span>` : on === "error" ? `<span class="pill bad">Needs attention</span>` : `<span class="pill">Not connected</span>`;
  const step = (title, status, body) => `<div style="border-top:1px solid var(--line);padding:12px 0"><div style="display:flex;justify-content:space-between;gap:12px;align-items:center"><b>${title}</b>${status}</div><div class="note" style="margin-top:6px">${body}</div></div>`;
  const setup = card("Connect more data", [
    step("Shopify orders with UTM tags", st(R.setup.shopify), R.setup.shopify === "connected" ? `Pulse Navigator reads each order's UTM tags (your Razorpay checkout saves them) and the referring site.` : `<a href="#connections-shopify">Connect Shopify</a> so each order's UTM tags and referring site are read.`),
    step("Meta Ads (Facebook, Instagram)", st(R.setup.metaAds), `Pulls spend and Meta-reported purchases per campaign. <a href="#connections-meta_ads">Connect</a> with your ad account ID and a System User token with <b>ads_read</b>. In every ad, set URL parameters to <code>utm_source=facebook&amp;utm_medium=paid&amp;utm_campaign={{campaign.id}}&amp;utm_content={{ad.id}}</code> so Shopify orders match campaigns.`),
    step("Google Ads", st(R.setup.googleAds), `<a href="#connections-google_ads">Connect</a> with your customer ID, a developer token (Google Ads › Tools › API Center) and an OAuth client, then <b>Sign in with Google</b>. In Google Ads turn on <b>auto-tagging</b> and add the final URL suffix <code>utm_source=google&amp;utm_medium=cpc&amp;utm_campaign={campaignid}</code> so Shopify orders match campaigns. Until the developer token is approved, add Google ad spend under Profit and loss › Your expenses › Google ads.`),
    step("Google Analytics 4 and Google tag", st(R.setup.ga4), `Install the <b>Google &amp; YouTube</b> app on Shopify; it adds the Google tag and GA4 purchase tracking. Then <a href="#connections-ga4">connect GA4</a> with the property ID and a service account key for sessions and conversion rate by channel.`),
    step("Meta pixel and Conversions API", `<span class="pill">On Shopify</span>`, `Install the <b>Facebook &amp; Instagram</b> app on Shopify and set data sharing to <b>Maximum</b>, so purchases also reach Meta from the server. Check your checkout app (Razorpay Magic Checkout) sends Purchase events to the same pixel, or Meta under-counts.`),
    step("Amazon Ads", st(R.setup.amazonAds), `Connect Amazon Ads under <a href="#connections-amazon">Connections › Amazon</a> or upload ads reports, for Amazon ads spend and sales.`),
    step("Other marketing spend", `<span class="pill">Manual</span>`, `Influencers, Google ads before the API is approved and anything else: add it under <a href="#analytics-pnl">Profit and loss › Your expenses</a> with category Meta ads, Google ads, Other ads or Marketing (other).`)
  ].join(""), { sub: "Each step makes ROI more complete." });

  return top + (notes.length ? `<div class="lcd" style="margin-bottom:14px">${notes.join("<br>")}</div>` : "") + kpis + chart + chTable + camps + `<div class="grid g2">${attr}${card("How these are worked out", `<p class="note" style="margin-top:0"><b>ROAS</b>: sales ÷ ad spend. <b>MER</b>: all sales ÷ all marketing spend, the most honest overall number because it doesn't depend on tracking. <b>ROI after product cost</b>: (sales × gross margin − spend) ÷ spend; gross margin comes from your product costs over the last 30 days. <b>Break-even ROAS</b>: 1 ÷ gross margin. Shipping, payment fees and returns are not taken off here; Profit and loss has those.</p>`)}</div>` + setup;
};
