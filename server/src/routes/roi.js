// Marketing ROI: ad spend by channel (Meta Ads API, Amazon Ads reports, ad spend entered under Your expenses)
// against the sales each channel brought in (Shopify orders by UTM tags and referrer, Amazon ads-attributed sales).
import { many, one } from "../db.js";
import { requireAuth, requireOrg } from "../lib/auth.js";
import { CHANNELS } from "../marketing/attribution.js";

const IST = "Asia/Kolkata";
const AD_CATS = { "Meta ads": "meta_ads", "Google ads": "google_ads", "Other ads": "other" };

export default async function roiRoutes(app) {
  app.get("/api/roi", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const org = req.org.id, days = [7, 14, 30, 60, 90, 180, 365].includes(Number(req.query.days)) ? Number(req.query.days) : 30;
    const P = (sql, args = []) => many(sql, [org, days, ...args]);
    // window: the last `days` days including today, Indian time; "prev" is the period before it
    const W = `(now() at time zone '${IST}')::date - ($2::int - 1)`, TO = `(now() at time zone '${IST}')::date`;
    const inW = col => `(${col} at time zone '${IST}')::date between ${W} and ${TO}`;
    const inPrev = col => `(${col} at time zone '${IST}')::date between ${W} - $2::int and ${W} - 1`;

    const [shop, shopPrev, shopDaily, firsts, amz, amzPrev, amzDaily, amzAds, amzAdsPrev, amzAdsDaily, meta, metaPrev, metaDaily, metaCamps, utmCamps, expenses, metaConn] = await Promise.all([
      P(`select coalesce(channel, 'unknown') as channel, count(*)::int as orders, coalesce(sum(subtotal), 0)::float8 as revenue from shopify_orders
          where org_id=$1 and cancelled_at is null and ${inW("created_at")} group by 1`),
      P(`select coalesce(channel, 'unknown') as channel, coalesce(sum(subtotal), 0)::float8 as revenue from shopify_orders where org_id=$1 and cancelled_at is null and ${inPrev("created_at")} group by 1`),
      P(`select (created_at at time zone '${IST}')::date::text as d, coalesce(sum(subtotal), 0)::float8 as revenue,
                coalesce(sum(subtotal) filter (where channel = 'meta_ads'), 0)::float8 as meta_rev, coalesce(sum(subtotal) filter (where channel = 'google_ads'), 0)::float8 as google_rev
           from shopify_orders where org_id=$1 and cancelled_at is null and ${inW("created_at")} group by 1`),
      // new customers: orders that were the customer's first ever order
      P(`select channel, count(*)::int as n from (select coalesce(channel, 'unknown') as channel, created_at, row_number() over (partition by customer_key order by created_at) as rn
           from shopify_orders where org_id=$1 and cancelled_at is null and customer_key is not null) x where rn = 1 and ${inW("created_at")} group by 1`),
      P(`select coalesce(sum(case when oi.item_price > 0 then oi.item_price else oi.quantity * coalesce(p.price, 0) end), 0)::float8 as revenue, count(distinct oi.order_id)::int as orders
           from order_items oi left join products p on p.org_id = oi.org_id and p.sku = oi.sku where oi.org_id=$1 and oi.status <> 'Cancelled' and ${inW("oi.purchased_at")}`),
      P(`select coalesce(sum(case when oi.item_price > 0 then oi.item_price else oi.quantity * coalesce(p.price, 0) end), 0)::float8 as revenue
           from order_items oi left join products p on p.org_id = oi.org_id and p.sku = oi.sku where oi.org_id=$1 and oi.status <> 'Cancelled' and ${inPrev("oi.purchased_at")}`),
      P(`select (oi.purchased_at at time zone '${IST}')::date::text as d, coalesce(sum(case when oi.item_price > 0 then oi.item_price else oi.quantity * coalesce(p.price, 0) end), 0)::float8 as revenue
           from order_items oi left join products p on p.org_id = oi.org_id and p.sku = oi.sku where oi.org_id=$1 and oi.status <> 'Cancelled' and ${inW("oi.purchased_at")} group by 1`),
      P(`select coalesce(sum(spend), 0)::float8 as spend, coalesce(sum(sales), 0)::float8 as sales, coalesce(sum(orders), 0)::int as orders, coalesce(sum(clicks), 0)::int as clicks
           from ad_daily where org_id=$1 and day between ${W} and ${TO}`),
      P(`select coalesce(sum(spend), 0)::float8 as spend, coalesce(sum(sales), 0)::float8 as sales from ad_daily where org_id=$1 and day between ${W} - $2::int and ${W} - 1`),
      P(`select day::text as d, sum(spend)::float8 as spend from ad_daily where org_id=$1 and day between ${W} and ${TO} group by 1`),
      P(`select coalesce(sum(spend), 0)::float8 as spend, coalesce(sum(purchase_value), 0)::float8 as value, coalesce(sum(purchases), 0)::float8 as purchases,
                coalesce(sum(clicks), 0)::int as clicks, coalesce(sum(impressions), 0)::bigint::float8 as impressions, max(currency) as currency
           from ad_spend_daily where org_id=$1 and platform='meta' and day between ${W} and ${TO}`),
      P(`select coalesce(sum(spend), 0)::float8 as spend from ad_spend_daily where org_id=$1 and platform='meta' and day between ${W} - $2::int and ${W} - 1`),
      P(`select day::text as d, sum(spend)::float8 as spend from ad_spend_daily where org_id=$1 and platform='meta' and day between ${W} and ${TO} group by 1`),
      P(`select a.campaign_id as id, max(a.campaign_name) as name, sum(a.spend)::float8 as spend, sum(a.purchases)::float8 as purchases, sum(a.purchase_value)::float8 as value,
                sum(a.clicks)::int as clicks, coalesce(o.orders, 0)::int as orders, coalesce(o.revenue, 0)::float8 as revenue
           from ad_spend_daily a
           left join (select utm_campaign, count(*) as orders, sum(subtotal) as revenue from shopify_orders where org_id=$1 and cancelled_at is null and ${inW("created_at")} group by 1) o on o.utm_campaign = a.campaign_id
          where a.org_id=$1 and a.platform='meta' and a.day between ${W} and ${TO} group by a.campaign_id, o.orders, o.revenue order by 3 desc limit 50`),
      P(`select coalesce(channel, 'unknown') as channel, utm_source as source, utm_campaign as campaign, count(*)::int as orders, sum(subtotal)::float8 as revenue
           from shopify_orders where org_id=$1 and cancelled_at is null and utm_campaign is not null and ${inW("created_at")} group by 1, 2, 3 order by 5 desc limit 30`),
      P(`select category, spent_on::text as d, amount::float8 as amount, monthly from expenses
          where org_id=$1 and (category = any($3) or category = 'Marketing (other)') and spent_on <= ${TO} and (monthly or spent_on >= ${W} - $2::int)`, [Object.keys(AD_CATS)]),
      one(`select status, last_sync_at from integrations where org_id=$1 and platform='meta_ads'`, [org])
    ]);
    const conns = await many(`select platform, status, last_sync_at from integrations where org_id=$1 and platform in ('google_ads', 'ga4')`, [org]);
    const [gSum, gPrev, gDaily, gCamps, ga] = await Promise.all([
      P(`select coalesce(sum(spend), 0)::float8 as spend, coalesce(sum(purchase_value), 0)::float8 as value, coalesce(sum(purchases), 0)::float8 as conversions, coalesce(sum(clicks), 0)::int as clicks
           from ad_spend_daily where org_id=$1 and platform='google' and day between ${W} and ${TO}`),
      P(`select coalesce(sum(spend), 0)::float8 as spend from ad_spend_daily where org_id=$1 and platform='google' and day between ${W} - $2::int and ${W} - 1`),
      P(`select day::text as d, sum(spend)::float8 as spend from ad_spend_daily where org_id=$1 and platform='google' and day between ${W} and ${TO} group by 1`),
      P(`select a.campaign_id as id, max(a.campaign_name) as name, sum(a.spend)::float8 as spend, sum(a.purchases)::float8 as purchases, sum(a.purchase_value)::float8 as value,
                sum(a.clicks)::int as clicks, coalesce(o.orders, 0)::int as orders, coalesce(o.revenue, 0)::float8 as revenue
           from ad_spend_daily a
           left join (select utm_campaign, count(*) as orders, sum(subtotal) as revenue from shopify_orders where org_id=$1 and cancelled_at is null and ${inW("created_at")} group by 1) o on o.utm_campaign = a.campaign_id
          where a.org_id=$1 and a.platform='google' and a.day between ${W} and ${TO} group by a.campaign_id, o.orders, o.revenue order by 3 desc limit 50`),
      P(`select coalesce(channel, 'other') as channel, sum(sessions)::int as sessions, sum(users)::int as users, sum(new_users)::int as new_users, sum(purchases)::float8 as purchases, sum(revenue)::float8 as revenue
           from ga_traffic_daily where org_id=$1 and day between ${W} and ${TO} group by 1`)
    ]);
    const gConn = conns.find(c => c.platform === "google_ads"), gaConn = conns.find(c => c.platform === "ga4");
    const googleApi = !!gConn && (gConn.status === "connected" || gSum[0].spend > 0);
    const gaBy = Object.fromEntries(ga.map(r => [r.channel, r])), gaOn = ga.length > 0;
    const shopConn = await one(`select status, last_sync_at from connections where org_id=$1 and kind='shopify'`, [org]);

    // Manual spend in the window (and previous window). A monthly expense counts days/30 of its amount for each window it covers.
    const todayIst = new Date(new Date().toLocaleString("en-US", { timeZone: IST }));
    const dayStr = n => { const d = new Date(todayIst); d.setDate(d.getDate() - n); return d.toISOString().slice(0, 10); };
    const wFrom = dayStr(days - 1), wTo = dayStr(0), pFrom = dayStr(2 * days - 1), pTo = dayStr(days);
    const manual = { cur: {}, prev: {}, daily: {} };
    for (const e of expenses) {
      const key = AD_CATS[e.category] || "unallocated";
      const add = (bucket, v) => { manual[bucket][key] = (manual[bucket][key] || 0) + v; };
      if (e.monthly) {
        const perDay = e.amount / 30;
        const overlap = (a, b) => { const s = e.d > a ? e.d : a; if (s > b) return 0; return Math.round((new Date(b) - new Date(s)) / 864e5) + 1; };
        add("cur", perDay * overlap(wFrom, wTo)); add("prev", perDay * overlap(pFrom, pTo));
        for (let i = 0; i < days; i++) { const dd = dayStr(i); if (dd >= e.d) manual.daily[dd] = (manual.daily[dd] || 0) + perDay; }
      } else if (e.d >= wFrom && e.d <= wTo) { add("cur", e.amount); manual.daily[e.d] = (manual.daily[e.d] || 0) + e.amount; }
      else if (e.d >= pFrom && e.d <= pTo) add("prev", e.amount);
    }

    const metaApi = !!metaConn && (metaConn.status === "connected" || meta[0].spend > 0);
    const shopBy = Object.fromEntries(shop.map(r => [r.channel, r])), firstBy = Object.fromEntries(firsts.map(r => [r.channel, r.n]));
    const amzRev = amz[0].revenue, amzAd = amzAds[0];
    const spendOf = {
      meta_ads: metaApi ? meta[0].spend : manual.cur.meta_ads || 0,
      google_ads: googleApi ? gSum[0].spend : manual.cur.google_ads || 0,
      amazon_ads: amzAd.spend,
      other: manual.cur.other || 0
    };
    const rows = CHANNELS.map(([key, name]) => {
      let revenue = shopBy[key]?.revenue || 0, orders = shopBy[key]?.orders || 0, platformValue = null;
      if (key === "amazon_ads") { revenue = amzAd.sales; orders = amzAd.orders; }
      if (key === "marketplace") { revenue = Math.max(0, amzRev - amzAd.sales); orders = Math.max(0, amz[0].orders - amzAd.orders); }
      if (key === "meta_ads" && metaApi) platformValue = meta[0].value;
      if (key === "google_ads" && googleApi) platformValue = gSum[0].value;
      const sessions = ["amazon_ads", "marketplace"].includes(key) ? null : gaOn ? gaBy[key]?.sessions || 0 : null;
      return { key, name, spend: spendOf[key] || 0, revenue, orders, newCustomers: firstBy[key] || 0, platformValue, sessions,
        spendSource: key === "meta_ads" ? (metaApi ? "Meta Ads API" : manual.cur.meta_ads ? "Your expenses" : null) : key === "google_ads" ? (googleApi ? "Google Ads API" : manual.cur.google_ads ? "Your expenses" : null)
          : key === "amazon_ads" ? (amzAd.spend ? "Amazon Ads reports" : null) : spendOf[key] ? "Your expenses" : null };
    }).filter(r => r.spend || r.revenue || r.orders || r.sessions || ["meta_ads", "google_ads"].includes(r.key));
    const unknown = shopBy.unknown;   // orders synced before attribution existed (until the next Shopify sync)

    const shopRev = shop.reduce((s, r) => s + r.revenue, 0), shopOrders = shop.reduce((s, r) => s + r.orders, 0);
    const adSpend = Object.values(spendOf).reduce((a, b) => a + b, 0), otherMarketing = manual.cur.unallocated || 0;
    const prevShop = shopPrev.reduce((s, r) => s + r.revenue, 0);
    const prevSpend = (metaApi ? metaPrev[0].spend : manual.prev.meta_ads || 0) + (googleApi ? gPrev[0].spend : manual.prev.google_ads || 0) + amzAdsPrev[0].spend + (manual.prev.other || 0) + (manual.prev.unallocated || 0);

    // daily series
    const map = new Map(); for (let i = days - 1; i >= 0; i--) map.set(dayStr(i), { d: dayStr(i), revenue: 0, spend: 0 });
    for (const r of shopDaily) if (map.has(r.d)) map.get(r.d).revenue += r.revenue;
    for (const r of amzDaily) if (map.has(r.d)) map.get(r.d).revenue += r.revenue;
    for (const r of amzAdsDaily) if (map.has(r.d)) map.get(r.d).spend += r.spend;
    if (metaApi) for (const r of metaDaily) if (map.has(r.d)) map.get(r.d).spend += r.spend;
    for (const [d, v] of Object.entries(manual.daily)) if (map.has(d)) map.get(d).spend += v;   // manual spend (Meta only when the API isn't connected)
    if (googleApi) for (const r of gDaily) if (map.has(r.d)) map.get(r.d).spend += r.spend;
    // ad spend entered as expenses is replaced by the API figures once a platform is connected
    for (const e of expenses) {
      if (!((e.category === "Meta ads" && metaApi) || (e.category === "Google ads" && googleApi))) continue;
      if (e.monthly) { for (const [d, v] of map) if (d >= e.d) v.spend -= e.amount / 30; }
      else if (map.has(e.d)) map.get(e.d).spend -= e.amount;
    }

    return {
      days, from: wFrom, to: wTo,
      totals: { revenue: shopRev + amzRev, shopRevenue: shopRev, amazonRevenue: amzRev, orders: shopOrders + amz[0].orders, adSpend, otherMarketing, spend: adSpend + otherMarketing,
        newCustomers: Object.values(firstBy).reduce((a, b) => a + b, 0), prevRevenue: prevShop + amzPrev[0].revenue, prevSpend },
      channels: rows,
      meta: metaApi ? { ...meta[0], connected: true, lastSyncAt: metaConn?.last_sync_at || null } : { connected: !!metaConn, status: metaConn?.status || null },
      metaCampaigns: metaCamps, utmCampaigns: utmCamps,
      google: googleApi ? { ...gSum[0], connected: true, lastSyncAt: gConn?.last_sync_at || null } : { connected: !!gConn, status: gConn?.status || null },
      googleCampaigns: gCamps,
      ga4: { connected: gaConn?.status === "connected", hasData: gaOn, sessions: ga.reduce((a, r) => a + r.sessions, 0), purchases: ga.reduce((a, r) => a + r.purchases, 0), lastSyncAt: gaConn?.last_sync_at || null },
      attribution: { shopOrders, tagged: shopOrders - (shopBy.direct?.orders || 0) - (unknown?.orders || 0), direct: shopBy.direct?.orders || 0, pending: unknown?.orders || 0 },
      setup: { shopify: shopConn?.status || null, shopifyLastSync: shopConn?.last_sync_at || null, metaAds: metaConn?.status || null, googleAds: gConn?.status || null,
        ga4: gaConn?.status || null, amazonAds: amzAd.spend > 0 || amzAdsPrev[0].spend > 0 },
      daily: [...map.values()]
    };
  });
}
