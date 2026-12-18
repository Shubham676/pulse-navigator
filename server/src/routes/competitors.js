// Ads > Competitors: competitor analysis, negative targeting and keyword analysis.
// Data: Amazon Ads search terms (ad_terms), Google Ads search terms (search_terms_ext), and Amazon market data
// from SP-API (catalog_snapshots, asin_catalog, offer_snapshots, refreshed by the competitor_refresh job).
import { z } from "zod";
import { many, one, q } from "../db.js";
import { requireAuth, requireOrg, canEdit, HttpError } from "../lib/auth.js";
import { period } from "../lib/period.js";
import { enqueue } from "../jobs/worker.js";
import { ownBrandWords } from "../amazon/market.js";
import { brandWords, keywordAnalysis, negativeSuggestions, competitorAsins, competitorBrands, shareOfShelf, segmentOf, isAsin } from "../marketing/competitors.js";

const DAYS = [7, 14, 30, 60, 90];
const periodOf = req => period(req.query, { presets: DAYS, max: 365 });

async function termRows(orgId, P) {
  const rows = await many(`
    select 'amazon' platform, t.campaign_id, coalesce(c.name, t.campaign_id) campaign_name, t.ad_group, t.targeting, t.match_type, lower(t.search_term) term,
      sum(t.impressions)::int impressions, sum(t.clicks)::int clicks, sum(t.spend)::float spend, sum(t.sales)::float sales, sum(t.orders)::float orders
    from ad_terms t left join campaigns c on c.org_id=t.org_id and c.campaign_id=t.campaign_id
    where t.org_id=$1 and t.day between $2::date and $3::date group by 1, 2, 3, 4, 5, 6, 7
    union all
    select platform, campaign_id, coalesce(max(campaign_name), campaign_id), ad_group, '', match_type, search_term,
      sum(impressions)::int, sum(clicks)::int, sum(spend)::float, sum(conv_value)::float, sum(conversions)::float
    from search_terms_ext where org_id=$1 and day between $2::date and $3::date group by platform, campaign_id, ad_group, match_type, search_term`, [orgId, P.from, P.to]);
  return rows.map(r => ({ platform: r.platform, campaignId: r.campaign_id, campaignName: r.campaign_name, adGroup: r.ad_group, targeting: r.targeting, match: r.match_type,
    term: r.term, impressions: r.impressions, clicks: r.clicks, spend: r.spend, sales: r.sales, orders: r.orders }));
}
async function context(orgId) {
  const [org, watch, own, ownAsins, sp, gads, negs, oldNegs] = await Promise.all([
    one("select target_acos from orgs where id=$1", [orgId]),
    many("select id, kind, value, label, created_at from competitor_watch where org_id=$1 order by kind, value", [orgId]),
    ownBrandWords(orgId),
    many("select distinct upper(asin) a from products where org_id=$1 and asin is not null and asin <> ''", [orgId]),
    one("select status, last_sync_at from connections where org_id=$1 and kind='sp_api'", [orgId]),
    one("select status from integrations where org_id=$1 and platform='google_ads'", [orgId]),
    many("select id, platform, campaign_id, campaign_name, kind, value, match_type, created_at from negative_targets where org_id=$1 order by created_at desc", [orgId]),
    many("select campaign_id, keyword from negative_keywords where org_id=$1", [orgId])
  ]);
  const existing = new Set([...negs.map(n => `${n.platform}|${n.campaign_id}|${n.kind}|${n.value}`), ...oldNegs.map(n => `amazon|${n.campaign_id}|keyword|${n.keyword}`)]);
  return { targetAcos: Number(org?.target_acos ?? 30) / 100, watch, own, comp: brandWords(watch.filter(w => w.kind === "brand").map(w => w.value)),
    ownAsins: new Set(ownAsins.map(r => r.a)), spApi: !!sp && sp.status !== "disabled", googleAds: gads?.status === "connected", negs, existing };
}
const sources = (rows, c) => ({ amazonTerms: rows.some(r => r.platform === "amazon"), googleTerms: rows.some(r => r.platform === "google"), spApi: c.spApi, googleAds: c.googleAds });

