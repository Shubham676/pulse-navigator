// Runs one JustShyp pull for a brand and records the result on its connection (used by "Sync now" and the job worker).
import { one, q } from "../db.js";
import { decrypt } from "../lib/crypto.js";
import { syncJustShyp } from "./justshyp.js";

export async function runJustShypSync(orgId) {
  const row = await one("select * from integrations where org_id=$1 and platform='justshyp'", [orgId]);
  if (!row) return { ok: false, message: "JustShyp is not connected." };
  const fields = { ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) };
  try {
    const message = await syncJustShyp({ q }, orgId, fields);
    await q("update integrations set last_sync_at=now(), sync_message=$2, status='connected' where id=$1", [row.id, message]);
    return { ok: true, message, lastSyncAt: new Date().toISOString() };
  } catch (e) {
    // The attempt is recorded too, so a broken token is not retried every few minutes
    const message = String(e.message || e).slice(0, 300);
    await q("update integrations set last_sync_at=now(), sync_message=$2, status=case when $3 then 'error' else status end, message=case when $3 then $2 else message end where id=$1",
      [row.id, message, !!e.auth]);
    return { ok: false, message };
  }
}
