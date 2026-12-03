// Shipments from shipping partners: turns each partner's webhook into one shipment update, saves uploaded shipping-charges
// reports, and works out courier company names. One row per AWB in the `shipments` table; the newest status wins.
import { parseDate } from "../parsers/util.js";

export const SHIPPING_PLATFORMS = ["velocity", "shiprocket", "delhivery", "justshyp"];
export const SOURCE_NAMES = { velocity: "Velocity", shiprocket: "Shiprocket", delhivery: "Delhivery", justshyp: "JustShyp", upload: "Uploaded report" };

// Same rules as the SQL function ship_group() (migration 009).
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

// Courier company from a service name: "Delhivery Surface 2kg" → "Delhivery", "Bluedart Air" → "Blue Dart"
const COMPANIES = [[/delhivery/i, "Delhivery"], [/x\s*press\s*bees|xpressbees|xb\b/i, "Xpressbees"], [/blue\s*dart/i, "Blue Dart"], [/ekart/i, "Ekart"], [/dtdc/i, "DTDC"],
  [/ecom\s*express/i, "Ecom Express"], [/shadowfax/i, "Shadowfax"], [/amazon/i, "Amazon Shipping"], [/india\s*post|speed\s*post/i, "India Post"], [/smartr/i, "Smartr"],
  [/gati/i, "Gati"], [/professional/i, "The Professional Couriers"], [/dunzo/i, "Dunzo"], [/borzo|wefast/i, "Borzo"], [/porter/i, "Porter"], [/trackon/i, "Trackon"]];
export function courierCompany(carrier) {
  const s = String(carrier || "").trim();
  if (!s) return "Not known yet";
  for (const [re, name] of COMPANIES) if (re.test(s)) return name;
  return s.split(/[\s_-]+/)[0].replace(/^./, c => c.toUpperCase());
}

const str = v => v == null || v === "" || typeof v === "object" ? null : String(v).trim().slice(0, 300) || null;
const get = (o, path) => path.split(".").reduce((a, k) => (a == null ? a : a[k]), o);
const first = (o, paths) => { for (const p of paths) { const v = str(get(o, p)); if (v) return v; } return null; };
const amount = (o, paths) => { for (const p of paths) { const v = get(o, p); if (v == null || v === "") continue; const n = Number(String(v).replace(/[^\d.-]/g, "")); if (Number.isFinite(n)) return Math.round(n * 100) / 100; } return null; };
// "23 05 2026 11:43:52" (Shiprocket) or anything parseDate understands; times without a zone are Indian time
function when(v) {
  const s = str(v); if (!s) return null;
  const m = s.match(/^(\d{2})[ -](\d{2})[ -](\d{4})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  const d = m ? new Date(`${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:${m[6] || "00"}+05:30`) : parseDate(s);
  return d && !isNaN(d) ? d.toISOString() : null;
}
const statusWord = s => s ? s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "") : null;

// Charges a partner may include on a shipment (field names differ; take the first one present)
function chargesOf(d) {
  return {
    freight: amount(d, ["freight_charges", "freight_charge", "forward_charges", "shipping_charges", "shipping_charge", "charges.freight", "charges.forward", "charges.forward_charges", "charges.shipping", "billing.freight_charges"]),
    cod: amount(d, ["cod_charges", "cod_charge", "charges.cod", "charges.cod_charges", "billing.cod_charges"]),
    rto: amount(d, ["rto_charges", "rto_charge", "rto_freight", "charges.rto", "charges.rto_charges", "billing.rto_charges"]),
    other: amount(d, ["other_charges", "extra_charges", "weight_discrepancy_charges", "excess_weight_charges", "charges.other", "charges.weight_discrepancy"]),
    total: amount(d, ["total_charges", "total_charge", "charges.total", "billing.total_charges", "billed_amount"]),
    weight: amount(d, ["dead_weight", "weight", "package_weight", "actual_weight"]),
    charged: amount(d, ["charged_weight", "applied_weight", "billed_weight", "chargeable_weight"]),
    zone: first(d, ["zone", "billing_zone", "charges.zone"]),
    pay: first(d, ["payment_mode", "payment_method", "payment_type"]),
    codAmount: amount(d, ["cod_amount", "collectable_amount", "cod_value"])
  };
}

