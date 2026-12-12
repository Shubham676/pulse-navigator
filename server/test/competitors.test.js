import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startMockAmazon } from "./mock-amazon.js";
import { setup } from "./helpers.js";
import { isAsin, asinInTargeting, segmentOf, ngrams, negativeSuggestions, parseOffers, shareOfShelf } from "../src/marketing/competitors.js";

let mock, t, u, org;
before(async () => {
  mock = await startMockAmazon("/tmp");
  t = await setup({ mockBase: mock.base });
  u = await t.signup("comp@example.com", "Annam Foods");
  org = (await u.req("GET", "/api/me")).json().org.id;
  await t.db.q(`insert into campaigns (org_id, campaign_id, name, ad_type) values ($1,'A1','SP Auto | Rice','SP'), ($1,'A2','SP Exact | Rice','SP')`, [org]);
  await t.db.q(`insert into products (org_id, sku, asin, name) values ($1,'AF-RICE-LG-1','B0TEST','Low GI rice 1kg')`, [org]);
  await t.db.q(`insert into ad_terms (org_id, campaign_id, ad_group, targeting, match_type, search_term, day, impressions, clicks, spend, sales, orders) values
    ($1,'A1','AG','close-match','','low gi rice',current_date,5000,120,1200,6000,12),
    ($1,'A2','AG','low gi rice','EXACT','low gi rice',current_date,3000,60,500,3000,6),
    ($1,'A1','AG','loose-match','','free rice sample',current_date,2000,30,450,0,0),
    ($1,'A1','AG','loose-match','','rice sample pack',current_date - 2,1500,12,180,0,0),
    ($1,'A1','AG','loose-match','','sample brown rice',current_date - 3,900,9,120,0,0),
    ($1,'A1','AG','substitutes','','b0rival001',current_date,4000,40,600,0,0),
    ($1,'A1','AG','asin="B0RIVAL002"','','b0rival002',current_date,2500,25,300,1500,5),
    ($1,'A1','AG','loose-match','','annam foods rice',current_date,800,40,100,2400,8),
    ($1,'A1','AG','loose-match','','grain co rice',current_date,700,15,200,300,1),
    ($1,'A1','AG','loose-match','','b0test',current_date,500,5,50,0,0)`, [org]);
  await t.db.q(`insert into search_terms_ext (org_id, platform, day, campaign_id, campaign_name, ad_group, search_term, match_type, impressions, clicks, spend, conversions, conv_value) values
    ($1,'google',current_date,'G1','Search - Rice','AG','low gi rice online','phrase',900,40,800,3,2400),
    ($1,'google',current_date,'G1','Search - Rice','AG','rice recipes','broad',1200,35,700,0,0)`, [org]);
});
after(async () => { mock.close(); await t.close(); });

test("helpers: ASINs, segments, n-grams, offers", () => {
  assert.ok(isAsin("b0rival001")); assert.ok(!isAsin("low gi rice"));
  assert.equal(asinInTargeting('asin="B0RIVAL002"'), "B0RIVAL002"); assert.equal(asinInTargeting("close-match"), null);
  assert.equal(segmentOf("annam foods rice", ["annam"], ["grain co"]), "branded");
  assert.equal(segmentOf("grain co rice", ["annam"], ["grain co"]), "competitor");
  assert.equal(segmentOf("rice", ["annam"], []), "generic");
  const g = ngrams([{ term: "free rice sample", impressions: 1, clicks: 1, spend: 1, sales: 0, orders: 0 }, { term: "rice sample pack", impressions: 1, clicks: 1, spend: 1, sales: 0, orders: 0 }], 1);
  assert.deepEqual(g.map(x => x.gram).sort(), ["rice", "sample"]);
  const o = parseOffers({ payload: { Summary: { TotalOfferCount: 2 }, Offers: [{ MyOffer: true, IsBuyBoxWinner: true, ListingPrice: { Amount: 100 } }, { MyOffer: false, ListingPrice: { Amount: 95 }, Shipping: { Amount: 10 } }] } });
  assert.deepEqual(o, { offers: 2, yourPrice: 100, buyBoxPrice: 100, buyBoxIsYou: true, lowestOther: 105, otherSellers: 1, fba: 0 });
  const s = shareOfShelf([{ keyword: "rice", items: [{ asin: "B01", brand: "X" }, { asin: "B02", brand: "Annam" }] }], { own: ["annam"] });
  assert.equal(s.keywords[0].position, 2); assert.equal(s.brands.find(b => b.you).brand, "Annam");
});

