// All orders: Amazon (order report / SP-API) and Shopify orders in one list, newest first.
// Status is normalised to: open, shipped, cancelled, returned (Amazon return or Shopify refund).
import { z } from "zod";
import { one, many } from "../db.js";
import { requireAuth, requireOrg, canEdit, HttpError } from "../lib/auth.js";
import { decrypt } from "../lib/crypto.js";
import { SOURCE_NAMES } from "../integrations/shipments.js";
import { parseDate } from "../parsers/util.js";

const Q = z.object({
  channel: z.enum(["all", "amazon", "shopify"]).default("all"),
  status: z.enum(["all", "open", "shipped", "cancelled", "returned"]).default("all"),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  ship: z.enum(["all", "none", "pending_pickup", "in_transit", "out_for_delivery", "delivered", "ndr", "rto", "late"]).default("all"),
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  size: z.coerce.number().int().min(10).max(200).default(50),
  format: z.enum(["json", "csv"]).default("json")
});

// One row per order from each channel; $1 org, $2 from date, $3 to date (IST calendar days, inclusive)
const ORDERS = `
with amz as (
  select 'amazon'::text as channel, oi.order_id as id, oi.order_id as order_no, min(oi.purchased_at) as placed_at,
    case when bool_and(oi.status = 'Cancelled') then 'cancelled'
         when exists (select 1 from returns r where r.org_id = oi.org_id and r.order_id = oi.order_id) then 'returned'
         when bool_or(oi.status in ('Shipped', 'Shipping', 'Delivered')) then 'shipped'
         else 'open' end as status,
    string_agg(distinct oi.status, ', ') as detail,
    max(oi.fulfillment) as fulfillment, null::text as payment,
    sum(oi.quantity)::int as units, sum(oi.item_price) as amount,
    string_agg(oi.sku, ', ' order by oi.sku) as items,
    max(oi.ship_city) as city, max(oi.ship_state) as state, array[lower(oi.order_id)] as keys
  from order_items oi
  where oi.org_id = $1 and ($2::date is null or oi.purchased_at >= ($2::date::timestamp at time zone 'Asia/Kolkata'))
    and ($3::date is null or oi.purchased_at < (($3::date + 1)::timestamp at time zone 'Asia/Kolkata'))
  group by oi.org_id, oi.order_id
),
shp as (
  select 'shopify'::text, o.order_id, o.name, o.created_at,
    case when o.cancelled_at is not null then 'cancelled'
         when coalesce(o.financial_status, '') = 'REFUNDED' or (o.refunded > 0 and o.refunded >= o.total) then 'returned'
         when o.fulfillment_status = 'FULFILLED' then 'shipped'
         else 'open' end,
    concat_ws(' · ', initcap(replace(lower(o.financial_status), '_', ' ')), initcap(replace(lower(o.fulfillment_status), '_', ' '))),
    null::text, case when o.is_cod then 'COD' else 'Prepaid' end,
    coalesce(l.units, 0), o.total, l.items, o.ship_city, o.ship_state,
    array[lower(ltrim(o.name, '#')), lower(regexp_replace(o.order_id, '^.*/', ''))]
  from shopify_orders o
  left join lateral (select sum(x.quantity)::int as units, string_agg(coalesce(nullif(x.sku, ''), x.title), ', ' order by x.sku) as items
                     from shopify_order_lines x where x.org_id = o.org_id and x.order_id = o.order_id) l on true
  where o.org_id = $1 and ($2::date is null or o.created_at >= ($2::date::timestamp at time zone 'Asia/Kolkata'))
    and ($3::date is null or o.created_at < (($3::date + 1)::timestamp at time zone 'Asia/Kolkata'))
),
allo as (select * from amz union all select * from shp),
-- Shipping partner data: the latest shipment for tracking, and the cost of every shipment for the order (forward, RTO, reverse pickup)
withship as (
  select a.*, t.awb, t.carrier, t.source as ship_source, t.grp as ship_group, t.status as ship_status, t.location, t.location_at, t.edd, t.delivered_at, t.tracking_url, coalesce(t.late, false) as late,
    c.shipments, c.freight, c.ship_cost, c.rto_cost, c.rto_estimated
  from allo a
  left join lateral (select x.* from shipment_costs x where x.org_id = $1 and x.order_keys && a.keys
                     order by (x.grp = 'returns'), x.first_event_at desc limit 1) t on true
  left join lateral (select count(*)::int as shipments, sum(x.freight_charge) as freight, sum(x.ship_cost) as ship_cost, sum(x.rto_cost) as rto_cost, bool_or(x.rto_estimated) as rto_estimated
                     from shipment_costs x where x.org_id = $1 and x.order_keys && a.keys) c on true
)
select * from withship
where ($4::text = 'all' or channel = $4) and ($5::text = 'all' or status = $5)
  and ($6::text is null or order_no ilike $6 or items ilike $6 or city ilike $6 or state ilike $6 or awb ilike $6 or carrier ilike $6)
  and ($7::text = 'all' or ($7 = 'none' and awb is null) or ($7 = 'late' and late) or ship_group = $7)`;

