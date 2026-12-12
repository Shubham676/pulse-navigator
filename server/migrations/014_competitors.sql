-- Competitor analysis: Google Ads search terms, competitor watch list, Amazon catalog/offer snapshots, negative targets.
create table if not exists search_terms_ext (
  org_id        bigint not null references orgs(id) on delete cascade,
  platform      text not null,              -- google
  day           date not null,
  campaign_id   text not null,
  campaign_name text,
  ad_group      text not null default '',
  search_term   text not null,
  match_type    text not null default '',
  impressions   int not null default 0,
  clicks        int not null default 0,
  spend         numeric(12,2) not null default 0,
  conversions   numeric(12,2) not null default 0,
  conv_value    numeric(14,2) not null default 0,
  primary key (org_id, platform, day, campaign_id, ad_group, search_term, match_type)
);
create index if not exists search_terms_ext_org_idx on search_terms_ext (org_id, platform, day);

create table if not exists competitor_watch (
  id         bigserial primary key,
  org_id     bigint not null references orgs(id) on delete cascade,
  kind       text not null check (kind in ('brand', 'asin', 'own')),  -- own = your brand words, used to split branded terms
  value      text not null,
  label      text,
  created_at timestamptz not null default now(),
  unique (org_id, kind, value)
);

create table if not exists catalog_snapshots (   -- who shows up on Amazon for a keyword (Catalog Items API)
  org_id     bigint not null references orgs(id) on delete cascade,
  keyword    text not null,
  fetched_at timestamptz not null default now(),
  items      jsonb not null default '[]',
  primary key (org_id, keyword)
);

create table if not exists asin_catalog (        -- title, brand, rank and image of competitor ASINs (Catalog Items API)
  org_id     bigint not null references orgs(id) on delete cascade,
  asin       text not null,
  fetched_at timestamptz not null default now(),
  data       jsonb not null default '{}',
  primary key (org_id, asin)
);

create table if not exists offer_snapshots (     -- buy box and competing offers for your ASINs (Product Pricing API)
  org_id     bigint not null references orgs(id) on delete cascade,
  asin       text not null,
  fetched_at timestamptz not null default now(),
  data       jsonb not null default '{}',
  primary key (org_id, asin)
);

create table if not exists negative_targets (
  id            bigserial primary key,
  org_id        bigint not null references orgs(id) on delete cascade,
  platform      text not null,              -- amazon, google
  campaign_id   text not null,
  campaign_name text,
  kind          text not null default 'keyword' check (kind in ('keyword', 'asin')),
  value         text not null,
  match_type    text not null default 'exact' check (match_type in ('exact', 'phrase')),
  created_by    bigint references users(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (org_id, platform, campaign_id, kind, value, match_type)
);

create table if not exists competitor_runs (     -- last Amazon market data refresh
  org_id  bigint primary key references orgs(id) on delete cascade,
  ran_at  timestamptz not null default now(),
  message text
);