// One partner webhook body → a shipment update (or null when it isn't a shipment status event)
export function normaliseEvent(platform, body) {
  if (!body || typeof body !== "object") return null;
  let e;
  if (body.data && typeof body.data === "object" && (body.data.tracking_number || body.data.awb || body.data.shipment_id)) {   // Velocity
    const d = body.data, scan = Array.isArray(d.scans) ? d.scans[0] : null;
    e = { d, awb: first(d, ["tracking_number", "awb", "shipment_id"]), shipmentId: first(d, ["shipment_id"]), orderId: first(d, ["order_id"]), orderRef: first(d, ["order_external_id"]),
      orderDisplay: first(d, ["order_display_id"]), status: first(d, ["status"]), subStatus: first(d, ["sub_status"]), carrier: first(d, ["carrier_name", "carrier", "courier_name"]),
      type: first(d, ["shipment_type"]), edd: when(d.estimated_delivery_date), originalEdd: when(d.original_edd), deliveredAt: when(d.delivered_at), trackingUrl: first(d, ["tracking_url"]),
      location: first(d, ["location", "current_location", "scan_location", "last_location", "city"]) || first(scan, ["location", "city"]),
      at: when(body.event_timestamp), eventId: str(body.event_id) };
  } else if (body.Shipment && typeof body.Shipment === "object") {   // Delhivery push
    const s = body.Shipment, st = s.Status || {}, t = String(st.StatusType || "").toUpperCase();
    e = { d: s, awb: first(s, ["AWB", "Waybill"]), orderRef: first(s, ["ReferenceNo", "OrderId"]), status: first(st, ["Status"]), subStatus: first(st, ["Instructions"]), carrier: "Delhivery",
      type: t === "RT" ? "rto" : null, location: first(st, ["StatusLocation"]), at: when(st.StatusDateTime), edd: when(s.ExpectedDeliveryDate || s.PromisedDeliveryDate),
      deliveredAt: t === "DL" && !/rto/i.test(String(st.Status || "")) ? when(st.StatusDateTime) : null };
    if (t === "RT" && !/rto/i.test(e.status || "")) e.status = "RTO " + (e.status || "");
  } else if (body.awb || body.awb_code || body.tracking_number) {   // Shiprocket, JustShyp and other partners that send flat bodies
    const d = body, scan = Array.isArray(d.scans) && d.scans.length ? d.scans[d.scans.length - 1] : null;
    e = { d, awb: first(d, ["awb", "awb_code", "tracking_number"]), shipmentId: first(d, ["shipment_id"]), orderId: first(d, ["sr_order_id"]), orderRef: first(d, ["order_id", "channel_order_id", "order_external_id"]),
      status: first(d, ["current_status", "shipment_status", "status"]), subStatus: first(scan, ["sr-status-label", "activity"]), carrier: first(d, ["courier_name", "carrier_name", "courier"]),
      type: Number(d.is_return) === 1 ? "return" : null, edd: when(d.etd || d.edd), location: first(scan, ["location"]) || first(d, ["current_location", "location"]),
      at: when(d.current_timestamp || d.event_timestamp || scan?.date), eventId: str(d.event_id) };
    if (/delivered/i.test(e.status || "") && !/rto|undeliver|not/i.test(e.status || "")) e.deliveredAt = when(d.delivered_date) || e.at;
  } else return null;
  if (!e.awb) return null;
  e.awb = e.awb.slice(0, 60);
  e.status = statusWord(e.status); e.subStatus = statusWord(e.subStatus) || e.subStatus;
  e.type = e.type ? e.type.toLowerCase() : null;
  e.at = e.at || new Date().toISOString();
  e.charges = chargesOf(e.d);
  e.source = platform;
  return e;
}

