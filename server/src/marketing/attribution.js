// Works out which marketing channel a Shopify order came from.
// Sources, in order: UTM tags saved on the order by the checkout (Razorpay Magic Checkout and others save
// utm_source etc. and rzp_3p_utm as order attributes), Shopify's last and first visit (UTM tags, referrer, source).
export const CHANNELS = [
  ["meta_ads", "Meta ads (Facebook, Instagram)"], ["google_ads", "Google ads"], ["amazon_ads", "Amazon ads"],
  ["social", "Social (organic)"], ["organic_search", "Search (organic)"], ["email_sms", "Email, SMS and WhatsApp"],
  ["referral", "Other websites"], ["direct", "Direct and unknown"], ["marketplace", "Amazon (organic)"], ["other", "Other"]
];
export const CHANNEL_NAME = Object.fromEntries(CHANNELS);

const clean = v => { const s = v == null ? "" : String(v).trim(); return !s || /^\((direct|none|not set)\)$/i.test(s) ? null : s.slice(0, 200); };
function parseRzp(v) {          // "utm_source:facebook||utm_medium:paid||utm_campaign:123"
  const o = {};
  for (const part of String(v || "").split("||")) { const i = part.indexOf(":"); if (i > 0) o[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim(); }
  return o;
}
const host = u => { try { return new URL(u).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };

export function classify({ source, medium, referrer, gclid, fbclid, shopSource }) {
  const s = String(source || "").toLowerCase(), m = String(medium || "").toLowerCase(), h = host(referrer);
  const paid = /paid|cpc|ppc|cpm|ads?$|display|retarget|remarket|sponsored|paid_social|paidsocial/.test(m);
  if (/facebook|^fb$|instagram|^ig$|meta|messenger|audience_network/.test(s)) return paid || fbclid && !m ? "meta_ads" : "social";
  if (/google|adwords|^gads$|youtube|^yt$/.test(s)) return paid || gclid ? "google_ads" : /youtube|^yt$/.test(s) ? "social" : "organic_search";
  if (/bing|microsoft|yahoo|duckduckgo/.test(s)) return paid ? "other" : "organic_search";
  if (/email|newsletter|klaviyo|mailchimp|omnisend|sms|whatsapp|wati|interakt|gallabox|aisensy|limechat|push/.test(s + " " + m)) return "email_sms";
  if (s) return paid ? "other" : /social|linkedin|twitter|^x$|pinterest|snapchat|telegram|reddit|quora|threads|sharechat|moj/.test(s + " " + m) ? "social" : "referral";
  if (gclid) return "google_ads";
  if (fbclid) return "meta_ads";
  if (h) {
    if (/(^|\.)google\.|bing\.com|yahoo\.|duckduckgo/.test(h)) return "organic_search";
    if (/facebook\.com|instagram\.com|fb\.me|t\.co$|twitter\.com|x\.com|linkedin|pinterest|youtube|whatsapp|wa\.me|snapchat|threads/.test(h)) return "social";
    if (!/dumbledo|shopify|myshopify|razorpay|paytm|phonepe|gpay|upi/.test(h)) return "referral";
  }
  if (shopSource && !/^web$|^\d+$|online/i.test(shopSource)) return "other";   // POS, draft orders, other sales channels
  return "direct";
}

// o: a Shopify Admin GraphQL order with customAttributes and customerJourneySummary
export function attributeOrder(o) {
  const attrs = Object.fromEntries((o.customAttributes || []).map(a => [String(a.key || "").toLowerCase(), a.value]));
  const rzp = parseRzp(attrs.rzp_3p_utm);
  const last = o.customerJourneySummary?.lastVisit, first = o.customerJourneySummary?.firstVisit;
  const pick = k => clean(attrs["utm_" + k]) || clean(rzp["utm_" + k]) || clean(last?.utmParameters?.[k]) || clean(first?.utmParameters?.[k]);
  const r = { utm_source: pick("source"), utm_medium: pick("medium"), utm_campaign: pick("campaign"), utm_content: pick("content"), utm_term: pick("term"),
    referrer: clean(last?.referrerUrl) || clean(first?.referrerUrl) };
  // Shopify's own visit source ("Instagram", "Google", "direct") when there are no UTM tags
  const visitSource = clean(last?.source) || clean(first?.source);
  r.channel = classify({ source: r.utm_source || (visitSource && !/^direct$/i.test(visitSource) ? visitSource : null), medium: r.utm_medium, referrer: r.referrer,
    gclid: attrs.gclid || /[?&]gclid=/.test(last?.landingPage || ""), fbclid: attrs.fbclid || /[?&]fbclid=/.test(last?.landingPage || ""), shopSource: o.sourceName });
  return r;
}
