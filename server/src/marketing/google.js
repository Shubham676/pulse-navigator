// Google Ads (spend per campaign per day) and Google Analytics 4 (sessions by channel per day).
// Google Ads: OAuth client ID/secret + refresh token (from "Sign in with Google" in Pulse Navigator) and customer ID; access level comes from the Cloud project.
// GA4: a service account key (JSON) with Viewer access to the property. API versions: GOOGLE_ADS_API_VERSION (default v26).
import crypto from "node:crypto";
import { classify } from "./attribution.js";

const TOKEN_URL = () => process.env.GOOGLE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const ADS_URL = () => (process.env.GOOGLE_ADS_URL || "https://googleads.googleapis.com").replace(/\/$/, "") + "/" + (process.env.GOOGLE_ADS_API_VERSION || "v26");
const GA_URL = () => (process.env.GA4_DATA_URL || "https://analyticsdata.googleapis.com").replace(/\/$/, "") + "/v1beta";
export const ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
const GA_SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

const digits = (v, what) => { const s = String(v || "").replace(/[-\s]/g, ""); if (!/^\d{6,15}$/.test(s)) throw new Error(`The ${what} should be a number like 123-456-7890.`); return s; };
const ymd = d => d.toISOString().slice(0, 10);

async function call(url, opts, who) {
  let res;
  try { res = await fetch(url, { ...opts, signal: AbortSignal.timeout(45000) }); }
  catch (e) { throw new Error(e.name === "TimeoutError" ? `${who} did not answer within 45 seconds.` : `Could not reach ${who}.`); }
  const text = await res.text(); let j = null;
  try { j = JSON.parse(text); } catch { /* not JSON */ }
  if (!res.ok) {
    const err = Array.isArray(j) ? j[0]?.error : j?.error;
    const detail = err?.details?.[0]?.errors?.[0]?.message || err?.message || j?.error_description || (typeof j?.error === "string" ? j.error : "") || res.status;
    const auth = res.status === 401 || res.status === 403 || j?.error === "invalid_grant" || j?.error === "invalid_client";
    throw Object.assign(new Error(`${who} refused the request: ${detail}`), { auth, status: res.status });
  }
  return j;
}

