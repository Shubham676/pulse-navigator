// JustShyp (app.justshyp.com) seller API client. API: https://backend.justshyp.com/api/v3/... (docs: /api/docs/)
// Auth: header "access-token". Get one in JustShyp under Settings › Shipping › API docs › Rotate key, or sign in with
// the JustShyp email and password (POST generate-token → data["access-token"]).
// Every answer is wrapped as { status, data, responsemsg } (the NDR list uses "response" instead of "data").
import { applyShipmentEvent } from "./shipments.js";

const base = () => process.env.JUSTSHYP_BASE_URL || "https://backend.justshyp.com/";
const TIMEOUT_MS = 20000;
const MAX_PAGES = 20;
const tokens = new Map();   // email → { token, pw, exp }

async function call(method, path, { token, query, body } = {}) {
  const url = new URL(path, base());
  for (const [k, v] of Object.entries(query || {})) if (v != null && v !== "") url.searchParams.set(k, String(v));
  let res;
  try {
    res = await fetch(url, { method, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual",
      headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}), ...(token ? { "access-token": token } : {}) },
      body: body ? JSON.stringify(body) : undefined });
  } catch (e) { throw new Error(e.name === "TimeoutError" ? "JustShyp did not answer within 20 seconds." : "Could not reach JustShyp."); }
  const text = await res.text(); let json = {};
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  const msg = json.responsemsg || json.message || json.detail;
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`JustShyp refused the access-token (${res.status}). Generate a new one in JustShyp under Settings › Shipping › API docs › Rotate key.`), { auth: true });
  if (res.status >= 300 && res.status !== 400) throw new Error(`JustShyp answered with an error (${res.status})${msg ? `: ${msg}` : ""}.`);
  if (res.status === 400 || json.status === false) throw Object.assign(new Error(`JustShyp: ${msg || "the request was refused"}.`), { refused: true });
  return json;
}

export async function justshypToken(f, { fresh = false } = {}) {
  if (f.access_token) return f.access_token;
  if (!f.email || !f.password) throw new Error("Paste the JustShyp API access-token, or enter your JustShyp email and password.");
  const c = tokens.get(f.email);
  if (!fresh && c && c.exp > Date.now() && c.pw === f.password) return c.token;
  let d;
  try { d = await call("POST", "api/v3/generate-token", { body: { email: f.email, password: f.password } }); }
  catch (e) { throw new Error(e.refused || e.auth ? "JustShyp did not accept that email and password." : e.message); }
  const token = d.data?.["access-token"] || d.data?.access_token || d["access-token"];
  if (!token) throw new Error("JustShyp did not issue an access-token for that email and password.");
  tokens.set(f.email, { token, pw: f.password, exp: Date.now() + 12 * 3600e3 });
  return token;
}

// Calls the API, signing in again once if a saved email/password token has expired
async function api(f, method, path, opts = {}) {
  const token = await justshypToken(f);
  try { return await call(method, path, { ...opts, token }); }
  catch (e) {
    if (!e.auth || f.access_token) throw e;
    return call(method, path, { ...opts, token: await justshypToken(f, { fresh: true }) });
  }
}

// "Test connection": the warehouse list is cheap and read-only
export async function justshypTest(f) {
  const d = await api(f, "GET", "api/v3/warehouse-list");
  const n = Array.isArray(d.data) ? d.data.length : 0;
  return `JustShyp accepted the ${f.access_token ? "access-token" : "email and password"}${n ? ` (${n} pickup warehouse${n > 1 ? "s" : ""})` : ""}.`;
}

const pick = (o, keys) => {
  for (const k of keys) { const v = k.split(".").reduce((a, p) => a?.[p], o); if (v != null && v !== "" && typeof v !== "object") return String(v); }
  return "";
};
const listOf = d => {
  for (const c of [d?.data, d?.data?.shipments, d?.data?.results, d?.data?.data, d?.data?.items, d?.response, d?.results, d?.shipments])
    if (Array.isArray(c)) return c;
  return [];
};

// Track up to 50 AWBs. Returns [{ awb, found, status, location, updatedAt, courier, raw }] like velocityTrack.
export async function justshypTrack(f, awbs) {
  const out = [];
  for (const awb of awbs) {
    let d = null;
    try { d = await api(f, "GET", "api/v3/tracking", { query: { awb } }); }
    catch (e) { if (!e.refused) throw e; }
    const data = d?.data && typeof d.data === "object" ? d.data : null;
    const scans = data ? (data.scans || data.tracking_history || data.history || data.activities || data.track || []) : [];
    const last = Array.isArray(scans) && scans.length ? scans[0] : null;
    out.push({ awb, found: !!data,
      status: pick(data, ["current_status", "status", "shipment_status"]) || pick(last, ["status", "activity", "remark"]),
      location: pick(last, ["location", "city", "scan_location"]) || pick(data, ["current_location", "location"]),
      updatedAt: pick(last, ["date", "time", "timestamp", "scan_time", "updated_at"]) || pick(data, ["last_update", "updated_at", "updated_on", "status_time"]),
      courier: pick(data, ["courier_name", "courier", "carrier", "courier_partner"]),
      raw: d?.data ?? null });
  }
  return out;
}

