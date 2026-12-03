-- Shipments from every shipping partner (Velocity, Shiprocket, Delhivery webhooks and uploaded shipping-charges reports),
-- with location, charges and RTO details, linked to Amazon and Shopify orders by order number.
alter table velocity_shipments rename to shipments;
alter index if exists velocity_shipments_org_idx rename to shipments_org_idx;

alter table shipments
  add column source             text not null default 'velocity',   -- velocity, shiprocket, delhivery, upload
  add column location           text,
  add column location_at        timestamptz,
  add column payment_mode       text,          -- COD or Prepaid
  add column cod_amount         numeric(12,2),
  add column weight_kg          numeric(10,3),
  add column charged_weight_kg  numeric(10,3),
  add column zone               text,
  add column freight_charge     numeric(12,2), -- forward shipping charge
  add column cod_charge         numeric(12,2),
  add column rto_charge         numeric(12,2),
  add column other_charge       numeric(12,2), -- weight discrepancy and other extras
  add column total_charge       numeric(12,2), -- as billed by the partner, when given
  add column charges_source     text,          -- webhook or upload
  add column charges_at         timestamptz,
  add column pickup_at          timestamptz,
  add column rto_at             timestamptz,   -- when it first turned RTO
  add column ndr_count          int not null default 0,
  add column order_keys         text[] not null default '{}';  -- order numbers in lower case without '#', to match orders

-- Status group: pending_pickup, in_transit, out_for_delivery, delivered, ndr, rto, returns, cancelled.
-- Partners use different status words, so match by words. Keep in step with statusGroup() in integrations/velocity.js.
create or replace function ship_group(st text, typ text) returns text language sql immutable as $$
  select case
    when typ = 'rto' or lower(coalesce(st, '')) ~ 'rto' then 'rto'
    when typ = 'return' or lower(coalesce(st, '')) ~ 'return|reverse' then 'returns'
    when lower(coalesce(st, '')) ~ 'ndr|undeliver|failed|exception|attempt' then 'ndr'
    when lower(coalesce(st, '')) ~ 'cancel' then 'cancelled'
    when lower(coalesce(st, '')) ~ 'delivered' and lower(coalesce(st, '')) !~ 'out_for|not' then 'delivered'
    when lower(coalesce(st, '')) ~ 'out_for_delivery|ofd' then 'out_for_delivery'
    when lower(coalesce(st, '')) ~ 'transit|picked|shipped|dispatch|manifest|reached|hub' then 'in_transit'
    else 'pending_pickup' end
$$;

create or replace function shipments_order_keys() returns trigger language plpgsql as $$
begin
  new.order_keys := coalesce((select array_agg(distinct k) from (
      select lower(ltrim(btrim(x), '#')) as k from unnest(array[new.order_ref, new.order_display_id, new.order_id]) x) y
    where k is not null and k <> ''), '{}');
  return new;
end $$;
create trigger shipments_order_keys before insert or update of order_ref, order_display_id, order_id on shipments
  for each row execute function shipments_order_keys();
update shipments set order_ref = order_ref;

create index shipments_order_keys_idx on shipments using gin (order_keys);

-- Shipments with their status group and cost. RTO charge: the partner's figure when known, otherwise the forward freight
-- (most partners bill RTO at the forward rate), marked as an estimate.
create view shipment_costs as
select s.*, g.grp,
  case when s.rto_charge is not null then s.rto_charge when g.grp = 'rto' then s.freight_charge end as rto_cost,
  (s.rto_charge is null and g.grp = 'rto' and s.freight_charge is not null) as rto_estimated,
  case when s.total_charge is not null then s.total_charge
       when coalesce(s.freight_charge, s.cod_charge, s.rto_charge, s.other_charge) is not null
       then coalesce(s.freight_charge, 0) + coalesce(s.cod_charge, 0) + coalesce(s.rto_charge, case when g.grp = 'rto' then s.freight_charge end, 0) + coalesce(s.other_charge, 0) end as ship_cost,
  (s.delivered_at is null and s.edd is not null and s.edd < now() and g.grp not in ('delivered', 'rto', 'cancelled', 'returns')) as late
from shipments s cross join lateral (select ship_group(s.status, s.shipment_type) as grp) g;

-- Look up an order by the number a shipping partner sends
create index if not exists shopify_orders_name_key_idx on shopify_orders (org_id, lower(ltrim(name, '#')));
create index if not exists order_items_order_key_idx on order_items (org_id, lower(order_id));