test("negative suggestions: non-converting terms, wasted words, competitor ASINs; never your brand", () => {
  const rows = [
    { platform: "amazon", campaignId: "A1", campaignName: "A", term: "annam foods free", impressions: 1, clicks: 50, spend: 500, sales: 0, orders: 0 },
    { platform: "amazon", campaignId: "A1", campaignName: "A", term: "b0rival001", impressions: 1, clicks: 20, spend: 300, sales: 0, orders: 0 },
    { platform: "amazon", campaignId: "A1", campaignName: "A", term: "cheap rice", impressions: 1, clicks: 4, spend: 40, sales: 0, orders: 0 }];
  const s = negativeSuggestions(rows, { own: ["annam"], minClicks: 10 });
  assert.deepEqual(s.map(x => [x.kind, x.value, x.match]), [["asin", "B0RIVAL001", "exact"]]);
  const none = negativeSuggestions(rows, { own: ["annam"], existing: new Set(["amazon|A1|asin|B0RIVAL001"]) });
  assert.equal(none.length, 0);
});

test("Competitor analysis: competitor ASINs, brand searches and spend split", async () => {
  assert.equal((await u.req("POST", "/api/competitors/watch", { kind: "brand", value: "Grain Co" })).statusCode, 200);
  assert.equal((await u.req("POST", "/api/competitors/watch", { kind: "asin", value: "not-an-asin" })).statusCode, 400);
  const d = (await u.req("GET", "/api/competitors?days=30")).json();
  assert.deepEqual(d.ownBrand, ["annam"]);
  assert.deepEqual(d.asins.map(a => [a.asin, a.verdict]), [["B0RIVAL001", "negate"], ["B0RIVAL002", "winning"]]);   // own B0TEST excluded
  assert.equal(d.asins[1].targeted, true); assert.equal(d.asins[0].auto, true);
  assert.equal(d.brands[0].brand, "grain co"); assert.equal(d.brands[0].orders, 1);
  const split = Object.fromEntries(d.split.map(x => [x.key, x.spend]));
  assert.equal(split.branded, 100); assert.equal(split.competitor, 200); assert.equal(split.asin, 900);
  assert.equal(d.sources.amazonTerms, true); assert.equal(d.sources.googleTerms, true); assert.equal(d.sources.spApi, false);
  assert.equal((await u.req("POST", "/api/competitors/refresh", {})).statusCode, 400);
});

test("Amazon market data: page one by brand, competitor ASIN details, offers on your ASINs", async () => {
  const r = await u.req("POST", "/api/connections/sp-api", { refreshToken: "Atzr|good-token-xxxxxxxxxxxxxxxx", clientId: "amzn1.app", clientSecret: "secret" });
  assert.equal(r.statusCode, 200, r.body);
  const q = await u.req("POST", "/api/competitors/refresh", {});
  assert.equal(q.statusCode, 200, q.body); assert.equal(q.json().queued, true);
  const { refreshMarket } = await import("../src/amazon/market.js");
  const msg = await refreshMarket(org);
  assert.match(msg, /Page one for \d+ of \d+ keywords, Details for 2 competitor ASINs, Offers on 1 of your ASINs/);
  const d = (await u.req("GET", "/api/competitors?days=30")).json();
  assert.equal(d.asins[0].brand, "Grain Co"); assert.equal(d.asins[0].rank, 100); assert.equal(d.asinBrands.length, 2);
  assert.equal(d.shelf.brands[0].brand, "Grain Co");
  assert.ok(d.shelf.keywords.every(k => k.position === 3), JSON.stringify(d.shelf.keywords));
  assert.deepEqual([d.offers[0].asin, d.offers[0].buyBoxIsYou, d.offers[0].yourPrice, d.offers[0].buyBoxPrice, d.offers[0].lowestOther], ["B0TEST", false, 299, 280, 280]);
  assert.match(d.lastRefresh.message, /Offers on 1/);
  assert.ok(!d.shelf.keywords.some(k => /annam|grain/.test(k.keyword)), "branded and competitor terms are not looked up");
});

