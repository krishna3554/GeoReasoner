# GeoReasoner: AI-Assisted Disaster Damage Intelligence, Geospatial Routing, Resource Allocation, and Protocol-Grounded Response Platform

---

## Certificate Page

**VISHWAKARMA INSTITUTE OF TECHNOLOGY, PUNE**  
**Department of Information Technology**

**CERTIFICATE**

This is to certify that the project report entitled **"GeoReasoner: AI-Assisted Disaster Damage Intelligence, Geospatial Routing, Resource Allocation, and Protocol-Grounded Response Platform"** has been successfully completed and submitted by:

- **Lokhande Krishna Shashikant** *(Roll No. / PRN: [Insert PRN])*
- **[Team Member 2 Name]** *(Roll No. / PRN: [Insert PRN])*
- **[Team Member 3 Name]** *(Roll No. / PRN: [Insert PRN])*
- **[Team Member 4 Name]** *(Roll No. / PRN: [Insert PRN])*

in partial fulfillment of the requirements for the award of the degree of **Bachelor of Technology in Information Technology** during the academic year **[2025–2026 / Insert Year]** under the guidance of **[Project Guide Name]**.

| Role | Name | Signature |
| :--- | :--- | :--- |
| Project Guide | [Project Guide Name] | ____________________ |
| Head of Department | Dr. Pravin R. Futane (HoD, IT) | ____________________ |
| External Examiner | [Examiner Name] | ____________________ |

**Place:** Pune  
**Date:** [Insert Submission Date]

---

## Acknowledgement

We express our sincere gratitude to **[Project Guide Name]**, Department of Information Technology, Vishwakarma Institute of Technology, Pune, for consistent guidance, constructive technical reviews, and encouragement throughout the design and implementation of **GeoReasoner**.

We are deeply thankful to **Dr. Pravin R. Futane**, Head of the Department of Information Technology, and the faculty members of Vishwakarma Institute of Technology, Pune, for providing the academic environment, computing infrastructure, and structured project review milestones necessary to carry this system from concept to working full-stack deployment.

We also acknowledge the open-source research and emergency-management communities whose datasets, libraries, and public policy documents made this platform possible, including the xBD / xView2 satellite building-damage benchmark maintainers, OpenStreetMap contributors, the National Disaster Management Authority (NDMA) of India for publicly accessible disaster management guidelines, and the maintainers of PyTorch, FastAPI, OSMnx, Google OR-Tools, ChromaDB, Express.js, PostgreSQL, and React.

Finally, we thank our peers and family members for their constant support and feedback during system testing and documentation.

**Lokhande Krishna Shashikant**  
*Department of Information Technology, VIT Pune*

---

## Abstract

Rapid, reliable situational awareness in the aftermath of floods, cyclones, earthquakes, and urban fires is often hindered by fragmented tools: imagery classifiers produce opaque labels without geographic grounding, navigation systems assume intact roads, dispatch decisions rely on manual spreadsheets, and emergency Standard Operating Procedures (SOPs) sit unindexed inside lengthy PDF manuals. **GeoReasoner** addresses these gaps through an integrated, three-tier disaster-response intelligence platform tailored for emergency command centers in India.

The core computer-vision module employs a bi-temporal ResNet-18 neural network (`BiTemporalDamageNet`, `11,439,940` parameters) trained with mixed-precision CUDA on `8,043` pre-/post-disaster satellite pairs from the Hugging Face xBD parquet corpus (`2,799` train, `933` validation/test, `933` hold, and `3,378` tier-3 pairs), achieving a best validation F1 score of `0.5492` at Epoch 10 across four xBD damage classes (`no-damage`, `minor-damage`, `major-damage`, `destroyed`). Crucially, every inference score is passed through an explicit certainty-tiering module (`confirmed >= 0.75`, `likely >= 0.45`, `unknown < 0.45`) and localized over OpenStreetMap (OSM) building footprints (or a 50 m fallback spatial grid) via OSMnx and Shapely rather than fabricating polygons without bounds.

Downstream operational reasoning links verified damage GeoJSON directly to classical geospatial optimization and grounded language reasoning: (1) hazard-penalized road routing over OSM road graphs using Dijkstra and A* algorithms, which strictly block confirmed-destroyed corridors and apply severity-certainty multipliers elsewhere; (2) automated rescue-unit dispatch using SciPy's Hungarian algorithm and Google OR-Tools Capacitated Vehicle Routing (CVRP); (3) Retrieval-Augmented Generation (RAG) protocol compliance checking built on `sentence-transformers/all-MiniLM-L6-v2` embeddings and a ChromaDB vector database storing `984` section-aware chunks extracted from `5` official NDMA PDF guidelines; and (4) provider-swappable LLM situation reporting (`OpenRouter`, `OpenAI`, `Anthropic`) with strict JSON schema validation and zero fabricated claims.

The system is delivered through a Node.js Express 5 REST API backed by PostgreSQL 18 with Role-Based Access Control (RBAC) across five operational roles (`ADMIN`, `INCIDENT_COMMANDER`, `ANALYST`, `RESPONSE_TEAM`, `VIEWER`) and a warm high-readability React 19 + Leaflet operational command dashboard. Automated verification confirms clean frontend linting and production bundling, passing PostgreSQL CRUD and coordinate-integrity integration tests, and `21/21` FastAPI ML, routing, allocation, RAG, and LLM tests.

---

## Table of Contents

