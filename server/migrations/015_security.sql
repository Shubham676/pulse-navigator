-- Security: two-step verification, account lockout, session tracking and sign-in history.
alter table users
  add column if not exists totp_secret_enc text,              -- AES-256-GCM encrypted authenticator secret
  add column if not exists totp_pending_enc text,             -- secret being set up, not yet confirmed
  add column if not exists totp_enabled_at timestamptz,
  add column if not exists totp_last_step bigint,             -- last code used, so a code can't be replayed
  add column if not exists recovery_codes jsonb not null default '[]',   -- SHA-256 hashes of unused recovery codes
  add column if not exists failed_logins int not null default 0,
  add column if not exists locked_until timestamptz,
  add column if not exists password_changed_at timestamptz;

alter table sessions
  add column if not exists last_seen_at timestamptz not null default now(),
  add column if not exists ip text,
  add column if not exists user_agent text,
  add column if not exists mfa boolean not null default false;
create index if not exists sessions_expiry_idx on sessions (expires_at);

create table if not exists login_events (
  id         bigserial primary key,
  user_id    bigint references users(id) on delete cascade,
  email      citext,
  outcome    text not null,   -- success, wrong_password, locked, code_needed, wrong_code, recovery_code, password_changed, two_step_on, two_step_off
  ip         text,
  user_agent text,
  created_at timestamptz not null default now()
);
create index if not exists login_events_user_idx on login_events (user_id, created_at desc);
create index if not exists login_events_email_idx on login_events (email, created_at desc);
