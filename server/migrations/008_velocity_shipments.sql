-- Live shipments from Velocity Shipping webhooks (one row per AWB, latest status wins).
create table if not exists velocity_shipments (
  id                bigserial primary key,
  org_id            bigint not null references orgs(id) on delete cascade,
  awb               text not null,
  shipment_id       text,
  order_id          text,
  order_ref         text,        -- your store's order reference (order_external_id)
  order_display_id  text,
  status            text,
  sub_status        text,
  carrier           text,
  shipment_type     text,        -- forward, return, rto
  edd               timestamptz,
  original_edd      timestamptz,
  delivered_at      timestamptz,
  tracking_url      text,
  first_event_at    timestamptz not null default now(),
  last_event_at     timestamptz not null default now(),
  history           jsonb not null default '[]',   -- newest first, last 30: [{ at, status, sub_status, event_id }]
  unique (org_id, awb)
);
create index if not exists velocity_shipments_org_idx on velocity_shipments (org_id, last_event_at desc);
