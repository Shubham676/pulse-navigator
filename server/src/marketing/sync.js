// Runs one pull for an ad or analytics platform and records the result on its connection
// (used by "Sync now", straight after connecting, and the job worker every few hours).
import { one, q } from "../db.js";
import { decrypt } from "../lib/crypto.js";

export const AD_SYNCERS = {
  meta_ads: async () => (await import("./meta-ads.js")).syncMetaAds,
  google_ads: async () => (await import("./google.js")).syncGoogleAds,
  ga4: async () => (await import("./google.js")).syncGa4,
  razorpay: async () => (await import("../integrations/razorpay.js")).syncRazorpay
};
const NAMES = { meta_ads: "Meta Ads", google_ads: "Google Ads", ga4: "Google Analytics", razorpay: "Razorpay" };

export async function runAdSync(platform, orgId) {
  if (!AD_SYNCERS[platform]) return { ok: false, message: "Unknown platform." };
  const row = await one("select * from integrations where org_id=$1 and platform=$2", [orgId, platform]);
  if (!row) return { ok: false, message: `${NAMES[platform]} is not connected.` };
  const fields = { ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) };
  // First pull goes back 90 days; later pulls refresh the last 7 days (platforms keep adjusting recent results)
  const days = row.last_sync_at ? 7 : 90;
  try {
    const message = await (await AD_SYNCERS[platform]())({ q }, orgId, fields, { days });
    await q("update integrations set last_sync_at=now(), sync_message=$2, status='connected' where id=$1", [row.id, message]);
    return { ok: true, message, lastSyncAt: new Date().toISOString() };
  } catch (e) {
    const message = String(e.message || e).slice(0, 300);
    await q("update integrations set last_sync_at=now(), sync_message=$2, status=case when $3 then 'error' else status end, message=case when $3 then $2 else message end where id=$1",
      [row.id, message, !!e.auth]);
    return { ok: false, message };
  }
}