test("Negative targeting: suggestions, add, CSV for Amazon and Google, remove", async () => {
  let d = (await u.req("GET", "/api/competitors/negatives?days=30&minClicks=10")).json();
  const vals = d.suggestions.map(s => `${s.platform}:${s.kind}:${s.value}:${s.match}`);
  assert.ok(vals.includes("amazon:keyword:free rice sample:exact"), vals.join());
  assert.ok(vals.includes("amazon:keyword:sample:phrase"), vals.join());
  assert.ok(vals.includes("amazon:asin:B0RIVAL001:exact"), vals.join());
  assert.ok(vals.includes("google:keyword:rice recipes:exact"), vals.join());
  assert.ok(!vals.some(v => v.includes("annam")), "own brand protected");
  assert.equal(d.wasted > 0, true);
  let r = await u.req("POST", "/api/competitors/negatives", { platform: "amazon", items: [{ campaignId: "A1", kind: "keyword", value: "Free Rice Sample", match: "exact" }, { campaignId: "A1", kind: "asin", value: "b0rival001" }, { campaignId: "A1", kind: "keyword", value: "sample", match: "phrase" }] });
  assert.equal(r.statusCode, 200, r.body); assert.equal(r.json().added, 3);
  assert.equal((await u.req("POST", "/api/competitors/negatives", { platform: "google", items: [{ campaignId: "G1", kind: "keyword", value: "rice recipes" }] })).json().added, 1);
  assert.equal((await u.req("POST", "/api/competitors/negatives", { platform: "google", items: [{ campaignId: "NOPE", kind: "keyword", value: "x" }] })).statusCode, 404);
  assert.equal((await t.db.one("select count(*)::int n from negative_keywords where org_id=$1 and keyword='free rice sample'", [org])).n, 1);
  d = (await u.req("GET", "/api/competitors/negatives?days=30")).json();
  assert.equal(d.negatives.length, 4);
  assert.ok(!d.suggestions.some(s => s.value === "B0RIVAL001" || s.value === "free rice sample" || s.value === "rice recipes"));
  const az = (await u.req("GET", "/api/competitors/negatives.csv?platform=amazon")).body;
  assert.match(az, /SP Auto \| Rice,,Negative Product Targeting,"asin=""B0RIVAL001"""/);
  assert.match(az, /SP Auto \| Rice,sample,Negative Phrase,/);
  assert.match((await u.req("GET", "/api/competitors/negatives.csv?platform=google")).body, /Search - Rice,rice recipes,Negative exact/);
  const c = (await u.req("GET", "/api/competitors")).json(); assert.equal(c.asins[0].verdict, "negated");
  const id = d.negatives.find(n => n.value === "free rice sample").id;
  await u.req("DELETE", `/api/competitors/negatives/${id}`, {});
  assert.equal((await t.db.one("select count(*)::int n from negative_keywords where org_id=$1 and keyword='free rice sample'", [org])).n, 0);
});

test("Keyword analysis: segments, n-grams, actions, cross-platform gaps", async () => {
  const d = (await u.req("GET", "/api/competitors/keywords?days=30")).json();
  const t1 = d.terms.find(x => x.term === "low gi rice");
  assert.equal(t1.orders, 18); assert.equal(t1.exact, true); assert.deepEqual(t1.platforms, ["amazon"]);
  assert.ok(d.grams[1].some(g => g.gram === "rice")); assert.ok(d.grams[2].some(g => g.gram === "low gi" || g.gram === "gi rice"));
  assert.ok(d.segments.some(s => s.key === "competitor")); assert.ok(d.actions.negate >= 1);
  assert.ok(d.gaps.amazonToGoogle.some(g => g.term === "low gi rice"));
  assert.ok(d.gaps.googleToAmazon.some(g => g.term === "low gi rice online"));
  const g = (await u.req("GET", "/api/competitors/keywords?days=30&platform=google")).json();
  assert.equal(g.terms.length, 2); assert.equal(g.totals.spend, 1500);
});