export default async function competitorRoutes(app) {
  app.get("/api/competitors", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const PR = periodOf(req), days = PR.days, o = req.org.id, [rows, c] = await Promise.all([termRows(o, PR), context(o)]);
    const [cat, snaps, offers, run, names] = await Promise.all([
      many("select asin, data from asin_catalog where org_id=$1", [o]),
      many("select keyword, fetched_at, items from catalog_snapshots where org_id=$1 order by keyword", [o]),
      many("select o.asin, o.fetched_at, o.data, p.name, p.sku from offer_snapshots o left join products p on p.org_id=o.org_id and upper(p.asin)=o.asin where o.org_id=$1 order by o.asin", [o]),
      one("select ran_at, message from competitor_runs where org_id=$1", [o]),
      many("select value from negative_targets where org_id=$1 and kind='asin'", [o])
    ]);
    const catalog = new Map(cat.map(r => [r.asin, r.data]));
    const asins = competitorAsins(rows, { ownAsins: c.ownAsins, targetAcos: c.targetAcos, catalog, negated: new Set(names.map(n => n.value)) });
    const amazonRows = rows.filter(r => r.platform === "amazon"), split = { branded: 0, generic: 0, competitor: 0, asin: 0 }, sales = { ...split };
    for (const r of rows) { const s = segmentOf(r.term, c.own, c.comp); split[s] += r.spend; sales[s] += r.sales; }
    // brands behind the competitor ASINs (from catalog details) – who you fight most on product pages
    const byBrand = new Map();
    for (const a of asins) if (a.brand) { const x = byBrand.get(a.brand) || { brand: a.brand, asins: 0, spend: 0, sales: 0, orders: 0, clicks: 0 }; x.asins++; x.spend += a.spend; x.sales += a.sales; x.orders += a.orders; x.clicks += a.clicks; byBrand.set(a.brand, x); }
    return {
      days, from: PR.from, to: PR.to, custom: PR.custom, sources: sources(rows, c), targetAcos: c.targetAcos, ownBrand: c.own, watch: c.watch,
      asins: asins.slice(0, 200), asinBrands: [...byBrand.values()].sort((a, b) => b.spend - a.spend).slice(0, 20),
      brands: competitorBrands(rows, c.comp),
      split: Object.keys(split).map(k => ({ key: k, spend: Math.round(split[k] * 100) / 100, sales: Math.round(sales[k] * 100) / 100 })),
      shelf: shareOfShelf(snaps, { own: c.own, ownAsins: c.ownAsins }),
      offers: offers.map(r => ({ asin: r.asin, name: r.name, sku: r.sku, fetchedAt: r.fetched_at, ...r.data })),
      lastRefresh: run ? { at: run.ran_at, message: run.message } : null,
      amazonTermRows: amazonRows.length
    };
  });

  app.post("/api/competitors/refresh", { preHandler: requireAuth }, async req => {
    canEdit(req);
    const sp = await one("select status from connections where org_id=$1 and kind='sp_api'", [req.org.id]);
    if (!sp || sp.status === "disabled") throw new HttpError(400, "Connect Amazon Seller Central (SP-API) in Connections to pull competitor data from Amazon.");
    await enqueue(req.org.id, "competitor_refresh");
    return { ok: true, queued: true, message: "Looking up Amazon search results, competitor ASINs and offers. This takes a minute or two." };
  });

  const watchBody = z.object({ kind: z.enum(["brand", "asin", "own"]), value: z.string().trim().min(2).max(80), label: z.string().trim().max(80).optional() });
  app.post("/api/competitors/watch", { preHandler: requireAuth }, async req => {
    canEdit(req);
    const b = watchBody.parse(req.body);
    let value = b.value.toLowerCase();
    if (b.kind === "asin") { value = b.value.toUpperCase(); if (!isAsin(value)) throw new HttpError(400, "An ASIN is 10 characters starting with B0, like B0C1234XYZ."); }
    const r = await one(`insert into competitor_watch (org_id, kind, value, label) values ($1,$2,$3,$4) on conflict (org_id, kind, value) do update set label=coalesce(excluded.label, competitor_watch.label) returning id`, [req.org.id, b.kind, value, b.label || null]);
    return { ok: true, id: r.id };
  });
  app.delete("/api/competitors/watch/:id", { preHandler: requireAuth }, async req => {
    canEdit(req);
    await q("delete from competitor_watch where org_id=$1 and id=$2", [req.org.id, Number(req.params.id) || 0]);
    return { ok: true };
  });

  app.get("/api/competitors/negatives", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const PR = periodOf(req), days = PR.days, minClicks = Math.max(3, Math.min(100, Number(req.query.minClicks) || 10));
    const [rows, c] = await Promise.all([termRows(req.org.id, PR), context(req.org.id)]);
    const suggestions = negativeSuggestions(rows, { targetAcos: c.targetAcos, minClicks, own: c.own, existing: c.existing });
    return { days, from: PR.from, to: PR.to, custom: PR.custom, minClicks, sources: sources(rows, c), targetAcos: c.targetAcos, ownBrand: c.own,
      suggestions: suggestions.slice(0, 300), wasted: Math.round(suggestions.filter(s => s.orders === 0).reduce((n, s) => n + s.spend, 0)),
      negatives: c.negs };
  });

  const negBody = z.object({ platform: z.enum(["amazon", "google"]), items: z.array(z.object({
    campaignId: z.string().min(1).max(60), kind: z.enum(["keyword", "asin"]), value: z.string().trim().min(1).max(200), match: z.enum(["exact", "phrase"]).default("exact") })).min(1).max(500) });
  app.post("/api/competitors/negatives", { preHandler: requireAuth }, async req => {
    canEdit(req);
    const b = negBody.parse(req.body);
    const names = new Map((b.platform === "amazon"
      ? await many("select campaign_id id, name from campaigns where org_id=$1", [req.org.id])
      : await many("select campaign_id id, max(campaign_name) name from search_terms_ext where org_id=$1 group by 1", [req.org.id])).map(r => [r.id, r.name]));
    let added = 0;
    for (const it of b.items) {
      if (it.kind === "asin" && (b.platform !== "amazon" || !isAsin(it.value))) throw new HttpError(400, `${it.value} is not an ASIN.`);
      if (!names.has(it.campaignId)) throw new HttpError(404, `Campaign ${it.campaignId} not found.`);
      const value = it.kind === "asin" ? it.value.toUpperCase() : it.value.toLowerCase(), match = it.kind === "asin" ? "exact" : it.match;
      const r = await q(`insert into negative_targets (org_id, platform, campaign_id, campaign_name, kind, value, match_type, created_by) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing`,
        [req.org.id, b.platform, it.campaignId, names.get(it.campaignId), it.kind, value, match, req.user.id]);
      added += r.rowCount || 0;
      // keep the older Amazon negative keyword list (used by Keyword intelligence and the bulk sheet) in step
      if (b.platform === "amazon" && it.kind === "keyword" && match === "exact") await q("insert into negative_keywords (org_id, campaign_id, keyword) values ($1,$2,$3) on conflict do nothing", [req.org.id, it.campaignId, value]);
    }
    const byCamp = new Map(); for (const i of b.items) (byCamp.get(i.campaignId) || byCamp.set(i.campaignId, []).get(i.campaignId)).push(i);
    if (b.platform === "amazon") for (const [cid, list] of byCamp)
      await q("insert into ad_changes (org_id, user_id, campaign_id, action, detail) values ($1,$2,$3,$4,$5)", [req.org.id, req.user.id, cid, `Added ${list.length} negative target${list.length > 1 ? "s" : ""}`, { name: names.get(cid), targets: list.map(i => `${i.kind === "asin" ? "ASIN " : ""}${i.value}${i.kind === "keyword" ? ` (${i.match})` : ""}`) }]);
    return { ok: true, added };
  });
  app.delete("/api/competitors/negatives/:id", { preHandler: requireAuth }, async req => {
    canEdit(req);
    const n = await one("delete from negative_targets where org_id=$1 and id=$2 returning platform, campaign_id, kind, value, match_type", [req.org.id, Number(req.params.id) || 0]);
    if (n && n.platform === "amazon" && n.kind === "keyword" && n.match_type === "exact") await q("delete from negative_keywords where org_id=$1 and campaign_id=$2 and keyword=$3", [req.org.id, n.campaign_id, n.value]);
    return { ok: true };
  });

  // Upload files: Amazon Ads bulk sheet columns, Google Ads Editor columns
  app.get("/api/competitors/negatives.csv", { preHandler: requireAuth }, async (req, reply) => {
    requireOrg(req);
    const platform = req.query.platform === "google" ? "google" : "amazon";
    const rows = await many("select campaign_name, campaign_id, kind, value, match_type from negative_targets where org_id=$1 and platform=$2 order by campaign_name, value", [req.org.id, platform]);
    const esc = v => /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? "");
    const lines = platform === "amazon"
      ? ["Campaign Name,Keyword Text,Match Type,Product Targeting Expression", ...rows.map(r => (r.kind === "asin"
          ? [r.campaign_name || r.campaign_id, "", "Negative Product Targeting", `asin="${r.value}"`] : [r.campaign_name || r.campaign_id, r.value, r.match_type === "phrase" ? "Negative Phrase" : "Negative Exact", ""]).map(esc).join(","))]
      : ["Campaign,Keyword,Criterion Type", ...rows.map(r => [r.campaign_name || r.campaign_id, r.value, r.match_type === "phrase" ? "Negative phrase" : "Negative exact"].map(esc).join(","))];
    reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="pulse-${platform}-negatives.csv"`);
    return lines.join("\n");
  });

  app.get("/api/competitors/keywords", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const PR = periodOf(req), days = PR.days, platform = ["amazon", "google"].includes(req.query.platform) ? req.query.platform : null;
    const [all, c] = await Promise.all([termRows(req.org.id, PR), context(req.org.id)]);
    const rows = platform ? all.filter(r => r.platform === platform) : all;
    return { days, from: PR.from, to: PR.to, custom: PR.custom, platform, sources: sources(all, c), targetAcos: c.targetAcos, ownBrand: c.own, competitors: c.comp, ...keywordAnalysis(rows, { own: c.own, comp: c.comp, targetAcos: c.targetAcos }) };
  });
}
