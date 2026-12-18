// Ads menu: Meta Ads and Google Ads analytics (from ad_spend_daily, synced from their APIs) and all ad channels side by side.
import { many, one } from "../db.js";
import { requireAuth, requireOrg } from "../lib/auth.js";
import { period } from "../lib/period.js";

const IST = "Asia/Kolkata";
const DAYS = [7, 14, 30, 60, 90];
const PLAT = { meta: { integ: "meta_ads", channel: "meta_ads" }, google: { integ: "google_ads", channel: "google_ads" } };

export default async function adsPlatformRoutes(app) {
  app.get("/api/ads/platform", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const p = PLAT[req.query.platform] ? String(req.query.platform) : null;
    if (!p) return { error: "Unknown platform." };
    const org = req.org.id, P = period(req.query, { presets: DAYS, max: 730 }), days = P.days;
    const TO = "$4::date", W = "$3::date";
    const args = [org, p, P.from, P.to], prevArgs = [org, p, P.prevFrom, P.prevTo];
    const conn = await one("select status, message, last_sync_at, sync_message from integrations where org_id=$1 and platform=$2", [org, PLAT[p].integ]);
    const [cur, prev, daily, camps, shop, range] = await Promise.all([
      one(`select coalesce(sum(spend),0)::float8 spend, coalesce(sum(impressions),0)::float8 impressions, coalesce(sum(clicks),0)::float8 clicks, coalesce(sum(purchases),0)::float8 purchases,
             coalesce(sum(purchase_value),0)::float8 value, max(currency) currency, count(distinct campaign_id) filter (where spend > 0)::int active
           from ad_spend_daily where org_id=$1 and platform=$2 and day between ${W} and ${TO}`, args),
      one(`select coalesce(sum(spend),0)::float8 spend, coalesce(sum(impressions),0)::float8 impressions, coalesce(sum(clicks),0)::float8 clicks, coalesce(sum(purchases),0)::float8 purchases,
             coalesce(sum(purchase_value),0)::float8 value from ad_spend_daily where org_id=$1 and platform=$2 and day between ${W} and ${TO}`, prevArgs),
      many(`select d::date::text as d, coalesce(sum(a.spend),0)::float8 spend, coalesce(sum(a.clicks),0)::float8 clicks, coalesce(sum(a.impressions),0)::float8 impressions,
              coalesce(sum(a.purchases),0)::float8 purchases, coalesce(sum(a.purchase_value),0)::float8 value
            from generate_series(${W}, ${TO}, interval '1 day') d left join ad_spend_daily a on a.org_id=$1 and a.platform=$2 and a.day = d::date group by 1 order by 1`, args),
      many(`select a.campaign_id id, max(a.campaign_name) name, sum(a.spend)::float8 spend, sum(a.impressions)::float8 impressions, sum(a.clicks)::float8 clicks,
              sum(a.purchases)::float8 purchases, sum(a.purchase_value)::float8 value, min(a.day)::text first_day, max(a.day) filter (where a.spend > 0)::text last_day,
              coalesce(o.orders,0)::int orders, coalesce(o.revenue,0)::float8 revenue
            from ad_spend_daily a
            left join (select utm_campaign, count(*) orders, sum(subtotal) revenue from shopify_orders where org_id=$1 and cancelled_at is null
                         and (created_at at time zone '${IST}')::date between ${W} and ${TO} group by 1) o on o.utm_campaign = a.campaign_id
           where a.org_id=$1 and a.platform=$2 and a.day between ${W} and ${TO} group by a.campaign_id, o.orders, o.revenue
           having sum(a.spend) > 0 or sum(a.impressions) > 0 order by 3 desc limit 200`, args),
      one(`select count(*)::int orders, coalesce(sum(subtotal),0)::float8 revenue from shopify_orders where org_id=$1 and cancelled_at is null and channel=$2
             and (created_at at time zone '${IST}')::date between ${W} and ${TO}`, [org, PLAT[p].channel, P.from, P.to]),
      one(`select min(day)::text first_day, max(day)::text last_day from ad_spend_daily where org_id=$1 and platform=$2`, [org, p])
    ]);
    return { platform: p, days, from: P.from, to: P.to, custom: P.custom, connection: conn ? { status: conn.status, message: conn.message, lastSyncAt: conn.last_sync_at, syncMessage: conn.sync_message } : null,
      totals: cur, prev, daily, campaigns: camps, shop, dataRange: range };
  });

  app.get("/api/ads/channels", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const org = req.org.id, P = period(req.query, { presets: DAYS, max: 730 }), days = P.days;
    const TO = "$3::date", W = "$2::date", args = [org, P.from, P.to], prevArgs = [org, P.prevFrom, P.prevTo];
    const [daily, tot, prev, shop, conns] = await Promise.all([
      many(`select d::date::text d,
              coalesce((select sum(spend) from ad_daily x where x.org_id=$1 and x.day=d::date),0)::float8 amazon,
              coalesce((select sum(spend) from ad_spend_daily x where x.org_id=$1 and x.platform='meta' and x.day=d::date),0)::float8 meta,
              coalesce((select sum(spend) from ad_spend_daily x where x.org_id=$1 and x.platform='google' and x.day=d::date),0)::float8 google
            from generate_series(${W}, ${TO}, interval '1 day') d order by 1`, args),
      many(`select 'amazon' p, coalesce(sum(spend),0)::float8 spend, coalesce(sum(impressions),0)::float8 impressions, coalesce(sum(clicks),0)::float8 clicks, coalesce(sum(orders),0)::float8 purchases, coalesce(sum(sales),0)::float8 value
              from ad_daily where org_id=$1 and day between ${W} and ${TO}
            union all
            select platform, coalesce(sum(spend),0)::float8, coalesce(sum(impressions),0)::float8, coalesce(sum(clicks),0)::float8, coalesce(sum(purchases),0)::float8, coalesce(sum(purchase_value),0)::float8
              from ad_spend_daily where org_id=$1 and day between ${W} and ${TO} group by platform`, args),
      many(`select 'amazon' p, coalesce(sum(spend),0)::float8 spend from ad_daily where org_id=$1 and day between ${W} and ${TO}
            union all select platform, coalesce(sum(spend),0)::float8 from ad_spend_daily where org_id=$1 and day between ${W} and ${TO} group by platform`, prevArgs),
      many(`select channel, count(*)::int orders, coalesce(sum(subtotal),0)::float8 revenue from shopify_orders where org_id=$1 and cancelled_at is null and channel in ('meta_ads','google_ads')
              and (created_at at time zone '${IST}')::date between ${W} and ${TO} group by 1`, args),
      many(`select platform, status, last_sync_at from integrations where org_id=$1 and platform in ('meta_ads','google_ads')`, [org])
    ]);
    const amz = await one("select status from connections where org_id=$1 and kind='ads_api'", [org]).catch(() => null);
    const by = k => tot.find(r => r.p === k) || { spend: 0, impressions: 0, clicks: 0, purchases: 0, value: 0 };
    const pv = k => prev.find(r => r.p === k)?.spend || 0, sh = c => { const r = shop.find(x => x.channel === c); return { orders: r?.orders || 0, revenue: r?.revenue || 0 }; };
    const cs = k => conns.find(c => c.platform === k);
    return { days, from: P.from, to: P.to, custom: P.custom, daily, channels: [
      { key: "amazon", name: "Amazon Ads", ...by("amazon"), prevSpend: pv("amazon"), store: null, connected: amz?.status === "connected" || by("amazon").spend > 0, page: "ads-overview", source: "Amazon Ads reports" },
      { key: "meta", name: "Meta Ads", ...by("meta"), prevSpend: pv("meta"), store: sh("meta_ads"), connected: cs("meta_ads")?.status === "connected", lastSyncAt: cs("meta_ads")?.last_sync_at || null, page: "ads-meta", source: "Meta Ads API" },
      { key: "google", name: "Google Ads", ...by("google"), prevSpend: pv("google"), store: sh("google_ads"), connected: cs("google_ads")?.status === "connected", lastSyncAt: cs("google_ads")?.last_sync_at || null, page: "ads-google", source: "Google Ads API" }
    ] };
  });
}
