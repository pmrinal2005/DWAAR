set local search_path = public, extensions;
create function apply_approved_commit(p_proposal_id uuid, p_reviewer_id uuid,
  p_expected_payload_hash text, p_expected_base_version int, p_reject_reason text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  p pending_commits%rowtype; s text; old landmarks%rowtype; new_point geometry;
  tid uuid; b text; a text; rev bigint; aid bigint; data jsonb; mutation text;
begin
  select * into p from pending_commits where id=p_proposal_id for update;
  if not found then raise sqlstate 'PM404' using message='Proposal not found'; end if;
  s := require_reviewer(p_reviewer_id,p.zone_id);
  if p.state <> 'pending' or p.consumed_at is not null then
    raise sqlstate 'PM409' using message='Proposal already decided'; end if;
  if lower(p.proposer_actor_id) in (p_reviewer_id::text,lower(s),current_setting('app.actor_id',true))
     or (p.source_channel='ui' and p.submitted_by=current_setting('app.actor_id',true)
         and p.proposer_actor_id=p.submitted_by) then
    raise sqlstate 'PM403' using message='Self approval not permitted'; end if;
  if p.payload_hash is distinct from p_expected_payload_hash
     or p.payload_hash <> encode(digest(p.payload_json::text,'sha256'),'hex') then
    raise sqlstate 'PM409' using message='Payload mismatch'; end if;
  data := p.payload_json->'after';
  tid := p.target_id;
  if tid is not null then
    select * into old from landmarks where id=tid and zone_id=p.zone_id for update;
    if not found or old.version is distinct from p.base_version then
      raise sqlstate 'PM409' using message='Stale proposal'; end if;
    b := encode(digest((p.payload_json->'before')::text,'sha256'),'hex');
  else
    perform pg_advisory_xact_lock(hashtext(p.zone_id::text || ':' || lower(p.payload_json->>'name')));
  end if;
  if coalesce(p.base_version,0) is distinct from p_expected_base_version then
    raise sqlstate 'PM409' using message='Stale proposal'; end if;
  if p_reject_reason is not null then
    if length(trim(p_reject_reason)) not between 1 and 500 then
      raise sqlstate 'PM422' using message='Rejection reason required'; end if;
    update pending_commits set state='rejected', consumed_at=now(), rejection=p_reject_reason where id=p.id;
    mutation := 'reject'; a := b;
  else
    new_point := metric_point((data->'point'->>0)::float8,(data->'point'->>1)::float8);
    if not exists(select from coverage_zones where id=p.zone_id and active and st_contains(boundary_geom,new_point))
      or not exists(select from road_edges where zone_id=p.zone_id and st_dwithin(new_point,line_geom,75))
      or exists(select from map_exclusions where zone_id=p.zone_id and kind='water' and st_intersects(new_point,geom)) then
      raise sqlstate 'PM422' using message='Point fails spatial sanity checks'; end if;
    if (data->>'name') is distinct from (p.payload_json->>'name') or
       (data->>'version')::int is distinct from coalesce(old.version,0)+1 then
      raise sqlstate 'PM409' using message='Inconsistent payload'; end if;
    if p.action='insert' and exists(select from landmarks l where l.zone_id=p.zone_id
        and l.status!='deprecated' and lower(l.name)=lower(data->>'name') and st_dwithin(l.point_geom,new_point,75)) then
      raise sqlstate 'PM409' using message='Duplicate landmark'; end if;
    -- Global publication lock also serializes unrelated inserts with the offline importer.
    perform pg_advisory_xact_lock(32645,1);
    select coalesce(max(revision),0)+1 into rev from graph_revisions;
    insert into graph_revisions(revision,source_checksum,notes) values(rev,p.payload_hash,'Hub '||p.action);
    if p.action='insert' then
      insert into landmarks(zone_id,source,name,category,point_geom,graph_revision)
      values(p.zone_id,'hub_verified',data->>'name',p.payload_json->>'category',new_point,rev) returning id into tid;
    else
      -- A moved landmark cannot inherit a verified gate or vehicle stop.
      update landmarks set source='hub_verified', name=data->>'name', point_geom=new_point,
        category=p.payload_json->>'category', status=case when p.action='deprecate' then 'deprecated' else data->>'status' end,
        verified_entrance_geom=case when st_dwithin(point_geom,new_point,.15) then verified_entrance_geom end,
        verified_entrance_bearing=case when st_dwithin(point_geom,new_point,.15) then verified_entrance_bearing end,
        vehicle_stop_geom=case when st_dwithin(point_geom,new_point,.15) then vehicle_stop_geom end,
        entrance_access_status=case when st_dwithin(point_geom,new_point,.15) then entrance_access_status else 'unknown' end,
        vehicle_access_status=case when st_dwithin(point_geom,new_point,.15) then vehicle_access_status else 'unknown' end,
        version=old.version+1, graph_revision=rev, updated_at=clock_timestamp() where id=tid;
    end if;
    delete from landmark_aliases where landmark_id=tid and not (data->'aliases' ? alias_text);
    insert into landmark_aliases(landmark_id,alias_text,lang)
    select tid,v,'und' from jsonb_array_elements_text(data->'aliases') v on conflict(landmark_id,alias_text) do nothing;
    delete from coverage_gap_queue where zone_id=p.zone_id and
      (lower(normalized_public_mention)=lower(data->>'name') or id::text=p.payload_json->>'gap_id');
    update pending_commits set state='consumed',consumed_at=clock_timestamp() where id=p.id;
    mutation := p.action; a := encode(digest(data::text,'sha256'),'hex');
  end if;
  insert into audit_log(proposal_id,reviewer_id,action,entity,target_id,before_hash,after_hash,new_graph_revision)
  values(p.id,p_reviewer_id,mutation,p.entity,tid,b,a,rev) returning id into aid;
  return jsonb_build_object('proposal_id',p.id,'target_id',tid,'new_graph_revision',rev,'audit_id',aid);
end $$;
alter function apply_approved_commit(uuid,uuid,text,integer,text) owner to patamesh_governance_owner;
revoke all on function apply_approved_commit(uuid,uuid,text,integer,text) from public;
grant execute on function apply_approved_commit(uuid,uuid,text,integer,text) to patamesh_app;
revoke create on schema public from patamesh_governance_owner;
do $$
declare r text;
begin
  for r in select rolname from pg_roles where rolname in ('anon','authenticated','service_role') loop
    execute format('revoke all on function verify_supervisor(text), supervisor_handle(uuid),
      require_reviewer(uuid,uuid),apply_approved_commit(uuid,uuid,text,integer,text) from %I',r);
  end loop;
end $$;