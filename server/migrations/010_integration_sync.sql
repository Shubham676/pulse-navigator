-- Partners Pulse Navigator pulls data from on a schedule (JustShyp): when the last pull ran and what it found.
alter table integrations
  add column if not exists last_sync_at  timestamptz,
  add column if not exists sync_message  text;
