# PataMesh / DWAAR

The React, Vite and Tailwind client is based on [DWAAR commit 6b93aa3313a25d7e9f6b8c447f86adbed66bb513](https://github.com/pmrinal2005/DWAAR/tree/6b93aa3313a25d7e9f6b8c447f86adbed66bb513). It uses **Valibot** for its runtime wire contracts. The existing overview, Speak, Drop Cards, Hub and Trust surfaces are retained. The backend is FastAPI with asyncpg, PostGIS and a restricted Postgres role.

**Start with [MANUAL_SETUP.md](MANUAL_SETUP.md)** for database provisioning, credentials, deployment, sponsor setup and release checks. The checked-in `public/patamesh.json` is deliberately unconfigured for a labeled preview. `deployment/patamesh.json` is the tested same-origin activation file. Run `npm run configure -- --local` with a working local API or `npm run configure -- https://YOUR-SERVICE.onrender.com` with your own provisioned service. The remote command also updates `vercel.json`. Do not promote until all four gates are independently verified.

## Run and test

- Frontend: `npm ci`, `npm run check`, `npm run dev`. `npm run build` and `npm run preview` use `vite.pwa.ts` for hashed chunks, the injected precache and the local `/v1` proxy. The original `vite.config.ts` is unchanged. Test offline saving with the production preview, not Vite HMR.
- API: from `backend/`, install `requirements.txt` and FFmpeg. Configure a migrated DB, public origin and independent HMAC keys. Run `python -m uvicorn app.main:app --no-access-log`. No login or account creation is necessary. Supervisor keys are supplied only to the inline proposal flow.
- Data: use the Overpass importer or the [attributed real OSM extract](backend/data/ATTRIBUTION.md) with `python -m scripts.ingest_rourkela_osm --json data/rourkela.json.gz`. No customer addresses or synthetic healing points are part of that snapshot.
- Backend checks: install `requirements-dev.txt`. Run `python -m pytest -q` with the isolated local test database described in the setup guide. Without `PATA_TEST_DB`, database tests skip. Never point the test fixtures at production. `python -m scripts.check_isolation` is a separate read-only deployment audit.
- End-to-end checks: `npm run check:api`, `npm run check:browser`, `npm run check:offline`. `npm run check:approval` targets a separate disposable synthetic backend. These commands are described in the setup guide.

## Behavior

- `src/data/client.ts` silently provisions browser sessions and keeps live and demo sources separate. Failed configured domains are unavailable. `src/data/contracts.ts` and `backend/app/schemas/` guard the handoff data. The four outcomes are `RESOLVED`, `NEEDS_CLARIFICATION`, `UNRESOLVABLE`, and `TEMPORARILY_UNAVAILABLE`.
- `backend/app/parser/` extracts only linguistic spans. `backend/app/spatial/` binds public landmarks, computes directed street corridors and solves areas on a 0.1 m EPSG:32645 grid. GeoJSON is WGS84 longitude first. The MapLibre basemap is OpenFreeMap with OpenMapTiles and OpenStreetMap attribution. An area reference is not a verified gate or turn-by-turn navigation.
- `backend/app/db/migrations/` defines the canonical graph, private RLS tables, salted reviewer verification and atomic decisions. No API handler uses a migration or service-role credential. `/mcp` supports stateless JSON-RPC over Streamable HTTP and only public gap lookup, duplicate checks and drafting.
- `/c/:id?cap=...` is a bearer capability. Never publish a real link in logs, dashboards or examples. Offline storage requires an explicit Exact save; the worker does not precache API reads or map tiles. Fuzzy schematics are coarsened on the server. Optional TTS, redrafting, manual triage-review writes and notification writes are disabled. The optional history, clarification-list and notification-list reads return empty arrays; the current live resolution list stays in tab memory.
- `backend/published/locked.json` contains the measured deterministic baseline on a synthetic, multilingual public-OSM split, not field data. Stock, Adaption and speech measurements remain null until run. Missing credentials do not promote a model or produce simulated receipts. The four release checks are visible on `/trust` with live sources configured.

## Data and credits

Map data copyright OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright). Vector tiles by [OpenFreeMap](https://openfreemap.org/) and [OpenMapTiles](https://openmaptiles.org/). DIGIPIN uses [India Post's reference grid](https://github.com/INDIAPOST-gov/digipin) and continuous ten-character storage format. See the original client font and vendor license files under `public/`.