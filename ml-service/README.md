# GeoReasoner ML service

```bash
cd ml-service
python3 -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000
```

The checkpoint is loaded from `models/damage_model_best.pt`. The Node backend
proxies `/api/ml/*` to this service; set `ML_SERVICE_URL` if it is not on port
8000. OSMnx routing and allocation require a real drivable road graph. If retrieval
fails, the service returns an error, never a straight-line replacement. Route ETA
is an estimate using a 35 km/h assumption, not live traffic or road clearance.

## Image location and assessment modes

Upload aligned pre/post images in the Damage Analysis page. Leave all four bounds
blank for whole-image classification via `/classify-pair`. This runs the supplied
checkpoint but emits no geographic features and no building/population counts.
For per-feature mapping, provide actual full-image WGS84 bounds (west, south,
east, north). Building annotation extents and city names are not image bounds.
JSON bounds can be imported in the UI. GeoTIFF metadata is not extracted automatically.

Sparse OSM footprints use a labeled grid for real model inference. Grid cells are
not detected buildings. The checkpoint validation F1 is approximately 0.55; model
confidence is not field confirmation. Neither mode estimates occupancy/casualties.

## US guidance and reports

The default US guidance corpus contains short, attributed CDC/NWS excerpts for
floods, wildfire, and earthquake safety in `app/us_guidance.json`. This is limited
public-safety guidance, not comprehensive response doctrine. Unsupported actions
return insufficient evidence. Set `PROTOCOL_JURISDICTION=IN` only to deliberately
use the existing ingested Chroma corpus. Optional configured LLM review remains
advisory; missing credentials never produce a compliance approval.

Situation reports are persisted by the backend. With no configured LLM, the
service produces an explicitly labeled template from structured records. Provider
failures are surfaced; no invented narrative is substituted.

## Local startup

From the repository root, use separate terminals:

```bash
cd ml-service
OMP_NUM_THREADS=1 .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

```bash
cd backend
ML_SERVICE_URL=http://127.0.0.1:8000 npm start
```

```bash
cd frontend
npm run dev
```

Use an unused port and matching ML_SERVICE_URL if another application owns 8000.
Restart existing processes after code changes. Vite proxies /api and /uploads to
port 5000. Production hosting must supply equivalent proxies or VITE_API_BASE_URL.
Backend database/JWT credentials remain in the existing local environment; do not
commit them. CORS_ORIGINS accepts comma-separated allowed frontend origins.

## Verification

```bash
cd frontend && npm run lint && npm run build
cd ../ml-service && OMP_NUM_THREADS=1 .venv/bin/python -m pytest -q -k 'not ingested'
cd ../backend && npm run test:integration
```

The PostgreSQL integration test rolls its test records back. Unit tests contain
explicit test doubles; production dashboards do not load these fixtures. Existing
saved records are preserved, not silently deleted or relabeled as validated data.
