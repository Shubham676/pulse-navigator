// Velocity Shipping (dashboard.velocity.in) API client. API: https://shazam.velocity.in/custom/api/v1/...
// Sign in with the API username and password (POST auth-token → { token }, valid about a day),
// or with an API key from the Velocity dashboard. Calls send "Authorization: Bearer <token>".
const base = () => process.env.VELOCITY_BASE_URL || "https://shazam.velocity.in/";
const TIMEOUT_MS = 20000;
const tokens = new Map();   // username → { token, exp }

async function post(path, body, token) {
  let res;
  try {
    res = await fetch(new URL(path, base()), { method: "POST", signal: AbortSignal.timeout(TIMEOUT_MS), redirect: "manual",
      headers: { "content-type": "application/json", ...(token ? { authorization: token.startsWith("Bearer ") ? token : `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  } catch (e) { throw new Error(e.name === "TimeoutError" ? "Velocity did not answer within 20 seconds." : "Could not reach Velocity."); }
  const text = await res.text(); let json = {};
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  if (res.status === 401 || res.status === 403) throw Object.assign(new Error(`Velocity refused the credentials (${res.status}). Check the API username and password, or the API key.`), { auth: true });
  if (res.status >= 300) throw new Error(`Velocity answered with an error (${res.status})${json.message ? `: ${json.message}` : ""}.`);
  return json;
}

export async function velocityToken(f, { fresh = false } = {}) {
  if (f.api_key) return f.api_key;
  if (!f.username || !f.password) throw new Error("Enter the Velocity API username and password, or an API key.");
  const c = tokens.get(f.username);
  if (!fresh && c && c.exp > Date.now() && c.pw === f.password) return c.token;
  const d = await post("custom/api/v1/auth-token", { username: f.username, password: f.password });
  const token = d.token || d.data?.token || d.result?.token;
  if (!token) throw new Error(`Velocity did not accept the API username and password${d.message ? ` (${d.message})` : ""}.`);
  tokens.set(f.username, { token, pw: f.password, exp: Date.now() + 20 * 3600e3 });
  return token;
}

// Track up to 50 AWBs. Returns [{ awb, status, location, updatedAt, courier, raw }].
export async function velocityTrack(f, awbs) {
  let tok = await velocityToken(f), d;
  try { d = await post("custom/api/v1/order-tracking", { awbs }, tok); }
  catch (e) { if (!e.auth || f.api_key) throw e; tok = await velocityToken(f, { fresh: true }); d = await post("custom/api/v1/order-tracking", { awbs }, tok); }
  let c = d?.result ?? d?.payload ?? d?.data ?? d;
  const map = {};
  if (Array.isArray(c)) c.forEach((e, i) => { map[String(e?.awb || e?.awb_code || e?.tracking_number || awbs[i])] = e; });
  else if (c && typeof c === "object") { if (c.awb || c.awb_code || c.tracking_number) map[String(c.awb || c.awb_code || c.tracking_number)] = c; else Object.assign(map, c); }
  const pick = (o, keys) => { for (const k of keys) { const v = k.split(".").reduce((a, p) => a?.[p], o); if (v != null && v !== "" && typeof v !== "object") return String(v); } return ""; };
  return awbs.map(awb => {
    const r = map[awb] && typeof map[awb] === "object" ? map[awb] : null;
    const data = r?.tracking_data || r;
    const scans = data?.shipment_track_activities || data?.scans || data?.tracking_history || data?.activities || [];
    const last = Array.isArray(scans) && scans.length ? scans[0] : null;
    return { awb, found: !!r,
      status: pick(data, ["current_status", "shipment_status", "status", "shipment_track.0.current_status", "track_status"]) || pick(last, ["activity", "status", "sr-status-label"]),
      location: pick(last, ["location", "city"]) || pick(data, ["current_location", "location"]),
      updatedAt: pick(last, ["date", "timestamp", "updated_at"]) || pick(data, ["updated_at", "last_update", "current_timestamp"]),
      courier: pick(data, ["courier_name", "carrier", "courier", "shipment_track.0.courier_name"]),
      raw: r };
  });
}

// Webhook: save a Velocity "status_change" event as the shipment's latest status.
// Duplicate deliveries (same event_id) and events older than the stored one don't overwrite newer data.
export async function applyVelocityEvent(db, orgId, body) {
  const d = body?.data;
  if (!d || typeof d !== "object") return false;
  const awb = String(d.tracking_number || d.awb || d.shipment_id || "").trim().slice(0, 60);
  if (!awb) return false;
  const ts = v => { const t = v ? new Date(v) : null; return t && !isNaN(t) ? t.toISOString() : null; };
  const s = v => v == null || v === "" ? null : String(v).slice(0, 300);
  const at = ts(body.event_timestamp) || new Date().toISOString();
  const status = s(d.status)?.toLowerCase().replace(/\s+/g, "_") || null;
  const ev = { at, status, sub_status: s(d.sub_status), event_id: s(body.event_id) };
  await db.q(`insert into velocity_shipments as v (org_id, awb, shipment_id, order_id, order_ref, order_display_id, status, sub_status, carrier, shipment_type, edd, original_edd, delivered_at, tracking_url, first_event_at, last_event_at, history)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$15, jsonb_build_array($16::jsonb))
    on conflict (org_id, awb) do update set
      shipment_id = coalesce(excluded.shipment_id, v.shipment_id), order_id = coalesce(excluded.order_id, v.order_id),
      order_ref = coalesce(excluded.order_ref, v.order_ref), order_display_id = coalesce(excluded.order_display_id, v.order_display_id),
      carrier = coalesce(excluded.carrier, v.carrier), tracking_url = coalesce(excluded.tracking_url, v.tracking_url),
      original_edd = coalesce(v.original_edd, excluded.original_edd), first_event_at = least(v.first_event_at, excluded.first_event_at),
      status        = case when excluded.last_event_at >= v.last_event_at then excluded.status else v.status end,
      sub_status    = case when excluded.last_event_at >= v.last_event_at then excluded.sub_status else v.sub_status end,
      shipment_type = case when excluded.last_event_at >= v.last_event_at then coalesce(excluded.shipment_type, v.shipment_type) else v.shipment_type end,
      edd           = case when excluded.last_event_at >= v.last_event_at then coalesce(excluded.edd, v.edd) else v.edd end,
      delivered_at  = coalesce(excluded.delivered_at, v.delivered_at),
      last_event_at = greatest(v.last_event_at, excluded.last_event_at),
      history = case when $17::text is not null and exists (select 1 from jsonb_array_elements(v.history) e where e->>'event_id' = $17::text) then v.history
        else (select coalesce(jsonb_agg(e order by (e->>'at') desc), '[]'::jsonb) from (select e from jsonb_array_elements(v.history || jsonb_build_array($16::jsonb)) e order by (e->>'at') desc limit 30) x) end`,
    [orgId, awb, s(d.shipment_id), s(d.order_id), s(d.order_external_id), s(d.order_display_id), status, s(d.sub_status), s(d.carrier_name || d.carrier),
     s(d.shipment_type)?.toLowerCase() || null, ts(d.estimated_delivery_date), ts(d.original_edd), ts(d.delivered_at), s(d.tracking_url), at, JSON.stringify(ev), ev.event_id]);
  return true;
}

// Groups for the shipments page. Velocity status codes vary, so match by words.
export function statusGroup(status, type) {
  const x = String(status || "").toLowerCase();
  if (type === "rto" || /rto/.test(x)) return "rto";
  if (type === "return" || /return|reverse/.test(x)) return "returns";
  if (/ndr|undeliver|failed|exception|attempt/.test(x)) return "ndr";
  if (/cancel/.test(x)) return "cancelled";
  if (/delivered/.test(x) && !/out_for|not/.test(x)) return "delivered";
  if (/out_for_delivery|ofd/.test(x)) return "out_for_delivery";
  if (/transit|picked|shipped|dispatch|manifest|reached|hub/.test(x)) return "in_transit";
  return "pending_pickup";   // created, pickup scheduled and anything not yet moving
}
