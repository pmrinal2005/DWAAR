-- $1 zone, $2-3 origin, $4 radii, $5 inner radii, $6 bearing, $7 half angle,
-- $8 negative landmarks, $9 negative lanes, $10 additional required nearby landmarks.
with params as (
  select metric_point($2,$3) as p, $4::float8[] as radii, $5::float8[] as inner_radii,
         $6::float8 as bearing,$7::float8 as half_angle,z.boundary_geom as zone
  from coverage_zones z where id=$1
), local_area as (
  select *,st_buffer(p,radii[3]+5,24) as hull from params
), forbidden as (
  select st_intersection(m.geom,hull) as geom from map_exclusions m,local_area
  where m.zone_id=$1 and st_intersects(m.geom,hull)
  union all select st_intersection(st_buffer(point_geom,35),hull)
    from landmarks,local_area where id=any($8::uuid[])
  union all select st_intersection(st_buffer(line_geom,8),hull)
    from road_edges,local_area where id=any($9::bigint[]) and st_dwithin(line_geom,p,radii[3]+15)
), negatives as (
  select coalesce(st_collectionextract(st_makevalid(st_union(geom)),3),
                  st_geomfromtext('POLYGON EMPTY',32645)) as g from forbidden
), sector as (
  select case when bearing is null then hull else (
    select st_makepolygon(st_makeline(array[p] || array_agg(st_translate(p,
      sin(radians(bearing+i*half_angle/30))*(radii[3]+4),
      cos(radians(bearing+i*half_angle/30))*(radii[3]+4)) order by i) || array[p]))
      from generate_series(-30,30) as i) end as g from local_area
), required as (
  select st_intersection(local_area.zone,sector.g) as g from local_area,sector
), other_constraints as (
  -- Complement of a union of outside regions = intersection of all near constraints.
  select st_union(st_difference(hull,st_buffer(point_geom,100,24))) as outside
  from landmarks,local_area where id=any($10::uuid[])
), admissible as (
  select st_collectionextract(st_makevalid(st_difference(
    case when outside is not null then st_difference(required.g,outside) else required.g end,
    negatives.g)),3) as hard, negatives.g as excl
  from required,negatives,other_constraints
), expanded as (
  select i,hard,excl,case when inner_radii[i]>0 then
      st_difference(st_buffer(p,radii[i],24),st_buffer(p,inner_radii[i],24))
      else st_buffer(p,radii[i],24) end as candidate
  from params,admissible,generate_series(1,3) i
), repaired as (
  -- A half-metre clearance avoids touching a closed hole boundary, even after
  -- reducing to the 10 cm metric grid and exporting six decimal places.
  select i,hard,excl,st_collectionextract(st_difference(
     st_reduceprecision(st_makevalid(st_snaptogrid(st_makevalid(
       st_intersection(candidate,st_buffer(hard,-.2-.35*(3-i)))),.1)),.1),
     st_reduceprecision(st_buffer(excl,.5+.35*(3-i)),.1),.1),3) as geom
  from expanded
), nested as (
  select c.hard,c.excl,s.geom as search,
    st_collectionextract(st_intersection(b.geom,s.geom,.1),3) as broader,c.geom as base
  from repaired c,repaired b,repaired s where c.i=1 and b.i=2 and s.i=3
), result as (
  select *,st_collectionextract(st_intersection(base,broader,.1),3) as core from nested
), proof as (
  select *,st_pointonsurface(core) as center,
    st_coveredby(core,broader) and st_coveredby(broader,search) and st_coveredby(search,hard)
    and st_isempty(st_intersection(search,excl)) and st_isvalid(core) and st_isvalid(broader)
    and st_isvalid(search) as valid from result where not st_isempty(core) and st_area(core)>0
)
select valid,wgs(center)->'coordinates' as center, st_x(st_transform(center,4326)) as lon,
  st_y(st_transform(center,4326)) as lat,wgs(core) as core,wgs(broader) as broader,wgs(search) as search,
  array[st_area(core),st_area(broader),st_area(search)] as areas,
  array(select encode(st_asbinary(st_normalize(g),'NDR'),'hex') from unnest(array[core,broader,search]) g) as wkb,
  array(select wgs(g.geom) from st_dump(excl) g) as exclusions,
  array(select jsonb_build_object('region',wgs(d.geom),'center',wgs(st_pointonsurface(d.geom))->'coordinates')
       from st_dump(core) d order by st_x(st_pointonsurface(d.geom)),st_y(st_pointonsurface(d.geom))) as components
from proof