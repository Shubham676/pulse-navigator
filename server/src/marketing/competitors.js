// Competitor analysis, negative targeting and keyword analysis.
// Works on search term rows from Amazon Ads (ad_terms) and Google Ads (search_terms_ext), plus Amazon market data
// pulled from SP-API (Catalog Items for who ranks on your keywords and competitor ASIN details, Product Pricing for
// who competes on your own listings).
//
// A normalised term row: { platform, campaignId, campaignName, adGroup, targeting, match, term, impressions, clicks, spend, sales, orders }
// (for Google, sales = conversion value and orders = conversions).

export const isAsin = t => /^b0[0-9a-z]{8}$/i.test(String(t || "").trim());
export const asinInTargeting = t => (String(t || "").match(/asin(?:-expanded)?\s*=\s*"?(b0[0-9a-z]{8})"?/i) || [])[1]?.toUpperCase() || null;
const AUTO_TARGETS = /^(close-match|loose-match|substitutes|complements|\*)$/i;

const STOP = new Set("a an and the for of in on to with by at from or is are be as it this that your you my our new best buy online free kg g gm ml l ltr pack set pcs pc piece pieces combo size".split(" "));
export const words = s => String(s || "").toLowerCase().replace(/[^\p{L}\p{N}\s'-]/gu, " ").split(/\s+/).filter(Boolean);
export const brandWords = list => list.map(v => String(v || "").toLowerCase().trim()).filter(v => v.length >= 3);

// branded = contains one of your brand words, competitor = a watched competitor brand, asin = a product page (Amazon), generic = the rest
export function segmentOf(term, own, comp) {
  if (isAsin(term)) return "asin";
  const t = " " + words(term).join(" ") + " ";
  if (own.some(w => t.includes(" " + w + " ") || t.includes(" " + w.replace(/\s+/g, "") + " "))) return "branded";
  if (comp.some(w => t.includes(" " + w + " ") || t.includes(" " + w.replace(/\s+/g, "") + " "))) return "competitor";
  return "generic";
}
export const compBrandOf = (term, comp) => { const t = " " + words(term).join(" ") + " "; return comp.find(w => t.includes(" " + w + " ") || t.includes(" " + w.replace(/\s+/g, "") + " ")) || null; };

const blank = () => ({ impressions: 0, clicks: 0, spend: 0, sales: 0, orders: 0 });
function add(x, r) { x.impressions += r.impressions; x.clicks += r.clicks; x.spend += r.spend; x.sales += r.sales; x.orders += r.orders; return x; }
export function ratios(x) {
  const r2 = v => Math.round(v * 100) / 100;
  return { ...x, spend: r2(x.spend), sales: r2(x.sales), orders: r2(x.orders),
    ctr: x.impressions ? x.clicks / x.impressions : null, cvr: x.clicks ? x.orders / x.clicks : null,
    cpc: x.clicks ? r2(x.spend / x.clicks) : null, acos: x.sales ? x.spend / x.sales : null, roas: x.spend ? r2(x.sales / x.spend) : null };
}

// ---------- keyword analysis ----------
export function ngrams(rows, n, { min = 2, own = [] } = {}) {
  const g = new Map();
  for (const r of rows) {
    if (isAsin(r.term)) continue;
    const w = words(r.term), seen = new Set();
    for (let i = 0; i + n <= w.length; i++) {
      const parts = w.slice(i, i + n);
      if (n === 1 && (STOP.has(parts[0]) || parts[0].length < 3 || /^\d+$/.test(parts[0]))) continue;
      if (STOP.has(parts[0]) || STOP.has(parts[n - 1])) continue;
      const k = parts.join(" ");
      if (seen.has(k)) continue; seen.add(k);
      const x = g.get(k) || { gram: k, terms: 0, ...blank(), branded: own.some(o => k.includes(o)) };
      x.terms++; add(x, r); g.set(k, x);
    }
  }
  return [...g.values()].filter(x => x.terms >= min).map(ratios).sort((a, b) => b.spend - a.spend);
}

export function termTable(rows, { own = [], comp = [], targetAcos = 0.3 } = {}) {
  const g = new Map();
  for (const r of rows) {
    const k = r.term.toLowerCase().trim();
    const x = g.get(k) || { term: k, platforms: new Set(), campaigns: new Set(), exact: false, ...blank() };
    add(x, r); x.platforms.add(r.platform); x.campaigns.add(r.campaignName || r.campaignId);
    if (/exact/i.test(r.match) && String(r.targeting || r.term).toLowerCase().trim() === k) x.exact = true;
    g.set(k, x);
  }
  return [...g.values()].map(x => {
    const y = ratios({ ...x, platforms: [...x.platforms], campaigns: [...x.campaigns], segment: segmentOf(x.term, own, comp), words: words(x.term).length });
    y.action = actionFor(y, targetAcos);
    return y;
  }).sort((a, b) => b.spend - a.spend);
}
function actionFor(x, target) {
  if (x.orders >= 2 && x.acos != null && x.acos <= target && !x.exact) return "harvest";        // converting well: add as exact
  if (x.orders === 0 && x.clicks >= 10) return "negate";
  if (x.orders > 0 && x.acos != null && x.acos > target * 1.5) return "lower bid";
  if (x.orders >= 2 && x.acos != null && x.acos < target * 0.6) return "raise bid";
  return "watch";
}

export function keywordAnalysis(rows, opts = {}) {
  const terms = termTable(rows, opts), own = opts.own || [];
  const seg = {}, len = {}, match = {};
  for (const t of terms) add(seg[t.segment] ||= blank(), t);
  for (const t of terms) if (t.segment !== "asin") add(len[t.words >= 4 ? "4+" : String(t.words)] ||= blank(), t);
  for (const r of rows) add(match[(r.platform === "google" ? "Google " : "Amazon ") + (r.match ? r.match.toLowerCase().replace(/_/g, " ") : "auto")] ||= blank(), r);
  const conv = p => new Set(terms.filter(t => t.orders > 0 && t.platforms.includes(p) && t.segment !== "asin").map(t => t.term));
  const onPlat = p => new Set(rows.filter(r => r.platform === p).map(r => r.term.toLowerCase().trim()));
  const hasBoth = rows.some(r => r.platform === "google") && rows.some(r => r.platform === "amazon");
  const gap = (from, to) => { if (!hasBoth) return []; const seen = onPlat(to); return terms.filter(t => conv(from).has(t.term) && !seen.has(t.term)).slice(0, 25).map(t => ({ term: t.term, orders: t.orders, sales: t.sales, acos: t.acos })); };
  const map = o => Object.entries(o).map(([k, v]) => ({ key: k, ...ratios(v) })).sort((a, b) => b.spend - a.spend);
  return {
    totals: ratios(rows.reduce(add, blank())),
    segments: map(seg), lengths: map(len).sort((a, b) => a.key.localeCompare(b.key)), matchTypes: map(match),
    terms: terms.slice(0, 400),
    actions: Object.fromEntries(["harvest", "negate", "lower bid", "raise bid"].map(a => [a, terms.filter(t => t.action === a).length])),
    grams: { 1: ngrams(rows, 1, { own }).slice(0, 60), 2: ngrams(rows, 2, { own }).slice(0, 60), 3: ngrams(rows, 3, { own }).slice(0, 40) },
    gaps: { amazonToGoogle: gap("amazon", "google"), googleToAmazon: gap("google", "amazon") }
  };
}

// ---------- negative targeting ----------
// existing: Set of `${platform}|${campaignId}|${kind}|${value}` (value lower-case, ASINs upper-case)
export function negativeSuggestions(rows, { targetAcos = 0.3, minClicks = 10, own = [], existing = new Set() } = {}) {
  const neg = (r, kind, value) => existing.has(`${r.platform}|${r.campaignId}|${kind}|${value}`) || existing.has(`${r.platform}|*|${kind}|${value}`);
  const out = new Map();
  const push = (key, base, r) => {
    const s = out.get(key) || { ...base, campaigns: new Map(), ...blank() };
    add(s, r);
    const c = s.campaigns.get(r.campaignId) || { id: r.campaignId, name: r.campaignName || r.campaignId, spend: 0, clicks: 0 };
    c.spend += r.spend; c.clicks += r.clicks; s.campaigns.set(r.campaignId, c); out.set(key, s);
  };
  // 1. whole terms (and competitor ASINs) that spend without converting, or convert far above target ACoS
  const byTerm = new Map();
  for (const r of rows) { const k = `${r.platform}|${r.term.toLowerCase().trim()}`; (byTerm.get(k) || byTerm.set(k, []).get(k)).push(r); }
  for (const [, list] of byTerm) {
    const tot = list.reduce(add, blank()), term = list[0].term.toLowerCase().trim(), platform = list[0].platform;
    if (segmentOf(term, own, []) === "branded") continue;             // never block your own brand
    const asin = isAsin(term), kind = asin ? "asin" : "keyword", value = asin ? term.toUpperCase() : term;
    let reason = null, severity = null;
    if (tot.orders === 0 && tot.clicks >= minClicks) { reason = `${tot.clicks} clicks, no ${platform === "google" ? "conversions" : "orders"}`; severity = "high"; }
    else if (tot.orders > 0 && tot.sales && tot.spend / tot.sales > targetAcos * 2 && tot.clicks >= minClicks * 2) { reason = `${platform === "google" ? "Cost/value" : "ACoS"} ${Math.round(tot.spend / tot.sales * 100)}%, over twice your ${Math.round(targetAcos * 100)}% target`; severity = "medium"; }
    if (!reason) continue;
    for (const r of list) if (!neg(r, kind, value) && r.spend > 0) push(`${platform}|${kind}|${value}|exact`, { platform, kind, value, match: "exact", reason, severity, source: "term" }, r);
  }
  // 2. single words that keep showing up in non-converting terms: block them as phrase negatives
  for (const platform of ["amazon", "google"]) {
    const pr = rows.filter(r => r.platform === platform);
    for (const g of ngrams(pr, 1, { min: 3, own })) {
      if (g.branded || g.orders > 0 || g.clicks < minClicks * 2) continue;
      for (const r of pr) if (words(r.term).includes(g.gram) && !neg(r, "keyword", g.gram) && r.spend > 0)
        push(`${platform}|keyword|${g.gram}|phrase`, { platform, kind: "keyword", value: g.gram, match: "phrase", reason: `In ${g.terms} search terms with ${g.clicks} clicks and no ${platform === "google" ? "conversions" : "orders"}`, severity: "high", source: "word" }, r);
    }
  }
  const sev = { high: 0, medium: 1 };
  return [...out.values()].map(s => ({ ...ratios(s), campaigns: [...s.campaigns.values()].sort((a, b) => b.spend - a.spend).map(c => ({ ...c, spend: Math.round(c.spend * 100) / 100 })) }))
    .sort((a, b) => sev[a.severity] - sev[b.severity] || b.spend - a.spend);
}

// ---------- competitor analysis ----------
export function competitorAsins(rows, { ownAsins = new Set(), targetAcos = 0.3, catalog = new Map(), negated = new Set() } = {}) {
  const g = new Map();
  for (const r of rows) {
    if (r.platform !== "amazon") continue;
    const asin = isAsin(r.term) ? r.term.toUpperCase() : asinInTargeting(r.targeting);
    if (!asin || ownAsins.has(asin)) continue;
    const x = g.get(asin) || { asin, ...blank(), campaigns: new Set(), campaignIds: new Set(), targeted: false, auto: false };
    add(x, r); x.campaigns.add(r.campaignName || r.campaignId); if (r.spend > 0 || r.clicks > 0) x.campaignIds.add(r.campaignId);
    if (asinInTargeting(r.targeting)) x.targeted = true; else if (AUTO_TARGETS.test(String(r.targeting || "").trim()) || !r.targeting) x.auto = true;
    g.set(asin, x);
  }
  return [...g.values()].map(x => {
    const y = ratios({ ...x, campaigns: [...x.campaigns], campaignIds: [...x.campaignIds], ...(catalog.get(x.asin) || {}) });
    y.negated = negated.has(x.asin);
    y.verdict = y.negated ? "negated" : y.orders >= 1 && y.acos != null && y.acos <= targetAcos ? (y.targeted ? "winning" : "target it")
      : y.orders === 0 && y.clicks >= 8 ? "negate" : y.orders > 0 && y.acos > targetAcos * 1.5 ? "costly" : "watch";
    return y;
  }).sort((a, b) => b.spend - a.spend);
}

export function competitorBrands(rows, comp) {
  const g = new Map();
  for (const r of rows) {
    const b = compBrandOf(r.term, comp); if (!b) continue;
    const x = g.get(b) || { brand: b, terms: new Set(), platforms: new Set(), ...blank() };
    add(x, r); x.terms.add(r.term.toLowerCase()); x.platforms.add(r.platform); g.set(b, x);
  }
  return [...g.values()].map(x => ratios({ ...x, terms: [...x.terms].slice(0, 12), termCount: x.terms.size, platforms: [...x.platforms] })).sort((a, b) => b.spend - a.spend);
}

// Who shows up on Amazon search for your keywords. snapshots: [{ keyword, items: [{ asin, brand, title, rank }] }]
export function shareOfShelf(snapshots, { own = [], ownAsins = new Set() } = {}) {
  const g = new Map(), you = [];
  for (const s of snapshots) {
    const items = (s.items || []).slice(0, 20);
    let mine = null;
    items.forEach((it, i) => {
      const brand = (it.brand || "Unknown").trim(), isYou = ownAsins.has(it.asin) || own.some(o => brand.toLowerCase().includes(o));
      if (isYou && mine == null) mine = i + 1;
      const x = g.get(brand.toLowerCase()) || { brand, slots: 0, top5: 0, keywords: new Set(), you: isYou, asins: new Set() };
      x.slots++; if (i < 5) x.top5++; x.keywords.add(s.keyword); x.asins.add(it.asin); x.you ||= isYou; g.set(brand.toLowerCase(), x);
    });
    you.push({ keyword: s.keyword, position: mine, results: items.length, fetchedAt: s.fetched_at || s.fetchedAt || null, top: items.slice(0, 5).map(i => ({ asin: i.asin, brand: i.brand, title: i.title })) });
  }
  const total = snapshots.reduce((n, s) => n + Math.min(20, (s.items || []).length), 0) || 1;
  return {
    brands: [...g.values()].map(x => ({ brand: x.brand, slots: x.slots, share: x.slots / total, top5: x.top5, keywords: x.keywords.size, asins: x.asins.size, you: x.you })).sort((a, b) => b.slots - a.slots).slice(0, 25),
    keywords: you
  };
}

// SP-API parsers
export function parseCatalogItem(it) {
  const s = (it.summaries || [])[0] || {}, rank = (it.salesRanks || [])[0] || {};
  const dr = (rank.displayGroupRanks || [])[0] || (rank.classificationRanks || [])[0] || null;
  const img = ((it.images || [])[0]?.images || []).find(i => i.variant === "MAIN") || ((it.images || [])[0]?.images || [])[0];
  return { asin: it.asin, title: s.itemName || null, brand: s.brandName || s.brand || null, rank: dr ? dr.rank : null, rankIn: dr ? dr.title : null, image: img?.link || null };
}
export function parseOffers(p) {
  const pay = p?.payload || p || {}, sum = pay.Summary || {}, offers = pay.Offers || [];
  const price = o => o ? Number(o.ListingPrice?.Amount || 0) + Number(o.Shipping?.Amount || 0) : null;
  const mine = offers.find(o => o.MyOffer), bb = offers.find(o => o.IsBuyBoxWinner);
  const others = offers.filter(o => !o.MyOffer);
  const bbPrice = bb ? price(bb) : (sum.BuyBoxPrices || [])[0] ? Number(sum.BuyBoxPrices[0].LandedPrice?.Amount || 0) : null;
  return { offers: Number(sum.TotalOfferCount ?? offers.length), yourPrice: price(mine), buyBoxPrice: bbPrice, buyBoxIsYou: !!(bb && bb.MyOffer),
    lowestOther: others.length ? Math.min(...others.map(price)) : null, otherSellers: others.length, fba: others.filter(o => o.IsFulfilledByAmazon).length };
}
