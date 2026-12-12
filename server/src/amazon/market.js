// Amazon market data for competitor analysis, from SP-API:
//  - Catalog Items search on your top generic keywords (who ranks on page one, by brand)
//  - Catalog Items details for competitor ASINs your ads showed on (title, brand, best-seller rank, image)
//  - Product Pricing offers on your own ASINs (buy box owner, competing sellers, lowest price)
// Runs as the "competitor_refresh" job; each part is best-effort so one failure doesn't lose the rest.
import { one, many, q } from "../db.js";
import { spCredentials, spClient } from "./spapi.js";
import { sleep } from "./http.js";
import { isAsin, asinInTargeting, segmentOf, brandWords, parseCatalogItem, parseOffers } from "../marketing/competitors.js";

const PAUSE = () => Number(process.env.AMAZON_POLL_MS || 0) ? 5 : 600;   // Catalog Items allows ~2 requests a second
const PRICING_PAUSE = () => Number(process.env.AMAZON_POLL_MS || 0) ? 5 : 2100;   // getItemOffers: 0.5 a second

export async function ownBrandWords(orgId) {
  const rows = await many("select value from competitor_watch where org_id=$1 and kind='own'", [orgId]);
  if (rows.length) return brandWords(rows.map(r => r.value));
  const o = await one("select name from orgs where id=$1", [orgId]);
  return brandWords([(o?.name || "").split(/\s+/)[0]]);
}

export async function refreshMarket(orgId, { keywords: kwLimit = 8, asins: asinLimit = 40, offers: offerLimit = 10 } = {}) {
  const conn = await one("select * from connections where org_id=$1 and kind='sp_api' and status <> 'disabled'", [orgId]);
  if (!conn) throw new Error("Connect Amazon Seller Central (SP-API) first.");
  const cred = spCredentials(conn), sp = spClient(cred), mk = cred.marketplaceId, done = [], errors = [];
  const own = await ownBrandWords(orgId);
  const comp = brandWords((await many("select value from competitor_watch where org_id=$1 and kind='brand'", [orgId])).map(r => r.value));
  const ownAsins = (await many("select distinct upper(asin) a from products where org_id=$1 and asin is not null and asin <> ''", [orgId])).map(r => r.a);

  // 1. page one for your top generic keywords
  const terms = await many(`select lower(search_term) t, sum(clicks)::int c from ad_terms where org_id=$1 and day > current_date - 31 group by 1 order by 2 desc limit 200`, [orgId]);
  const kws = terms.map(r => r.t).filter(t => !isAsin(t) && segmentOf(t, own, comp) === "generic").slice(0, kwLimit);
  let k = 0;
  for (const kw of kws) {
    try {
      const r = await sp.call("GET", "/catalog/2022-04-01/items", { query: { keywords: kw, marketplaceIds: mk, includedData: "summaries,salesRanks,images", pageSize: "20" } });
      const items = (r.items || []).map(parseCatalogItem);
      await q(`insert into catalog_snapshots (org_id, keyword, fetched_at, items) values ($1,$2,now(),$3) on conflict (org_id, keyword) do update set fetched_at=now(), items=excluded.items`, [orgId, kw, JSON.stringify(items)]);
      k++;
    } catch (e) { errors.push(`search "${kw}": ${e.message}`); }
    await sleep(PAUSE());
  }
  if (kws.length) done.push(`Page one for ${k} of ${kws.length} keywords`);

  // 2. details of competitor ASINs your ads appeared on
  const rows = await many(`select search_term, targeting, sum(spend) s from ad_terms where org_id=$1 and day > current_date - 61 group by 1, 2 order by 3 desc limit 2000`, [orgId]);
  const asins = [...new Set(rows.map(r => isAsin(r.search_term) ? r.search_term.toUpperCase() : asinInTargeting(r.targeting)).filter(a => a && !ownAsins.includes(a)))].slice(0, asinLimit);
  let a = 0;
  for (let i = 0; i < asins.length; i += 20) {
    try {
      const r = await sp.call("GET", "/catalog/2022-04-01/items", { query: { identifiers: asins.slice(i, i + 20).join(","), identifiersType: "ASIN", marketplaceIds: mk, includedData: "summaries,salesRanks,images", pageSize: "20" } });
      for (const it of r.items || []) { const d = parseCatalogItem(it); await q(`insert into asin_catalog (org_id, asin, fetched_at, data) values ($1,$2,now(),$3) on conflict (org_id, asin) do update set fetched_at=now(), data=excluded.data`, [orgId, d.asin.toUpperCase(), JSON.stringify(d)]); a++; }
    } catch (e) { errors.push(`competitor ASINs: ${e.message}`); }
    await sleep(PAUSE());
  }
  if (asins.length) done.push(`Details for ${a} competitor ASINs`);

  // 3. competing offers on your own ASINs (top sellers first)
  const mine = (await many(`select upper(p.asin) a from products p left join (select sku, sum(quantity) u from order_items where org_id=$1 and purchased_at > now() - interval '30 days' group by 1) s on s.sku=p.sku
                            where p.org_id=$1 and p.asin is not null and p.asin <> '' group by 1 order by max(coalesce(s.u,0)) desc limit $2`, [orgId, offerLimit])).map(r => r.a);
  let o = 0;
  for (const asin of mine) {
    try {
      const r = await sp.call("GET", `/products/pricing/v0/items/${asin}/offers`, { query: { MarketplaceId: mk, ItemCondition: "New" } });
      await q(`insert into offer_snapshots (org_id, asin, fetched_at, data) values ($1,$2,now(),$3) on conflict (org_id, asin) do update set fetched_at=now(), data=excluded.data`, [orgId, asin, JSON.stringify(parseOffers(r))]);
      o++;
    } catch (e) { errors.push(`offers ${asin}: ${e.message}`); }
    await sleep(PRICING_PAUSE());
  }
  if (mine.length) done.push(`Offers on ${o} of your ASINs`);

  const message = (done.length ? done.join(", ") : "Nothing to look up yet: sync Amazon Ads search terms and listings first") + (errors.length ? `. ${errors.length} lookup${errors.length > 1 ? "s" : ""} failed (${errors[0].slice(0, 160)})` : ".");
  await q(`insert into competitor_runs (org_id, ran_at, message) values ($1, now(), $2) on conflict (org_id) do update set ran_at=now(), message=excluded.message`, [orgId, message.slice(0, 500)]);
  return message;
}
