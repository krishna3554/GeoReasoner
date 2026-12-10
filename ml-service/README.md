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
JSON bounds can be imported in the UI. RGB GeoTIFF pairs supply their embedded
CRS and transform automatically via `/assess-pair`; both dates are reprojected to
a shared north-up WGS84 grid. Conflicting footprints, missing georeferencing,
unlabeled RGB bands, high-bit-depth data and uncovered pixels are rejected.
The service creates protected PNG previews for the browser. Pixel grid alignment
does not correct sensor distortions or replace visual co-registration checks.

The optional **xBD label JSON** inputs recover full-image transforms from matched
pixel/geographic vertices, with filename/dimension, control coverage and residual
checks. The original label files for the included Midwest flood tile `00000000`
are in `sample_data`. Upload each JSON with its corresponding PNG; manual bounds
can stay blank. The mapped grid comes from real model inference. Source labels
provide coordinates, not the predicted damage classes.

Sparse OSM footprints use a labeled grid for real model inference. Grid cells are
not detected buildings. The checkpoint (`models/damage_model_best.pt`, ~42.5 MB,
Epoch 10) achieves **val_f1 = 0.5492** on Hugging Face xBD Parquet splits (`8,043`
bi-temporal pairs; `train=2,799`, `test=933`, `hold=933`, `tier3=3,378`),
outperforming the official Gupta et al. (2019) ResNet-50 xBD baseline
(`~0.256–0.265` weighted damage F1) while staying lightweight enough for single-pass
CPU inference. Model confidence (`confirmed >= 0.75`, `likely >= 0.45`,
`unknown < 0.45`) is not field confirmation, and neither mode estimates
occupancy or casualties. See the root
[Model training evaluation and benchmark comparison](../README.md#model-training-evaluation-and-benchmark-comparison)
for the complete Epoch 01–10 log and comparison against Siamese U-Net ensembles
and Transformer architectures.

## Jurisdiction, guidance and reports

The US guidance corpus contains attributed CDC/NWS guidance for
floods, wildfire, and earthquake safety in `app/us_guidance.json`. This is limited
public-safety guidance, not comprehensive response doctrine. Unsupported actions
return insufficient evidence. Send `jurisdiction: "IN"` or `"US"` to
`/protocol-check` for each incident. India uses the ingested Chroma corpus;
missing ingestion is reported as unavailable. `PROTOCOL_JURISDICTION` is only a
legacy default when a caller omits jurisdiction. Requests never mutate that
environment variable. Optional configured LLM review remains
advisory; missing credentials never produce a compliance approval.

Situation reports are persisted by the backend. With no configured LLM, the
service produces an explicitly labeled template from structured records. Provider
failures are surfaced; no invented narrative is substituted.

## Incident response assistant

The authenticated Node API orchestrates the workflow and persists plans. These
ML-service endpoints are internal and must not be exposed directly on the public
internet; use the Node authentication/role checks and a private service network.
All endpoints except `GET /health` require `X-GeoReasoner-Service-Token`. Set the
same `ML_SERVICE_TOKEN` on both services, or use their shared `JWT_SECRET`; both
derive HMAC-SHA256 with message `georeasoner-ml-service-v1`. Missing server-side
configuration returns 503; missing/incorrect credentials return 401. Browser
CORS is empty by default (`ML_CORS_ORIGINS` is the explicit override).
The model key stays in the service environment. Existing OpenAI, OpenRouter and
Anthropic configurations remain supported through `app.situation_report.call_llm`.

| Endpoint | Request | Result |
| --- | --- | --- |
| `POST /assistant/intake` | `{message, country: "IN"\|"US"\|null, context: {}}` | Schema-validated title, normalized hazard, severity, location query, supplied coordinates, reported affected people, summary and clarification |
| `POST /geocode` | `{query, country: "IN"\|"US"\|null}` | Photon/OSM candidates with country, coordinates, source and retrieval time |
| `POST /context-data` | `{latitude, longitude, country: "IN"\|"US", hazard_type, occurred_at?}` | Independent alert and imagery status, records, provenance, coverage and retrieval time |
| `POST /assistant/reason` | `{message, context: {}, evidence: {records: [{id, source, status, data}]}}` | Summary, prioritized cited actions, cited capability requirements, caveats and questions |

Intake accepts flood, fire, earthquake, cyclone, structural, infrastructure,
medical, shelter and unknown hazards. The application ignores model-generated
coordinates; only explicit coordinate pairs in report/context survive validation.
An unresolved location requires geocoding or clarification. Intake and reasoning
return clear errors when the provider is missing or fails. Invalid structured
output receives one retry, with no raw model content echoed in the error.

Reasoning accepts citations only from `evidence.records[].id`. Exact resource
quantities are retained only when a structured documented requirement supplies
the same capability, quantity and unit. Other quantities become unknown. These
outputs are advisory; dispatch remains an authorized backend operation.

### Provider coverage and configuration

No new packages are required. Optional environment overrides:

```dotenv
GEOCODING_URL=https://photon.komoot.io/api
SACHET_RSS_URL=https://sachet.ndma.gov.in/cap_public_website/rss/rss_india.xml
NWS_ALERTS_URL=https://api.weather.gov/alerts/active
USGS_EVENTS_URL=https://earthquake.usgs.gov/fdsnws/event/1/query
IMAGERY_STAC_URL=https://stac.dataspace.copernicus.eu/v1/search
WORLDPOP_API_URL=https://api.worldpop.org/v3/population
PROVIDER_USER_AGENT=GeoReasoner/1.0 (your deployment contact)
```

- Photon candidates are checked against the requested country and WGS84 ranges.
  Multiple candidates remain visible for the caller to resolve.
- US NWS results are active weather alerts for the incident point, not a complete
  incident feed. USGS adds recorded earthquakes within 100 km during the last
  seven days for earthquake, structural and unknown hazards.
- India SACHET uses its published national RSS/CAP links, ETags and conditional
  requests. To bound traffic and latency, this implementation checks the latest
  eight CAP documents. Results explicitly report partial national coverage;
  alerts without inline geometry have unknown local relevance. District-code
  boundary resolution and full feed ingestion are still future provider work.
- Copernicus STAC searches Sentinel-2 L2A acquisitions covering the point after
  the supplied event time, or within 30 days when time is unknown. It returns
  catalog metadata only. It does not download imagery, confirm suitability,
  infer a damage footprint, or run the damage model on catalog data.
- WorldPop unions polygon collections so overlapping features do not double
  count exposure. Missing/invalid totals are unavailable, never zero. A genuine
  returned zero is preserved. Dataset year and area remain unknown unless the
  provider supplies them. The requested year defaults dynamically to this year.

Provider responses use bounded timeouts and in-memory TTL/ETag caching. Failures
retain `unavailable`/`partial` status. Cached timestamps describe retrieval time,
while alert/imagery timestamps describe observation/acquisition time.

Sources: [SACHET feed portal](https://sachet.ndma.gov.in/CapFeed),
[SACHET ETag integration guide](https://sachet.ndma.gov.in/docs/Integration_Guide_For_Agencies.pdf),
[Photon API](https://github.com/komoot/photon/blob/master/docs/api-v1.md),
[NWS API](https://www.weather.gov/documentation/services-web-api),
[USGS API](https://earthquake.usgs.gov/fdsnws/event/1/),
[Copernicus STAC](https://documentation.dataspace.copernicus.eu/APIs/STAC.html),
[WorldPop API](https://api.worldpop.org/v3/documentation).

### Allocation and routing

Allocation enforces at least one matching explicit required capability, resource
status, and country when both records supply one. Discovered facilities with
unverified availability cannot satisfy deployable inventory. The legacy registry
allocation path can use explicitly reported registry quantities, with their
verification caveat retained by the backend; the chatbot's dispatch action is
stricter. Multi-stop assignments contain geometry and distance for the actual
previous-stop-to-destination leg. A missing road path is labeled unknown, never
asserted as a confirmed physical road closure.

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
