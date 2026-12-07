-- Google Analytics 4: sessions and purchases per day by channel (source/medium), for Marketing ROI.
create table if not exists ga_traffic_daily (
  org_id        bigint not null references orgs(id) on delete cascade,
  day           date not null,
  channel_group text not null default '',   -- GA4 default channel group, e.g. Paid Social
  source        text not null default '',
  medium        text not null default '',
  channel       text,                       -- Pulse Navigator channel (meta_ads, google_ads, social…)
  sessions      int not null default 0,
  users         int not null default 0,
  new_users     int not null default 0,
  purchases     numeric(12,2) not null default 0,
  revenue       numeric(14,2) not null default 0,
  primary key (org_id, day, channel_group, source, medium)
);
