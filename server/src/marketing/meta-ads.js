// Meta (Facebook and Instagram) ads: daily spend and results per campaign from the Marketing API Insights endpoint.
// Needs an ad account ID (act_…) and an access token with ads_read (a System User token from Business Settings is best:
// it doesn't expire). API version: META_API_VERSION (default v26.0).
const graph = () => (process.env.META_GRAPH_URL || "https://graph.facebook.com").replace(/\/$/, "") + "/" + (process.env.META_API_VERSION || "v26.0");
const PURCHASE = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase"];

export const accountId = v => { const s = String(v || "").trim().replace(/^act_/i, ""); if (!/^\d{5,25}$/.test(s)) throw new Error("The ad account ID should be the number from Ads Manager, like act_1234567890."); return "act_" + s; };

async function get(url) {
  let res;
  try { res = await fetch(url, { signal: AbortSignal.timeout(30000) }); }
  catch (e) { throw new Error(e.name === "TimeoutError" ? "Meta did not answer within 30 seconds." : "Could not reach Meta."); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok || j.error) {
    const e = j.error || {}, auth = res.status === 401 || e.code === 190 || e.code === 10 || e.code === 200 || e.type === "OAuthException";
    throw Object.assign(new Error(auth ? `Meta refused the access token or ad account: ${e.message || res.status}. Check the token has ads_read and access to this ad account.` : `Meta answered with an error: ${e.message || res.status}.`), { auth });
  }
  return j;
}

export async function metaAccount(f) {
  const u = new URL(`${graph()}/${accountId(f.ad_account_id)}`);
  u.searchParams.set("fields", "name,currency,account_status,timezone_name"); u.searchParams.set("access_token", f.access_token || "");
  return get(u);
}

const ymd = d => d.toISOString().slice(0, 10);
const first = (list, types) => { for (const t of types) { const a = (list || []).find(x => x.action_type === t); if (a) return Number(a.value) || 0; } return 0; };

// Pulls daily campaign insights from `days` ago to today and saves them. Returns a short summary.
export async function syncMetaAds(db, orgId, f, { days = 7 } = {}) {
  const acct = await metaAccount(f);
  const until = new Date(), since = new Date(Date.now() - (days - 1) * 864e5);
  let url = new URL(`${graph()}/${accountId(f.ad_account_id)}/insights`);
  url.searchParams.set("level", "campaign"); url.searchParams.set("time_increment", "1"); url.searchParams.set("limit", "500");
  url.searchParams.set("time_range", JSON.stringify({ since: ymd(since), until: ymd(until) }));
  url.searchParams.set("fields", "campaign_id,campaign_name,spend,impressions,clicks,actions,action_values,date_start");
  url.searchParams.set("access_token", f.access_token || "");
  let rows = 0, spend = 0, pages = 0;
  while (url && pages++ < 50) {
    const j = await get(url);
    for (const r of j.data || []) {
      const s = Number(r.spend) || 0; spend += s; rows++;
      await db.q(`insert into ad_spend_daily (org_id, platform, day, campaign_id, campaign_name, spend, impressions, clicks, purchases, purchase_value, currency)
        values ($1,'meta',$2,$3,$4,$5,$6,$7,$8,$9,$10)
        on conflict (org_id, platform, day, campaign_id) do update set campaign_name=excluded.campaign_name, spend=excluded.spend, impressions=excluded.impressions,
          clicks=excluded.clicks, purchases=excluded.purchases, purchase_value=excluded.purchase_value, currency=excluded.currency`,
        [orgId, r.date_start, String(r.campaign_id), r.campaign_name || null, s, Number(r.impressions) || 0, Number(r.clicks) || 0,
         first(r.actions, PURCHASE), first(r.action_values, PURCHASE), acct.currency || null]);
    }
    url = j.paging?.next ? new URL(j.paging.next) : null;
  }
  const cur = acct.currency && acct.currency !== "INR" ? ` (amounts in ${acct.currency})` : "";
  return `${acct.name || "Ad account"}: ${rows} campaign-day row${rows === 1 ? "" : "s"}, ${Math.round(spend).toLocaleString("en-IN")} spent in the last ${days} days${cur}.`;
}