// ---------- OAuth (Google Ads) ----------
export async function exchangeGoogleCode({ client_id, client_secret, code, redirect_uri }) {
  const j = await call(TOKEN_URL(), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id, client_secret, code, redirect_uri, grant_type: "authorization_code" }) }, "Google sign-in");
  if (!j.refresh_token) throw new Error("Google didn't return a refresh token. Remove Pulse Navigator's access at myaccount.google.com › Security › Third-party access and sign in again.");
  return j.refresh_token;
}
const adsTokens = new Map();
async function adsAccessToken(f) {
  if (!f.client_id || !f.client_secret) throw new Error("Enter the OAuth client ID and client secret.");
  if (!f.refresh_token) throw new Error("Click \"Sign in with Google\" to give Pulse Navigator read access to Google Ads.");
  const k = f.client_id + f.refresh_token.slice(-12), c = adsTokens.get(k);
  if (c && c.exp > Date.now()) return c.token;
  const j = await call(TOKEN_URL(), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: f.client_id, client_secret: f.client_secret, refresh_token: f.refresh_token, grant_type: "refresh_token" }) }, "Google sign-in");
  adsTokens.set(k, { token: j.access_token, exp: Date.now() + Math.max(60, (j.expires_in || 3600) - 120) * 1000 });
  return j.access_token;
}
async function gaql(f, query) {
  // Developer tokens were retired on 9 Sep 2026: API access now comes from the Google Cloud project that owns the OAuth client,
  // and Google will start rejecting the developer-token header, so it is not sent.
  const cid = digits(f.customer_id, "customer ID"), login = f.login_customer_id ? digits(f.login_customer_id, "manager account ID") : null;
  const token = await adsAccessToken(f);
  const batches = await call(`${ADS_URL()}/customers/${cid}/googleAds:searchStream`, { method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${token}`, ...(login ? { "login-customer-id": login } : {}) },
    body: JSON.stringify({ query }) }, "Google Ads");
  return (Array.isArray(batches) ? batches : [batches]).flatMap(b => b?.results || []);
}
export async function googleAdsAccount(f) {
  const [r] = await gaql(f, "SELECT customer.descriptive_name, customer.currency_code, customer.time_zone FROM customer LIMIT 1");
  return { name: r?.customer?.descriptiveName || "", currency: r?.customer?.currencyCode || "" };
}
export async function syncGoogleAds(db, orgId, f, { days = 7 } = {}) {
  const acct = await googleAdsAccount(f);
  const since = ymd(new Date(Date.now() - (days - 1) * 864e5)), until = ymd(new Date());
  const rows = await gaql(f, `SELECT segments.date, campaign.id, campaign.name, metrics.cost_micros, metrics.impressions, metrics.clicks, metrics.conversions, metrics.conversions_value
    FROM campaign WHERE segments.date BETWEEN '${since}' AND '${until}'`);
  let spend = 0;
  for (const r of rows) {
    const s = Number(r.metrics?.costMicros || 0) / 1e6; spend += s;
    await db.q(`insert into ad_spend_daily (org_id, platform, day, campaign_id, campaign_name, spend, impressions, clicks, purchases, purchase_value, currency)
      values ($1,'google',$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict (org_id, platform, day, campaign_id) do update set campaign_name=excluded.campaign_name, spend=excluded.spend, impressions=excluded.impressions,
        clicks=excluded.clicks, purchases=excluded.purchases, purchase_value=excluded.purchase_value, currency=excluded.currency`,
      [orgId, r.segments?.date, String(r.campaign?.id), r.campaign?.name || null, Math.round(s * 100) / 100, Number(r.metrics?.impressions || 0), Number(r.metrics?.clicks || 0),
       Number(r.metrics?.conversions || 0), Number(r.metrics?.conversionsValue || 0), acct.currency || null]);
  }
  // Search terms (for keyword analysis and negative targeting). Best-effort: Performance Max has no search term view.
  let terms = 0, termNote = "";
  try { terms = await syncGoogleSearchTerms(db, orgId, f, since, until); } catch (e) { termNote = ` Search terms not pulled: ${String(e.message || e).slice(0, 120)}`; }
  const cur = acct.currency && acct.currency !== "INR" ? ` (amounts in ${acct.currency})` : "";
  return `${acct.name || "Google Ads account"}: ${rows.length} campaign-day row${rows.length === 1 ? "" : "s"}, ${Math.round(spend).toLocaleString("en-IN")} spent in the last ${days} days${cur}, ${terms} search term row${terms === 1 ? "" : "s"}.${termNote}`;
}

export async function syncGoogleSearchTerms(db, orgId, f, since, until) {
  const rows = await gaql(f, `SELECT segments.date, campaign.id, campaign.name, ad_group.name, search_term_view.search_term, segments.search_term_match_type,
      metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions, metrics.conversions_value
    FROM search_term_view WHERE segments.date BETWEEN '${since}' AND '${until}' AND metrics.impressions > 0`);
  for (const r of rows) {
    const term = String(r.searchTermView?.searchTerm || "").toLowerCase().trim(); if (!term) continue;
    await db.q(`insert into search_terms_ext (org_id, platform, day, campaign_id, campaign_name, ad_group, search_term, match_type, impressions, clicks, spend, conversions, conv_value)
      values ($1,'google',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      on conflict (org_id, platform, day, campaign_id, ad_group, search_term, match_type) do update set campaign_name=excluded.campaign_name, impressions=excluded.impressions,
        clicks=excluded.clicks, spend=excluded.spend, conversions=excluded.conversions, conv_value=excluded.conv_value`,
      [orgId, r.segments?.date, String(r.campaign?.id), r.campaign?.name || null, r.adGroup?.name || "", term, String(r.segments?.searchTermMatchType || "").toLowerCase(),
       Number(r.metrics?.impressions || 0), Number(r.metrics?.clicks || 0), Math.round(Number(r.metrics?.costMicros || 0) / 1e4) / 100,
       Number(r.metrics?.conversions || 0), Number(r.metrics?.conversionsValue || 0)]);
  }
  return rows.length;
}

// ---------- GA4 (service account) ----------
export function parseServiceAccount(raw) {
  let j; try { j = typeof raw === "string" ? JSON.parse(raw) : raw; } catch { throw new Error("The service account key should be the whole JSON file Google gave you."); }
  if (!j?.client_email || !j?.private_key) throw new Error("The service account key is missing client_email or private_key. Paste the whole JSON file.");
  return j;
}
const b64u = v => Buffer.from(typeof v === "string" ? v : JSON.stringify(v)).toString("base64url");
const gaTokens = new Map();
async function gaAccessToken(f) {
  const sa = parseServiceAccount(f.service_account_json), c = gaTokens.get(sa.client_email);
  if (c && c.exp > Date.now()) return c.token;
  const now = Math.floor(Date.now() / 1000);
  const unsigned = `${b64u({ alg: "RS256", typ: "JWT" })}.${b64u({ iss: sa.client_email, scope: GA_SCOPE, aud: TOKEN_URL(), iat: now, exp: now + 3600 })}`;
  let sig; try { sig = crypto.createSign("RSA-SHA256").update(unsigned).sign(sa.private_key).toString("base64url"); }
  catch { throw new Error("The service account's private key could not be read. Paste the JSON file exactly as downloaded."); }
  const j = await call(TOKEN_URL(), { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${sig}` }) }, "Google sign-in");
  gaTokens.set(sa.client_email, { token: j.access_token, exp: Date.now() + 50 * 6e4 });
  return j.access_token;
}
async function runReport(f, body) {
  const pid = String(f.property_id || "").replace(/^properties\//, "").trim();
  if (!/^\d{5,15}$/.test(pid)) throw new Error("The GA4 property ID is a number like 123456789 (GA4 › Admin › Property details), not the G-XXXX measurement ID.");
  const token = await gaAccessToken(f);
  return call(`${GA_URL()}/properties/${pid}:runReport`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }, "Google Analytics");
}
export async function ga4Check(f) {
  const r = await runReport(f, { dateRanges: [{ startDate: "7daysAgo", endDate: "today" }], metrics: [{ name: "sessions" }] });
  return Number(r.rows?.[0]?.metricValues?.[0]?.value || 0);
}
// GA4's default channel groups, mapped to Pulse Navigator's channels
export function gaChannel(group, source, medium) {
  const g = String(group || "").toLowerCase();
  if (g === "direct") return "direct";
  const c = classify({ source, medium });
  if (/paid/.test(g) || g === "cross-network" || g === "display") return c === "meta_ads" || c === "google_ads" ? c : /facebook|instagram|meta/.test(String(source).toLowerCase()) ? "meta_ads" : /google|youtube/.test(String(source).toLowerCase()) ? "google_ads" : "other";
  if (g === "organic social" || g === "organic video") return "social";
  if (g === "organic search" || g === "organic shopping") return "organic_search";
  if (g === "email" || g === "sms" || g === "mobile push notifications") return "email_sms";
  if (g === "referral") return "referral";
  return c === "direct" ? "other" : c;
}
export async function syncGa4(db, orgId, f, { days = 7 } = {}) {
  let offset = 0, n = 0, sessions = 0;
  for (let page = 0; page < 20; page++) {
    const r = await runReport(f, { dateRanges: [{ startDate: `${days - 1}daysAgo`, endDate: "today" }],
      dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }, { name: "sessionSource" }, { name: "sessionMedium" }],
      metrics: [{ name: "sessions" }, { name: "totalUsers" }, { name: "newUsers" }, { name: "ecommercePurchases" }, { name: "purchaseRevenue" }],
      limit: 10000, offset });
    const rows = r.rows || [];
    for (const row of rows) {
      const [d, grp, src, med] = row.dimensionValues.map(x => x.value), m = row.metricValues.map(x => Number(x.value) || 0);
      const day = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`; sessions += m[0]; n++;
      await db.q(`insert into ga_traffic_daily (org_id, day, channel_group, source, medium, channel, sessions, users, new_users, purchases, revenue) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
        on conflict (org_id, day, channel_group, source, medium) do update set channel=excluded.channel, sessions=excluded.sessions, users=excluded.users, new_users=excluded.new_users, purchases=excluded.purchases, revenue=excluded.revenue`,
        [orgId, day, grp || "", src || "", med || "", gaChannel(grp, src, med), m[0], m[1], m[2], m[3], m[4]]);
    }
    offset += rows.length;
    if (!rows.length || offset >= Number(r.rowCount || 0)) break;
  }
  return `${n} row${n === 1 ? "" : "s"}, ${Math.round(sessions).toLocaleString("en-IN")} sessions in the last ${days} days.`;
}
