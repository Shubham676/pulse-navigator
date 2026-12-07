// Runs one Meta Ads pull for a brand and records the result on its connection (used by "Sync now", after connecting, and the job worker).
import { one, q } from "../db.js";
import { decrypt } from "../lib/crypto.js";
import { syncMetaAds } from "./meta-ads.js";

export async function runMetaAdsSync(orgId) {
  const row = await one("select * from integrations where org_id=$1 and platform='meta_ads'", [orgId]);
  if (!row) return { ok: false, message: "Meta Ads is not connected." };
  const fields = { ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) };
  // First pull goes back 90 days; later pulls refresh the last 7 days (Meta keeps adjusting recent results)
  const days = row.last_sync_at ? 7 : 90;
  try {
    const message = await syncMetaAds({ q }, orgId, fields, { days });
    await q("update integrations set last_sync_at=now(), sync_message=$2, status='connected' where id=$1", [row.id, message]);
    return { ok: true, message, lastSyncAt: new Date().toISOString() };
  } catch (e) {
    const message = String(e.message || e).slice(0, 300);
    await q("update integrations set last_sync_at=now(), sync_message=$2, status=case when $3 then 'error' else status end, message=case when $3 then $2 else message end where id=$1",
      [row.id, message, !!e.auth]);
    return { ok: false, message };
  }
}
