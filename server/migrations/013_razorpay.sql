-- Razorpay (the brand's own account): payments with the exact gateway fee and GST, refunds and settlements.
create table if not exists razorpay_payments (
  org_id          bigint not null references orgs(id) on delete cascade,
  id              text not null,             -- pay_…
  order_id        text,                      -- order_… (Razorpay order)
  amount          numeric(14,2) not null default 0,   -- rupees
  currency        text,
  status          text,                      -- created, authorized, captured, refunded, failed
  method          text,                      -- upi, card, netbanking, wallet, emi, cod…
  fee             numeric(12,2) not null default 0,   -- Razorpay fee including GST
  tax             numeric(12,2) not null default 0,   -- GST part of the fee
  amount_refunded numeric(14,2) not null default 0,
  international   boolean not null default false,
  created_at      timestamptz not null,
  updated_at      timestamptz not null default now(),
  primary key (org_id, id)
);
create index if not exists razorpay_payments_org_idx on razorpay_payments (org_id, created_at);

create table if not exists razorpay_settlements (
  org_id     bigint not null references orgs(id) on delete cascade,
  id         text not null,                  -- setl_…
  amount     numeric(14,2) not null default 0,  -- paid to the bank
  fees       numeric(12,2) not null default 0,
  tax        numeric(12,2) not null default 0,
  status     text,
  utr        text,
  created_at timestamptz not null,
  primary key (org_id, id)
);

-- Shopify orders paid through Razorpay (Magic Checkout saves the payment ID on the order)
alter table shopify_orders add column if not exists payment_ref text;
create index if not exists shopify_orders_payment_ref_idx on shopify_orders (org_id, payment_ref);
