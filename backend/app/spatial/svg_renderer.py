from html import escape

# ST_AsSVG flips the vertical coordinate. Position the affine-transformed shapes
# around (200,-134), leaving a permanent attribution margin below the drawing.
SVG_SQL = """with shapes as (
 select n,st_setsrid(st_geomfromwkb(decode(wkb,'hex')),32645) as geom
 from unnest($1::text[]) with ordinality as input(wkb,n)
), local_shapes as (
 select n,case when $2 then st_snaptogrid(st_simplifypreservetopology(st_buffer(geom,120),25),50)
          else geom end as g from shapes where not $2 or n=3
), box as (select st_extent(g) b from local_shapes),
fit as (select least(354/greatest(st_xmax(b)-st_xmin(b),1),224/greatest(st_ymax(b)-st_ymin(b),1)) as scale,
 (st_xmax(b)+st_xmin(b))/2 cx,(st_ymax(b)+st_ymin(b))/2 cy from box)
select n,st_assvg(st_affine(g,scale,0,0,scale,200-scale*cx,-134-scale*cy),0,case when $2 then 0 else 2 end) as path
from local_shapes,fit order by n desc"""


async def render(conn, evidence: dict, fuzzy: bool):
    items = await conn.fetch(SVG_SQL, evidence["rings_wkb"] + [evidence["route_wkb"]], fuzzy)
    if not items or any(not row["path"] for row in items):
        raise ValueError("Empty schematic")
    paths = []
    for row in items:
        n, path = row["n"], escape(row["path"], quote=True)
        if n == 4:
            continue
        opacity = 0.22 if fuzzy else {1: 0.42, 2: 0.19, 3: 0.08}[n]
        dash = 'stroke-dasharray="6 4"' if n == 3 else ""
        paths.append(
            f'<path d="{path}" fill-rule="evenodd" fill="#3871fb" fill-opacity="{opacity}" stroke="#2456c8" stroke-width="1.6" {dash}/>'
        )
    if not fuzzy:
        route = escape(items[0]["path"], quote=True)
        paths.append(f'<path d="{route}" fill="none" stroke="#fff" stroke-width="7"/>')
        paths.append(
            f'<path d="{route}" fill="none" stroke="#133b9e" stroke-width="4" stroke-linejoin="round"/>'
        )
    label = "Approximate area" if fuzzy else "Handoff area"
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 300" role="img">'
        '<rect width="400" height="300" rx="15" fill="#eef4fc"/>'
        + "".join(paths)
        + f'<text x="14" y="282" fill="#193970" font-family="sans-serif" font-size="12">{label}</text>'
        '<text x="386" y="282" text-anchor="end" font-family="sans-serif" font-size="11" fill="#334062">&#169; OpenStreetMap contributors</text></svg>'
    )
