# PataMesh frontend

React, Vite and Tailwind. This project contains a browser client, a demo implementation of the data layer and a Service Worker. It does not contain a server, an identity provider, a speech engine, an address solver or a signature verifier.

## Run

- `npm ci` then `npm run dev` starts the dashboard at `/`. Use `npm run build` and `npm run preview` to check the production version.
- Serve the contents of `dist` at the origin root. Return `/index.html` for navigation to client routes (`/speak`, `/c`, `/c/:id`, `/hub`, `/hub/approve/:id`, `/trust`). Serve `sw.js` at the root over HTTPS, or on localhost. Do not rewrite API, font, worker or vector-tile requests to the SPA.
- Keyboard shortcuts: Ctrl/Cmd+K, `?`, Ctrl/Cmd+Enter after explicit transcript review, and Escape. Arrow keys move through tabs and replay splits. A reviewer using a keyboard gets a separate confirmation dialog instead of a timed hold.
- Run `npx tsc --noEmit` and `node_modules/.bin/esbuild tests/invariants.ts --bundle --platform=node --outfile=/tmp/pm-checks.cjs && node /tmp/pm-checks.cjs` for the type and contract checks.

## Demo journeys

- Use the language examples on `/speak`, or try `Near SBI` for a question. The recorder uses the actual microphone after consent, but the demo transcript is a sample and audio does not leave the device. The local parser is a fixture selector, not a geocoder. History includes alternate frames, an exclusion hole, incompatible conditions, missing landmarks, unavailable providers and an out-of-zone example.
- Open `/c/pata_8F23AD` for a bounded example and `/c/pata_8E29B3` for a verified-example entrance in Odia. The link expiry is illustrative in demo. Newly created demo cards belong to this browser tab, not to a remote workspace. Use a download or a minimal text QR to move a demo brief to another device.
- `/hub/approve/prop_217` is reviewable as the default demo supervisor. `prop_216` is self-proposed, `prop_215` is stale, and `prop_214` has already been consumed. Change the demo role to Rider to test insufficient scope. Demo decisions are simulated, never submit an approval to Teamski, and persist only in the current browser session. Triage accepts a comma-delimited CSV with headers; use invented data to test. The demo performs no real private review queue writes.

## Connection contract

`src/data/contracts.ts` defines runtime Valibot schemas and inferred view-models. `src/data/client.ts` binds queries, validated mutations and detail reads to domains. `src/data/fixtures.ts` supplies the in-memory demo implementation. Backend wire payloads were not supplied. The paths and JSON shapes below are the frontend's integration contract, not a claim about a deployed API. Adapt differences in the data layer rather than in page components.

Configure `public/patamesh.json` (the served `/patamesh.json` in production) to switch without rebuilding. Example:

```json
{
  "apiUrl": "/api",
  "healthUrl": "/api/health",
  "sources": {"speech": "/speech-api", "sponsors": ""},
  "signInUrl": "/auth/sign-in",
  "eventsUrl": "/api/events"
}
```

An `apiUrl` applies to all repositories; `sources` supplies base URL overrides per domain, not full endpoint paths. An empty string disables that live domain. Optional build defaults are `VITE_API_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` and `VITE_MAP_STYLE_URL`. Do not put a service-role key, private sponsor key, or any other secret in a client configuration. Optional `supabaseUrl` and `supabaseKey` enable Supabase Realtime using a **public** project key. Require appropriate database row-level security and first-party authentication. Make the configuration file trusted, same-origin and refreshable.

Unconfigured domains use labeled demo fixtures. A configured endpoint is health checked by reading it, optionally gated by `healthUrl`. Failed reads are **Unavailable**, not silently replaced with fixtures. A schema violation reports the invalid field and rejects the entire payload. The application re-reads configuration and revalidates the in-memory query cache every 20 seconds while visible, when coming online, or via Check sources. Changed lists replace previous lists, never merge fixtures into live data. Settings > Data sources has per-domain overrides in Vite development only. All HTTP requests use first-party credentials. Use same-origin routes or configure explicit credentialed CORS. Browsers cannot enforce backend scope, write authorization, expiration, or cryptographic integrity.

### Reads

Each successful GET returns the JSON value for the indicated `schemas` key, without an additional wrapper. Configure related domains together for cross-domain mutations. The graph response declares the authenticated user, revisions, and active zones. The public card detail should not require owner-list access.

