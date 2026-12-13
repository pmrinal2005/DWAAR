set local search_path = public, extensions;
create table resolutions (
  id uuid primary key, graph_revision bigint not null references graph_revisions,
  result jsonb not null, ast jsonb, evidence jsonb not null, created_at timestamptz not null default now()
);
create table clarifications (
  token_hash text primary key, resolution_id uuid not null references resolutions,
  graph_revision bigint not null, choices jsonb not null, expires_at timestamptz not null, consumed_at timestamptz
);
create table pata_cards (
  id text primary key check(id ~ '^pata_[0-9A-HJKMNP-TV-Z]{26}$'),
  resolution_id uuid not null references resolutions, tier text not null check(tier in ('exact','fuzzy')),
  capability_hash text not null, payload jsonb not null, expires_at timestamptz not null,
  created_at timestamptz not null default now(), unique(resolution_id,tier)
);
create table recipient_feedback (
  id uuid primary key default gen_random_uuid(), card_id text not null references pata_cards,
  choice text not null, correction text, report boolean not null default false,
  created_at timestamptz not null default now()
);
create table delivery_observations (
  id uuid primary key default gen_random_uuid(), card_id text not null references pata_cards,
  gnss_accuracy_m double precision not null check(gnss_accuracy_m>0),
  provenance text not null, point_geom geometry(Point,32645), created_at timestamptz not null default now()
);
create table receipts (
  id uuid primary key default gen_random_uuid(), is_public_demo boolean not null default false,
  state text not null check(state in ('verified','unsigned','invalid','unavailable')),
  lane text not null, metadata jsonb not null, created_at timestamptz not null default now()
);
create table triage_batches (
  id uuid primary key default gen_random_uuid(), reviewer_hours double precision not null,
  assumptions jsonb not null, created_at timestamptz not null default now()
);
create table triage_rows (
  id uuid primary key default gen_random_uuid(), batch_id uuid not null references triage_batches,
  masked text not null, status text not null, reason_code text not null, action text not null,
  created_at timestamptz not null default now()
);
create table idempotency_keys (
  operation text not null, request_id text not null, body_hash text not null,
  resolution_id uuid references resolutions, created_at timestamptz not null default now()
);
create table review_uses (nonce uuid primary key, expires_at timestamptz not null);
do $$
declare t text;
begin
  foreach t in array array['resolutions','clarifications','pata_cards','recipient_feedback','delivery_observations',
                            'receipts','triage_batches','triage_rows','idempotency_keys','review_uses'] loop
    execute format('alter table %I add column actor_id text not null default current_setting(''app.actor_id'', true),
                                 add column tenant_id text not null default current_setting(''app.tenant_id'', true)', t);
    execute format('create index on %I (tenant_id, actor_id)', t);
    execute format('alter table %I enable row level security',t);
    execute format('alter table %I force row level security',t);
    execute format('create policy own_rows on %I for all to patamesh_app using (
      nullif(current_setting(''app.actor_id'',true),'''')=actor_id and current_setting(''app.tenant_id'',true)=tenant_id
    ) with check (nullif(current_setting(''app.actor_id'',true),'''')=actor_id and current_setting(''app.tenant_id'',true)=tenant_id)',t);
    execute format('grant select, insert on %I to patamesh_app',t);
  end loop;
end $$;
alter table idempotency_keys add primary key(actor_id, operation, request_id);
grant update(resolution_id) on idempotency_keys to patamesh_app;
grant update(consumed_at) on clarifications to patamesh_app;
-- Only a validated capability can set the transaction-local digest for this one card.
create policy card_access on pata_cards for select to patamesh_app using (
  current_setting('app.tenant_id',true)=tenant_id and current_setting('app.card_id',true)=id and
  current_setting('app.capability_hash',true)=capability_hash
);
create policy public_receipt on receipts for select to patamesh_app using (is_public_demo);
create policy private_receipt on receipts as restrictive for insert to patamesh_app with check (not is_public_demo);