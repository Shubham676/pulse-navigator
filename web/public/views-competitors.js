/* Ads › Competitors: Competitor analysis, Negative targeting and Keyword analysis.
   Data: /api/competitors, /api/competitors/negatives, /api/competitors/keywords (Amazon Ads and Google Ads search terms,
   plus Amazon market data from SP-API). */
const cmpDays = () => S.cmpDays || 30;
function cmpGet(key, url) {
  S.cmp = S.cmp || {};
  const d = cmpDays(), full = url + (url.includes("?") ? "&" : "?") + "days=" + d, x = S.cmp[key];
  if (x && x.url === full) return x;
  S.cmp[key] = { loading: true, url: full };
  api("GET", full).then(r => { S.cmp[key] = { ...r, url: full }; render(); }).catch(e => { S.cmp[key] = { error: e.message, url: full }; render(); });
  return S.cmp[key];
}
const cmpReset = () => { S.cmp = null; };
const cmpPeriod = () => `<select class="inp" id="cmpDays" aria-label="Period" style="width:auto">${[[7, "Last 7 days"], [14, "Last 14 days"], [30, "Last 30 days"], [60, "Last 60 days"], [90, "Last 90 days"]].map(([v, l]) => `<option value="${v}"${cmpDays() === v ? " selected" : ""}>${l}</option>`).join("")}</select>`;
const cmpAcos = v => v == null ? "–" : pct(v);
const cmpX = v => v == null ? "–" : v.toFixed(2) + "×";
const azLink = a => `<a href="https://www.amazon.in/dp/${esc(a)}" target="_blank" rel="noopener">${esc(a)}</a>`;
const PLAT_NAME = { amazon: "Amazon", google: "Google" };
function cmpSources(R, need = ["amazonTerms"]) {
  const s = R.sources || {}, out = [];
  if (need.includes("amazonTerms") && !s.amazonTerms) out.push(`<li>Amazon search terms: connect the <a href="#connections">Amazon Ads API</a> or <a href="#account-data-ads_search_terms">upload the Sponsored Products search term report</a>.</li>`);
  if (need.includes("googleTerms") && !s.googleTerms) out.push(`<li>Google search terms: ${s.googleAds ? "they arrive with the next Google Ads sync (Search campaigns only; Performance Max doesn't share search terms)." : `<a href="#connections-google_ads">connect Google Ads</a>.`}</li>`);
  if (need.includes("spApi") && !s.spApi) out.push(`<li>Amazon market data (who ranks on your keywords, competitor ASIN details, competing offers): <a href="#connections">connect Amazon Seller Central (SP-API)</a>.</li>`);
  return out.length ? `<div class="lcd" style="margin-bottom:14px"><b>More data makes this sharper</b><ul style="margin:6px 0 0;padding-left:18px">${out.join("")}</ul></div>` : "";
}
const cmpTop = (title, sub, extra = "") => head(title, sub, `<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${extra}${cmpPeriod()}</div>`);

