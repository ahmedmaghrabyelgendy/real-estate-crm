# منصة عقارات مع CRM للوسيط — المشروع 13

Real-estate platform for brokers: property listings with photos and video,
precise filters (city / area / price), saved searches, lead pipeline from
first interest to closed deal, broker-to-broker messaging, and an interactive
map with points of interest (Leaflet + OpenStreetMap).

## Stack — and why

- **Node.js + Express + SQLite (node:sqlite)** — same proven stack as the
  earlier portfolio projects: zero external DB server, runs on Windows with
  a single `npm install`. (Postgres + PostGIS rejected: separate server for
  a demo-scale dataset; haversine in SQLite is enough.)
- **Vanilla JS RTL frontend, no build step** — the pages are plain HTML/JS
  served by Express; nothing to compile.
- **Leaflet + OpenStreetMap** — interactive map with no API key.
  (Google Maps rejected: needs a paid key.)
- **multer + jimp (pure JS)** — photo uploads with server-side 300px
  thumbnails. (Sharp rejected: native binary; jimp is pure JS and already
  proven in the OCR project.)
- **Socket.IO is intentionally NOT used** — messaging here is a simple
  inbox, not live chat; the brief does not ask for real-time chat.

## Design decisions

- **Media performance:** photo upload capped at 5MB; a 300px thumbnail is
  generated on upload and listings load thumbnails only; images lazy-load;
  lists paginate at 12 per page; the cover loads first.
- **Lead pipeline:** 6 stages (`new → contacted → viewing → negotiating →
  closed_won / closed_lost`) enforced server-side — a jump (e.g. `new →
  negotiating`) returns 400; every stage change writes an activity row.
- **Map:** bounding-box pin endpoint + POI layer toggles; property detail
  lists nearby POIs within 2km (haversine), grouped by kind.
- **Scoping:** brokers CRUD only their own properties/leads; clients can
  only message the broker of a property they inquired about (enforced
  server-side). All timestamps come from the server.
- **Money:** integer cents everywhere; filter params are EGP.

## Deviations from the brief (documented)

- `leads` gained a nullable `client_user_id` column — it is the only way
  to enforce server-side that a client may message only the broker of a
  property they inquired about.
- `POST /api/messages` also accepts `to_username` (in addition to
  `to_user_id`) so the broker UI can address a message by username.

## How to run (Windows, cmd)

```bat
git clone https://github.com/ahmedmaghrabyelgendy/real-estate-crm.git
cd real-estate-crm
npm install
npm start
```

Open http://localhost:3000 (browse), /map (map), /broker (broker board),
/manage (admin). If port 3000 is busy: `PORT=3001 npm start`.

The server prints:

```
Seeded 3 brokers, 12 properties, 8 POIs, 6 leads. Real estate running on http://localhost:3000 — manage: /manage
```

## Demo logins (demo only)

| Role | Username | Password |
|------|----------|----------|
| Admin | `admin` | `1234` |
| Broker | `broker` | `2222` |
| Broker 2 | `broker2` | `2222` |
| Broker 3 (no properties yet) | `broker3` | `2222` |
| Client | `client` | `1111` |

## Seed data

3 brokers, 12 properties (apartments / villas / offices / land / shops;
sale + rent; Cairo + Giza, 6 areas), ~30 media rows, 8 POIs (2 schools,
2 hospitals, 2 malls, 2 metro stations), 6 leads in different stages,
2 saved searches, 3 broker messages.

## Tests

```bat
npm run verify
```

The suite runs unit tests (geo, seed) plus live API tests against a spawned
server on port 3100 with a fresh temp DB: filters (incl. ALL-features
matching), pagination, map bounds, 2km POI radius, photo upload +
thumbnail generation (≤300px), 5MB limit, non-image rejection, pipeline
transitions + activity rows, scoping (403s), inquiry + saved searches,
message rules, admin endpoints, and static-file serving.

## Honest limits

- **Video is an embed URL / file link, not hosted video.** No transcoding
  happens on the server (that needs a media server); the player embeds the
  URL you paste (e.g. YouTube).
- **POIs are seeded data**, not a live API. Production path: Overpass API
  (OpenStreetMap) for real nearby places.
- **Photos are stored locally** in `uploads/` (gitignored). Production
  path: S3 / Cloudinary.
- **Seed cover photos are picsum.photos URLs** — they need internet to
  display; uploaded photos are local files and work offline.
- The map tiles (Leaflet + OpenStreetMap) need internet; the app itself
  works offline except tiles and seed covers.
