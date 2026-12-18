// Shipping partners: every shipment from Velocity, Shiprocket, Delhivery and uploaded charges reports, and courier performance metrics.
import { z } from "zod";
import { one, many } from "../db.js";
import { requireAuth, requireOrg, HttpError } from "../lib/auth.js";
import { period } from "../lib/period.js";
import { courierCompany, SOURCE_NAMES } from "../integrations/shipments.js";

const GROUPS = ["pending_pickup", "in_transit", "out_for_delivery", "delivered", "ndr", "rto", "returns", "cancelled"];

// The order a shipment belongs to (Shopify by order name or number, Amazon by order ID)
const ORDER_OF = `left join lateral (
    select 'shopify'::text as channel, so.name as order_no, so.order_id as order_key from shopify_orders so
      where so.org_id = s.org_id and (lower(ltrim(so.name, '#')) = any(s.order_keys) or lower(regexp_replace(so.order_id, '^.*/', '')) = any(s.order_keys))
    union all
    select 'amazon', oi.order_id, oi.order_id from order_items oi where oi.org_id = s.org_id and lower(oi.order_id) = any(s.order_keys)
    limit 1) o on true`;

const ListQ = z.object({
  days: z.coerce.number().int().min(1).max(730).default(30),
  group: z.enum(["all", "late", ...GROUPS]).default("all"),
  source: z.string().trim().max(30).default("all"),
  courier: z.string().trim().max(80).default(""),
  q: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(10000).default(1)
});

const pctOf = (a, b) => (b ? a / b : null);

