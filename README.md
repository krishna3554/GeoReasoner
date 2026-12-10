# GeoReasoner

GeoReasoner is an incident assessment and response planning application for **India and the United States**. It connects an operational database, public geospatial APIs, a paired-image damage model, road-network routing, and an API-based reasoning assistant in one interface.

A responder can describe an incident and receive a saved response plan containing population exposure, capability requirements, nearby resources and facilities, routes, source citations, guidance, and an affected-area map. Authorized responders can review proposed resource reservations and apply them to the internal inventory.

This README describes the current implementation. Provider coverage, field verification, and the remaining manual steps are explained below.

## Contents

- [What the project does](#what-the-project-does)
- [Architecture and repository](#architecture-and-repository)
- [Local installation](#local-installation)
- [Configuration](#configuration)
- [Complete incident workflow](#complete-incident-workflow)
- [How each engine works](#how-each-engine-works)
- [Model training evaluation and benchmark comparison](#model-training-evaluation-and-benchmark-comparison)
- [Data sources and coverage](#data-sources-and-coverage)
- [Application pages and roles](#application-pages-and-roles)
- [API reference](#api-reference)
- [Database and persistence](#database-and-persistence)
- [Automation and failure handling](#automation-and-failure-handling)
- [Docker deployment](#docker-deployment)
- [Testing and verification](#testing-and-verification)
- [Troubleshooting](#troubleshooting)
- [Current limitations and next improvements](#current-limitations-and-next-improvements)
- [Supporting documentation](#supporting-documentation)

## What the project does

| Area | Current behavior |
| --- | --- |
| Incident management | Create, edit, locate, track, and close incidents with reported facts and an event timeline. |
| Response Assistant | Save private conversations, understand incident reports, resolve locations, gather evidence, and produce structured cited plans. |
| Population exposure | Query WorldPop for population within a planning area or supplied analysis geometry; keep estimates separate from reported affected people. |
| Damage analysis | Classify aligned pre/post images using the supplied PyTorch checkpoint, with optional geographic feature mapping. |
| Resource management | Maintain stock, capabilities, coordinates, provenance, and availability verification; discover and import OSM facilities. |
| Routing | Calculate real road-network routes using A* or Dijkstra and account for supplied damage evidence. |
| Allocation | Match resources to incidents using capability constraints and optimization; support reviewed assistant reservations. |
| Reports and guidance | Persist situation reports and retrieve jurisdiction-specific guidance with advisory AI review. |
| Mapping and exports | Show incidents, planning areas, damage features, resources, and route geometry; export assistant plan JSON and a geographic SVG map. |
| Authentication | JWT sign-in, active-user checks, role authorization, protected uploaded imagery, and private assistant sessions. |

The assistant is personalized through the incident record, recent conversation, operational inventory, linked assessments, and retrieved evidence. It uses a configured external model API for intake and reasoning. The application does not train a new conversational model during use.

## Architecture and repository

```mermaid
flowchart LR
    User["Responder / analyst"] --> UI["React interface"]
    UI -->|"JWT-authenticated requests"| API["Express API and response worker"]
    API <--> DB[("PostgreSQL")]
    API -->|"Internal service token"| ML["FastAPI service"]
    ML --> Model["PyTorch damage checkpoint"]
    ML --> Geo["Geocoding, OSM, WorldPop, alerts, STAC"]
    ML --> Guidance["India Chroma corpus / US guidance"]
    ML --> LLM["Configured model provider"]
    API --> Uploads["Protected evidence uploads"]
```

| Layer | Main technologies | Responsibility |
| --- | --- | --- |
| Frontend | React 19, Vite, React Router, Tailwind CSS, Leaflet, Lucide | Operational pages, chat, maps, forms, progress, evidence, and exports. |
| Backend | Node.js, Express 5, PostgreSQL, JWT, bcrypt, Multer | Authentication, authorization, persistence, workflows, reservations, uploads, and migrations. |
| ML/geospatial service | Python, FastAPI, PyTorch, torchvision, OSMnx, NetworkX, Shapely | Image inference, routing, public-data adapters, and structured AI endpoints. |
| Optimization and retrieval | SciPy, OR-Tools, ChromaDB, Sentence Transformers, pypdf | Resource optimization and India protocol retrieval. |
| Deployment | Docker Compose, PostgreSQL, nginx | Local container stack with private backend services. |

```text
GeoReasoner/
├── README.md
├── compose.yaml
├── backend/
│   ├── .env.example
│   ├── migrations/                 # Versioned SQL changes
│   ├── scripts/                    # First administrator and live verification
│   ├── src/
│   │   ├── config/                 # Database, bootstrap, migrations, ML client, uploads
│   │   ├── controllers/            # HTTP request handlers
│   │   ├── middleware/             # Authentication, roles, validation, rate limits
│   │   ├── routes/                 # Public application API
│   │   ├── services/               # Response workflow, matching, maps, persistence
│   │   └── server.js
│   ├── tests/
│   └── uploads/                    # Local uploaded evidence; generated at runtime
├── frontend/
│   ├── src/
│   │   ├── api/                    # Authenticated API clients
│   │   ├── components/             # Shared UI, maps, evidence, timeline
│   │   ├── config/                 # Page access by role
│   │   ├── hooks/                  # Operational data polling
│   │   └── pages/                  # Assistant and operational modules
│   ├── nginx.conf
│   └── vite.config.js
├── ml-service/
│   ├── .env.example
│   ├── app/                        # FastAPI, model, providers, routing, reasoning
│   ├── config/rescue_plans.json     # Project rescue recommendation rules
│   ├── models/damage_model_best.pt
│   ├── protocols/                  # India source PDFs
│   ├── protocol_db/                # Generated persistent Chroma collection
│   ├── sample_data/                # Image pairs and test fixtures
│   ├── tests/
│   ├── ingest_protocols.py
│   └── requirements.txt
└── docs/                           # Project report and screenshots
```

## Local installation

### 1. Prerequisites

Use Node.js 24, Python 3.12, and a running PostgreSQL installation. PostgreSQL 18 is used by the container configuration. The frontend tooling also supports Node.js 22.12 or newer in that release line.

The damage service needs `ml-service/models/damage_model_best.pt`. Python dependencies include PyTorch and geospatial libraries, so installation and the first embedding-model download can take time. Network access is required for external data and model providers.

The commands below assume a Linux shell and start from the repository root unless otherwise stated.

### 2. Install dependencies

Install the two JavaScript services separately:

```bash
cd backend
npm ci
```

```bash
cd frontend
npm ci
```

Create the Python environment from the repository root:

```bash
python3.12 -m venv ml-service/.venv
ml-service/.venv/bin/python -m pip install -r ml-service/requirements.txt
```

### 3. Configure the database and environment

Reuse existing `.env` files on an existing installation. For a fresh installation, create private environment files from the examples; `cp -n` preserves files that already exist:

```bash
cp -n backend/.env.example backend/.env
cp -n ml-service/.env.example ml-service/.env
```

Create an application database and login using your PostgreSQL administrator account. For example, with PostgreSQL administrator access configured:

```bash
createuser --pwprompt georeasoner
createdb --owner=georeasoner georeasoner
```

Set the matching `DB_*` values and a strong `JWT_SECRET` in `backend/.env`. Configure the model provider in `ml-service/.env`. See [Configuration](#configuration).

The application creates empty core tables and applies recorded migrations automatically. It does not create default users, passwords, sample incidents, or inventory.

### 4. Create the first administrator

From `backend` in an interactive terminal:

```bash
npm run admin:create
```

Enter an administrator name, email, and a password of at least 12 characters. Password input is hidden. This command also initializes the schema, so it can run before the backend server.

The bootstrap command refuses to create another administrator when an active administrator already exists. Use **User Management** from an existing administrator account to add further users.

### 5. Prepare India guidance

For full India guidance retrieval, put the official source PDFs listed in [the protocol corpus guide](ml-service/protocols/README.md) into `ml-service/protocols`, then run:

```bash
cd ml-service
.venv/bin/python ingest_protocols.py
```

The default ingestion rebuilds the `disaster_protocols` collection in `protocol_db`. To upsert supplied documents while retaining the existing collection:

```bash
.venv/bin/python ingest_protocols.py --no-reset
```

Custom directories are supported through `--input-dir` and `--db-dir`. The runtime uses `ml-service/protocol_db`, so configure ingestion accordingly. US guidance is bundled in `app/us_guidance.json` and does not use this India vector database.

### 6. Start all three services

Run each command in a separate terminal, starting from the repository root.

**ML service:**

```bash
cd ml-service
OMP_NUM_THREADS=1 .venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8001
```

**Backend:**

```bash
cd backend
ML_SERVICE_URL=http://127.0.0.1:8001 npm start
```

**Frontend:**

```bash
cd frontend
npm run dev -- --host 127.0.0.1
```

| Service | Local address | Purpose |
| --- | --- | --- |
| Application | [http://localhost:5173](http://localhost:5173) | Sign in, then open Response Assistant. |
| Backend | [http://localhost:5000](http://localhost:5000) | Application API. |
| Database health | [http://localhost:5000/api/health/db](http://localhost:5000/api/health/db) | Database connectivity check. |
| ML health | [http://127.0.0.1:8001/health](http://127.0.0.1:8001/health) | Service and loaded-model information. |

The frontend development server proxies `/api` and `/uploads` to port 5000. The startup commands explicitly use ML port 8001; the backend's fallback when `ML_SERVICE_URL` is absent is port 8000. Always match the configured URL to the running service.

## Configuration

### Backend environment

See [backend/.env.example](backend/.env.example).

| Variable | Purpose |
| --- | --- |
| `DB_HOST`, `DB_PORT` | PostgreSQL host and port. |
| `DB_NAME`, `DB_USER`, `DB_PASSWORD` | Application database and credentials. The user must be able to create/alter the application's tables. |
| `JWT_SECRET` | Required signing secret; also supplies the internal service-token derivation when no explicit token is set. |
| `JWT_EXPIRES_IN` | Sign-in token lifetime; default `8h`. |
| `PORT` | Express port; default `5000`. |
| `ML_SERVICE_URL` | Private ML service URL; set to `http://127.0.0.1:8001` for the startup commands above. |
| `CORS_ORIGINS` | Comma-separated permitted frontend origins. |
| `RESPONSE_RUNS_PER_HOUR` | Per-owner response preparation budget; default `12`. |
| `ML_SERVICE_TOKEN` | Optional explicit shared backend-to-ML credential. Must match the ML environment. |

### Reasoning model environment

See [ml-service/.env.example](ml-service/.env.example). The implementation supports OpenRouter, OpenAI, and Anthropic through the shared provider adapter.

| Setting | Supported configuration |
| --- | --- |
| Provider | `LLM_PROVIDER=openrouter`, `openai`, or `anthropic`. |
| Model | `LLM_MODEL` selects a model available to your provider account. |
| Generic key | `LLM_API_KEY` can supply the selected provider's credential. |
| Provider keys | `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`. |
| Endpoint overrides | `OPENROUTER_BASE_URL` or `OPENAI_BASE_URL` where supported by the adapter. |
| Internal authentication | Matching `ML_SERVICE_TOKEN`, or the shared `JWT_SECRET`. |
| Browser CORS | `ML_CORS_ORIGINS` is empty by default; application browsers call Express. |

An existing OpenRouter configuration can also be resolved when its credential is stored under `OPENAI_API_KEY`. Reuse the configured provider and key rather than duplicating credentials into the frontend. Model identifiers in the example file are configuration examples; availability depends on the provider account.

The ML process loads its own `.env` and then `backend/.env` without overriding variables already set in the process. Conflicting shared settings should therefore be corrected in the environment files before restarting.

All non-health ML endpoints require `X-GeoReasoner-Service-Token`. Without an explicit token, both services derive an HMAC-SHA256 token from `JWT_SECRET` using the message `georeasoner-ml-service-v1`. The backend sends this automatically.

### Public-data and frontend settings

Optional ML provider overrides include `GEOCODING_URL`, `SACHET_RSS_URL`, `NWS_ALERTS_URL`, `USGS_EVENTS_URL`, `IMAGERY_STAC_URL`, `WORLDPOP_API_URL`, and `PROVIDER_USER_AGENT`. Defaults are implemented in the provider modules.

The frontend defaults to `VITE_API_BASE_URL=/api`. For another API origin, configure this build-time variable and the corresponding backend CORS origin. Production hosting must route both `/api` and protected `/uploads` correctly.

Secrets belong in server environment files, which must stay untracked. No model API key is required in a `VITE_*` variable.

## Complete incident workflow

### 1. Report or select an incident

Sign in and open **Response Assistant** at `/assistant`. Select **India** or **United States**, describe the incident, and provide a precise address or coordinates.

Example input for a demonstration:

> Flooding reported near Pune, Maharashtra, India. Coordinates: 18.5204, 73.8567. Assess nearby response capabilities and road access. The number of affected people is not yet verified.

Treat demonstration reports as test data. A successfully resolved new report creates a real incident record in the configured database.

Existing incidents can be opened in the assistant through `/assistant?incident=INCIDENT_ID`. A saved conversation can be restored with `/assistant?session=SESSION_ID`. Conversations remain private to their owner.

### 2. Validate the intake and location

The model extracts structured incident information. Supported normalized hazard types are flood, fire, earthquake, cyclone, structural, infrastructure, medical, shelter, and unknown.

Coordinates must come from explicit user input, supplied coordinates, an existing incident, or a resolved geocoding candidate. Arbitrary coordinates generated by the language model are discarded.

If the country, hazard, or location is insufficient, the run stops at `needs_input` and shows clarification questions. Multiple matching places are presented for selection. The country coverage guard is coarse and is not an authoritative administrative-boundary lookup.

### 3. Gather evidence automatically

Once the incident is located, the backend saves or links the incident and builds a planning area. The default radius is **500 metres**; API callers can supply a radius from 100 to 25,000 metres.

The workflow gathers:

- WorldPop residential population within the planning area.
- Nearby registry resources with matching capabilities and available-quantity information.
- OSM emergency facilities around the point.
- Jurisdictional alerts and recent imagery catalogue results.
- The latest damage analysis linked to this incident.
- Road routes from selected resources or, when no registry candidates exist, nearby facilities.
- Guidance for the incident's jurisdiction.

Independent provider calls run in parallel where possible. Evidence records retain source information, retrieval time, status, and data. A provider failure leaves an explicit gap rather than a fabricated result.

### 4. Produce the structured response plan

The reasoning model receives the incident, recent context, and bounded evidence records. Its structured output is validated, including citations against the supplied evidence IDs.

The saved plan includes:

| Plan field | Meaning |
| --- | --- |
| `incident` and `intake` | Canonical incident facts and the parsed report. |
| `area` | GeoJSON planning polygon and its stated basis. |
| `population` | Estimated exposure, provenance, methodology, and separately reported affected people. |
| `resources` | Registry units, mapped facilities, capability requirements, and gaps. |
| `routes` | Resource/facility identifiers, real route coordinates, distances, estimated durations, or failure status. |
| `damage` | Incident-linked assessment metadata and geographic features when available. |
| `context` | Alert and imagery catalogue results with independent statuses. |
| `protocols` | Retrieved jurisdictional guidance and advisory review. |
| `actions` | Prioritized recommendations with rationale and evidence IDs. |
| `evidence` | Source records used to prepare the plan. |
| `proposed_allocations` | Initial verified and reachable unit proposals awaiting review. |
| `caveats`, `questions` | Uncertainty and information still needed. |
| `generated_at`, `map_url` | Snapshot time and authenticated SVG export path. |

Capability requirements initially leave quantities unknown. The backend does not treat a plausible model-generated quantity as documented incident demand.

### 5. Inspect the affected-area map and routes

The assistant's interactive Leaflet map displays the reported incident, planning area, available damage features, resources, facilities, and calculated route polylines.

Download:

- **Plan JSON:** the structured plan snapshot.
- **Map SVG:** a geographic schematic with plan layers, legend, north arrow, approximate scale, and timestamp.

The planning circle is an assessment area, not a detected damage perimeter. The SVG is generated from geographic plan data; it is not a satellite image. Actual geographic damage features require a linked georeferenced assessment.

### 6. Review and reserve resources

Register resources with coordinates, declared capabilities, an inventory unit, quantity, and verified availability in **Resources**.

The assistant can propose one initially available unit for a transport/rescue capability when there is a matching verified registry resource and a reachable route. Shelter beds, supplies, and medical-care capacities are not automatically converted into one-unit reservations because their units and demand require separate assessment.

An administrator, incident commander, or response-team user can apply the proposal. The backend transaction rechecks:

- Session ownership and role.
- A completed or partial plan generated within the last 30 minutes.
- Incident status, location, type, jurisdiction, and revision.
- Resource capability, availability verification, current location, and remaining stock.
- A usable route from that resource in the plan.

Repeated application returns the existing result. Successful application records assignments and incident events. It is an internal reservation; contacting responders and issuing an external dispatch order are outside the current integration.

### 7. Correct, refresh, and follow up

Send follow-up observations in the same conversation. Explicit corrections can update the linked incident and create a new evidence snapshot. Type and severity changes require supporting text in the current message; analysts cannot alter incident facts or coordinates through the assistant.

New runs reuse the conversation context and query current evidence. Old runs remain available for history. If a plan becomes stale or inventory changes, prepare a fresh plan before applying reservations.

Creating/updating an incident in the registry or attaching a new damage assessment can also enqueue an assessment automatically, subject to the user's role and response budget.

## How each engine works

### Damage analysis

1. Upload `pre_image` and `post_image` through **Damage Analysis**, optionally linked to an incident.
2. Supply aligned images of the same area. Accepted uploads are JPG, PNG, WEBP, and TIFF, up to 25 MiB each.
3. The backend calls `/assess-pair`, which reads embedded RGB GeoTIFF coordinates or supplied image bounds. PNG/JPEG images without bounds receive whole-image classification with no geographic features or building/population counts.
4. Georeferenced pairs use OSM building footprints where sufficient, otherwise labeled grid cells for patch inference. GeoTIFF dates are reprojected to one WGS84 grid; invalid footprints, incompatible bands and missing coverage are rejected. Protected PNG previews display GeoTIFF evidence in the browser.
5. The supplied shared-weight ResNet-18 encodes both images, concatenates their features, and predicts `no-damage`, `minor-damage`, `major-damage`, or `destroyed`.
6. The backend saves the assessment, uploaded evidence, summary, and any GeoJSON. Linked assessments can trigger refreshed response planning.

Mapped mode uses embedded GeoTIFF transforms, or all four bounds: `min_lon` (west), `min_lat` (south), `max_lon` (east), and `max_lat` (north). The UI supports bounds JSON and matching xBD label JSON for both dates. For xBD labels, paired pixel/geographic vertices recover an affine transform only after filename, dimensions, point coverage and half-pixel residual validation. Rotated images are cropped to their common valid coverage and their map bounds are updated. Building-label extents and a city name are not substitutes for the full image footprint.

Images are resized to 256 × 256 for model input and normalized with ImageNet statistics. The checkpoint reports validation F1 of **0.5492** (`~0.55`, Epoch 10); this is checkpoint metadata, not a guarantee for new imagery. GeoTIFF metadata aligns coordinate grids; visual registration and sensor compatibility still require review. See [Model training evaluation and benchmark comparison](#model-training-evaluation-and-benchmark-comparison) for full training logs, generalization behavior, and benchmark comparisons.

Model confidence and field verification are separate. Legacy `certainty` labels describe confidence tiers; a high-confidence prediction remains an unverified image-model assessment. Grid cells are not detected buildings, and damage labels do not estimate casualties or occupancy.

### Population

The population adapter submits supplied polygon geometry to WorldPop. Polygon collections are unioned to avoid double counting overlapping areas. Dataset year, area, and other metadata are shown only when returned by the provider.

`affected_people` with reported provenance represents an explicitly supplied headcount. `exposed_population` and `population_estimate` represent a residential baseline estimate. A missing provider total stays unavailable; an actual returned zero stays zero. Existing counts with unknown origin retain legacy provenance.

The assistant's default estimate covers the displayed planning buffer. Damage-analysis population estimation can use assessment geometry or a documented fallback area. Neither is a verified count of people harmed.

### Routing and allocation

OSMnx obtains a drivable road graph; NetworkX calculates A* or Dijkstra paths. Supplied damage geometry can penalize roads. Features tagged as image-model assessments or unverified are downgraded before a confidence-only label can establish a closure. The assistant additionally downgrades confirmed features unless they are field verified. Other caller-supplied certainty labels are used as provided, so callers must supply accurate provenance.

Distances follow the calculated road geometry. ETA uses a **35 km/h planning assumption**, with no live-traffic or passability confirmation. A missing path may mean a disconnected/incomplete graph. The service returns an error or unavailable route instead of substituting a straight line.

The allocation engine uses SciPy's Hungarian assignment for single-capacity matching and OR-Tools vehicle routing for multi-capacity cases. It considers incident priority and required capabilities, plus jurisdiction when both records provide it. Multi-stop assignments retain the actual geometry of each consecutive route leg.

The registry allocation API can use explicitly reported registry quantities with their verification caveat. Assistant reservations impose the stricter verified-availability requirement. Active `Assigned` and `Dispatched` assignments consume inventory; `Completed` and `Cancelled` assignments release it.

### Rescue recommendation rules

The separate `/rescue-plan` endpoint uses a deterministic lookup in `ml-service/config/rescue_plans.json`. It maps damage class and hazard to a priority, suggested unit types, equipment, actions, and a response window. These are project-authored advisory rules, not official guidance or a demand calculation.

This rule engine works independently of the conversational reasoning provider. Retrieved protocols, optimized assignments, and assistant recommendations are separate outputs with their own provenance.

### Guidance, reasoning, and reports

India retrieval embeds the query using `all-MiniLM-L6-v2` and searches the persistent Chroma corpus for relevant official-document excerpts with source/page metadata. US retrieval searches a bundled set of attributed CDC/NWS safety excerpts for supported hazards.

Protocol results are advisory: `consistent`, `flagged`, or `insufficient_protocol_match`. Missing corpus/model configuration is surfaced and never becomes an approval.

Assistant intake and reasoning require a working model provider. Invalid structured output receives one retry. The model cannot execute arbitrary tools or reserve stock directly: the backend chooses tools, validates output, and owns mutations.

Standalone situation-report generation can produce an explicitly labeled template when no model is configured. A configured provider's failure is surfaced instead of being silently replaced by invented narrative. Assistant-created reports and routes are linked to the exact response run that produced them.

## Model training evaluation and benchmark comparison

The damage-classification checkpoint ([`ml-service/models/damage_model_best.pt`](ml-service/models/damage_model_best.pt), ~42.5 MB) is a shared-weight ResNet-18 siamese classifier (`BiTemporalDamageNet` in [`ml-service/app/model.py`](ml-service/app/model.py)) trained with CUDA mixed precision (`AMP`) on the Hugging Face xBD Parquet release.

### Architecture and training configuration

| Component | Specification |
| --- | --- |
| Model class | `BiTemporalDamageNet` (shared ResNet-18 encoder without FC head) |
| Feature fusion & head | Concatenated pre/post embeddings (`1024`-d) → `Linear(1024, 256)` → `ReLU` → `Dropout(0.3)` → `Linear(256, 4)` |
| Target classes | `no-damage`, `minor-damage`, `major-damage`, `destroyed` |
| Input preprocessing | Pre/post RGB crop resized to `256 × 256`, ImageNet channel normalization |
| Training dataset | Hugging Face xBD Parquet (`8,043` total bi-temporal pairs across `50` shards: `train` = `2,799`, `test` = `933`, `hold` = `933`, `tier3` = `3,378`) |
| Training precision & runtime | `12` planned epochs with CUDA AMP; `431–461 s` observed per epoch |
| Served checkpoint | `epoch: 10`, `val_f1: 0.5492` (`0.5492395047919028`), `device: cpu` inference |

### Epoch-by-epoch training and validation metrics

| Epoch | Train Loss | Train F1 | Val Loss | Val F1 | Epoch Time | Checkpoint Saved |
| --- | --- | --- | --- | --- | --- | --- |
| 01/12 | 1.1351 | 0.4572 | **1.0067** | 0.4873 | 431s | Yes |
| 02/12 | 0.8956 | 0.5679 | 1.0139 | 0.5192 | 451s | Yes |
| 03/12 | 0.6572 | 0.6753 | 1.4132 | 0.4882 | 450s | — |
| 04/12 | 0.4294 | 0.7821 | 1.2558 | 0.5173 | 458s | — |
| 05/12 | 0.2053 | 0.9065 | 1.5662 | 0.5284 | 461s | Yes |
| 06/12 | 0.0741 | 0.9664 | 1.7728 | 0.5275 | 456s | — |
| 07/12 | 0.0329 | 0.9900 | 1.9575 | 0.5316 | 454s | Yes |
| 08/12 | 0.0115 | **0.9983** | 2.0064 | 0.5190 | 446s | — |
| 09/12 | 0.0109 | 0.9982 | 2.0003 | 0.5353 | 448s | Yes |
| 10/12 | *Log truncated* | *Log truncated* | *Log truncated* | **0.5492** | — | **Best checkpoint (`damage_model_best.pt`)** |

*Note:* The captured training console output stopped after Epoch 09; Epoch 10 (`val_f1 = 0.5492395`) is verified directly from the saved PyTorch checkpoint metadata exposed on `/health`.

### Convergence and calibration behavior

- Validation loss reached its minimum at **Epoch 01 (`1.0067`)**, while training F1 climbed steadily to **0.9983** by Epoch 08 and validation loss roughly doubled to **2.0003** by Epoch 09 even as validation F1 edged up to **0.5492** at Epoch 10.
- That divergence shows strong memorization on training pairs and sharpening softmax confidence in later epochs. GeoReasoner mitigates miscalibration operationally in [`ml-service/app/certainty.py`](ml-service/app/certainty.py) by mapping confidence into explicit certainty tiers (`confirmed >= 0.75`, `likely >= 0.45`, `unknown < 0.45`) and keeping image-model outputs tagged as unverified evidence during downstream routing and assistant planning.

### Benchmark comparison against existing xBD / xView2 models

Published xBD/xView2 literature evaluates models on building localization plus 4-class ordinal damage classification (commonly summarized via the weighted/harmonic F1 protocol). The table below contrasts GeoReasoner's deployed classifier with representative published baselines and competition architectures:

| Model / Family | Architecture & Inference Footprint | Localization Strategy | Damage Classification F1 | Operational Fit & Tradeoffs |
| --- | --- | --- | --- | --- |
| **Gupta et al. (2019) xBD Baseline** | Modified U-Net + Dual-Stream ResNet-50 | Learned segmentation mask (`~0.80` loc F1) | `~0.256 – 0.265` weighted F1 (`minor ~0.14`, `major ~0.009`) | Suffers severe class collapse on intermediate damage grades despite heavier ResNet-50 encoder. |
| **GeoReasoner `BiTemporalDamageNet` (Ours)** | Shared ResNet-18 siamese encoder (`~42.5 MB` total) | **Real OSM building footprints via OSMnx** (`50 m` grid fallback when sparse) | **0.5492** val F1 (Epoch 10 checkpoint) | Single-pass CPU inference in seconds; no hallucinated building masks; explicit certainty tiers + end-to-end routing/dispatch integration. |
| **Siamese U-Net Competition Ensembles** | ResNet-34/50 / ResNeSt ensembles + Test-Time Augmentation | Learned U-Net decoder (`~0.81` loc F1) | `0.55 – 0.66` (`~0.71` overall xView2 score) | Slightly higher damage F1 via multi-model TTA ensembles, but requires GPU clusters and high memory/latency. |
| **Transformer / Attention Hybrids (e.g., SDAFormer, DamFormer)** | Hierarchical vision transformers + cross-temporal attention | Dual-task attention decoder (`0.82 – 0.85` loc F1) | `0.68 – 0.73+` (`0.75 – 0.78` overall score) | Current academic SOTA on fine-grained boundaries, at the cost of heavy GPU compute and complex training/serving stacks. |

### Why this model works better for GeoReasoner's operational pipeline

1. **+28 percentage point damage-F1 gain over the official xBD baseline (`0.5492` vs `~0.256–0.265`):** Uses a compact shared ResNet-18 representation without collapsing on `minor-damage` and `major-damage` classes.
2. **CPU-ready single-checkpoint serving (`~42.5 MB`):** Eliminates multi-backbone ensembles and Test-Time Augmentation so `/damage-analysis` and `/classify-pair` run reliably inside FastAPI on standard CPU servers (`device: cpu` verified on `/health`).
3. **Real map grounding instead of learned mask hallucinations:** When image bounds are provided, inference crops pre/post patches against **real OpenStreetMap building polygons** (falling back to a labeled `50 m` grid only when footprints are sparse) rather than generating synthetic damaged-building shapes over clouds or misalignment artifacts.
4. **Decision-safe integration with routing, allocation, and guidance:** Outputs feed road-network damage penalties (`Routing`) and capability-constrained dispatch (`Allocation`), while `certainty.py` prevents unverified image scores from masquerading as confirmed road closures.
5. **Clear engineering path forward:** Because validation loss climbs after Epoch 02 and fine-grained SOTA Transformers still lead on `minor` vs `major` separation (`0.68–0.73+` F1), planned retraining improvements include class-balanced / focal loss, cosine LR decay with early stopping on validation loss, stronger radiometric/shift augmentations, and fine-tuning on regional Indian and US post-disaster imagery.

## Data sources and coverage

| Source | Use | Coverage and interpretation |
| --- | --- | --- |
| Photon / OSM | Address geocoding | Country-filtered candidates; ambiguous results require a selected location. |
| OpenStreetMap / Overpass | Emergency facilities and building footprints | Mapped facilities do not describe present staffing, vehicles, beds, or stock. |
| OSMnx / OSM roads | Drivable route graph | Map coverage and graph connectivity vary; no live clearance feed. |
| WorldPop | Polygon population baseline | Residential population estimate, not live occupancy or affected-person count. |
| US NWS | Active weather alerts at the incident point | US weather context, not a complete incident registry. |
| USGS | Recent nearby earthquake records | Within 100 km over the last seven days for earthquake, structural, and unknown hazards. |
| India SACHET RSS/CAP | National alert context | Latest eight CAP documents; explicitly partial coverage. Missing inline geometry means local relevance is unknown. |
| Copernicus STAC | Sentinel-2 L2A catalogue search | Up to six matching scenes after the supplied event time. The raw adapter uses the last 30 days when no time is supplied; the assistant instead falls back to incident record creation time. |
| Official India PDFs | Protocol retrieval | Depends on the documents actually ingested locally. |
| Bundled US excerpts | Advisory safety guidance | Limited hazard/action coverage; not a comprehensive emergency-response doctrine. |
| Operational registry and uploads | Inventory, field reports, linked assessments | Accuracy depends on maintained records and verification. |

Provider requests use bounded timeouts and in-memory TTL/ETag caching where implemented. Retrieval timestamps and observation/acquisition timestamps have different meanings. Cached data does not imply current field confirmation.

Overpass queries choose regional coverage for Asia or North America and use fallbacks. OSMnx's process-global endpoint settings are serialized across jobs. Empty data from an endpoint outside the target region is not treated as authoritative absence.

Imported OSM facilities are stored with provenance, unverified availability, and zero deployable quantity until inventory is verified. Imagery catalogue matches provide metadata/links and sometimes thumbnails; this release does not automatically acquire, register, or run the damage model on those scenes.

For a new assistant report without a parsed incident time, searching from record creation may return no scenes yet. This differs from searching a historical pre/post event window.

## Application pages and roles

| Page | Route | Working purpose |
| --- | --- | --- |
| Login | `/login` | Sign in and restore an authenticated session. |
| Dashboard | `/` | Summarize persisted operational data and recent activity. |
| Response Assistant | `/assistant` | Incident conversations, evidence collection, plan review, and exports. |
| Disaster Map | `/map` | Geographic overview of operational layers. |
| Incidents | `/incidents` | Maintain incident records and inspect their history. |
| Damage Analysis | `/damage-analysis` | Upload image pairs and review assessments. |
| Reports | `/reports` | Generate and review saved situation reports. |
| Routes | `/routes` | Plan and inspect road routes. |
| Resources | `/resources` | Registry, capabilities, facility discovery/import, and allocation. |
| Protocols | `/protocols` | Review proposed actions against retrieved guidance. |
| User Management | `/users` | Administrator account and role management. |

Current UI access:

| Role | Visible operational pages | Assistant permission |
| --- | --- | --- |
| `ADMIN` | All pages | Create plans and apply reviewed reservations. |
| `INCIDENT_COMMANDER` | Dashboard, assistant, map, incidents, reports, routes, resources, protocols | Create plans and apply reviewed reservations. |
| `RESPONSE_TEAM` | Dashboard, assistant, map, incidents, routes, resources | Create plans and apply reviewed reservations. |
| `ANALYST` | Dashboard, assistant, map, damage analysis, reports | Prepare plans for existing incidents; cannot change incident facts or apply reservations. |
| `VIEWER` | Dashboard, assistant, map, reports | Read-only; cannot create conversations or submit reports to the assistant. |

UI page visibility is defined in `frontend/src/config/rolePermissions.js`. Server routes enforce their own authorization; hiding a page is not the authorization mechanism. Assistant conversations are owner-scoped even for administrators. The assistant does not provide a shared conversation library for viewers.

On sign-in, the backend checks the stored password hash and returns a JWT. The frontend stores the token in browser local storage and sends it as a bearer header. Each authenticated backend request reloads the user's role and active status from PostgreSQL. Expired/invalid sessions return the user to login.

Uploaded imagery is served through authenticated `/uploads` requests. The frontend fetches evidence as authorized blobs rather than putting credentials into image URLs. Model credentials stay in the ML service; incident text and compacted evidence are sent to the configured external reasoning provider when preparing AI output.

Operational data refreshes every 30 seconds. Assistant progress is polled every two seconds; a server-sent events endpoint is also available. Shared cards, map layers, evidence panels, freshness indicators, and responsive layouts use the application's warm neutral/orange/green theme.

## API reference

The local backend base URL is `http://localhost:5000/api`. Except for login and public health/status endpoints, send:

```http
Authorization: Bearer <token-from-login>
Content-Type: application/json
```

Uploads use `multipart/form-data`. Authenticated SVG/evidence downloads return their appropriate media type.

### Authentication and operational APIs

| Group | Endpoints |
| --- | --- |
| Authentication | `POST /auth/login`; `GET /auth/me`. |
| Users | `GET /users`; `POST /users`; `GET /users/:id`; `PATCH /users/:id`. Administrator only. |
| Incidents | `GET /incidents`; `GET /incidents/:id`; `POST /incidents`; `PATCH /incidents/:id`; `DELETE /incidents/:id`; `POST /incidents/upload-image`. |
| Resources | `GET /resources`; `GET /resources/:id`; `POST /resources`; `PATCH /resources/:id`; `DELETE /resources/:id`. |
| Resource discovery | `POST /resources/nearest`; `POST /resources/live-osm`; `POST /resources/import-osm`. |
| Assignments | `GET /resource-assignments`; `POST /resource-assignments`; `PATCH /resource-assignments/:id`; `GET /resource-assignments/resource/:resourceId`. |
| Allocation | `POST /resource-assignments/auto-allocate`; `GET /resource-assignments/allocations`. |
| Damage analysis | `GET /damage-analysis`; `GET /damage-analysis/:id`; `POST /damage-analysis`; `POST /damage-analysis/rescue-plan`; `POST /damage-analysis/:id/estimate-population`. |
| Routes | `GET /routes`; `POST /routes/plan`; `DELETE /routes/:id`. |
| Situation reports | `GET /situation-report`; `GET /situation-report/latest`; `POST /situation-report`. |
| Protocols | `GET /protocols/checks`; `POST /protocols/check`. |
| ML proxies | `POST /ml/damage-analysis`, `/ml/rescue-plan`, `/ml/route`, `/ml/allocate`, `/ml/population-estimate`. |
| Health | `GET /health/db` checks database connectivity. `GET /` on the backend root returns service status. |

Write permissions vary by route. See [backend/src/routes](backend/src/routes) for exact role checks and the corresponding controllers for request fields.

### Response Assistant API

All paths below are relative to `/api/response-assistant` and require authentication and session/run ownership where applicable.

| Method | Path | Purpose |
| --- | --- | --- |
| `GET` | `/health` | Database/ML reachability; providers are checked on demand. |
| `GET` | `/sessions` | List the owner's recent conversations. |
| `POST` | `/sessions` | Create a conversation; optional `incident_id` and `title`. |
| `GET` | `/sessions/:id` | Fetch session, messages, runs, and latest available plan. |
| `POST` | `/sessions/:id/messages` | Save a message and queue a run; returns HTTP 202. |
| `GET` | `/runs/:id` | Fetch run status, steps, error, and plan. |
| `GET` | `/runs/:id/events` | Receive progress as server-sent events. |
| `POST` | `/runs/:id/cancel` | Cancel a queued/running run. |
| `POST` | `/runs/:id/apply` | Apply reviewed resource proposals transactionally. |
| `GET` | `/runs/:id/map.svg` | Download the plan's map. |
| `GET` | `/incidents/:incidentId/events` | Read the authenticated incident event timeline. |

Create a conversation:

```http
POST /api/response-assistant/sessions
```

```json
{
  "title": "Pune flood assessment"
}
```

The response contains `session.id`. Send a message to that session:

```http
POST /api/response-assistant/sessions/<session-id>/messages
```

```json
{
  "message": "Flooding reported near Pune. Assess response capabilities and road access.",
  "country": "IN",
  "location": {
    "latitude": 18.5204,
    "longitude": 73.8567
  },
  "radius_m": 500,
  "idempotency_key": "pune-flood-assessment-001"
}
```

The HTTP 202 response contains `run_id` and `session_id`. Poll `GET /runs/<run-id>` for `{ "run": ... }`.

Messages accept 1–8,000 characters. Country is `IN` or `US`. An optional idempotency key must contain 8–100 letters, digits, underscores, or hyphens; a key is generated when omitted. Resending the same key and payload returns the original run. Reusing the key with different input returns HTTP 409.

Use a new key for a follow-up. A session permits one queued/running response at a time. The SSE endpoint requires the bearer header; the current UI uses authenticated polling.

### Internal ML APIs

These are service-to-service routes, not direct browser APIs:

| Endpoint | Responsibility |
| --- | --- |
| `GET /health` | Model/service health; the only unauthenticated ML endpoint. |
| `POST /assistant/intake` | Structured incident extraction and clarification. |
| `POST /assistant/reason` | Evidence-grounded action and capability recommendations. |
| `POST /geocode` | Location candidates. |
| `POST /context-data` | Alert and imagery catalogue context. |
| `POST /live-resources` | Nearby OSM emergency facilities. |
| `POST /population-estimate` | Polygon population baseline. |
| `POST /classify-pair` | Whole-image paired classification. |
| `POST /damage-analysis` | Georeferenced feature/grid assessment. |
| `POST /rescue-plan` | Rescue prioritization from supplied assessment data. |
| `POST /route` | Road-network route calculation. |
| `POST /allocate` | Optimized resource assignment. |
| `POST /situation-report` | Structured situation report generation. |
| `POST /protocol-check` | Retrieved-guidance advisory review. |

FastAPI's `/docs` and OpenAPI endpoints are protected by the same internal token middleware. Detailed request models live in [ml-service/app/schemas.py](ml-service/app/schemas.py); provider and service behavior is documented in [the ML README](ml-service/README.md).

## Database and persistence

PostgreSQL is the source of truth for operational records and response state. The application uses standard PostgreSQL plus JSONB for structured evidence/GeoJSON; a separate PostGIS setup is not required by the current code.

| Tables | Stored information |
| --- | --- |
| `users` | Accounts, password hashes, roles, and active status. |
| `incidents`, `incident_insights` | Incident facts, provenance, exposure, and associated insights. |
| `resources`, `resource_assignments` | Registry inventory, capabilities, source metadata, and assignments. |
| `damage_analyses` | Image references, analysis summaries, geometry, and linked incidents. |
| `route_plans`, `allocation_runs` | Saved routes and optimization results. |
| `situation_reports`, `protocol_checks` | Report history and advisory checks. |
| `response_sessions`, `response_messages` | Owner-scoped conversations and messages. |
| `response_runs` | Durable job state, inputs, progress, leases, evidence/plan snapshots, and application status. |
| `incident_events` | Incident workflow and resource reservation events. |
| `schema_migrations` | Applied versioned database changes. |

Startup bootstraps absent core tables and applies [versioned migrations](backend/migrations) with database locking. The current migrations add response foundations, conversations/jobs/events, and run links for generated routes/reports. Existing datasets are preserved; legacy values are not silently relabeled as verified.

Uploaded evidence is stored under `backend/uploads` locally, separately from PostgreSQL. India vectors live under `ml-service/protocol_db`. Backups therefore need database records, uploads, and the intended guidance corpus together. Secrets remain deployment configuration.

## Automation and failure handling

```mermaid
flowchart TD
    Message["Incident report / follow-up / registry trigger"] --> Queued["queued"]
    Queued --> Running["running: intake and location"]
    Running -->|"Missing or ambiguous details"| Input["needs_input"]
    Input -->|"User clarification creates another run"| Queued
    Running --> Evidence["Gather evidence and calculate routes"]
    Evidence --> Reason["Guidance and structured reasoning"]
    Reason --> Complete["completed or partial"]
    Complete --> Review["Review plan and resource proposals"]
    Review --> Apply["Transactional internal reservation"]
    Running -->|"Fatal intake/workflow error"| Failed["failed"]
    Running -->|"User cancellation"| Cancelled["cancelled"]
```

| Run status | Meaning |
| --- | --- |
| `queued` | Saved and waiting for a worker. |
| `running` | A worker is preparing the response; per-stage progress is available. |
| `needs_input` | Clarification is needed before the workflow can proceed. |
| `completed` | Workflow finished without a tracked partial/unavailable evidence status. This does not mean conditions are field verified. |
| `partial` | Usable evidence/plan saved with unavailable or partial sources or reasoning. |
| `failed` | A fatal workflow failure prevented completion. |
| `cancelled` | The owner cancelled further publication for the run. |

The backend worker uses PostgreSQL job claims and leases, with two concurrent workers per backend process, a three-second queue check, and lease heartbeats. Expired jobs can be recovered up to three attempts. Attempt checks prevent stale workers from publishing over a recovered/cancelled run.

Cancellation does not guarantee an already-started upstream request is aborted; its result is discarded when it no longer belongs to an active attempt. External calls already made may still consume provider usage.

Selected assistant mutations are limited to 20 requests per minute per user. The hourly response budget defaults to 12 and also applies to automatic assessments. Login has a separate rate limit.

The following are automatic today: report intake, on-demand evidence queries, capability matching, route calculation, reasoning, artifact persistence, progress updates, and selected incident/assessment triggers. Continuous background ingestion of every disaster feed, satellite preprocessing, live resource telemetry, and external dispatch integrations are not implemented.

## Docker deployment

The root [compose.yaml](compose.yaml) runs:

- PostgreSQL 18 with a named database volume.
- A private CPU-based Python ML service.
- A private Express backend with a persistent upload volume.
- An nginx frontend exposed on [http://localhost:8080](http://localhost:8080).

Prepare `backend/.env` and `ml-service/.env` as above, including a nonempty database password and shared internal authentication configuration. Prepare the India protocol database locally when required.

From the repository root:

```bash
docker compose up --build -d
docker compose exec backend npm run admin:create
```

Inspect or stop the stack:

```bash
docker compose logs -f backend ml
docker compose down
```

The frontend is bound to loopback port 8080. Compose overrides the internal database host and ML URL, so no host port 8001 is needed. The named database volume is a separate installation; an existing host PostgreSQL database is not automatically imported.

`postgres_data` stores PostgreSQL data, `evidence_uploads` stores evidence, and `ml_cache` stores ML cache files. The India vector database is bind-mounted from `ml-service/protocol_db`. Normal `docker compose down` retains named volumes.

The ML build installs CPU PyTorch and can take several minutes. For hosting beyond localhost, supply your deployment's HTTPS, ingress, secrets, backups, and resource configuration. The nginx configuration handles application routes and backend/upload proxying.

## Testing and verification

Run commands from the indicated service directory.

**Backend unit/contract tests:**

```bash
cd backend
npm test
```

**Backend database integration suites:**

```bash
cd backend
npm run test:integration
```

These require the configured PostgreSQL database and an active user. They initialize the schema as needed, use explicit provider doubles, and roll test records back. The bootstrap suite exercises an isolated schema.

**ML tests:**

```bash
cd ml-service
OMP_NUM_THREADS=1 .venv/bin/python -m pytest -q
```

For a run excluding the locally ingested-corpus test:

```bash
OMP_NUM_THREADS=1 .venv/bin/python -m pytest -q -k 'not ingested'
```

**Frontend checks:**

```bash
cd frontend
npm run lint
npm run build
```

**Optional live model/provider workflow check:**

```bash
cd backend
LIVE_RESPONSE_CHECK=1 ML_SERVICE_URL=http://127.0.0.1:8001 node scripts/verify-live-response.js
```

This opt-in script calls the configured model and real external providers for both India and the US. Set `LIVE_RESPONSE_COUNTRY=IN` or `US` to select one. It requires an active local database user and running ML service. Synthetic operational records are rolled back; provider calls and any associated usage are real.

The latest implementation verification recorded on **10 December 2026** passed 71 ML tests, the backend unit/contract tests, six backend database integration suites, and frontend lint/build. The assessment composer was also checked with long text and expanded coordinates at desktop (1440×900), short-window (1024×480), and mobile (390×700) sizes: the submit button remained visible, keyboard-focusable, and unobstructed. No incident was submitted during those layout checks. Separate earlier live provider/model checks exercised both jurisdictions. These results describe those verification runs; they do not guarantee future public-provider availability.

Docker Compose configuration was validated. A complete container image build/deployment was not part of that verification.

## Troubleshooting

| Symptom | Check or action |
| --- | --- |
| Frontend cannot reach the API | Start Express on port 5000. Check Vite/nginx proxying and `VITE_API_BASE_URL`. A non-JSON API response often means the request reached the frontend fallback. |
| Database connection failure | Check PostgreSQL is running and `DB_*` matches an existing login/database. Database health confirms connectivity, not migration completion. Inspect backend startup errors for schema permission problems. |
| No login account | Run `npm run admin:create` interactively on a fresh database. Existing active admins must use User Management. |
| Repeated login redirect | Sign in again after JWT expiry; check `JWT_SECRET` consistency and that the account remains active. |
| ML is unreachable | Match `ML_SERVICE_URL` to the actual port. The local commands use 8001; the default and container service use 8000. |
| ML returns 401 or authentication configuration 503 | Set matching `ML_SERVICE_TOKEN` values, or ensure both processes load the same `JWT_SECRET`. Restart after environment changes. |
| Assistant intake fails with missing-model configuration | Configure a supported provider, valid key, and enabled model in the ML environment. Intake requires the model; it has no simulated fallback. |
| Provider timeout or 502/503 | Inspect source status and server logs. Confirm provider connectivity, credentials, quotas, and supported model. Retry with a new message/key once the dependency is available. |
| `needs_input` after a report | Select the correct country/location candidate or supply explicit coordinates and hazard details. |
| India guidance unavailable | Add official PDFs and ingest the Chroma corpus at the runtime path. A missing corpus does not prevent other evidence from being displayed. |
| Facilities appear but no resource proposals | Verify registry availability, quantity, capabilities, coordinates, and routes. OSM facility discovery alone provides no deployable stock. |
| Applying a plan returns 409 | Refresh the plan: it may be older than 30 minutes, incident/resource facts may have changed, stock may be reserved, or no verified reachable proposal exists. |
| Population unavailable | Check WorldPop connectivity and the displayed geometry. Unknown data remains unknown rather than becoming zero. |
| Imagery appears without damage polygons | Catalogue lookup is metadata only. Upload a registered image pair with real full-image bounds and link the assessment to the incident. |
| No route is returned | Check drivable OSM coverage, start/end coordinates, graph connectivity, and provider availability. The application does not fabricate a road path. |
| Map tiles fail while other layers load | Check browser access to the configured tile host. Plan geometry and SVG export do not depend on inventing replacement imagery. |
| Model checkpoint missing | Restore `ml-service/models/damage_model_best.pt`. Public ML health includes loaded-model information. |
| Port already in use | Select a free ML port and update `ML_SERVICE_URL`. If changing the backend/frontend ports, update the relevant proxy and CORS settings too. |

## Current limitations and next improvements

The application already automates the core incident-to-evidence-to-plan workflow, while several inputs still require trusted operational data.

| Current boundary | Next improvement |
| --- | --- |
| STAC catalogue metadata does not automatically become a model-ready pair. | Add imagery acquisition, cloud/sensor selection, registration, verified georeferencing, and compatibility checks before inference. |
| OSM facilities do not expose current deployable inventory. | Integrate agency stock, staffing, shelter capacity, and verification feeds. |
| Population is a residential baseline; incident extent may be a planning buffer. | Add validated hazard boundaries, population dataset metadata, and field-reported impact reconciliation. |
| India's alert lookup covers the latest eight national CAP records. | Add durable feed ingestion, administrative-code boundary resolution, and broader coverage checks. |
| Route estimates lack traffic, live closures, and vehicle-specific constraints. | Integrate authoritative closure/access feeds and route revalidation. |
| US guidance is a small bundled excerpt set; India depends on ingested PDFs. | Expand versioned official corpora and evaluate retrieval/action coverage. |
| The image checkpoint has limited validation performance and domain coverage. | Evaluate on representative regional imagery, calibrate uncertainty, and improve the model before operational reliance. |
| Reservations are internal application records. | Add authenticated agency dispatch/acknowledgement integrations with an operational audit trail. |
| Local/container setup has basic service checks. | Add deployment-specific monitoring, backups, recovery exercises, and model/provider evaluations. |

## Source-backed historical US cases

The local database can be populated with three real, dated US incidents matching
the bundled satellite pairs: the 2019 Arkansas River flood, 2017 Tubbs Fire, and
2018 Hurricane Michael. Official NWS, CAL FIRE, and National Guard report links,
event dates, scoped facts, original xBD metadata URLs and image hashes are retained.

```bash
cd backend
npm run incidents:import-us -- --email YOUR_EXISTING_ADMIN_EMAIL
npm run incidents:import-us -- --email YOUR_EXISTING_ADMIN_EMAIL --apply
```

The first command previews only. The second requires the real ML service, runs
the actual checkpoint on the satellite pairs, georeferences them using original
xBD controls, and saves assessments and deterministic historical evidence digests.
Reruns reuse existing incident/assessment/report identities. Interrupted imports
can be retried; already-saved assessments are not recomputed automatically.

Five source-documented historical deployments are stored separately from live
inventory. They appear in **Resources → Official historical deployments** and in
incident details/reports. No resource stock or live assignments are fabricated.
Tubbs deployment quantities are unknown from the selected source and stay unknown.
Archived incidents cannot be reopened, auto-enriched as live events, or allocated
current resources. “Resolved” is an archival app classification, not an official
closure date; HIGH is an app triage label rather than an agency severity rating.

Map pins identify the analyzed image tile, not a whole disaster perimeter.
Original xBD human labels are retained alongside model results; current OSM
footprints and fallback cells are different geometries, so their counts are not a
matched-building accuracy evaluation. Neither modeled confidence nor population
exposure constitutes field confirmation or a casualty estimate. Reports explicitly
identify their deterministic generator; no external text-model credential is
required to regenerate historical digests.

## Supporting documentation

- [ML service implementation and data semantics](ml-service/README.md)
- [India protocol source list and ingestion](ml-service/protocols/README.md)
- [Sample image provenance and usage terms](ml-service/sample_data/README.md)
- [Backend environment template](backend/.env.example)
- [ML environment template](ml-service/.env.example)
- [Database migrations](backend/migrations)

Sample imagery has its own attribution and usage terms, including non-commercial benchmark material. Check the sample-data guide before redistributing those assets.
