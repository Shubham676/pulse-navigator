-- Marketing ROI: where each Shopify order came from (UTM tags / referrer) and daily ad spend pulled from ad platforms.
alter table shopify_orders
  add column if not exists utm_source   text,
  add column if not exists utm_medium   text,
  add column if not exists utm_campaign text,
  add column if not exists utm_content  text,
  add column if not exists utm_term     text,
  add column if not exists referrer     text,
  add column if not exists channel      text;   -- meta_ads, google_ads, social, organic_search, email_sms, referral, direct, other
create index if not exists shopify_orders_channel_idx on shopify_orders (org_id, channel, created_at);

-- Re-pull Shopify orders once so existing orders get their traffic source
update connections set last_sync_at = null where kind = 'shopify';

create table if not exists ad_spend_daily (
  org_id         bigint not null references orgs(id) on delete cascade,
  platform       text not null,          -- meta, google
  day            date not null,
  campaign_id    text not null,
  campaign_name  text,
  spend          numeric(14,2) not null default 0,
  impressions    bigint not null default 0,
  clicks         bigint not null default 0,
  purchases      numeric(12,2) not null default 0,   -- as the platform reports them
  purchase_value numeric(14,2) not null default 0,
  currency       text,
  primary key (org_id, platform, day, campaign_id)
);
create index if not exists ad_spend_daily_org_idx on ad_spend_daily (org_id, day);