// Save one shipment update. Duplicate deliveries of the same event, and events older than the stored one, don't overwrite newer data.
export async function applyShipmentEvent(db, orgId, platform, body) {
  const e = normaliseEvent(platform, body);
  if (!e) return false;
  const group = statusGroup(e.status, e.type), c = e.charges, hasCharges = [c.freight, c.cod, c.rto, c.other, c.total].some(v => v != null);
  const ev = { at: e.at, status: e.status, sub_status: e.subStatus || null, location: e.location || null, event_id: e.eventId || `${e.status}@${e.at}` };
  const moving = ["in_transit", "out_for_delivery", "delivered", "ndr"].includes(group) ? e.at : null;
  await db.q(`insert into shipments as v (org_id, awb, source, shipment_id, order_id, order_ref, order_display_id, status, sub_status, carrier, shipment_type, edd, original_edd, delivered_at, tracking_url,
      first_event_at, last_event_at, history, location, location_at, freight_charge, cod_charge, rto_charge, other_charge, total_charge, weight_kg, charged_weight_kg, zone, payment_mode, cod_amount,
      charges_source, charges_at, pickup_at, rto_at, ndr_count)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$16, jsonb_build_array($17::jsonb), $18, case when $18::text is null then null else $16::timestamptz end,
      $19,$20,$21,$22,$23,$24,$25,$26,$27,$28, case when $29 then 'webhook' end, case when $29 then now() end, $30, case when $31 then $16::timestamptz end, case when $32 then 1 else 0 end)
    on conflict (org_id, awb) do update set
      source = case when v.source = 'upload' then excluded.source else v.source end,
      shipment_id = coalesce(excluded.shipment_id, v.shipment_id), order_id = coalesce(excluded.order_id, v.order_id),
      order_ref = coalesce(excluded.order_ref, v.order_ref), order_display_id = coalesce(excluded.order_display_id, v.order_display_id),
      carrier = coalesce(excluded.carrier, v.carrier), tracking_url = coalesce(excluded.tracking_url, v.tracking_url),
      original_edd = coalesce(v.original_edd, excluded.original_edd), first_event_at = least(v.first_event_at, excluded.first_event_at),
      status        = case when excluded.last_event_at >= v.last_event_at then excluded.status else v.status end,
      sub_status    = case when excluded.last_event_at >= v.last_event_at then excluded.sub_status else v.sub_status end,
      shipment_type = case when excluded.last_event_at >= v.last_event_at then coalesce(excluded.shipment_type, v.shipment_type) else v.shipment_type end,
      edd           = case when excluded.last_event_at >= v.last_event_at then coalesce(excluded.edd, v.edd) else v.edd end,
      location      = case when excluded.location is not null and excluded.last_event_at >= coalesce(v.location_at, '-infinity') then excluded.location else v.location end,
      location_at   = case when excluded.location is not null and excluded.last_event_at >= coalesce(v.location_at, '-infinity') then excluded.location_at else v.location_at end,
      delivered_at  = coalesce(excluded.delivered_at, v.delivered_at),
      last_event_at = greatest(v.last_event_at, excluded.last_event_at),
      freight_charge = coalesce(excluded.freight_charge, v.freight_charge), cod_charge = coalesce(excluded.cod_charge, v.cod_charge),
      rto_charge = coalesce(excluded.rto_charge, v.rto_charge), other_charge = coalesce(excluded.other_charge, v.other_charge), total_charge = coalesce(excluded.total_charge, v.total_charge),
      weight_kg = coalesce(excluded.weight_kg, v.weight_kg), charged_weight_kg = coalesce(excluded.charged_weight_kg, v.charged_weight_kg), zone = coalesce(excluded.zone, v.zone),
      payment_mode = coalesce(excluded.payment_mode, v.payment_mode), cod_amount = coalesce(excluded.cod_amount, v.cod_amount),
      charges_source = coalesce(excluded.charges_source, v.charges_source), charges_at = coalesce(excluded.charges_at, v.charges_at),
      pickup_at = least(v.pickup_at, excluded.pickup_at), rto_at = least(v.rto_at, excluded.rto_at),
      ndr_count = v.ndr_count + case when excluded.ndr_count > 0 and not exists (select 1 from jsonb_array_elements(v.history) h where h->>'event_id' = $33::text) then 1 else 0 end,
      history = case when exists (select 1 from jsonb_array_elements(v.history) h where h->>'event_id' = $33::text) then v.history
        else (select coalesce(jsonb_agg(h order by (h->>'at') desc), '[]'::jsonb) from (select h from jsonb_array_elements(v.history || jsonb_build_array($17::jsonb)) h order by (h->>'at') desc limit 30) x) end`,
    [orgId, e.awb, platform, e.shipmentId || null, e.orderId || null, e.orderRef || null, e.orderDisplay || null, e.status, e.subStatus || null, e.carrier || null,
     e.type, e.edd || null, e.originalEdd || null, e.deliveredAt || null, e.trackingUrl || null, e.at, JSON.stringify(ev), e.location || null,
     c.freight, c.cod, c.rto, c.other, c.total, c.weight, c.charged, c.zone, c.pay, c.codAmount, hasCharges, moving, group === "rto", group === "ndr", ev.event_id]);
  return true;
}