/* ---------- Competitor analysis ---------- */
VIEWS["ads-competitors"] = () => {
  const R = cmpGet("main", "/api/competitors");
  const refresh = canEdit() ? `<button type="button" class="btn" data-act="cmprefresh" data-busy="Starting">Refresh Amazon data</button>` : "";
  const top = cmpTop("Competitor analysis", "Which competitor products and brands your ads run into, what that costs, and who ranks next to you on Amazon.", refresh);
  if (!R || R.loading) return top + `<p class="note">Loading…</p>`;
  if (R.error) return top + card("Couldn't load", `<p class="note">${esc(R.error)}</p>`);
  const A = R.asins, onPages = A.reduce((t, a) => ({ spend: t.spend + a.spend, sales: t.sales + a.sales, orders: t.orders + a.orders }), { spend: 0, sales: 0, orders: 0 });
  const brandSpend = R.brands.reduce((n, b) => n + b.spend, 0);
  const kpis = `<div class="kpis">${kpi("Competitor products", A.length, null, num, false, "ASINs your ads showed on")}
    ${kpi("Spend on their pages", onPages.spend, null, inr, false, `${num(onPages.orders)} orders, ${inr(onPages.sales)} sales`)}
    ${kpi("ACoS on their pages", onPages.sales ? onPages.spend / onPages.sales : null, null, cmpAcos, false, `your target ${pct(R.targetAcos, 0)}`)}
    ${kpi("Competitor brand searches", brandSpend, null, inr, false, R.brands.length ? `${R.brands.length} brand${R.brands.length > 1 ? "s" : ""} you watch` : "add brands below")}
    ${kpi("To negate", A.filter(a => a.verdict === "negate").length, null, num, false, "clicks, no orders")}</div>`;
  const SEG = { branded: ["Your brand searches", "var(--c1)"], generic: ["Generic searches", "var(--c2)"], competitor: ["Competitor brand searches", "var(--c4)"], asin: ["Competitor product pages", "var(--c3)"] };
  const split = R.split.filter(x => x.spend > 0);
  const splitCard = split.length ? card("Where your ad money goes", `<div class="grid g2" style="align-items:center">${donut(split.map(x => ({ l: SEG[x.key][0], v: x.spend, c: SEG[x.key][1], f: inr })), { center: inr(split.reduce((n, x) => n + x.spend, 0)), sub: "spend", label: "Spend by search type" })}
      ${table([{ l: "Search type", left: true }, "Spend", "Sales", "ACoS"], R.split.map(x => [SEG[x.key][0], N(x.spend, inr), N(x.sales, inr), N(x.sales ? x.spend / x.sales : null, cmpAcos)]), { name: "spend-by-search-type" })}</div>
      <p class="note">Your brand is matched on “${esc(R.ownBrand.join(", ") || "–")}”. Change it under <b>Brands you watch</b>.</p>`, { sub: `Amazon and Google, last ${R.days} days` }) : "";
  const verdict = a => ({ negate: pill("Negate", "bad"), "target it": pill("Target it", "ok"), winning: pill("Winning", "ok"), costly: pill("Costly", "warn"), negated: pill("Negated", "mut"), watch: pill("Watching", "mut") })[a.verdict];
  const asinRows = A.map((a, i) => [{ v: a.asin, h: `<div>${azLink(a.asin)}${a.title ? `<small style="display:block;max-width:320px;white-space:normal">${esc(a.title.slice(0, 90))}</small>` : ""}</div>` }, a.brand || "–",
    N(a.rank, v => "#" + num(v)), a.targeted ? "Targeted" : "Auto", N(a.clicks), N(a.orders), N(a.spend, inr), N(a.sales, inr), N(a.acos, cmpAcos), verdict(a),
    { v: "", h: canEdit() && a.verdict === "negate" && a.campaignIds.length ? `<button type="button" class="btn sm" data-act="cmpnegasin" data-i="${i}">Negate</button>` : a.verdict === "target it" ? `<span class="note" style="margin:0">Add an ASIN target</span>` : "" }]);
  const asinCard = card("Competitor products your ads showed on", A.length ? table([{ l: "ASIN", left: true }, { l: "Brand", left: true }, "Rank", "How", "Clicks", "Orders", "Spend", "Sales", "ACoS", "Verdict", ""], asinRows, { name: "competitor-asins", max: 520 })
      + `<p class="note">“Auto” means Amazon placed you there (substitutes, complements, close or loose match). Converting ASINs under your target ACoS are worth targeting directly; ones with clicks and no orders are worth blocking as negative product targets.</p>`
      : `<p class="note" style="margin-top:0">No competitor ASINs in your search terms yet. They appear when auto or product-targeting campaigns show your ads on other products' pages.</p>`, { sub: R.lastRefresh ? "brand and rank from Amazon" : "" });
  const brandCard = R.asinBrands.length ? card("Brands behind those products", hbars(R.asinBrands.slice(0, 10).map(b => ({ l: `${b.brand} (${b.asins})`, v: b.spend })), inr), { sub: "your spend on their pages" }) : "";
  const watch = R.watch.filter(w => w.kind !== "own"), own = R.watch.filter(w => w.kind === "own");
  const chip = w => `<span class="chip">${w.kind === "asin" ? "ASIN " : ""}${esc(w.value)}${canEdit() ? ` <button type="button" class="btn sm ghost" style="min-height:0;padding:0 4px" data-act="cmpunwatch" data-id="${w.id}" aria-label="Remove ${esc(w.value)}">✕</button>` : ""}</span>`;
  const watchCard = card("Brands you watch", `<p class="note" style="margin-top:0">Add competitor brand names to see what shoppers searching for them cost you, and your own brand words so branded searches are split out and never suggested as negatives.</p>
      <div style="margin:10px 0"><b style="font-size:13px">Your brand:</b> <div class="chips" style="display:inline-flex">${own.length ? own.map(chip).join("") : `<span class="chip">${esc(R.ownBrand.join(", ") || "–")} (from your brand name)</span>`}</div></div>
      <div style="margin:10px 0"><b style="font-size:13px">Competitors:</b> <div class="chips" style="display:inline-flex">${watch.length ? watch.map(chip).join("") : `<span class="note" style="margin:0">None yet</span>`}</div></div>
      ${canEdit() ? `<form id="cmpWatchForm" class="form" style="grid-template-columns:auto 1fr auto;margin-bottom:12px"><label class="f">Type<select class="inp" id="cmpWKind"><option value="brand">Competitor brand</option><option value="asin">Competitor ASIN</option><option value="own">Your brand word</option></select></label><label class="f">Name or ASIN<input class="inp" id="cmpWValue" maxlength="80" placeholder="e.g. Pampers"></label><button class="btn pri" type="submit">Add</button></form>` : ""}
      ${R.brands.length ? table([{ l: "Competitor brand", left: true }, "Search terms", "Where", "Clicks", "Orders", "Conversion", "Spend", "ACoS"], R.brands.map(b => [b.brand, N(b.termCount), b.platforms.map(p => PLAT_NAME[p]).join(", "), N(b.clicks), N(b.orders), N(b.cvr, v => pct(v)), N(b.spend, inr), N(b.acos, cmpAcos)]), { name: "competitor-brand-searches" }) : ""}`);
  const S1 = R.shelf;
  const shelfCard = card("Page one on Amazon for your keywords", S1.keywords.length
    ? `<div class="grid g2"><div>${table([{ l: "Brand", left: true }, "Share of page one", "Top 5 slots", "Keywords"], S1.brands.map(b => [b.you ? { v: b.brand, h: `<b>${esc(b.brand)}</b> ${pill("You", "info").h}` } : b.brand, N(b.share, v => pct(v)), N(b.top5), N(b.keywords)]), { name: "share-of-page-one", max: 420 })}</div>
       <div>${table([{ l: "Keyword", left: true }, "Your position", { l: "Top results", left: true }], S1.keywords.map(k => [k.keyword, k.position ? N(k.position, v => "#" + v) : pill("Not on page one", "bad"), k.top.map(t => esc(t.brand || t.asin)).join(", ")]), { name: "keyword-positions", max: 420 })}</div></div>
       <p class="note">From Amazon's catalogue search for your top generic search terms (up to 20 results each). It's close to, but not exactly, what a shopper sees, since sponsored slots and personalisation aren't included.${R.lastRefresh ? ` Updated ${whenFmt(R.lastRefresh.at)}.` : ""}</p>`
    : `<p class="note" style="margin-top:0">${R.sources.spApi ? "Click <b>Refresh Amazon data</b> to look up who ranks on page one for your top search terms." : "Connect Amazon Seller Central (SP-API) to see who ranks on page one for your top search terms."}</p>`);
  const offerCard = R.offers.length ? card("Who competes on your listings", table([{ l: "Your product", left: true }, "Sellers", "Buy box", "Your price", "Buy box price", "Lowest other seller", "Other FBA sellers"],
      R.offers.map(o => [{ v: o.asin, h: `<div>${esc(o.name || o.asin)}<small style="display:block">${azLink(o.asin)}</small></div>` }, N(o.offers), o.buyBoxIsYou ? pill("You", "ok") : o.buyBoxPrice != null ? pill("Someone else", "bad") : pill("None", "mut"), N(o.yourPrice, inr), N(o.buyBoxPrice, inr), N(o.lowestOther, inr), N(o.fba)]), { name: "listing-offers" })
      + `<p class="note">If someone else holds the buy box, your ads on that product send shoppers to their offer.</p>`) : "";
  const last = R.lastRefresh ? `<p class="note" style="margin:0 0 12px">Last Amazon refresh ${whenFmt(R.lastRefresh.at)}: ${esc(R.lastRefresh.message || "")}</p>` : "";
  return top + cmpSources(R, ["amazonTerms", "spApi"]) + last + kpis + splitCard + asinCard + brandCard + watchCard + shelfCard + offerCard;
};

