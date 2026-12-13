set local search_path = public, extensions;
-- Supabase projects can have permissive default privileges on new public objects.
do $$
declare t text; r text;
begin
  foreach t in array array['coverage_zones','landmarks','landmark_aliases','road_edges','map_exclusions',
    'graph_revisions','supervisors','coverage_gap_queue','pending_commits','audit_log','proposal_evidence',
    'resolutions','clarifications','pata_cards','recipient_feedback','delivery_observations','receipts',
    'triage_batches','triage_rows','idempotency_keys','review_uses'] loop
    execute format('revoke all on %I from public',t);
    for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
      execute format('revoke all on %I from %I',t,r);
    end loop;
  end loop;
end $$;
revoke all on supervisors, audit_log, pending_commits, coverage_zones, graph_revisions, landmarks,
  landmark_aliases, road_edges, map_exclusions, proposal_evidence from patamesh_app;
grant select on coverage_zones, graph_revisions, landmarks, landmark_aliases, road_edges,
  map_exclusions, pending_commits, audit_log, coverage_gap_queue to patamesh_app, patamesh_governance_owner;
grant select on supervisors to patamesh_governance_owner;
grant insert,update on landmarks, landmark_aliases to patamesh_governance_owner;
grant delete on landmark_aliases, coverage_gap_queue to patamesh_governance_owner;
grant insert on graph_revisions, audit_log to patamesh_governance_owner;
grant usage on sequence audit_log_id_seq to patamesh_governance_owner;
revoke update,delete,truncate on audit_log from public, patamesh_app, patamesh_governance_owner;
grant update(state,consumed_at,rejection) on pending_commits to patamesh_governance_owner;
grant insert(zone_id,entity,target_id,action,base_version,payload_json,payload_hash,proposer_actor_id,
             submitted_by,source_channel) on pending_commits to patamesh_app;
grant insert on proposal_evidence to patamesh_app;
grant insert(zone_id,normalized_public_mention,cell_geom),update(demand_count,last_seen_at) on coverage_gap_queue to patamesh_app;

create function verify_supervisor(p_key text)
returns table(id uuid, handle text, zone_id uuid, proof text)
language sql security definer set search_path = public, extensions as $$
  select s.id, s.handle, s.zone_id,
    encode(hmac(txid_current()::text || ':' || current_setting('app.actor_id',true) || ':' || s.id::text,
                s.passkey_hash, 'sha256'),'hex')
  from supervisors s join coverage_zones z on z.id=s.zone_id
  where s.active and z.active and z.slug=current_setting('app.tenant_id',true)
    and length(p_key) between 16 and 256 and split_part(s.passkey_hash,':',2) =
       encode(digest(split_part(s.passkey_hash,':',1) || ':' || p_key,'sha256'),'hex');
$$;
alter function verify_supervisor(text) owner to patamesh_governance_owner;
revoke all on function verify_supervisor(text) from public;
grant execute on function verify_supervisor(text) to patamesh_app;

create function supervisor_handle(p_id uuid) returns text language sql stable security definer
set search_path=public,extensions as $$ select handle from supervisors where id=p_id $$;
alter function supervisor_handle(uuid) owner to patamesh_governance_owner;
revoke all on function supervisor_handle(uuid) from public;
grant execute on function supervisor_handle(uuid) to patamesh_app;

-- A reviewer UUID or a forged app.role alone cannot authorize this transaction.
create function require_reviewer(p_reviewer_id uuid,p_zone_id uuid) returns text language plpgsql
security definer set search_path = public, extensions as $$
declare h text;
begin
  select s.handle into h from supervisors s join coverage_zones z on z.id=s.zone_id
  where s.id=p_reviewer_id and s.active and s.zone_id=p_zone_id and z.active
    and z.slug=current_setting('app.tenant_id',true) and current_setting('app.role',true)='supervisor'
    and current_setting('app.supervisor_proof',true) = encode(hmac(txid_current()::text || ':' ||
      current_setting('app.actor_id',true) || ':' || s.id::text,s.passkey_hash,'sha256'),'hex');
  if h is null then raise sqlstate 'PM403' using message='Authorization required'; end if;
  return h;
end $$;
alter function require_reviewer(uuid,uuid) owner to patamesh_governance_owner;
revoke all on function require_reviewer(uuid,uuid) from public, patamesh_app;

-- Keep both geometry conversions in one place, including ingress from mobile GPS.
create function wgs(g geometry) returns jsonb language sql immutable strict parallel safe
set search_path = public, extensions as $$ select st_asgeojson(st_transform(g,4326),6)::jsonb $$;
create function metric_point(lon float8, lat float8) returns geometry language sql immutable strict parallel safe
set search_path = public, extensions as $$ select st_transform(st_setsrid(st_makepoint(lon,lat),4326),32645) $$;