const SHIP_COLS = `awb, source, carrier, status, sub_status, grp, shipment_type, location, location_at, edd, original_edd, delivered_at, pickup_at, rto_at, ndr_count, tracking_url,
  first_event_at, last_event_at, history, payment_mode, cod_amount, weight_kg, charged_weight_kg, zone, freight_charge, cod_charge, rto_charge, other_charge, total_charge,
  rto_cost, rto_estimated, ship_cost, charges_source, charges_at, late`;
const shipmentsFor = (orgId, keys) => many(`select ${SHIP_COLS} from shipment_costs where org_id = $1 and order_keys && $2::text[] order by first_event_at`, [orgId, keys]);

const csvCell = v => { const s = v == null ? "" : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };

export default async function orderRoutes(app) {
  app.get("/api/orders", { preHandler: requireAuth }, async (req, reply) => {
    requireOrg(req);
    const f = Q.parse(req.query || {});
    if (f.from && f.to && f.from > f.to) throw new HttpError(400, "The start date is after the end date.");
    const args = [req.org.id, f.from || null, f.to || null, f.channel, f.status, f.q ? `%${f.q.replace(/[\\%_]/g, m => "\\" + m)}%` : null, f.ship];

    if (f.format === "csv") {
      const rows = await many(`${ORDERS} order by placed_at desc limit 100000`, args);
      const head = ["Channel", "Order", "Placed (IST)", "Status", "Channel status", "Fulfilment", "Payment", "Units", "Amount (INR)", "Items", "City", "State",
        "AWB", "Shipping partner", "Courier", "Shipment status", "Current location", "Expected delivery", "Delivered", "Freight (INR)", "RTO charge (INR)", "RTO charge estimated", "Total shipping cost (INR)", "Shipments"];
      const ist = d => new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
      const body = [head, ...rows.map(r => [r.channel === "amazon" ? "Amazon" : "Shopify", r.order_no, ist(r.placed_at), r.status, r.detail, r.fulfillment, r.payment, r.units, Number(r.amount || 0).toFixed(2), r.items, r.city, r.state,
        r.awb, SOURCE_NAMES[r.ship_source] || r.ship_source, r.carrier, r.ship_status && r.ship_status.replace(/_/g, " "), r.location, r.edd && ist(r.edd), r.delivered_at && ist(r.delivered_at),
        r.freight == null ? "" : Number(r.freight).toFixed(2), r.rto_cost == null ? "" : Number(r.rto_cost).toFixed(2), r.rto_estimated ? "yes" : "", r.ship_cost == null ? "" : Number(r.ship_cost).toFixed(2), r.shipments || 0])]
        .map(r => r.map(csvCell).join(",")).join("\n");
      reply.header("content-type", "text/csv; charset=utf-8").header("content-disposition", `attachment; filename="orders-${f.from || "all"}-to-${f.to || "today"}.csv"`);
      return "﻿" + body;
    }

    const [rows, sum, channels] = await Promise.all([
      many(`${ORDERS} order by placed_at desc, order_no limit ${f.size} offset ${(f.page - 1) * f.size}`, args),
      one(`select count(*)::int as orders, coalesce(sum(units), 0)::int as units,
              coalesce(sum(amount) filter (where status not in ('cancelled', 'returned')), 0) as amount,
              count(*) filter (where status = 'open')::int as open, count(*) filter (where status = 'shipped')::int as shipped,
              count(*) filter (where status = 'cancelled')::int as cancelled, count(*) filter (where status = 'returned')::int as returned,
              count(*) filter (where channel = 'amazon')::int as amazon, count(*) filter (where channel = 'shopify')::int as shopify,
              count(*) filter (where awb is not null)::int as with_awb, count(*) filter (where ship_group = 'delivered')::int as delivered,
              count(*) filter (where ship_group in ('in_transit', 'out_for_delivery', 'pending_pickup'))::int as moving, count(*) filter (where ship_group = 'ndr')::int as ndr,
              count(*) filter (where ship_group = 'rto')::int as rto, count(*) filter (where late)::int as late,
              coalesce(sum(ship_cost), 0) as ship_cost, coalesce(sum(rto_cost), 0) as rto_cost, count(*) filter (where ship_cost is not null)::int as costed
            from (${ORDERS}) t`, args),
      one(`select exists (select 1 from order_items where org_id = $1) as amazon, exists (select 1 from shopify_orders where org_id = $1) as shopify,
             exists (select 1 from shipments where org_id = $1) as shipments`, [req.org.id])
    ]);
    return { orders: rows, page: f.page, size: f.size, total: sum.orders, summary: sum, channels };
  });

  // Latest location of a Velocity or JustShyp shipment, asked from the partner now (webhooks only send a location with some status changes)
  app.post("/api/shipments/:awb/locate", { preHandler: requireAuth }, async req => {
    requireOrg(req); canEdit(req);
    const s = await one("select awb, source from shipments where org_id = $1 and awb = $2", [req.org.id, String(req.params.awb)]);
    if (!s) throw new HttpError(404, "Shipment not found.");
    const partner = s.source === "justshyp" ? "justshyp" : "velocity", name = partner === "justshyp" ? "JustShyp" : "Velocity";
    const row = await one("select * from integrations where org_id = $1 and platform = $2", [req.org.id, partner]);
    if (!row) throw new HttpError(400, `Connect ${name} to look up live locations. Other partners update the location with each webhook.`);
    const track = partner === "justshyp" ? (await import("../integrations/justshyp.js")).justshypTrack : (await import("../integrations/velocity.js")).velocityTrack;
    let t;
    try { [t] = await track({ ...row.settings, ...(row.secrets_enc ? decrypt(row.secrets_enc) : {}) }, [s.awb]); }
    catch (e) { throw new HttpError(502, e.message); }
    if (!t?.found) throw new HttpError(404, `${name} has no tracking for this AWB.`);
    const at = parseDate(t.updatedAt) || new Date();
    if (t.location) await one("update shipments set location = $3, location_at = $4, carrier = coalesce(carrier, nullif($5, '')) where org_id = $1 and awb = $2 returning awb", [req.org.id, s.awb, t.location.slice(0, 300), at, t.courier || ""]);
    return { awb: s.awb, location: t.location || null, locationAt: at, status: t.status || null };
  });

  // The items in one order
  app.get("/api/orders/:channel/:id", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const { channel, id } = req.params;
    if (channel === "amazon") {
      const lines = await many(`select oi.sku, coalesce(p.name, '') as title, oi.quantity, oi.item_price as amount, oi.item_tax as tax, oi.shipping_price as shipping,
          oi.promo_discount as discount, oi.status, oi.fulfillment, oi.ship_service, oi.purchased_at
        from order_items oi left join products p on p.org_id = oi.org_id and p.sku = oi.sku
        where oi.org_id = $1 and oi.order_id = $2 order by oi.sku`, [req.org.id, id]);
      if (!lines.length) throw new HttpError(404, "Order not found.");
      const returns = await many("select sku, returned_at, quantity, refund_amount, reason from returns where org_id = $1 and order_id = $2 order by returned_at", [req.org.id, id]);
      const shipTo = await one("select max(ship_city) as city, max(ship_state) as state, max(ship_postal) as postal from order_items where org_id = $1 and order_id = $2", [req.org.id, id]);
      return { channel, orderNo: id, lines, returns, shipTo, shipments: await shipmentsFor(req.org.id, [id.toLowerCase()]) };
    }
    if (channel === "shopify") {
      const o = await one(`select name, created_at, financial_status, fulfillment_status, cancelled_at, payment, is_cod, subtotal, shipping, tax, discounts, total, refunded,
          discount_codes, ship_city, ship_state, ship_postal from shopify_orders where org_id = $1 and order_id = $2`, [req.org.id, id]);
      if (!o) throw new HttpError(404, "Order not found.");
      const lines = await many(`select sku, title, quantity, ordered_qty, unit_price, line_total as amount, discount, tax
        from shopify_order_lines where org_id = $1 and order_id = $2 order by sku`, [req.org.id, id]);
      return { channel, orderNo: o.name, order: o, lines, shipments: await shipmentsFor(req.org.id, [o.name.replace(/^#/, "").toLowerCase(), id.replace(/^.*\//, "").toLowerCase()]) };
    }
    throw new HttpError(404, "Unknown channel.");
  });
}