| Domain | GET relative to base | Status |
| --- | --- | --- |
| resolve | `/v1/resolutions` | Resolution history: assumed read endpoint, confirm with backend |
| gaps | `/v1/coverage-gaps` | Coverage-gap list and public demand cells: assumed read endpoint, confirm with backend |
| proposals | `/v1/proposals`, `/v1/proposals/{id}` | Proposal list/detail: assumed read endpoint, confirm with backend |
| cards | `/v1/cards` | Owner's card list: assumed read endpoint, confirm with backend |
| notifications | `/v1/notifications` | Notifications: assumed read endpoint, confirm with backend |
| sponsors | `/v1/sponsor-status` | Sponsor status: assumed read endpoint, confirm with backend |
| cards | `/v1/cards/{id}` | `cardSchema` exact or strict fuzzy payload, independently issued opaque IDs |
| trust | `/v1/trust` | Locked eval, aggregate checks, published replays and public receipts only |
| graph | `/v1/graph` | Assumed workspace, identity, coverage and revision snapshot |
| observations | `/v1/anchors` | Assumed public landmarks |
| clarify | `/v1/clarifications` | Assumed active tokens |
| speech | `/v1/transcribe/config` | Assumed STT provider and configuration state |
| triage | `/v1/triage` | Assumed row limit, masked private review and historical lanes |

### Writes

The client expects JSON responses. An unsuccessful request may include a public, non-sensitive `reason`. Never return internals, raw addresses in public responses, or unauthenticated receipt fields as verified.

- POST `/v1/transcribe`: multipart `audio`; returns `{text,lang,confidence?}`. POST `/v1/resolve`: `{transcript,lang,request_id}` using the approved, masked transcript. POST `/v1/clarify`: `{token,candidate_id,graph_revision}`. Both resolution operations return `resultSchema`.
- POST `/v1/cards`: `{resolution_id,tier}` returns a card. Return `fuzzy_id` for server-sanitized sharing. POST `/v1/cards/{id}/audio` with `version` returns three completed audio descriptors. POST `/v1/cards/{id}/recipient-feedback` with `{choice,correction,report}` returns `{ok:true}`. Feedback is private and is not echoed to other visitors.
- POST `/v1/proposals/duplicates`: `{name,point}` returns a ranked list. POST `/v1/proposals`: multipart `proposal` (JSON) and optional `attachment`. POST `/v1/proposals/{id}/approve`, `/reject`, `/redraft`: `{payload_hash,base_version,reason}`. Return a proposal, including the resulting `audit` for consumption. The server must atomically check the reviewer, scope, payload, version, and one-time consumption. The client waits for a response before showing a decision.
- POST `/v1/triage/batch`: `{addresses}` returns `{rows,reviewer_hours}`. POST `/v1/triage/review`: `{ids}` returns `{ok:true}`. POST `/v1/trust/parse`: locked run metadata, transcript and model; returns a validated AST. POST `/v1/notifications/read` and `/v1/auth/logout` return `{ok:true}`. Confirm non-blueprint write names with the backend as well.
- Supabase Postgres change notifications and optional named SSE events invalidate the matching reads (`resolutions`, `clarifications`, `pending_commits`, `coverage_gap_queue`, `graph_revision`, `sponsor_health`, `teamski_activity`, `notifications`). The `resolve_stage` SSE message carries `request_id` and `stage` (`Parse` or `Solve`). Re-fetching on invalidation keeps validation and read authorization in one place.

## Map and offline data

`src/map` wraps MapLibre GL JS. The app requests visible OSM-derived vector tiles, never public OSM raster servers. `public/region` is a small self-hosted Rourkela extract from [OpenFreeMap](https://openfreemap.org/) using the [OpenMapTiles](https://openmaptiles.org/) schema, with Noto Sans Bold glyph ranges. Data copyright [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/). Source tiles are accessible as `/region/{z}-{x}-{y}.pbf`. Additional visible areas use OpenFreeMap. The local style is in `src/map/style.ts`. `styleUrl` can supply a different compatible OSM vector style; specify `attribution` with its provider credits. Use only a tile service that permits your traffic. `public/vendor/renderer.js` uses MapLibre projection and the same real vector tiles for browsers without WebGL2. Neither renderer stores tiles for offline use.

Only Drop Card payloads get the attributed SVG schematic. `public/sw.js` stores the app shell, then card HTML, JSON, SVG and completed audio on explicit save. The completion record is written last. The audio cache key is a SHA-256 digest of the approved step text, language, voice and version. No general API or tile cache exists. Saving allows later use on that device; expiry cannot revoke downloaded copies. The server should reject expired links and provide new card versions after any approved content change.

`public/vendor` keeps MapLibre JS/CSS, Supabase, Papa Parse, UTF-8 QR generation, and fallback vector decoding outside the starter's single-file JS bundle. The corresponding npm dependencies are pinned in `package-lock.json`. Rebuild these assets with `node scripts/vendor.mjs` when those dependencies change. Local fonts under `public/fonts` are the variable Latin, Devanagari and Odia subsets, with their licenses. English source messages and Hindi and Odia translations are indexed in `public/i18n`.