export default async function shippingRoutes(app) {
  // Every shipment, newest first, with charges and the order it belongs to
  app.get("/api/shipping/shipments", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const f = ListQ.parse(req.query || {}), PR = period(req.query, { def: 30, max: 730 }), size = 50;
    const like = f.q ? `%${f.q.replace(/[\\%_]/g, m => "\\" + m)}%` : null;
    const where = `s.org_id = $1 and (s.first_event_at at time zone 'Asia/Kolkata')::date between $2::date and $6::date
      and ($3::text = 'all' or s.source = $3)
      and ($4::text = 'all' or ($4 = 'late' and s.late) or s.grp = $4)
      and ($5::text is null or s.awb ilike $5 or s.carrier ilike $5 or s.order_ref ilike $5 or s.order_display_id ilike $5 or s.location ilike $5)`;
    const args = [req.org.id, PR.from, f.source, f.group, like, PR.to];
    let rows = await many(`select s.awb, s.source, s.carrier, s.status, s.sub_status, s.grp, s.shipment_type, s.location, s.location_at, s.edd, s.delivered_at, s.tracking_url,
        s.first_event_at, s.last_event_at, s.order_ref, s.order_display_id, s.payment_mode, s.freight_charge, s.cod_charge, s.rto_charge, s.other_charge, s.total_charge,
        s.rto_cost, s.rto_estimated, s.ship_cost, s.ndr_count, s.zone, s.charged_weight_kg, s.late, o.channel, o.order_no, o.order_key
      from shipment_costs s ${ORDER_OF} where ${where} order by s.last_event_at desc limit 5000`, args);
    if (f.courier) rows = rows.filter(r => courierCompany(r.carrier) === f.courier);
    const counts = await one(`select count(*)::int as total, ${GROUPS.map(g => `count(*) filter (where s.grp = '${g}')::int as ${g}`).join(", ")}, count(*) filter (where s.late)::int as late,
        coalesce(sum(s.ship_cost), 0) as ship_cost, coalesce(sum(s.rto_cost), 0) as rto_cost
      from shipment_costs s where s.org_id = $1 and (s.first_event_at at time zone 'Asia/Kolkata')::date between $2::date and $4::date and ($3::text = 'all' or s.source = $3)`, [req.org.id, PR.from, f.source, PR.to]);
    const sources = (await many("select distinct source from shipments where org_id = $1 order by 1", [req.org.id])).map(r => ({ id: r.source, name: SOURCE_NAMES[r.source] || r.source }));
    const couriers = [...new Set(rows.map(r => courierCompany(r.carrier)))].sort();
    return { days: PR.days, from: PR.from, to: PR.to, custom: PR.custom, page: f.page, size, total: rows.length, counts, sources, couriers, shipments: rows.slice((f.page - 1) * size, f.page * size).map(r => ({ ...r, company: courierCompany(r.carrier) })) };
  });

  // Courier performance: by courier company (Delhivery, Xpressbees…) or by courier service as the partner names it
  app.get("/api/shipping/metrics", { preHandler: requireAuth }, async req => {
    requireOrg(req);
    const f = z.object({ days: z.coerce.number().int().min(1).max(730).default(30), source: z.string().trim().max(30).default("all"), by: z.enum(["company", "service"]).default("company") }).parse(req.query || {})
    const PR = period(req.query, { def: 30, max: 730 });
    const rows = await many(`select s.source, coalesce(s.carrier, '') as carrier,
        count(*) filter (where s.grp <> 'returns')::int as shipments,
        count(*) filter (where s.grp = 'delivered')::int as delivered,
        count(*) filter (where s.grp = 'rto')::int as rto,
        count(*) filter (where s.grp in ('pending_pickup', 'in_transit', 'out_for_delivery'))::int as in_flight,
        count(*) filter (where s.grp = 'ndr')::int as ndr_open,
        count(*) filter (where s.grp <> 'returns' and (s.ndr_count > 0 or s.grp = 'ndr'))::int as ndr_any,
        count(*) filter (where s.grp = 'cancelled')::int as cancelled,
        count(*) filter (where s.grp = 'returns')::int as returns,
        count(*) filter (where s.late)::int as late,
        count(*) filter (where s.grp = 'delivered' and s.delivered_at is not null)::int as n_days,
        coalesce(sum(extract(epoch from s.delivered_at - coalesce(s.pickup_at, s.first_event_at)) / 86400) filter (where s.grp = 'delivered' and s.delivered_at is not null), 0)::float as sum_days,
        count(*) filter (where s.grp = 'delivered' and s.delivered_at is not null and coalesce(s.original_edd, s.edd) is not null)::int as n_edd,
        count(*) filter (where s.grp = 'delivered' and s.delivered_at < ((date_trunc('day', coalesce(s.original_edd, s.edd) at time zone 'Asia/Kolkata') + interval '1 day') at time zone 'Asia/Kolkata'))::int as on_time,
        count(*) filter (where s.freight_charge is not null)::int as n_freight, coalesce(sum(s.freight_charge), 0)::float as freight,
        count(*) filter (where s.ship_cost is not null)::int as n_cost, coalesce(sum(s.ship_cost), 0)::float as ship_cost,
        coalesce(sum(s.rto_cost), 0)::float as rto_cost, count(*) filter (where s.rto_estimated)::int as rto_estimated,
        count(*) filter (where s.payment_mode ilike 'cod%')::int as cod, count(*) filter (where s.payment_mode ilike 'cod%' and s.grp = 'rto')::int as cod_rto
      from shipment_costs s where s.org_id = $1 and (s.first_event_at at time zone 'Asia/Kolkata')::date between $2::date and $4::date and ($3::text = 'all' or s.source = $3)
      group by 1, 2`, [req.org.id, PR.from, f.source, PR.to]);

    const KEYS = ["shipments", "delivered", "rto", "in_flight", "ndr_open", "ndr_any", "cancelled", "returns", "late", "n_days", "sum_days", "n_edd", "on_time", "n_freight", "freight", "n_cost", "ship_cost", "rto_cost", "rto_estimated", "cod", "cod_rto"];
    const add = (a, r) => { for (const k of KEYS) a[k] = (a[k] || 0) + Number(r[k] || 0); return a; };
    const finish = a => {
      const closed = a.delivered + a.rto;
      return { ...a, deliveredPct: pctOf(a.delivered, closed), rtoPct: pctOf(a.rto, closed), ndrPct: pctOf(a.ndr_any, a.shipments), onTimePct: pctOf(a.on_time, a.n_edd),
        avgDays: a.n_days ? a.sum_days / a.n_days : null, avgFreight: a.n_freight ? a.freight / a.n_freight : null, costPerDelivered: a.delivered && a.n_cost ? a.ship_cost / a.delivered : null,
        codRtoPct: pctOf(a.cod_rto, a.cod) };
    };
    const by = new Map(), sources = new Map(), total = {};
    for (const r of rows) {
      const name = f.by === "service" ? (r.carrier || "Not known yet") : courierCompany(r.carrier);
      const x = by.get(name) || { name, company: courierCompany(r.carrier), services: new Set(), partners: new Set() };
      add(x, r); if (r.carrier) x.services.add(r.carrier); x.partners.add(SOURCE_NAMES[r.source] || r.source); by.set(name, x);
      const s = sources.get(r.source) || { id: r.source, name: SOURCE_NAMES[r.source] || r.source }; add(s, r); sources.set(r.source, s);
      add(total, r);
    }
    const couriers = [...by.values()].map(x => finish({ ...x, services: [...x.services].sort(), partners: [...x.partners].sort() })).sort((a, b) => b.shipments - a.shipments || a.name.localeCompare(b.name));
    const sourceList = (await many("select distinct source from shipments where org_id = $1 order by 1", [req.org.id])).map(r => ({ id: r.source, name: SOURCE_NAMES[r.source] || r.source }));
    if (f.source !== "all" && !sourceList.some(s => s.id === f.source)) throw new HttpError(400, "Unknown shipping partner.");
    return { days: PR.days, from: PR.from, to: PR.to, custom: PR.custom, by: f.by, source: f.source, total: finish({ ...Object.fromEntries(KEYS.map(k => [k, 0])), ...total }), couriers,
      partners: [...sources.values()].map(finish), sources: sourceList };
  });
}
