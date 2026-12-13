"""Directed paths. Keep vertices in PostGIS, even with the compact fallback."""

import heapq
import math
import sys
from collections import defaultdict

OPEN = "barrier is null and (closure_source is null or closure_expires_at<=now())"
EDGES = f"""select id,source_node as source,target_node as target,
      case when oneway='-1' then -1 else length_m end as cost,
      case when oneway='yes' then -1 else length_m end as reverse_cost
      from road_edges where {OPEN} order by id"""


class NoRoute(ValueError):
    pass


class Router:
    def __init__(self, pgrouting):
        self.pgrouting = pgrouting
        self.adj = defaultdict(list)
        self.memory_bytes = 0

    async def load(self, conn):
        if self.pgrouting:
            return
        async for edge in conn.cursor(EDGES, prefetch=256):
            edge_id, src, dst, cost, reverse = edge
            if cost >= 0:
                self.adj[src].append((dst, cost, edge_id))
            if reverse >= 0:
                self.adj[dst].append((src, reverse, -edge_id))
        # Conservative upper bound, including shared ints more than once.
        self.memory_bytes = sys.getsizeof(self.adj) + sum(
            sys.getsizeof(k)
            + sys.getsizeof(v)
            + sum(sys.getsizeof(t) + sum(sys.getsizeof(n) for n in t) for t in v)
            for k, v in self.adj.items()
        )
        if self.memory_bytes >= 15_000_000:
            raise RuntimeError("Crop road network before starting this worker")

    def walk(self, starts, blocked, limit=math.inf):
        costs = dict(starts)
        parents = {}
        heap = [(d, node) for node, d in starts.items()]
        heapq.heapify(heap)
        while heap:
            d, u = heapq.heappop(heap)
            if d != costs[u] or d > limit:
                continue
            for v, w, edge in self.adj.get(u, ()):
                if abs(edge) not in blocked and d + w < costs.get(v, math.inf):
                    costs[v] = d + w
                    parents[v] = (u, edge)
                    heapq.heappush(heap, (d + w, v))
        return costs, parents

    async def path(self, conn, starts, ends, blocked):
        # A pair of consecutive road edges may already meet at a node. pgRouting
        # deliberately omits these zero-cost paths from pgr_dijkstra's output.
        options = [(starts[u] + ends[u], u, u, []) for u in starts.keys() & ends.keys()]
        if self.pgrouting:
            rows = await conn.fetch(
                """select start_vid,end_vid,max(agg_cost) as cost,
                array_agg(case when e.source_node=d.node then d.edge else -d.edge end order by d.path_seq)
                  filter(where edge<>-1) as route from pgr_dijkstra($1,$2::bigint[],$3::bigint[],true) d
                  left join road_edges e on e.id=d.edge group by start_vid,end_vid""",
                self.edge_sql(blocked),
                list(starts),
                list(ends),
            )
            for a, b, cost, path in rows:
                options.append((starts[a] + cost + ends[b], a, b, path or []))
        else:
            costs, parents = self.walk(starts, blocked)
            for end in ends.keys() & costs.keys():
                p = end
                edges = []
                while p in parents:
                    p, edge = parents[p]
                    edges.append(edge)
                options.append((costs[end] + ends[end], p, end, edges[::-1]))
        if not options:
            raise NoRoute("No directed connection")
        return min(options)

    @staticmethod
    def edge_sql(blocked):
        if not blocked:
            return EDGES
        ids = ",".join(str(int(i)) for i in sorted(blocked))
        return f"select * from ({EDGES}) as valid where id not in ({ids})"

    async def snap(self, conn, point, blocked):
        row = await conn.fetchrow(
            f"""select e.id,source_node as s,target_node as t,oneway,length_m as length,
            st_linelocatepoint(line_geom,p) as f,wgs(st_closestpoint(line_geom,p))->'coordinates' as point
            from road_edges e cross join lateral (select metric_point($1,$2) as p) q
            where {OPEN} and e.id<>all($3::bigint[]) and st_dwithin(line_geom,p,75)
            order by line_geom <-> p,e.id limit 1""",
            *point,
            list(blocked),
        )
        if not row:
            raise NoRoute("No admissible street access")
        return row

    @staticmethod
    def ends(edge, leaving):
        options = {}
        for k, ratio in [("s", edge["f"]), ("t", 1 - edge["f"])]:
            forward = (k == "t") == leaving
            if ratio < 1e-8 or edge["oneway"] != ("-1" if forward else "yes"):
                options[edge[k]] = ratio * edge["length"]
        return options

    async def segment(self, conn, a, b, blocked):
        if a["id"] == b["id"] and (a["oneway"] == "no" or (a["oneway"] == "yes") == (a["f"] <= b["f"])):
            return [(a["id"], a["f"], b["f"])]
        _, first, last, path = await self.path(conn, self.ends(a, True), self.ends(b, False), blocked)
        result = [(a["id"], a["f"], float(first == a["t"]))]
        result.extend((abs(edge), float(edge < 0), float(edge > 0)) for edge in path)
        result.append((b["id"], float(last == b["t"]), b["f"]))
        return result

    async def at_distance(self, conn, start, meters, blocked):
        """All reachable directed edge positions at a spoken route distance, not a radius."""
        initial = self.ends(start, True)
        if self.pgrouting:
            costs = dict(initial)
            for node, cost in initial.items():
                if cost >= meters:
                    continue
                for v, d in await conn.fetch(
                    "select node,agg_cost from pgr_drivingDistance($1,$2::bigint,$3::float8,true)",
                    self.edge_sql(blocked),
                    node,
                    meters - cost,
                ):
                    costs[v] = min(d + cost, costs.get(v, math.inf))
        else:
            costs, _ = self.walk(initial, blocked, meters)
        nodes = {k: v for k, v in costs.items() if v < meters}
        return await conn.fetch(
            f"""with visited as (select * from unnest($1::bigint[],$2::float8[]) as n(id,cost)),
          options as (
           select e.id,case when e.source_node=v.id then ($3-v.cost)/length_m else 1-($3-v.cost)/length_m end as f
           from visited v join road_edges e on ((e.source_node=v.id and oneway<>'-1') or (e.target_node=v.id and oneway<>'yes'))
           where {OPEN} and e.id<>all($4::bigint[]) and e.id<>$5 and length_m>=($3-v.cost)
           union all select id,$6 + d*$3/length_m from road_edges cross join (values(-1),(1)) as k(d)
           where id=$5 and (oneway='no' or (d=1 and oneway='yes') or (d=-1 and oneway='-1')))
          select e.id,e.source_node as s,e.target_node as t,e.oneway,e.length_m as length,f,
           wgs(st_lineinterpolatepoint(e.line_geom,f))->'coordinates' as point
          from options join road_edges e using(id) where f between 0 and 1 order by e.id,f""",
            list(nodes),
            list(nodes.values()),
            meters,
            list(blocked),
            start["id"],
            start["f"],
        )

    async def route(self, conn, snaps, blocked):
        segments = []
        for a, b in zip(snaps, snaps[1:]):
            segments.extend(await self.segment(conn, a, b, blocked))
        segments = [s for s in segments if abs(s[1] - s[2]) > 1e-8]
        if not segments:
            # Only an approach is evidenced for a single public anchor. Clip the actual
            # accessible way to its snapped point instead of inventing a destination.
            a = snaps[-1]
            start = max(0, a["f"] - 35 / a["length"])
            if a["oneway"] == "-1" or (a["oneway"] == "no" and a["f"] < 0.5):
                start = min(1, a["f"] + 35 / a["length"])
            if abs(start - a["f"]) < 1e-8:
                raise NoRoute("Cannot establish a directed approach")
            segments = [(a["id"], start, a["f"])]
        ids, lo, hi = zip(*segments)
        row = await conn.fetchrow(
            """with parts as (
            select seq,case when a<b then st_linesubstring(line_geom,a,b)
                 else st_reverse(st_linesubstring(line_geom,b,a)) end as line
            from unnest($1::bigint[],$2::float8[],$3::float8[]) with ordinality as s(id,a,b,seq)
            join road_edges using(id)), checked as (
            select *,lag(st_endpoint(line)) over(order by seq) prev from parts),
            route as (select st_removerepeatedpoints(st_makeline(line order by seq)) g,
              bool_and(prev is null or st_dwithin(prev,st_startpoint(line),.001)) ok from checked)
            select wgs(g)->'coordinates' as line, degrees(st_azimuth(st_pointn(g,-2),st_endpoint(g))) as bearing,
              encode(st_asbinary(g,'NDR'),'hex') as wkb, st_length(g) as length
            from route where ok and st_npoints(g)>1""",
            ids,
            lo,
            hi,
        )
        if not row or len(set(map(tuple, row["line"]))) < 2:
            raise NoRoute("Discontinuous or degenerate path")
        return dict(row, edges=list(ids))