/* ---------- Negative targeting ---------- */
VIEWS["ads-negatives"] = () => {
  const mc = S.cmpMinClicks || 10, R = cmpGet("neg", "/api/competitors/negatives?minClicks=" + mc);
  const sel = `<select class="inp" id="cmpMinClicks" aria-label="Minimum clicks" style="width:auto">${[5, 10, 15, 20, 30].map(v => `<option value="${v}"${mc === v ? " selected" : ""}>${v}+ clicks</option>`).join("")}</select>`;
  const top = cmpTop("Negative targeting", "Search terms, words and competitor products that take clicks without selling, with one click to block them.", sel);
  if (!R || R.loading) return top + `<p class="note">Loading…</p>`;
  if (R.error) return top + card("Couldn't load", `<p class="note">${esc(R.error)}</p>`);
  const sg = R.suggestions, pick = S.cmpNegPick || (S.cmpNegPick = new Set());
  const kpis = `<div class="kpis">${kpi("Suggestions", sg.length, null, num, false, `${sg.filter(s => s.severity === "high").length} high priority`)}
    ${kpi("Wasted spend", R.wasted, null, inr, false, `no orders, last ${R.days} days`)}
    ${kpi("Amazon", sg.filter(s => s.platform === "amazon").length, null, num, false, "suggestions")}${kpi("Google", sg.filter(s => s.platform === "google").length, null, num, false, "suggestions")}
    ${kpi("Active negatives", R.negatives.length, null, num, false, "added in Pulse Navigator")}</div>`;
  const what = s => s.kind === "asin" ? `${azLink(s.value)} <small>product</small>` : `${esc(s.value)} <small>${s.match === "phrase" ? "phrase" : "exact"}</small>`;
  const rows = sg.map((s, i) => [canEdit() ? { v: "", h: `<input type="checkbox" data-negpick="${i}" aria-label="Select ${esc(s.value)}"${pick.has(i) ? " checked" : ""}>` } : "",
    PLAT_NAME[s.platform], { v: s.value, h: what(s) }, s.severity === "high" ? pill("High", "bad") : pill("Medium", "warn"), { v: s.reason, h: `<span style="white-space:normal">${esc(s.reason)}</span>` },
    N(s.clicks), N(s.orders), N(s.spend, inr), { v: s.campaigns.length, h: `<span title="${esc(s.campaigns.map(c => c.name).join(", "))}">${s.campaigns.length === 1 ? esc(s.campaigns[0].name) : s.campaigns.length + " campaigns"}</span>` },
    canEdit() ? { v: "", h: `<button type="button" class="btn sm" data-act="cmpnegone" data-i="${i}">Add</button>` } : ""]);
  const bar = canEdit() && sg.length ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button type="button" class="btn sm" data-act="cmpnegall">${pick.size === sg.length ? "Clear selection" : "Select all"}</button><button type="button" class="btn sm pri" data-act="cmpnegadd" data-busy="Adding"${pick.size ? "" : " disabled"}>Add ${pick.size || ""} selected</button></div>` : "";
  const sugCard = card("Suggested negatives", sg.length ? table(["", "Platform", { l: "Negative", left: true }, "Priority", { l: "Why", left: true }, "Clicks", "Orders", "Spend", { l: "Campaigns", left: true }, ""], rows, { name: "negative-suggestions", max: 560 })
      + `<p class="note">Exact negatives block one search term; phrase negatives block every search containing the word. Your brand words (${esc(R.ownBrand.join(", ") || "–")}) are never suggested. Each negative is added to the campaigns where the spend happened.</p>`
      : `<p class="note" style="margin-top:0">Nothing to block at ${mc}+ clicks in the last ${R.days} days. Try a lower click threshold or a longer period.</p>`, { right: bar });
  const actRows = R.negatives.map(n => [PLAT_NAME[n.platform], n.kind === "asin" ? { v: n.value, h: azLink(n.value) } : n.value, n.kind === "asin" ? "Product" : n.match_type === "phrase" ? "Phrase" : "Exact", n.campaign_name || n.campaign_id, fmtDT(n.created_at),
    canEdit() ? { v: "", h: `<button type="button" class="btn sm ghost" data-act="cmpnegdel" data-id="${n.id}">Remove</button>` } : ""]);
  const dl = `<div style="display:flex;gap:8px;flex-wrap:wrap"><a class="btn sm" href="api/competitors/negatives.csv?platform=amazon">Amazon bulk file</a><a class="btn sm" href="api/competitors/negatives.csv?platform=google">Google Ads Editor file</a></div>`;
  const actCard = card("Your negatives", (R.negatives.length ? table(["Platform", { l: "Negative", left: true }, "Match", { l: "Campaign", left: true }, "Added", ""], actRows, { name: "negatives", max: 420 }) : `<p class="note" style="margin-top:0">None added yet.</p>`)
    + `<p class="note">Pulse Navigator keeps this list and stops suggesting these terms. To apply them to live campaigns, upload the Amazon file in Amazon Ads › Bulk operations, and import the Google file in Google Ads Editor (or add them under Keywords › Negative keywords).</p>`, { right: R.negatives.length ? dl : "" });
  return top + cmpSources(R, ["amazonTerms", "googleTerms"]) + kpis + sugCard + actCard;
};

/* ---------- Keyword analysis ---------- */
VIEWS["ads-kwanalysis"] = () => {
  const plat = S.cmpKwPlat || "", R = cmpGet("kw" + plat, "/api/competitors/keywords" + (plat ? "?platform=" + plat : ""));
  const psel = `<select class="inp" id="cmpKwPlat" aria-label="Platform" style="width:auto"><option value="">Amazon and Google</option><option value="amazon"${plat === "amazon" ? " selected" : ""}>Amazon</option><option value="google"${plat === "google" ? " selected" : ""}>Google</option></select>`;
  const top = cmpTop("Keyword analysis", "Every search term behind your ads, broken into words and phrases, with what to do next.", psel);
  if (!R || R.loading) return top + `<p class="note">Loading…</p>`;
  if (R.error) return top + card("Couldn't load", `<p class="note">${esc(R.error)}</p>`);
  const T = R.totals, A = R.actions, acosLbl = plat === "google" ? "Cost / value" : "ACoS";
  if (!R.terms.length) return top + cmpSources(R, ["amazonTerms", "googleTerms"]) + card("No search terms yet", `<p class="note" style="margin-top:0">Search terms appear here once Amazon Ads or Google Ads search term data is in.</p>`);
  const kpis = `<div class="kpis">${kpi("Search terms", R.terms.length, null, num, false, `${num(T.impressions)} impressions`)}${kpi("Spend", T.spend, null, inr)}${kpi("Sales", T.sales, null, inr, false, `${num(T.orders)} orders`)}
    ${kpi(acosLbl, T.acos, null, cmpAcos, false, `target ${pct(R.targetAcos, 0)}`)}${kpi("Conversion", T.cvr, null, v => pct(v), false, `CPC ${inr(T.cpc, 2)}`)}</div>`;
  const ACT = { harvest: ["Harvest as exact", "ok"], negate: ["Make negative", "bad"], "lower bid": ["Lower bid", "warn"], "raise bid": ["Raise bid", "info"], watch: ["Watch", "mut"] };
  const strip2 = strip([A.harvest && { t: "good", h: `${A.harvest} to harvest`, p: "converting under target, not yet exact" }, A.negate && { t: "bad", h: `${A.negate} to block`, p: "10+ clicks, no orders" },
    A["lower bid"] && { t: "warn", h: `${A["lower bid"]} to bid down`, p: `${acosLbl} above 1.5× target` }, A["raise bid"] && { h: `${A["raise bid"]} to bid up`, p: `${acosLbl} well under target` }]);
  const SEGN = { branded: "Your brand", generic: "Generic", competitor: "Competitor brands", asin: "Competitor products" };
  const segCard = card("Search types", `<div class="grid g2">${table([{ l: "Type", left: true }, "Clicks", "Orders", "Conversion", "Spend", acosLbl], R.segments.map(s => [SEGN[s.key], N(s.clicks), N(s.orders), N(s.cvr, v => pct(v)), N(s.spend, inr), N(s.acos, cmpAcos)]), { name: "search-types" })}
      ${table([{ l: "Words in search", left: true }, "Clicks", "Orders", "Conversion", "Spend", acosLbl], R.lengths.map(s => [s.key + (s.key === "1" ? " word" : " words"), N(s.clicks), N(s.orders), N(s.cvr, v => pct(v)), N(s.spend, inr), N(s.acos, cmpAcos)]), { name: "search-length" })}</div>
      <p class="note">Long-tail searches (3+ words) usually convert better and cost less per click; short ones bring reach.${R.competitors.length ? "" : ` Add competitor brands on <a href="#ads-competitors">Competitor analysis</a> to split their searches out.`}</p>`);
  const n = S.cmpGram || 1, G = R.grams[n] || [];
  const gseg = `<div class="seg" role="group" aria-label="Phrase length">${[1, 2, 3].map(k => `<button type="button" data-act="cmpgram" data-n="${k}" aria-pressed="${n === k}">${k} word${k > 1 ? "s" : ""}</button>`).join("")}</div>`;
  const gramCard = card("Words and phrases", table([{ l: n === 1 ? "Word" : "Phrase", left: true }, "In terms", "Impressions", "Clicks", "CTR", "Orders", "Conversion", "Spend", acosLbl, ""], G.map(g => [g.branded ? { v: g.gram, h: `${esc(g.gram)} ${pill("brand", "info").h}` } : g.gram, N(g.terms), N(g.impressions), N(g.clicks), N(g.ctr, v => pct(v, 2)), N(g.orders), N(g.cvr, v => pct(v)), N(g.spend, inr), N(g.acos, cmpAcos),
      g.orders === 0 && g.clicks >= 20 && !g.branded ? pill("Block as phrase", "bad") : g.acos != null && g.acos < R.targetAcos * 0.6 && g.orders >= 3 ? pill("Strong", "ok") : ""]), { name: "ngrams", max: 480 })
      + `<p class="note">Each word or phrase adds up every search term containing it, which shows patterns single terms hide, like a word that never sells.</p>`, { right: gseg });
  const q = (S.cmpKwQ || "").toLowerCase(), af = S.cmpKwAct || "";
  const list = R.terms.filter(t => (!q || t.term.includes(q)) && (!af || t.action === af));
  const fseg = `<div class="chips">${[["", "All"], ["harvest", "Harvest"], ["negate", "Negate"], ["lower bid", "Bid down"], ["raise bid", "Bid up"]].map(([k, l]) => `<button type="button" class="chip" data-act="cmpkwact" data-a="${k}" aria-pressed="${af === k}">${l}</button>`).join("")}</div>`;
  const termCard = card("Search terms", `<form id="cmpKwForm" class="form" style="grid-template-columns:1fr auto;margin-bottom:10px"><label class="f">Filter<input class="inp" id="cmpKwQ" value="${esc(S.cmpKwQ || "")}" placeholder="e.g. diaper"></label><button class="btn" type="submit">Filter</button></form>`
    + table([{ l: "Search term", left: true }, "Where", "Type", "Impressions", "Clicks", "CTR", "Orders", "Conversion", "CPC", "Spend", acosLbl, "Next step"], list.map(t => [t.term, t.platforms.map(p => PLAT_NAME[p]).join(", "), SEGN[t.segment], N(t.impressions), N(t.clicks), N(t.ctr, v => pct(v, 2)), N(t.orders), N(t.cvr, v => pct(v)), N(t.cpc, v => inr(v, 2)), N(t.spend, inr), N(t.acos, cmpAcos), pill(...ACT[t.action])]), { name: "search-terms", max: 560 })
    + (A.negate ? `<p class="note">Block non-sellers on <a href="#ads-negatives">Negative targeting</a>.</p>` : ""), { right: fseg, sub: `${num(list.length)} shown` });
  const mtCard = card("Match types", table([{ l: "Match type", left: true }, "Clicks", "Orders", "Conversion", "CPC", "Spend", acosLbl], R.matchTypes.map(m => [m.key, N(m.clicks), N(m.orders), N(m.cvr, v => pct(v)), N(m.cpc, v => inr(v, 2)), N(m.spend, inr), N(m.acos, cmpAcos)]), { name: "match-types" }));
  const gp = R.gaps, gapTbl = (rows, to) => rows.length ? table([{ l: "Search term", left: true }, "Orders", "Sales", acosLbl], rows.map(g => [g.term, N(g.orders), N(g.sales, inr), N(g.acos, cmpAcos)]), { name: "gaps-" + to, max: 300 }) : `<p class="note" style="margin-top:0">None.</p>`;
  const gapCard = !plat && (gp.amazonToGoogle.length || gp.googleToAmazon.length) ? card("Keyword gaps between Amazon and Google", `<div class="grid g2"><div><h4 style="margin:0 0 6px">Sells on Amazon, not bought on Google</h4>${gapTbl(gp.amazonToGoogle, "google")}</div><div><h4 style="margin:0 0 6px">Converts on Google, not targeted on Amazon</h4>${gapTbl(gp.googleToAmazon, "amazon")}</div></div><p class="note">Proven buying searches on one platform are good keywords to test on the other.</p>`) : "";
  return top + cmpSources(R, plat === "google" ? ["googleTerms"] : plat === "amazon" ? ["amazonTerms"] : ["amazonTerms", "googleTerms"]) + kpis + strip2 + segCard + gramCard + termCard + mtCard + gapCard;
};

/* ---------- actions ---------- */
async function cmpAddNegs(groups, btn) {
  let added = 0;
  for (const [platform, items] of Object.entries(groups)) if (items.length) { const r = await act(() => api("POST", "/api/competitors/negatives", { platform, items }), btn); if (!r) return; added += r.added; }
  toast(`${added} negative${added === 1 ? "" : "s"} added`); S.cmpNegPick = null; cmpReset(); render();
}
const sugItems = list => { const g = { amazon: [], google: [] }; for (const s of list) for (const c of s.campaigns) g[s.platform].push({ campaignId: c.id, kind: s.kind, value: s.value, match: s.match }); return g; };
window.cmpAct = async (a, d, b) => {
  const R = S.cmp || {};
  if (a === "cmprefresh") { const r = await act(() => api("POST", "/api/competitors/refresh"), b); if (r) { toast(r.message); setTimeout(() => { cmpReset(); render(); }, 90000); } }
  if (a === "cmpunwatch") { if (await act(() => api("DELETE", `/api/competitors/watch/${d.id}`, {}), b)) { cmpReset(); render(); } }
  if (a === "cmpnegasin") { const x = R.main?.asins?.[Number(d.i)]; if (x) await cmpAddNegs({ amazon: x.campaignIds.map(id => ({ campaignId: id, kind: "asin", value: x.asin })) }, b); }
  if (a === "cmpnegone") { const s = R.neg?.suggestions?.[Number(d.i)]; if (s) await cmpAddNegs(sugItems([s]), b); }
  if (a === "cmpnegadd") { const sg = R.neg?.suggestions || []; await cmpAddNegs(sugItems([...(S.cmpNegPick || [])].map(i => sg[i]).filter(Boolean)), b); }
  if (a === "cmpnegall") { const sg = R.neg?.suggestions || [], p = S.cmpNegPick || new Set(); S.cmpNegPick = p.size === sg.length ? new Set() : new Set(sg.map((_, i) => i)); render(); }
  if (a === "cmpnegdel") { if (await act(() => api("DELETE", `/api/competitors/negatives/${d.id}`, {}), b)) { toast("Negative removed"); cmpReset(); render(); } }
  if (a === "cmpgram") { S.cmpGram = Number(d.n) || 1; render(); }
  if (a === "cmpkwact") { S.cmpKwAct = d.a || ""; render(); }
};