- [Certificate Page](#certificate-page)
- [Acknowledgement](#acknowledgement)
- [Abstract](#abstract)
- [List of Figures](#list-of-figures)
- [List of Tables](#list-of-tables)
- [Abbreviations](#abbreviations)
- [1. INTRODUCTION](#1-introduction)
  - [1.1 Background and Basics](#11-background-and-basics)
  - [1.2 Literature Survey](#12-literature-survey)
  - [1.3 Organization of Project Report](#13-organization-of-project-report)
- [2. PROJECT PLANNING AND MANAGEMENT](#2-project-planning-and-management)
  - [2.1 System Requirement Specification](#21-system-requirement-specification)
  - [2.2 Project Process Modeling](#22-project-process-modeling)
  - [2.3 Cost & Efforts Estimates](#23-cost--efforts-estimates)
  - [2.4 Project Scheduling](#24-project-scheduling)
- [3. ANALYSIS & DESIGN](#3-analysis--design)
  - [3.1 System Architecture Diagram](#31-system-architecture-diagram)
  - [3.2 Use-Case Diagrams](#32-use-case-diagrams)
  - [3.3 Class Diagrams](#33-class-diagrams)
  - [3.4 State Transition Diagrams](#34-state-transition-diagrams)
  - [3.5 Deployment Diagrams](#35-deployment-diagrams)
  - [3.6 Sequence Diagrams / DFD & CFDs](#36-sequence-diagrams--dfd--cfds)
- [4. IMPLEMENTATION & CODING](#4-implementation--coding)
  - [4.1 GUI Design](#41-gui-design)
  - [4.2 Algorithms / Flow Charts](#42-algorithms--flow-charts)
- [5. TESTING](#5-testing)
  - [5.1 Acceptance Testing](#51-acceptance-testing)
  - [5.2 Unit Testing (Module-Wise Testing)](#52-unit-testing-module-wise-testing)
  - [5.3 Integration Testing](#53-integration-testing)
- [6. RESULTS & DISCUSSION](#6-results--discussion)
  - [6.1 Main GUI Snapshots](#61-main-gui-snapshots)
- [7. CONCLUSION AND FUTURE SCOPE](#7-conclusion-and-future-scope)
- [References](#references)
- [Plagiarism Report](#plagiarism-report)

---

## List of Figures

| Figure No. | Title | Section |
| :--- | :--- | :--- |
| Figure 3.1 | GeoReasoner Three-Tier System Architecture Diagram | 3.1 |
| Figure 3.2 | Role-Based Access Control (RBAC) Use-Case Diagram | 3.2 |
| Figure 3.3 | Core ML, Geospatial, RAG, and Persistence Class Diagram | 3.3 |
| Figure 3.4 | Incident Lifecycle & Certainty Verification State Transition Diagram | 3.4 |
| Figure 3.5 | GeoReasoner Local / Multi-Service Deployment Diagram | 3.5 |
| Figure 3.6a | End-to-End Damage Analysis, Routing, Dispatch & RAG Sequence Diagram | 3.6 |
| Figure 3.6b | Level-1 Data Flow Diagram (DFD) & Control Flow | 3.6 |
| Figure 4.1 | System Algorithm Flowchart (Bi-Temporal Inference to Grounded Briefing) | 4.2 |
| Figure 6.1 | Training & Validation Convergence Curves (`xBD` Epochs 01–09) | 6 |
| Figure 6.2 | Operational Dashboard & UI Modules Overview | 6.1 |
| Figure 6.3 | GeoReasoner Role-Authenticated Login Screen | 6.1 |
| Figure 6.4 | Situation Overview Dashboard & Fitted Map | 6.1 |
| Figure 6.5 | Disaster Operations Map (`INC-003` Kurla West) | 6.1 |
| Figure 6.6 | Incident Details with WorldPop Exposure & Nearest Units | 6.1 |
| Figure 6.7 | Bi-Temporal Damage Analysis (`DMG-002`) Detail View | 6.1 |
| Figure 6.8 | Safe Route Corridor Detail View (`RTE-002`) | 6.1 |
| Figure 6.9 | OR-Tools VRP Auto-Allocate & Dispatch Corridor Map | 6.1 |
| Figure 6.10 | NDMA Protocol Compliance Audit & PDF Citations (`PRO-005`) | 6.1 |
| Figure 6.11 | Grounded LLM Situation Report & Population Baseline (`INC-003`) | 6.1 |

---

## List of Tables

| Table No. | Title | Section |
| :--- | :--- | :--- |
| Table 1.1 | Literature Survey Summary & Comparative Research Gaps | 1.2 |
| Table 2.1 | Hardware Requirements Specification | 2.1 |
| Table 2.2 | Software & Library Stack Specification | 2.1 |
| Table 2.3 | Non-Functional Requirements Specification | 2.1 |
| Table 2.4 | Effort & Cost Estimation Breakdown | 2.3 |
| Table 2.5 | Phase-Wise Project Schedule | 2.4 |
| Table 4.1 | Frontend Pages & Role Permissions Summary | 4.1 |
| Table 4.2 | Damage-Certainty Road Edge Penalty Matrix (`DAMAGE_PENALTY_TABLE`) | 4.2 |
| Table 5.1 | Acceptance Testing Matrix | 5.1 |
| Table 5.2 | Unit Testing Results (`ml-service` Pytest Suite) | 5.2 |
| Table 5.3 | Integration, Lint & Build Verification Results | 5.3 |
| Table 6.1 | xBD Hugging Face Dataset Split & Training Log Metrics (Epochs 01–10) | 6 |
| Table 6.2 | NDMA Protocol PDF Ingestion Breakdown (`ChromaDB`) | 6 |

---

## Abbreviations

| Abbreviation | Full Form |
| :--- | :--- |
| AI / ML | Artificial Intelligence / Machine Learning |
| AMP | Automatic Mixed Precision (`torch.amp`) |
| AOI | Area of Interest |
| API | Application Programming Interface |
| CNN | Convolutional Neural Network |
| CRUD | Create, Read, Update, Delete |
| CVRP | Capacitated Vehicle Routing Problem |
| DFD / CFD | Data Flow Diagram / Control Flow Diagram |
| GeoJSON | Geographic JavaScript Object Notation |
| JWT | JSON Web Token |
| LLM | Large Language Model |
| NDMA | National Disaster Management Authority (India) |
| NDRF | National Disaster Response Force |
| OR-Tools | Google Operations Research Tools |
| OSM / OSMnx | OpenStreetMap / OpenStreetMap Python NetworkX Interface |
| RAG | Retrieval-Augmented Generation |
| RBAC | Role-Based Access Control |
| REST | Representational State Transfer |
| SDMA | State Disaster Management Authority |
| SOP | Standard Operating Procedure |
| SPA | Single-Page Application |
| SRS | System Requirement Specification |
| xBD | xView2 Building Damage Assessment Dataset |

---

## 1. INTRODUCTION

### 1.1 Background and Basics

India faces high recurring exposure to hydro-meteorological and geological hazards, including urban monsoon flooding (such as coastal and riverine inundation across Maharashtra, Kerala, and Assam), tropical cyclones, seismic events, and dense-settlement fires. During the critical first 6 to 72 hours after impact ("Golden Hours"), Emergency Operations Centers (EOCs) must rapidly answer four interconnected operational questions:

1. **Where has structural damage occurred, and how reliable is the evidence?**  
   Comparing pre-disaster baseline satellite/aerial imagery ($T_1$) against post-disaster imagery ($T_2$) reveals roof collapse, inundation, debris, and structural deformation across individual building footprints.
2. **Which road corridors remain passable for heavy rescue vehicles?**  
   Standard shortest-path navigation assumes undamaged road networks and frequently routes ambulances or rescue trucks directly through washed-out bridges or debris-choked streets.
3. **How should limited rescue units be matched to active incidents?**  
   Commanders must jointly account for incident damage severity, responder capacity, travel distance over degraded roads, and uncertainty in automated assessments.
4. **Do proposed field actions comply with official emergency protocols?**  
   Every dispatch or evacuation order must align with National Disaster Management Authority (NDMA), State Disaster Management Authority (SDMA), and NDRF safety rules without relying on responder memory under fatigue.

**GeoReasoner** combines deep visual change detection, OpenStreetMap graph routing, combinatorial operations research, Retrieval-Augmented Generation (RAG) over Indian NDMA documents, and structured LLM situation reporting into a unified web command center. Rather than hiding uncertainty behind a single confidence percentage, GeoReasoner tracks three explicit certainty tiers across the entire pipeline—`confirmed` ($\ge 0.75$), `likely` ($\ge 0.45$), and `unknown` ($< 0.45$)—so responders can distinguish verified facts from preliminary satellite cues.

### 1.2 Literature Survey

Existing academic systems and disaster platforms typically address only one slice of the response workflow in isolation. Table 1.1 summarizes major technical approaches reviewed during system design.

#### Table 1.1: Literature Survey Summary & Comparative Research Gaps

| Domain | Representative Work / Approach | Core Strength | Key Limitation / Gap |
| :--- | :--- | :--- | :--- |
| **Satellite Damage Assessment** | Gupta et al. (2019), *xBD / xView2 Challenge*; Siamese ResNet/UNet baselines [1] | Standardized 4-class ordinal scale (`no-damage`, `minor-damage`, `major-damage`, `destroyed`) over pre/post imagery | Raw image classifiers output pixel masks or patch labels without OpenStreetMap building attribution or uncertainty-gated operational states |
| **Geospatial Road Routing** | Boeing (2017), *OSMnx* [2]; weighted Dijkstra/A* over OSM graphs | Converts crowd-mapped OSM road topologies directly into weighted `NetworkX` multigraphs | Default routing ignores disaster footprint overlays; rare disaster routing prototypes hardcode binary blockages rather than graded certainty penalties |
| **Resource Allocation** | Kuhn (1955) Hungarian Assignment; Google OR-Tools CVRP [6] | Optimal polynomial-time bipartite matching and capacity-constrained fleet routing | Usually consumes Euclidean distance matrices and flat severity labels rather than degraded road travel times and severity-weighted priorities |
| **Protocol Grounding (RAG)** | Lewis et al. (2020), *RAG* [5]; Reimers & Gurevych (2019), *Sentence-BERT* [4] | Grounds LLM generation in external domain corpora using dense vector retrieval | General chatbots lack thresholded abstention (`insufficient_protocol_match`), risking fabricated safety rules when document similarity is weak |
| **Operational Command UIs** | Legacy GIS / dark-mode telemetry dashboards | Dense geospatial layer visualization | High cognitive load under stress; seldom propagate visual uncertainty states (`confirmed`, `likely`, `unknown`) consistently from ML inference to dispatch cards |

#### Gap Identification

From the literature review and analysis of practical EOC workflows, four specific gaps were identified:

1. **Disjointed Inference-to-Action Pipeline:** Damage detectors operate outside GIS road networks and dispatch solvers, forcing manual CSV/coordinate copy-pasting during emergencies.
2. **Fabrication Risk in Unbounded Vision & LLM Tools:** Generic vision wrappers invent synthetic building grids when bounds are missing, and unconstrained LLMs invent casualty numbers or unverified SOP rules when retrieval confidence is low.
3. **Lack of Certainty Propagation:** Treating a `0.48` confidence prediction identically to a `0.94` prediction leads to unsafe bridge crossings or misallocated heavy-rescue units.
4. **Absence of India-Specific Official Protocol Verification:** Generic global AI assistants do not verify actions against Indian NDMA Cyclone, Earthquake, Flood, Urban Flooding, and Fire Services guidelines with exact source PDF and page citations.

#### Objectives Formation

Based on the identified gaps, the following measurable objectives were defined:

1. Train and integrate a bi-temporal ResNet-18 damage classifier on the xBD dataset (`no-damage`, `minor-damage`, `major-damage`, `destroyed`) with strict alignment validation and non-fabricated map localization over OSM building footprints.
2. Design a shared confidence-to-certainty tiering engine (`confirmed`, `likely`, `unknown`) propagated across damage assessment, road routing, resource allocation, and LLM briefing.
3. Implement hazard-penalized A* and Dijkstra road routing over OSMnx graphs alongside SciPy Hungarian and Google OR-Tools CVRP dispatch optimization.
4. Build an offline NDMA PDF ingestion pipeline and runtime ChromaDB RAG verification endpoint (`/protocol-check`) enforcing page-level citations and low-relevance abstention.
5. Build a provider-swappable LLM situation-report generator (`/situation-report`) returning validated structured JSON with retry/502 error visibility and graceful `501` unconfigured handling.
6. Deliver a role-secured full-stack application (PostgreSQL 18 + Express 5 + React 19 + Leaflet) tested with unit, integration, and build checks.

#### Problem Statement

> *To design and implement an integrated, uncertainty-aware disaster response platform—GeoReasoner—that converts aligned pre- and post-disaster satellite imagery into georeferenced building-level damage assessments, computes hazard-penalized rescue routes and optimal resource allocations, verifies proposed response actions against official Indian NDMA protocols using RAG, and synthesizes grounded executive situation reports inside a role-based geospatial web interface.*

### 1.3 Organization of Project Report

The remainder of this report is organized as follows: **Chapter 2** presents hardware/software specifications, agile process modeling, cost estimates, and scheduling. **Chapter 3** details system architecture, RBAC use-cases, class designs, state transitions, deployment topology, and sequence/data-flow diagrams. **Chapter 4** documents the operational UI design, geospatial/ML algorithms, RAG ingestion pipeline, and LLM prompting architecture. **Chapter 5** reports acceptance, unit (`pytest`), and backend/frontend integration testing results. **Chapter 6** analyzes the Hugging Face xBD training logs, epoch convergence, overfitting trade-offs, NDMA vector ingestion statistics, and main GUI screens. **Chapter 7** concludes the work and outlines future enhancements.

---

## 2. PROJECT PLANNING AND MANAGEMENT

### 2.1 System Requirement Specification

#### Table 2.1: Hardware Requirements

| Environment | Component | Minimum Specification | Recommended / Observed Specification |
| :--- | :--- | :--- | :--- |
| **Offline Model Training** | GPU / Accelerator | NVIDIA GPU with 8 GB VRAM (CUDA) | NVIDIA Tesla T4 / RTX-class GPU (`16 GB` VRAM, CUDA AMP) |
| **Offline Model Training** | RAM & Storage | 16 GB RAM, 35 GB free disk | 32 GB RAM, 50+ GB SSD (for ~24 GB xBD Parquet shards) |
| **Application Server** | CPU & RAM | 4-core x86_64 CPU, 8 GB RAM | 8-core x86_64 Linux Host, 16 GB RAM |
| **Application Server** | Disk Storage | 10 GB free space | 20 GB SSD (`damage_model_best.pt`: 42.5 MB, `protocols`: 31.2 MB, `protocol_db` Chroma vectors) |
| **Client Workstation** | Display & Browser | 1280x720 display, Chromium/Firefox | 1920x1080 display, Chrome / Edge / Firefox with WebGL/Canvas support |

#### Table 2.2: Software Requirements

| Layer | Technology / Package | Exact / Verified Version Constraint | Role in System |
| :--- | :--- | :--- | :--- |
| **Frontend SPA** | React, React Router DOM | `react ^19.2.8`, `react-router-dom ^7.18.4` | Component-based command UI and protected routing |
| **Styling & Build** | Vite, Tailwind CSS, Lucide Icons | `vite ^8.3.0`, `tailwindcss ^4.3.3`, `lucide-react ^1.47.0` | Bundling, dev reverse proxy, warm command-center theme |
| **Interactive Mapping** | Leaflet, React-Leaflet | `leaflet ^1.9.4`, `react-leaflet ^5.0.0` | Georeferenced polygons, hazard markers, route polylines |
| **Backend Runtime** | Node.js, Express.js | `express ^5.2.1` | REST gateway, auth middleware, ML proxy, upload storage |
| **Auth & Security** | `jsonwebtoken`, `bcrypt`, `express-rate-limit`, `express-validator` | `^9.0.3`, `^6.0.0`, `^8.7.0`, `^7.3.2` | Stateless JWT issuance, salted hashing, validation, rate limiting |
| **Relational Database** | PostgreSQL & `pg` driver | PostgreSQL 18, `pg ^8.23.0` | Persistent incidents, resources, assignments, ML runs, reports |
| **ML & API Runtime** | Python, FastAPI, Uvicorn, Pydantic | Python `3.12.3`, `fastapi >=0.115.0`, `uvicorn >=0.27.0`, `pydantic >=2.7.0` | High-performance async inference & geospatial microservice |
| **Deep Learning** | PyTorch, Torchvision, Pillow, NumPy | `torch >=2.1.0`, `torchvision >=0.16.0`, `pillow >=10.0.0`, `numpy >=1.26.0` | `BiTemporalDamageNet` ResNet-18 training and CPU/GPU inference |
| **Geospatial & OR** | OSMnx, NetworkX, Shapely, GeoPandas, SciPy, OR-Tools | `osmnx >=2.0.0`, `networkx >=3.2`, `shapely >=2.0.0`, `geopandas >=1.0.0`, `scipy >=1.12.0`, `ortools >=9.10.0` | AOI building cropping, road graphs, A*/Dijkstra, Hungarian/CVRP |
| **RAG & LLM Client** | ChromaDB, Sentence-Transformers, `pypdf`, `httpx` | `chromadb >=0.5.0`, `sentence-transformers >=3.0.0`, `pypdf >=4.0.0`, `httpx >=0.27.0` | NDMA PDF extraction, dense vector search, HTTP LLM calls |
| **Testing** | Pytest, ESLint | `pytest >=7.4.0` (`7.4.4` running), `eslint ^10.10.0` | ML/RAG unit verification, JS static analysis, DB integration tests |

#### Table 2.3: Non-Functional Requirements

| Category | Requirement Description | Implementation Guarantee |
| :--- | :--- | :--- |
| **Security & Access Control** | Sensitive dispatch, model inference, and admin endpoints must enforce authenticated RBAC. | JWT verification + live PostgreSQL `is_active` check (`authMiddleware`) + role guard (`roleMiddleware`) + `X-Frame-Options: DENY` & `nosniff` headers. |
| **Anti-Hallucination & Honesty** | Missing bounds, missing RAG corpus, or missing LLM keys must fail explicitly rather than fabricating results. | `/classify-pair` rejects map plotting; `/protocol-check` returns HTTP `501` if Chroma is empty and `insufficient_protocol_match` below `0.30` relevance; `/situation-report` returns `501` without API key or `502` on persistent bad JSON. |
| **API Key Isolation** | Third-party LLM credentials (`OPENROUTER_API_KEY` / `OPENAI_API_KEY` / `LLM_API_KEY`) must never reach the client. | Keys remain exclusively inside server-side Python `ml-service/.env` and never serialize to frontend bundles. |
| **Usability & Ergonomics** | Emergency coordinators operate long shifts under pressure; visual contrast and certainty states must be unmistakable. | Warm low-glare `#F6F3ED` paper canvas, terracotta `#D9541F` primary action cues, emerald `confirmed`, amber `likely`, and dashed/hatched `unknown` badges. |
| **Modularity & Maintainability** | Switching LLM vendors or adjusting rescue rules must not require retraining models or rewriting routes. | Single `call_llm()` abstraction supporting OpenRouter, OpenAI, and Anthropic; externalized `config/rescue_plans.json` lookup table. |

### 2.2 Project Process Modeling

GeoReasoner followed an **Iterative and Incremental Agile Process Model**, decomposed into five vertical capability stages:

1. **Stage 1 — Core Command Platform & Visual Model Baseline:** PostgreSQL incident/resource schema, RBAC JWT authentication, Leaflet map dashboard, and training `BiTemporalDamageNet` on xBD satellite image pairs.
2. **Stage 2 — Geospatial Grounding & Classical Routing:** Extracting OSM building footprints (`OSMnx`/`Shapely`), cropping bi-temporal patches per footprint, building `DAMAGE_PENALTY_TABLE`, and implementing A*/Dijkstra safe routing (`POST /route`).
3. **Stage 3 — Operations Research Dispatch:** Implementing SciPy `linear_sum_assignment` (single-unit assignment) and Google OR-Tools CVRP (capacity-aware dispatch) over hazard-degraded road travel-time matrices (`POST /allocate`).
4. **Stage 4 — Protocol RAG & LLM Situation Briefing:** Ingesting 5 official NDMA guideline PDFs into ChromaDB (`ingest_protocols.py`), adding `POST /protocol-check`, and implementing `POST /situation-report` with OpenRouter Nemotron free-tier compatibility.
5. **Stage 5 — Unified Dashboard Theme, Live Data & Verification:** Aligning CSS tokens across all 10 frontend routes, seeding authentic Indian disaster incidents, fixing auth/proxy edge cases, and validating via `pytest`, Node DB integration tests, ESLint, and Vite production builds.

### 2.3 Cost & Efforts Estimates

Assuming an academic engineering team of four students executing the full software lifecycle across approximately 20–24 active development weeks with open-source tooling:

#### Table 2.4: Effort & Cost Estimation Breakdown

| Cost / Effort Component | Basis of Estimate | Effort / Resource Allocation | Estimated Cost (INR) |
| :--- | :--- | :--- | :--- |
| **Data & Model Training** | Hugging Face xBD Parquet (~24 GB) + Cloud/Colab GPU (~90 min per 12-epoch run + preprocessing) | 40 person-hours | ₹0 – ₹1,500 (Free/Colab GPU tier) |
| **Backend & Database Engineering** | Express 5 API, 10 route modules, PostgreSQL 18 schema, Multer, JWT RBAC, integration tests | 90 person-hours | ₹0 (Open-source local stack) |
| **ML, Routing & OR Microservice** | FastAPI service, ResNet-18 inference, OSMnx, NetworkX, OR-Tools, ChromaDB RAG, `pytest` suite | 110 person-hours | ₹0 (Open-source Python stack) |
| **Frontend SPA & UI Unification** | React 19, Tailwind CSS, Leaflet maps, 10 operational views, role permissions | 100 person-hours | ₹0 (Open-source React/Vite) |
| **LLM Inference (Runtime)** | OpenRouter `nvidia/nemotron-3.5-lightning:free` (or compatible OpenAI/Anthropic key) | API runtime prompting | ₹0 on free tier (usage-based if upgraded) |
| **Documentation & Testing** | SRS, UML design, end-to-end QA, report preparation | 40 person-hours | ₹0 (Academic self-hosted) |
| **Total Estimated Effort** | **4-member engineering team** | **~380 person-hours** | **₹0 – ₹1,500 (excluding developer workstations)** |

### 2.4 Project Scheduling

#### Table 2.5: Phase-Wise Project Schedule

| Phase | Duration / Timeline | Key Deliverables |
| :--- | :--- | :--- |
| **Phase 1: Literature Review & SRS** | Weeks 1–3 | Gap analysis, xBD/NDMA corpus selection, system architecture & DB schema |
| **Phase 2: Deep Learning Pipeline** | Weeks 4–7 | xBD parquet preprocessing, `BiTemporalDamageNet` CUDA AMP training, `damage_model_best.pt` |
| **Phase 3: Geospatial Routing & OR Dispatch** | Weeks 8–11 | `geo_utils.py`, `routing.py` (A*/Dijkstra), `allocate.py` (Hungarian/OR-Tools) |
| **Phase 4: RAG & LLM Briefing Modules** | Weeks 12–15 | `ingest_protocols.py`, ChromaDB (`984` NDMA chunks), `protocol_rag.py`, `situation_report.py` |
| **Phase 5: Full-Stack Integration & UI** | Weeks 16–19 | Express proxy routes, PostgreSQL tables, React 19 UI theme unification, seeded Indian scenarios |
| **Phase 6: Testing & Final Documentation** | Weeks 20–22 | `21` ML `pytest` cases, Node DB integration tests, ESLint/Vite build, PR #8 merge, project report |

---

## 3. ANALYSIS & DESIGN

### 3.1 System Architecture Diagram

GeoReasoner separates presentation, authenticated state persistence, and compute-heavy AI/geospatial reasoning across three decoupled services communicating over HTTP/JSON and multipart form uploads.

```mermaid
flowchart TB
    User["Emergency Personnel Browser"] -->|"HTTP :5173"| Vite["React 19 SPA and Vite Dev Proxy"]
    Vite -->|"/api/* and /uploads/*"| Express["Node.js Express 5 REST Gateway :5000"]

    Express -->|"pg SQL Pool :5432"| PG[("PostgreSQL 18 Database")]
    Express -->|"Local File Store"| Uploads["backend/uploads/ (Incidents and Pre/Post Imagery)"]
    Express -->|"Internal HTTP JSON / Multipart :8001"| FastAPI["FastAPI ML & Geospatial Service :8001"]

    subgraph ML_Engine ["ml-service (Python 3.12 / FastAPI)"]
        PyTorch["BiTemporalDamageNet ResNet-18"]
        Certainty["Certainty Engine (confirmed/likely/unknown)"]
        Geo["OSMnx & Shapely AOI Cropping"]
        Router["NetworkX A* / Dijkstra Hazard Router"]
        Solver["SciPy Hungarian & OR-Tools CVRP"]
        RAG["ChromaDB + all-MiniLM-L6-v2 RAG"]
        LLM["call_llm() Provider Router"]
    end

    FastAPI --> PyTorch
    PyTorch --> Certainty
    FastAPI --> Geo
    FastAPI --> Router
    FastAPI --> Solver
    FastAPI --> RAG
    FastAPI --> LLM

    Geo -->|"Road & Footprint Queries"| Overpass["Overpass / OSM APIs"]
    RAG -->|"Vector Top-k Search"| VectorDB[("protocol_db/ 984 NDMA Chunks")]
    LLM -->|"HTTPS JSON"| LLMProviders["OpenRouter / OpenAI / Anthropic"]
```
*Figure 3.1: GeoReasoner Three-Tier System Architecture Diagram*

### 3.2 Use-Case Diagrams

Access to platform capabilities is governed by `frontend/src/config/rolePermissions.js` and enforced server-side via JWT verification and `roleMiddleware`.

```mermaid
flowchart LR
    Admin(["ADMIN"])
    Commander(["INCIDENT_COMMANDER"])
    Analyst(["ANALYST"])
    Responder(["RESPONSE_TEAM"])
    Viewer(["VIEWER"])

    UC1["View Dashboard & Live Map"]
    UC2["Create / Manage Incidents & Status"]
    UC3["Upload Pre/Post Imagery & Run Damage AI"]
    UC4["Compute Hazard-Aware Safe Routes"]
    UC5["Manage Rescue Units & Run Auto-Allocate"]
    UC6["Verify Actions vs NDMA Protocols (RAG)"]
    UC7["Generate LLM Situation Reports"]
    UC8["Manage Users & Role Assignments"]

    Viewer --> UC1
    Responder --> UC1
    Responder --> UC4
    Responder --> UC6

    Analyst --> UC1
    Analyst --> UC3
    Analyst --> UC4
    Analyst --> UC6
    Analyst --> UC7

    Commander --> UC1
    Commander --> UC2
    Commander --> UC3
    Commander --> UC4
    Commander --> UC5
    Commander --> UC6
    Commander --> UC7

    Admin --> UC1
    Admin --> UC2
    Admin --> UC3
    Admin --> UC4
    Admin --> UC5
    Admin --> UC6
    Admin --> UC7
    Admin --> UC8
```
*Figure 3.2: Role-Based Access Control (RBAC) Use-Case Diagram*

### 3.3 Class Diagrams

Figure 3.3 captures the key object-oriented models, inference runners, solvers, and PostgreSQL schema entities implemented across `ml-service/app/` and `backend/src/config/initMlTables.js`.

```mermaid
classDiagram
    class BiTemporalDamageNet {
        +Sequential encoder
        +Sequential head
        +__init__(num_classes: int = 4)
        +forward(pre_x: Tensor, post_x: Tensor) Tensor
    }

    class DamageModelRunner {
        +device device
        +BiTemporalDamageNet model
        +dict metadata
        +list class_names
        +__init__(checkpoint_path: Path)
        +predict_pair(pre_img: Image, post_img: Image) dict
    }

    class CertaintyUtils {
        +float CONFIRMED_THRESHOLD = 0.75
        +float LIKELY_THRESHOLD = 0.45
        +normalize_confidence(confidence: float) float
        +confidence_to_certainty(confidence: float) str
        +aggregate_confidence_and_certainty(confidences) tuple
        +weakest_certainty(certainties) str
    }

    class RouteAndAllocateEngine {
        +dict DAMAGE_PENALTY_TABLE
        +dict DAMAGE_PRIORITY_WEIGHT
        +parse_damage_zones(damage_geojson) list
        +compute_safe_route(start, end, bbox, damage_geojson, algorithm) dict
        +solve_allocation(units, incidents, damage_geojson) dict
    }

    class ProtocolRAGAndReporter {
        +float MIN_RELEVANCE_THRESHOLD = 0.30
        +str DEFAULT_OPENROUTER_MODEL
        +retrieve_protocol_excerpts(hazard, damage_class, action, top_k) list
        +check_protocol_compliance(payload: ProtocolCheckRequest) ProtocolCheckResponse
        +call_llm(system_prompt: str, user_prompt: str) str
        +generate_situation_report(payload: SituationReportRequest) SituationReportResponse
    }

    class PostgreSQLTables {
        +users
        +incidents
        +resources
        +resource_assignments
        +damage_analyses
        +route_plans
        +allocation_runs
        +protocol_checks
        +situation_reports
    }

    DamageModelRunner --> BiTemporalDamageNet : loads weights
    DamageModelRunner --> CertaintyUtils : assigns tier
    RouteAndAllocateEngine --> CertaintyUtils : propagates weakest certainty
    ProtocolRAGAndReporter --> PostgreSQLTables : persisted via Express backend
    DamageModelRunner --> PostgreSQLTables : saves FeatureCollection
```
*Figure 3.3: Core ML, Geospatial, RAG, and Persistence Class Diagram*

### 3.4 State Transition Diagrams

Operational safety requires strict lifecycle tracking for incidents and explicit validity states for AI/RAG assessments.

```mermaid
stateDiagram-v2
    [*] --> Reported : Incident Submitted (Manual / Sensor / Damage AI)
    Reported --> Assessed : Bi-Temporal CNN + Certainty Tier Assigned

    state Assessed {
        [*] --> Unknown : confidence < 0.45
        [*] --> Likely : 0.45 <= confidence < 0.75
        [*] --> Confirmed : confidence >= 0.75
    }

    Assessed --> Dispatched : Hungarian / OR-Tools Unit Allocation
    Dispatched --> EnRoute : Safe A* / Dijkstra Route Computed
    EnRoute --> ProtocolVerified : NDMA RAG Status == consistent
    EnRoute --> Replanned : NDMA RAG Status == flagged OR Road Blocked
    Replanned --> Dispatched : Alternate Unit / Route Selected
    ProtocolVerified --> Resolved : Assignment Completed & Unit Released
    Resolved --> [*]
```
*Figure 3.4: Incident Lifecycle & Certainty Verification State Transition Diagram*

### 3.5 Deployment Diagrams

In production or local execution, GeoReasoner executes as three cooperating OS processes (or containerized microservices) sharing a PostgreSQL 18 instance and local persistent volumes for uploads, PyTorch weights, and ChromaDB embeddings.

```mermaid
flowchart LR
    subgraph Client_Node ["Client Browser"]
        SPA["React 19 + Leaflet Bundle"]
    end

    subgraph Web_Node ["Vite / Static Server (:5173)"]
        Proxy["Dev Reverse Proxy (/api, /uploads)"]
    end

    subgraph API_Node ["Node.js Express 5 Server (:5000)"]
        ExpressApp["Auth, Incidents, Resources, ML Proxy"]
        DiskUploads[("uploads/ Imagery")]
    end

    subgraph DB_Node ["PostgreSQL Server (:5432)"]
        PGDB[("georeasoner DB (10 Core Tables)")]
    end

    subgraph ML_Node ["Python 3.12 FastAPI Uvicorn (:8001)"]
        FastAPISvc["ML, OSMnx, OR-Tools, ChromaDB, LLM"]
        Weights[("models/damage_model_best.pt (42.5 MB)")]
        Chroma[("protocol_db/ (984 NDMA Chunks)")]
    end

    subgraph External_Services ["External APIs"]
        OSM["OSM Overpass API"]
        OR["OpenRouter / OpenAI / Anthropic"]
    end

    SPA --> Proxy
    Proxy --> ExpressApp
    ExpressApp --> DiskUploads
    ExpressApp --> PGDB
    ExpressApp --> FastAPISvc
    FastAPISvc --> Weights
    FastAPISvc --> Chroma
    FastAPISvc --> OSM
    FastAPISvc --> OR
```
*Figure 3.5: GeoReasoner Multi-Service Deployment Diagram*

### 3.6 Sequence Diagrams / DFD & CFDs

Figure 3.6a illustrates a complete command workflow from satellite upload through LLM briefing; Figure 3.6b presents the Level-1 Data Flow Diagram.

```mermaid
sequenceDiagram
    actor User as Commander / Analyst
    participant UI as React 19 Frontend
    participant API as Express 5 Backend
    participant DB as PostgreSQL 18
    participant ML as FastAPI ml-service
    participant OSM as Overpass & ChromaDB
    participant LLM as OpenRouter / OpenAI

    User->>UI: Upload Pre/Post Images + AOI BBox
    UI->>API: POST /api/damage-analysis (JWT + multipart)
    API->>ML: POST /damage-analysis
    ML->>OSM: Fetch AOI Building Footprints
    ML-->>ML: ResNet-18 Crop Inference + Certainty Tiering
    ML-->>API: GeoJSON FeatureCollection + Rescue Plan
    API->>DB: INSERT INTO damage_analyses
    API-->>UI: Return Assessed Footprints & Certainty Counts

    User->>UI: Request Safe Route & Auto-Allocate
    UI->>API: POST /api/routes/compute and /api/resources/allocate
    API->>ML: POST /route & POST /allocate
    ML-->>API: Penalized A* Path + Optimal Unit-Incident Pairs
    API->>DB: Save route_plans & allocation_runs

    User->>UI: Verify Action vs NDMA Protocols
    UI->>API: POST /api/protocols/check
    API->>ML: POST /protocol-check
    ML->>OSM: Query top-k=4 ChromaDB NDMA Chunks
    ML->>LLM: Grounded Compliance Check
    LLM-->>ML: JSON (consistent / flagged / insufficient)
    ML-->>API: Citations (PDF + Page) & Status
    API->>DB: Save protocol_checks

    User->>UI: Generate Situation Report
    UI->>API: POST /api/situation-report/generate
    API->>ML: POST /situation-report
    ML->>LLM: Strict JSON Report Prompt (1 retry on bad JSON)
    LLM-->>ML: Summary + Actions + Caveats
    API->>DB: Save situation_reports
    API-->>UI: Render Executive Briefing
```
*Figure 3.6a: End-to-End Damage Analysis, Routing, Dispatch, RAG, and Reporting Sequence Diagram*

```mermaid
flowchart LR
    ExtUser(["Responder / Analyst"]) -->|"1. Auth & Incident Data"| P1(("1.0 Auth & RBAC Gateway"))
    ExtUser -->|"2. Pre/Post Satellite Pair + BBox"| P2(("2.0 Bi-Temporal Damage Engine"))
    P2 -->|"3. Footprints GeoJSON + Certainty"| D1[("damage_analyses")]
    D1 -->|"4. Hazard Overlay Zones"| P3(("3.0 Safe Route & OR Allocation"))
    D2[("incidents & resources")] -->|"5. Active Incidents & Unit Coords"| P3
    P3 -->|"6. Route Polylines & Assignments"| D3[("route_plans & allocation_runs")]
    ExtUser -->|"7. Proposed Field Action"| P4(("4.0 NDMA RAG Verification"))
    D4[("ChromaDB 984 NDMA Chunks")] -->|"8. Top-k Protocol Excerpts"| P4
    P4 -->|"9. Cited Compliance Verdict"| D5[("protocol_checks")]
    D1 & D3 & D5 -->|"10. Aggregated Incident Snapshot"| P5(("5.0 LLM Situation Reporter"))
    P5 -->|"11. JSON Summary & Priority Actions"| ExtUser
```
*Figure 3.6b: Level-1 Data Flow Diagram (DFD)*

---

## 4. IMPLEMENTATION & CODING

### 4.1 GUI Design

To minimize eye strain and misreading during high-stress emergency operations, the frontend replaces generic high-contrast dark dashboards with a cohesive **warm command-center palette** defined in `frontend/src/index.css` and `frontend/src/styles/operations.css`:

- **Primary Canvas:** Warm cream paper surface (`#F6F3ED`) with crisp white cards (`#FFFFFF`) and subtle stone borders (`#E5E0D8`).
- **Action Accent:** Terracotta (`#D9541F`) reserved strictly for primary dispatch, compute, and call-to-action controls.
- **Universal Certainty Visual Grammar:**
  - `confirmed` ($\ge 0.75$): Solid **emerald** badge (`#1E5C45`) indicating high-confidence detection or verified NDMA compliance.
  - `likely` ($0.45 \le c < 0.75$): **Amber** caution badge indicating moderate confidence requiring verification.
  - `unknown` ($< 0.45$ or low RAG relevance $< 0.30$): **Dotted / hatched slate** visual style (`unknown` / `insufficient_protocol_match`), visually warning operators against treating missing data as confirmed clearance.

#### Table 4.1: Frontend Pages & Role Permissions Summary (`frontend/src/App.jsx` & `rolePermissions.js`)

| Route | Component | Core Operational Capability | Authorized Roles |
| :--- | :--- | :--- | :--- |
| `/login` | `Login.jsx` | Email/password JWT sign-in, session validation | Public (unauthenticated) |
| `/` | `Dashboard.jsx` | Active incident KPIs, Leaflet overview, recent alerts, confidence progress | All authenticated roles |
| `/map` | `DisasterMap.jsx` | Interactive Leaflet situational map with hazard markers and damage overlays | All authenticated roles |
| `/incidents` | `Incidents.jsx` | Incident reporting, image upload, status workflow, severity filtering | All view; `ADMIN`/`COMMANDER` edit |
| `/damage-analysis` | `DamageAnalysis.jsx` | Pre/post imagery upload, AOI bounding box, ResNet-18 footprint GeoJSON & certainty filter | `ADMIN`, `INCIDENT_COMMANDER`, `ANALYST` |
| `/routes` | `Routes.jsx` | Origin/destination selector, A*/Dijkstra safe routing avoiding destroyed zones | `ADMIN`, `COMMANDER`, `RESPONSE_TEAM`, `ANALYST` |
| `/resources` | `Resources.jsx` | Unit inventory CRUD, coordinate assignment, SciPy/OR-Tools auto-dispatch console | View all operational; `ADMIN`/`COMMANDER` allocate |
| `/protocols` | `Protocols.jsx` | NDMA RAG compliance checker (`consistent` / `flagged` / `insufficient_protocol_match`) with PDF page citations | `ADMIN`, `COMMANDER`, `RESPONSE_TEAM`, `ANALYST` |
| `/reports` | `Reports.jsx` | LLM executive Situation Report generation, priority action list, confidence caveats | `ADMIN`, `COMMANDER`, `ANALYST` |
| `/users` | `UserManagement.jsx` | User onboarding, active/inactive toggle, role matrix management | `ADMIN` only |

### 4.2 Algorithms / Flow Charts

#### 1. Bi-Temporal ResNet-18 Damage Classifier (`ml-service/app/model.py`)
`BiTemporalDamageNet` uses a shared ResNet-18 convolutional backbone (`models.resnet18(weights=None)` truncated before the final FC layer) to extract 512-dimensional embeddings from both pre-disaster ($I_{\text{pre}}$) and post-disaster ($I_{\text{post}}$) inputs resized to `256x256` and normalized with standard ImageNet channel statistics. The embeddings are concatenated along the channel dimension and passed through a 4-class classification head:

$$\mathbf{z} = [\phi(I_{\text{pre}}) \,\|\, \phi(I_{\text{post}})] \in \mathbb{R}^{1024}, \qquad \hat{\mathbf{y}} = \text{Softmax}\!\big(W_2\,\text{Dropout}_{0.3}(\text{ReLU}(W_1 \mathbf{z} + \mathbf{b}_1)) + \mathbf{b}_2\big) \in \mathbb{R}^4$$

where the output classes are indexed as `["no-damage", "minor-damage", "major-damage", "destroyed"]`, yielding `11,439,940` trainable parameters.

#### 2. Certainty Tiering & Aggregation (`ml-service/app/certainty.py`)
Every raw softmax probability $p \in [0, 1]$ (with normalization supporting 0–100 percentages) is mapped deterministically:
$$\text{certainty}(p) = \begin{cases} \text{confirmed}, & p \ge 0.75 \\ \text{likely}, & 0.45 \le p < 0.75 \\ \text{unknown}, & p < 0.45 \end{cases}$$
When combining multiple building footprints or multi-segment routes, GeoReasoner computes both the arithmetic mean confidence (`aggregate_confidence_and_certainty`) and propagates the weakest tier via `weakest_certainty()` so one uncertain segment cannot be masked by neighboring confirmed segments.

#### 3. AOI Footprint Localization & Non-Fabrication Guard (`ml-service/app/geo_utils.py`, `main.py`)
Given geographic bounds `[min_lon, min_lat, max_lon, max_lat]`, GeoReasoner queries OpenStreetMap building footprints via OSMnx (capped at `MAX_AOI_FOOTPRINTS = 200`). Each footprint polygon is padded by `padding_px=12` pixels in image coordinates, cropped identically across aligned pre/post images, and classified individually. If fewer than `min_footprints=5` OSM footprints are found, a transparent `50m` regular grid fallback (`cell_size_m=50.0`) is generated and explicitly flagged in `geometry_source`. Conversely, `/classify-pair` performs whole-image classification without geographic bounds and explicitly warns that results cannot be plotted onto a map or used as road damage evidence.

#### 4. Hazard-Penalized Road Routing (`ml-service/app/routing.py`)
Road edges extracted via OSMnx (`MultiDiGraph`) are intersected against Shapely damage footprints buffered by `~12m` (`0.00011` degrees). Edge traversal weights $w'(e) = \text{length}(e) \times \text{multiplier}$ follow `DAMAGE_PENALTY_TABLE`:

#### Table 4.2: Damage-Certainty Road Edge Penalty Matrix (`DAMAGE_PENALTY_TABLE`)

| Damage Class | `confirmed` | `likely` | `unknown` |
| :--- | :---: | :---: | :---: |
| `destroyed` | **Blocked (`None` / removed)** | `6.0x` | `2.5x` |
| `major-damage` | `4.0x` | `3.0x` | `1.75x` |
| `minor-damage` | `1.8x` | `1.4x` | `1.15x` |
| `no-damage` | `1.0x` | `1.0x` | `1.0x` |

Shortest-path search supports both **A\*** (with Haversine distance heuristic) and **Dijkstra** over the penalized directed graph.

#### 5. Resource Allocation Optimization (`ml-service/app/allocate.py`)
Pairwise travel times over the degraded road graph form the cost matrix $C_{ij}$ between available rescue unit $i$ and active incident $j$, weighted inversely by incident priority (`destroyed: 4.0`, `major-damage: 3.0`, `minor-damage: 2.0`, `no-damage: 1.0`, or severity weight `SEVERE/CRITICAL: 4.0` down to `LOW: 1.0`). When unit capacities are unitary, GeoReasoner solves exact minimum-cost bipartite matching using SciPy's `linear_sum_assignment` (Hungarian algorithm); when multi-demand capacity routing is needed, it formulates a Capacitated Vehicle Routing Problem (CVRP) using Google OR-Tools `pywrapcp`.

#### 6. Section-Aware NDMA RAG Verification (`ml-service/ingest_protocols.py` & `app/protocol_rag.py`)
1. **Offline Ingestion (`ingest_protocols.py`):** Extracts text page-by-page with `pypdf`, strips spaced running headers and Table-of-Contents dot-leader pages, preserves numbered section/bullet boundaries, splits into chunks targeting `340` words (`max_words=440`, `overlap_words=50`), tags metadata (`source`, `page`, `hazard_type` among `flood`/`earthquake`/`cyclone`/`fire`/`general`), embeds via `sentence-transformers/all-MiniLM-L6-v2`, and persists into ChromaDB collection `disaster_protocols`.
2. **Online Check (`POST /protocol-check`):** Verifies the ChromaDB directory and non-empty collection exist (returning HTTP `501` otherwise), retrieves top-$k$ ($k=4$) chunks optionally pre-filtered by `hazard_type`, enforces `MIN_RELEVANCE_THRESHOLD = 0.30` (returning `insufficient_protocol_match` automatically if all retrieved similarities fall below `0.30`), and prompts the shared `call_llm()` helper to return `{ "status", "notes" }` grounded strictly in the retrieved PDF excerpts.

#### 7. Provider-Swappable Situation Report LLM (`ml-service/app/situation_report.py`)
The `call_llm()` function dynamically routes requests via HTTP (`httpx`) to `openrouter` (default free model `nvidia/nemotron-3.5-lightning:free`), `openai`, or `anthropic` based on `LLM_PROVIDER` and environment keys (`OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `LLM_API_KEY`, `ANTHROPIC_API_KEY`). Responses are parsed and validated against `SituationReportResponse` (`situation_summary`, priority-sorted `recommended_actions`, `confidence_caveats`). On malformed JSON, `generate_situation_report()` automatically executes one strict retry before surfacing HTTP `502` with raw text visibility, or HTTP `501` when no API key is configured.

```mermaid
flowchart TD
    Start(["Start Operational Cycle"]) --> InputChoice{"Input Type?"}

    InputChoice -->|"Pre/Post Imagery + AOI Bounds"| Crop["Fetch OSM Footprints (max 200) or 50m Grid"]
    Crop --> Infer["BiTemporalDamageNet ResNet-18 Inference"]
    Infer --> Tier["Assign Certainty: >=0.75 confirmed, >=0.45 likely, <0.45 unknown"]
    Tier --> Plan["Lookup Deterministic Rescue Plan (config/rescue_plans.json)"]
    Plan --> GeoOut["Output Damage GeoJSON + Summary"]

    GeoOut --> RouteCheck["Build OSMnx Road Graph + 12m Damage Buffers"]
    RouteCheck -->|"destroyed + confirmed"| BlockEdge["Remove Blocked Road Edge"]
    RouteCheck -->|"Other Damage/Certainty"| WeightEdge["Apply DAMAGE_PENALTY_TABLE Multiplier"]
    BlockEdge --> SolvePath["Solve A* / Dijkstra Safe Path"]
    WeightEdge --> SolvePath

    SolvePath --> Dispatch["Solve Allocation (SciPy Hungarian / OR-Tools CVRP)"]
    Dispatch --> ProtoCheck["Query ChromaDB (top-k=4 NDMA Chunks)"]
    ProtoCheck --> RelGate{"Max Relevance >= 0.30?"}
    RelGate -->|"No"| Insufficient["Return insufficient_protocol_match"]
    RelGate -->|"Yes"| LLMProto["call_llm() Protocol Compliance JSON"]

    GeoOut & SolvePath & Dispatch --> Report["POST /situation-report -> call_llm()"]
    Report --> ParseJSON{"Valid Schema JSON?"}
    ParseJSON -->|"No (1st try)"| Retry["Strict JSON Retry"]
    Retry --> ParseJSON2{"Valid?"}
    ParseJSON2 -->|"No"| Fail502(["Return HTTP 502 with Raw Text"])
    ParseJSON2 -->|"Yes"| RenderUI(["Persist to PostgreSQL & Render Dashboard"])
    ParseJSON -->|"Yes"| RenderUI
```
*Figure 4.1: End-to-End GeoReasoner System Algorithm Flowchart*

---

## 5. TESTING

GeoReasoner underwent three complementary verification levels: end-to-end acceptance testing across operational workflows, automated unit/module testing of the Python ML/geospatial/RAG service via `pytest`, and PostgreSQL/API integration plus frontend lint/build checks.

### 5.1 Acceptance Testing

#### Table 5.1: Acceptance Testing Matrix

| Test ID | Feature / Scenario | Input & Action | Expected Outcome | Status |
| :--- | :--- | :--- | :--- | :---: |
| **AT-01** | RBAC Authentication & Active Check | Login as `ADMIN`, `ANALYST`, or `VIEWER`; verify `/api/auth/me` and route guards | JWT token issued (`8h` TTL); `VIEWER` blocked from `damage-analysis` upload & `users` admin view | **PASS** |
| **AT-02** | Bi-Temporal Damage Analysis | Submit matching `pre_image`, `post_image`, and AOI bounding box on `/damage-analysis` | Returns GeoJSON `FeatureCollection` with damage classes, certainty tiers (`confirmed`/`likely`/`unknown`), and `rescue_plans` | **PASS** |
| **AT-03** | Non-Aligned Image Guard | Upload `pre_image` and `post_image` with mismatched pixel dimensions | Rejects cleanly with HTTP `400` requesting registered, equal-dimension imagery | **PASS** |
| **AT-04** | Hazard-Aware Safe Routing | Compute A* route from rescue unit to incident across damaged polygon overlay | Avoids `destroyed + confirmed` segments and increases weighted cost through `major-damage` corridors | **PASS** |
| **AT-05** | Multi-Unit Auto-Allocation | Run `POST /api/resources/allocate` for active Indian incidents (`INC-003`..`INC-005`) | Assigns optimal available units minimizing priority-weighted road travel time | **PASS** |
| **AT-06** | NDMA Protocol Check (RAG) | Query flood/cyclone/earthquake action in `Protocols.jsx` | Returns top-4 NDMA PDF citations (filename + page) and `consistent` / `flagged` / `insufficient_protocol_match` verdict | **PASS** |
| **AT-07** | LLM Situation Report | Trigger report generation on `Reports.jsx` with structured incident snapshot | Produces grounded `situation_summary`, numbered `recommended_actions`, and muted `confidence_caveats` note | **PASS** |

### 5.2 Unit Testing (Module-Wise Testing)

All ML, routing, allocation, RAG, and LLM guardrails are verified using `ml-service/.venv/bin/python -m pytest -v tests/` across `tests/test_ml_service.py` and `tests/test_no_fabricated_results.py` (`21 passed, 1 warning in 28.59s`).

#### Table 5.2: Unit Testing Results (`ml-service` Pytest Suite)

| Module Under Test | Verified Test Cases Covered | Assertion Scope | Outcome |
| :--- | :--- | :--- | :---: |
| **Damage Model & Rescue Rules** | `BiTemporalDamageNet` pair classification, dimension mismatch `400`, deterministic `rescue_plan` lookup | Exact tensor shapes, certainty thresholding (`0.75`/`0.45`), non-empty unit/equipment rules | **PASS** |
| **No-Fabrication Guards** | `/classify-pair` map/grid refusal, explicit geometry warning, clean empty-result behavior | Prevents synthetic building footprints when geo bounds are absent | **PASS** |
| **Routing (`routing.py`)** | `test_routing_blocks_destroyed_confirmed_and_penalizes_likely` | Confirms `("destroyed", "confirmed")` edge removal and `6.0x` `likely` multiplier | **PASS** |
| **Allocation (`allocate.py`)** | `test_allocate_hungarian_and_ortools_vrp` | Validates exact SciPy `linear_sum_assignment` and OR-Tools CVRP multi-unit dispatch | **PASS** |
| **Situation Report (`situation_report.py`)** | Grounded fallback/unconfigured check, `openrouter` Nemotron, direct `OPENAI_API_KEY`, `anthropic`, strict retry + `502` on persistent malformed JSON | Verifies provider switching, JSON schema enforcement, and `502` error propagation | **PASS** |
| **Protocol RAG (`protocol_rag.py`)** | Missing Chroma `501`, low-relevance `insufficient_protocol_match` (`< 0.30`), `consistent`/`flagged` citations, plus `test_real_chroma_retrieval_against_ingested_ndma_corpus` | Tests real ChromaDB retrieval against the ingested `984`-chunk NDMA collection | **PASS** |

### 5.3 Integration Testing

Live PostgreSQL integration, Express API persistence, ESLint static checking, and Vite production bundling were re-executed on the merged `main` branch (`ba74f85`).

#### Table 5.3: Integration, Lint & Build Verification Results

| Check Suite | Command Executed | Scope Verified | Latest Result |
| :--- | :--- | :--- | :---: |
| **Frontend Static Lint** | `cd frontend && npm run lint` (`eslint .`) | JSX hooks, unused imports, React 19 rules across all 10 pages | **PASS (0 errors)** |
| **Frontend Production Bundle** | `cd frontend && npm run build` (`vite build`) | Complete module transform (`1,957` modules, CSS + JS chunks) | **PASS (`811ms`)** |
| **Backend DB & Ops Integration** | `cd backend && npm run test:integration` (`node tests/operations.integration.js`) | Resource coordinate create/update, invalid coordinate rejection, manual incident creation, assignment completion & unit release (test rows rolled back) | **PASS** |
| **Live Full-Stack Endpoints** | HTTP checks against `:8001/health`, `:5000`, `:5173/api/health/db` | Model checkpoint loaded (`epoch 10`, `val_f1 0.5492`), PostgreSQL pool active (`200 OK`) | **PASS** |

---

## 6. RESULTS & DISCUSSION

### Dataset Preparation & Model Training Logs

`BiTemporalDamageNet` was trained on the **Hugging Face xBD Parquet dataset**, which bundles aligned pre-disaster (`t1_image`, `PIL.PngImagePlugin.PngImageFile`), post-disaster (`t2_image`), building polygon masks (`t1_mask`, `t2_mask`), and tile identifiers (`image_name`) across `50` parquet shards (`17` train, `6` test, `6` hold, `21` tier3; ~500 MB per shard):

- **`train` split:** `2,799` bi-temporal pairs
- **`test` split:** `933` bi-temporal pairs
- **`hold` split:** `933` bi-temporal pairs
- **`tier3` split:** `3,378` bi-temporal pairs
- **Total dataset size:** `8,043` paired satellite scenes

Training was conducted for a planned schedule of `12` epochs using CUDA Automatic Mixed Precision (`torch.cuda.amp.GradScaler` / `autocast`) at `~431–461s` per epoch (~`90` minutes total). Table 6.1 records the exact observed epoch-by-epoch metrics from the training stdout logs alongside the final saved checkpoint metadata (`ml-service/models/damage_model_best.pt`, `42,497,470` bytes).

#### Table 6.1: xBD Bi-Temporal Training Log Metrics (Epochs 01–10)

| Epoch | Train Loss | Train F1 | Val Loss | Val F1 | Epoch Time | Checkpoint Action / Notes |
| :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| **01/12** | `1.1351` | `0.4572` | `1.0067` | `0.4873` | `431s` | New best (`val_f1=0.4873`), saved `damage_model_best.pt` |
| **02/12** | `0.8956` | `0.5679` | `1.0139` | `0.5192` | `451s` | New best (`val_f1=0.5192`), saved `damage_model_best.pt` |
| **03/12** | `0.6572` | `0.6753` | `1.4132` | `0.4882` | `450s` | — |
| **04/12** | `0.4294` | `0.7821` | `1.2558` | `0.5173` | `458s` | — |
| **05/12** | `0.2053` | `0.9065` | `1.5662` | `0.5284` | `461s` | New best (`val_f1=0.5284`), saved `damage_model_best.pt` |
| **06/12** | `0.0741` | `0.9664` | `1.7728` | `0.5275` | `456s` | — |
| **07/12** | `0.0329` | `0.9900` | `1.9575` | `0.5316` | `454s` | New best (`val_f1=0.5316`), saved `damage_model_best.pt` |
| **08/12** | `0.0115` | `0.9983` | `2.0064` | `0.5190` | `446s` | — |
| **09/12** | `0.0109` | `0.9982` | `2.0003` | `0.5353` | `448s` | New best (`val_f1=0.5353`), saved `damage_model_best.pt` |
| **10/12** | *Log truncated* | *Log truncated* | *Log truncated* | **`0.5492`** | *~450s* | **Final best checkpoint (`epoch: 10`, `val_f1: 0.5492395` verified via `/health`)** |

> **Note on Log Completeness:** Console stdout captured Epochs 01–09 verbatim prior to notebook buffer truncation; checkpoint header inspection inside `ml-service/models/damage_model_best.pt` (`GET /health`) directly confirms Epoch 10 reached the highest validation score (`val_f1 = 0.5492395047919028`).

```mermaid
xychart-beta
    title "BiTemporalDamageNet Training vs Validation Curves (Epochs 01-09)"
    x-axis ["E01", "E02", "E03", "E04", "E05", "E06", "E07", "E08", "E09"]
    y-axis "Score / Loss Value" 0.0 --> 2.2
    line "Train Loss" [1.1351, 0.8956, 0.6572, 0.4294, 0.2053, 0.0741, 0.0329, 0.0115, 0.0109]
    line "Val Loss" [1.0067, 1.0139, 1.4132, 1.2558, 1.5662, 1.7728, 1.9575, 2.0064, 2.0003]
    line "Train F1" [0.4572, 0.5679, 0.6753, 0.7821, 0.9065, 0.9664, 0.9900, 0.9983, 0.9982]
    line "Val F1" [0.4873, 0.5192, 0.4882, 0.5173, 0.5284, 0.5275, 0.5316, 0.5190, 0.5353]
```
*Figure 6.1: Training & Validation Convergence Curves (`BiTemporalDamageNet`, Epochs 01–09)*

### Technical Analysis of Training Convergence

Two critical engineering insights emerge directly from the training metrics:

1. **Rapid Memorization vs. Generalization Gap:** Training loss dropped monotonically from `1.1351` (Epoch 01) to `0.0109` (Epoch 09) and training F1 saturated at `0.9983`. Simultaneously, validation loss rose after Epoch 01–02 (`1.0067` -> `2.0064`), even as macro validation F1 improved modestly to `0.5492` at Epoch 10. This indicates classic capacity overfitting on fine-grained minority classes (`minor-damage` vs `major-damage`) alongside cross-disaster domain shifts across geographical imagery tiles.
2. **Operational Mitigation via Certainty Gating:** Because validation cross-entropy increased alongside confidence calibration drift in later epochs, GeoReasoner **never exposes raw argmax predictions alone**. Instead, the certainty engine (`confirmed >= 0.75`, `likely >= 0.45`, `unknown < 0.45`) and `weakest_certainty` aggregation prevent unverified visual boundaries from automatically locking road corridors or issuing unreviewed high-risk dispatches.

### NDMA Protocol Corpus Ingestion Results

Using `ml-service/ingest_protocols.py`, five official NDMA PDF documents (`31.2 MB` raw PDF corpus) were cleaned, chunked along section boundaries, embedded with `all-MiniLM-L6-v2`, and indexed into ChromaDB (`ml-service/protocol_db/`), totaling **`984` searchable protocol passages**:

#### Table 6.2: NDMA Protocol PDF Ingestion Breakdown (`ChromaDB`)

| Official NDMA Source Document | File Size | Inferred Hazard Category | Indexed Vector Chunks |
| :--- | :---: | :---: | :---: |
| `NDMA_Cyclone_Guidelines.pdf` | 4.74 MB | `cyclone` | `259` |
| `NDMA_Urban_Flooding_Guidelines.pdf` | 15.05 MB | `flood` | `240` |
| `NDMA_Flood_Guidelines.pdf` | 6.12 MB | `flood` | `210` |
| `NDMA_Fire_Services_Guidelines.pdf` | 2.73 MB | `fire` | `187` |
| `NDMA_Earthquake_Guidelines.pdf` | 3.31 MB | `earthquake` | `88` |
| **Total Corpus Indexed** | **31.95 MB** | **4 Hazard Classes + General** | **`984` Chunks** |

### Seeded Operational Dataset (PostgreSQL 18)

To demonstrate end-to-end execution without synthetic placeholder data, PostgreSQL 18 stores authentic Indian disaster scenarios (`INC-003` through `INC-005`), rescue resources (`RES-002` through `RES-005`), historical building damage runs (`DMG-002` through `DMG-004`), penalized route computations (`RTE-002`, `RTE-003`), NDMA protocol verifications (`PRO-004`, `PRO-005`), and persisted LLM situation briefings (`situation_reports` `#1`–`#3`).

### 6.1 Main GUI Snapshots

The live web application runs at `http://localhost:5173` across ten specialized views unified under the warm `#F6F3ED` / `#D9541F` operational design system:

```mermaid
flowchart LR
    Login["/login — Role-Authenticated Entry"] --> Dash["/ — Situation Overview KPIs & Leaflet Map"]
    Dash --> Map["/map — Full-Screen Multi-Layer Disaster Map"]
    Dash --> Inc["/incidents — Incident Registry & Image Upload"]
    Dash --> Dmg["/damage-analysis — Pre/Post Pair Upload & GeoJSON Polygons"]
    Dmg --> Rte["/routes — Hazard-Penalized A* / Dijkstra Paths"]
    Inc & Dmg --> Res["/resources — Unit Coords & Hungarian / OR-Tools Dispatch"]
    Res --> Proto["/protocols — NDMA ChromaDB Citations & Compliance"]
    Dmg & Rte & Res --> Rep["/reports — OpenRouter / OpenAI LLM Briefing"]
    Dash --> Usr["/users — Admin RBAC Management"]
```
*Figure 6.2: GeoReasoner Operational UI Navigation & Functional Modules*

#### 1. Login Workspace (`/login`)
![GeoReasoner Login Workspace](./screenshots/01_login.png)
*Figure 6.3: Role-authenticated JWT login screen (`http://localhost:5173/login`).*

#### 2. Situation Overview Dashboard (`/`)
![GeoReasoner Situation Overview Dashboard](./screenshots/02_dashboard.png)
*Figure 6.4: Main dashboard displaying operational KPIs, certainty confidence bar, live fitted assessment footprint map, and incident telemetry.*

#### 3. Disaster Operations Map (`/map`)
![GeoReasoner Disaster Operations Map](./screenshots/03_disaster_map.png)
*Figure 6.5: Interactive Leaflet geospatial dispatch view centered on `INC-003` (Kurla West, Mumbai) with damage grid polygons and safe road route.*

#### 4. Incident Registry & WorldPop Population Exposure (`/incidents`)
![GeoReasoner Incident Details with WorldPop and Nearest Resources](./screenshots/04_incidents.png)
*Figure 6.6: Incident details for `INC-003` showing WorldPop 2026 estimated affected residents (`14,375`), confidence score, and nearest matching flood rescue units.*

#### 5. Bi-Temporal Damage Analysis (`/damage-analysis`)
![GeoReasoner Damage Analysis Detail View](./screenshots/05_damage_analysis.png)
*Figure 6.7: `DMG-002` bi-temporal assessment displaying aligned pre/post imagery, `99` assessed cells/footprints, WorldPop 2026 AOI population (`4,853`), and deterministic rescue plan (`RP-DESTROYED-FLOOD`).*

#### 6. Hazard-Penalized Safe Routing (`/routes`)
![GeoReasoner Safe Routing Detail View](./screenshots/06_routes.png)
*Figure 6.8: `RTE-002` OSMnx A* corridor analysis showing distance (`3.0 km`), ETA (`5 min`), `Partial Blockage` status, and stored waypoints.*

#### 7. Automated Resource Allocation & Dispatch Corridor Map (`/resources`)
![GeoReasoner Resources Auto-Allocate and Corridor Map](./screenshots/07_resources_auto_allocate.png)
*Figure 6.9: OR-Tools VRP auto-allocation (`9.978 km` total across 3 regional Indian incidents) paired with the live Dispatch Corridor Map.*

#### 8. NDMA Protocol Compliance Verification (`/protocols`)
![GeoReasoner NDMA Protocol Verification Citations](./screenshots/08_protocols.png)
*Figure 6.10: `PRO-005` RAG protocol compliance audit citing `NDMA_Earthquake_Guidelines.pdf` (Pages 41, 65, and 66) with calibrated uncertainty treatment.*

#### 9. Executive Situation Reports (`/reports`)
![GeoReasoner Executive Situation Report Briefing](./screenshots/09_reports.png)
*Figure 6.11: Grounded LLM Situation Report for `INC-003` featuring the WorldPop 2026 Population Exposure Baseline (`~14,375 residents`), prioritized actions (`P1–P3`), and confidence caveats.*

---

## 7. CONCLUSION AND FUTURE SCOPE

### Conclusion

**GeoReasoner** demonstrates how computer vision, classical geospatial graph theory, combinatorial operations research, retrieval-augmented generation, and constrained LLM prompting can work together inside one transparent emergency-command architecture. By grounding a ResNet-18 bi-temporal change detector (trained on `8,043` xBD imagery pairs, peaking at `val_f1 = 0.5492` at Epoch 10) inside OpenStreetMap building footprints and propagating explicit `confirmed`, `likely`, and `unknown` certainty levels downstream, the platform bridges the gap between raw satellite pixels and safe operational decisions.

Crucially, GeoReasoner enforces strict honesty guardrails at every boundary: unreferenced image pairs refuse map plotting, road routing removes confirmed-destroyed corridors rather than risking responder lives, `984` indexed NDMA PDF passages enforce page-attributed protocol verification with automatic low-relevance abstention (`< 0.30`), and the provider-swappable LLM report generator isolates third-party keys on the server while enforcing strict JSON schemas. Verified cleanly across `pytest` (`21/21` ML/RAG tests passing in `28.59s`), Node/PostgreSQL integration checks, ESLint, and Vite production bundling, GeoReasoner establishes a solid engineering baseline for AI-assisted Indian disaster management.

### Future Scope

1. **Mitigating Overfitting & Class Imbalance:** Retrain `BiTemporalDamageNet` with class-weighted Focal Loss, stronger spatial/color augmentations (`RandomAffine`, ColorJitter), early stopping / cosine LR decay, and a lightweight Siamese U-Net pixel-segmentation head directly utilizing `t1_mask` and `t2_mask` annotations from the xBD Parquet files.
2. **All-Weather SAR Satellite Integration:** Add Sentinel-1 Synthetic Aperture Radar (SAR) flood-extent ingestion so monsoon cloud cover over Indian river basins does not delay optical damage assessment.
3. **Regional SDMA & Multilingual SOP Expansion:** Extend `ml-service/protocols/` beyond national NDMA PDFs to include state-specific SDMA SOPs (e.g., Maharashtra SDMA, ASDMA, OSDMA) and regional language briefing translation.
4. **Live Telemetry & Time-Window VRP:** Integrate live IMD weather warnings, CAP emergency feeds, and time-windowed multi-depot vehicle routing (`OR-Tools` VRPTW) with real-time unit GPS WebSockets.
5. **Automated Browser UI Regression & Containerization:** Add Playwright end-to-end UI tests and production Docker Compose orchestration (`nginx` + `node` + `uvicorn` + `pgvector/postgres`) for one-command deployment at district EOCs.

---

## References

1. Gupta, R., Hosfelt, R., Sajeev, S., Patel, N., Goodman, B., Doshi, J., Heim, E., Choset, H., & Gaston, M. (2019). *xBD: A Dataset for Assessing Building Damage from Satellite Imagery*. IEEE/CVF Conference on Computer Vision and Pattern Recognition (CVPR) Workshops.
2. Boeing, G. (2017). *OSMnx: New methods for acquiring, constructing, analyzing, and visualizing complex street networks*. Computers, Environment and Urban Systems, 65, 126–139.
3. He, K., Zhang, X., Ren, S., & Sun, J. (2016). *Deep Residual Learning for Image Recognition*. IEEE Conference on Computer Vision and Pattern Recognition (CVPR), 770–778.
4. Reimers, N., & Gurevych, I. (2019). *Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks*. Proceedings of EMNLP-IJCNLP.
5. Lewis, P., Perez, E., Piktus, A., Petroni, F., Karpukhin, V., Goyal, N., et al. (2020). *Retrieval-Augmented Generation for Knowledge-Intensive NLP Tasks*. Advances in Neural Information Processing Systems (NeurIPS), 33.
6. Perron, L., & Furnon, V. (2024). *Google OR-Tools: Operations Research Tools*. Available at: https://developers.google.com/optimization
7. National Disaster Management Authority (NDMA), Government of India. *National Disaster Management Guidelines: Management of Floods, Urban Flooding, Earthquakes, Cyclones, and Fire Services*. Available at: https://ndma.gov.in

---

## Plagiarism Report

*Note: Attach the official institutional Turnitin / Urkund / DrillBit similarity index summary PDF exported after university submission below.*

| Parameter | Details |
| :--- | :--- |
| **Document Title** | GeoReasoner: AI-Assisted Disaster Damage Intelligence, Geospatial Routing, Resource Allocation, and Protocol-Grounded Response Platform |
| **Author(s)** | Lokhande Krishna Shashikant et al. |
| **Institution** | Department of Information Technology, Vishwakarma Institute of Technology, Pune |
| **Similarity Index (%)** | `[Insert Official Similarity Score % — Institutional Requirement <= 15%]` |
| **Checked By / Date** | `[Project Guide Name / Date]` |