// JustShyp order numbers carry its own ID after the store's: "#1099#45790" is Shopify order #1099
export const channelOrder = v => { const m = String(v || "").match(/^#?([^#]+)#[^#]+$/); return m ? "#" + m[1] : String(v || ""); };

// A JustShyp shipment (from shipment-list or shipments-details) → the flat body applyShipmentEvent understands
export function toShipmentBody(s) {
  const awb = pick(s, ["waybill_number", "awb", "awb_number", "tracking_number"]);
  if (!awb) return null;
  const status = pick(s, ["status", "current_status", "shipment_status"]) || "created";
  const updated = pick(s, ["status_updated_on", "status_time", "updated_on", "updated_at", "last_update", "last_status_time"]);
  const type = pick(s, ["order_type", "shipment_type", "type"]).toLowerCase();
  return {
    awb, shipment_id: pick(s, ["shipment_id", "id"]), order_id: channelOrder(pick(s, ["client_order_id", "channel_order_id", "order_id"])),
    current_status: status, courier_name: pick(s, ["courier_name", "courier", "carrier", "courier_partner", "express_type"]),
    current_timestamp: updated || undefined,
    event_id: `justshyp:${status}${updated ? "@" + updated : ""}`,
    is_return: /reverse|return/.test(type) ? 1 : 0,
    edd: pick(s, ["edd", "expected_delivery_date", "estimated_delivery_date"]) || undefined,
    delivered_date: pick(s, ["delivered_on", "delivered_at", "delivered_date"]) || undefined,
    current_location: pick(s, ["current_location", "location"]) || undefined,
    payment_mode: pick(s, ["payment_mode"]) || undefined,
    cod_amount: s.cod_amount, freight_charges: s.freight_charges ?? s.shipping_charges ?? s.freight_charge, cod_charges: s.cod_charges, rto_charges: s.rto_charges,
    total_charges: s.total_charges ?? s.total_charge, weight: s.weight, charged_weight: s.charged_weight ?? s.applied_weight, zone: s.zone
  };
}

// Pull every shipment JustShyp lists (and recent NDRs) into the shipments table. Returns a short summary.
export async function syncJustShyp(db, orgId, f) {
  let n = 0, pages = 0;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const d = await api(f, "GET", "api/v3/shipment-list", { query: page > 1 ? { page } : {} });
    const rows = listOf(d);
    pages++;
    for (const s of rows) { const b = toShipmentBody(s); if (b && await applyShipmentEvent(db, orgId, "justshyp", b)) n++; }
    const p = d.data && !Array.isArray(d.data) ? d.data : d;
    const more = p?.next || (p?.total_pages && page < Number(p.total_pages)) || (p?.last_page && page < Number(p.last_page));
    if (!rows.length || !more) break;
  }
  // NDRs of the last 30 days: marks each shipment NDR (or RTO) with the NDR reason and time
  let ndr = 0;
  const to = new Date(), from = new Date(Date.now() - 30 * 864e5), ymd = x => x.toISOString().slice(0, 10);
  for (const ndr_type of ["initiated", "rto"]) {
    let d;
    try { d = await api(f, "GET", "api/v3/ndr-shipments", { query: { ndr_type, from_date: ymd(from), to_date: ymd(to) } }); }
    catch (e) { if (e.refused) continue; throw e; }
    for (const r of listOf(d)) {
      const awb = pick(r, ["waybill_number", "awb"]);
      if (!awb) continue;
      const at = pick(r, ["ndr_time", "ofd_time"]);
      const status = ndr_type === "rto" ? "rto_initiated" : "ndr_raised";
      await applyShipmentEvent(db, orgId, "justshyp", { awb, order_id: channelOrder(pick(r, ["channel_order_id", "client_order_id"])) || undefined, current_status: status,
        current_timestamp: at || undefined, event_id: `justshyp:${status}@${at || awb}`, scans: pick(r, ["ndr_reason"]) ? [{ activity: pick(r, ["ndr_reason"]) }] : undefined });
      ndr++;
    }
  }
  return `${n} shipment${n === 1 ? "" : "s"} synced from JustShyp${pages > 1 ? ` (${pages} pages)` : ""}${ndr ? `, ${ndr} NDR/RTO update${ndr === 1 ? "" : "s"}` : ""}.`;
}