// Uploaded shipping-charges report rows → shipments. Charges in the report replace stored charges; tracking details from webhooks are kept.
export async function saveChargeRows(c, orgId, rows) {
  let n = 0;
  for (const r of rows) {
    await c.query(`insert into shipments as v (org_id, awb, source, order_ref, carrier, status, shipment_type, first_event_at, last_event_at, delivered_at, freight_charge, cod_charge, rto_charge,
        other_charge, total_charge, weight_kg, charged_weight_kg, zone, payment_mode, cod_amount, charges_source, charges_at, pickup_at, rto_at)
      values ($1,$2,'upload',$3,$4,$5,$6,coalesce($7::timestamptz, now()),coalesce($7::timestamptz, now()),$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'upload',now(),$7, case when $19 then coalesce($7::timestamptz, now()) end)
      on conflict (org_id, awb) do update set
        order_ref = coalesce(v.order_ref, excluded.order_ref), carrier = coalesce(v.carrier, excluded.carrier),
        status = coalesce(v.status, excluded.status), shipment_type = coalesce(v.shipment_type, excluded.shipment_type), delivered_at = coalesce(v.delivered_at, excluded.delivered_at),
        freight_charge = coalesce(excluded.freight_charge, v.freight_charge), cod_charge = coalesce(excluded.cod_charge, v.cod_charge), rto_charge = coalesce(excluded.rto_charge, v.rto_charge),
        other_charge = coalesce(excluded.other_charge, v.other_charge), total_charge = coalesce(excluded.total_charge, v.total_charge),
        weight_kg = coalesce(excluded.weight_kg, v.weight_kg), charged_weight_kg = coalesce(excluded.charged_weight_kg, v.charged_weight_kg), zone = coalesce(excluded.zone, v.zone),
        payment_mode = coalesce(v.payment_mode, excluded.payment_mode), cod_amount = coalesce(v.cod_amount, excluded.cod_amount),
        charges_source = 'upload', charges_at = now(), pickup_at = coalesce(v.pickup_at, excluded.pickup_at), rto_at = coalesce(v.rto_at, excluded.rto_at)`,
      [orgId, r.awb, r.orderRef, r.carrier, r.status, r.type, r.at, r.deliveredAt, r.freight, r.cod, r.rto, r.other, r.total, r.weight, r.charged, r.zone, r.pay, r.codAmount, r.isRto]);
    n++;
  }
  return n;
}
