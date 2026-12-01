# Delivery Management Process – Compliance Dashboard

Production-style Node.js + Express web application for tracking DM Process Compliance Survey responses across the 9 delivery stages (`Lead → Contract → Kick-off → Delivery → QA/UAT → Go-live → Closure`).

## Tech Stack

- **Runtime**: Node.js 20+ (ES Modules)
- **Backend**: Express (`server/index.js`, `server/routes/api.js`)
- **Excel Import**: `exceljs` + `multer` (`server/services/excelImporter.js`, `server/seed/importExcel.js`)
- **Scoring Engine**: Pure functions in `server/services/scoring.js`
- **Persistence**: JSON files in `data/` loaded into memory at startup (`server/services/dataStore.js`)
- **Frontend**: Vanilla HTML/CSS/JS served statically from `public/` (no build step, no external CDN dependencies, light/dark theme toggle)
- **Tests**: Vitest (`tests/scoring.test.js`)

## Project Structure

```text
├── data/
│   ├── Delivery_Process_Compliance_Feedback_Data.xlsx   # Source Excel workbook
│   ├── stages.json                                      # 9 delivery stages across 3 phases
│   ├── questions.json                                   # 44 process steps with role, A/R, and gate metadata
│   └── projects.json                                    # Active project dataset
├── public/
│   ├── index.html                                       # Dashboard markup
│   ├── styles.css                                       # Design tokens (light/dark) and responsive layout
│   └── app.js                                           # API-driven UI rendering (no calculation logic)
├── server/
│   ├── config.js                                        # APP_BRAND configuration (default: "Delivery Compliance")
│   ├── index.js                                         # Express app, static hosting, /health, error handling
│   ├── routes/
│   │   └── api.js                                       # REST API endpoints + input validation + /api/import
│   ├── seed/
│   │   ├── generateSeed.js                              # Deterministic seeded sample data generator (16 projects)
│   │   └── importExcel.js                               # CLI Excel importer into data/projects.json
│   └── services/
│       ├── dataStore.js                                 # In-memory store + JSON file persistence
│       ├── excelImporter.js                             # Excel workbook discovery & parsing
│       └── scoring.js                                   # Pure compliance & aggregation functions
├── tests/
│   └── scoring.test.js                                  # Vitest unit tests for scoring logic
└── package.json
```

## Setup & Run

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Import projects from Excel** (`data/*.xlsx` -> `data/projects.json`):
   ```bash
   npm run import
   ```
   - By default, `npm run import` scans `data/` directly for `.xlsx` files. If one `.xlsx` file is present, it uses it; if multiple `.xlsx` files are present, it selects the newest by modified time and logs which file was chosen.
   - You can also pass an explicit workbook path:
     ```bash
     npm run import -- path/to/file.xlsx
     ```
   - Alternatively, generate the deterministic 16-project synthetic sample dataset with `npm run seed`.

3. **Run unit tests**:
   ```bash
   npm test
   ```

4. **Start the server**:
   ```bash
   npm start
   ```
   Or with auto-reload during development:
   ```bash
   npm run dev
   ```
   Override the header brand wordmark (default `"Delivery Compliance"`) via `APP_BRAND`:
   ```bash
   APP_BRAND="My Brand" npm start
   ```

5. Open `http://localhost:3000` in your browser.

## Deploy to Render

This app must be deployed as a **Web Service**, not a Static Site: Express serves
the dashboard, its CSS and JavaScript from `public/`, and the `/api` endpoints.

1. Push this repository to GitHub.
2. In Render, choose **New → Blueprint**, connect the repository, and apply the
   settings in `render.yaml`.
3. Open the public `onrender.com` URL Render creates. The dashboard is served at
   `/`; `/health` is the service health check.

The included free plan may spin down after inactivity, so the first request
after a quiet period can take longer. The app reads its initial data from
`data/*.json`. Updates through `/api/responses` and `/api/import` write to the
service filesystem, which is not durable on Render's free service; those
changes can be lost on restart or redeploy. Use a persistent database or
persistent disk before relying on hosted updates.

The response and import API endpoints do not require authentication. Do not
enable public write access unless that is intended, and verify that the
dashboard data is appropriate to share publicly before deploying.

## API Endpoints

All `GET` analytics endpoints accept optional query filters: `accountType` (`New` | `Existing`), `engagementType` (`Fixed Bid` | `T&M`), `dm`, and `currentStage` (`1`–`9`).

| Method | Path | Description |
| --- | --- | --- |
| `GET` | `/health` | Service health and loaded record counts |
| `GET` | `/api/meta` | Brand name, stages, questions, DM list, filter options, and snapshot date |
| `GET` | `/api/summary` | KPI summary (`activeProjects`, `fullyCompliantProjects`, `overallCompliancePct`, `highestNonComplianceStage`) |
| `GET` | `/api/matrix` | Sorted project rows with stage cells, governance gates (`G1`–`G3`), score, and `No` count |
| `GET` | `/api/projects/:id` | Full step-by-step detail grouped by stage for a project ID or code |
| `GET` | `/api/stages/non-compliance` | Per-stage `% No` breakdown |
| `GET` | `/api/steps/top-missed?limit=5` | Top missed steps ranked by number of projects answering `No` |
| `POST` | `/api/responses` | Validates and upserts a single survey response, persisting to `data/projects.json` |
| `POST` | `/api/import` | Imports an Excel workbook directly from `data/` (uploads multipart `file` into `data/`, or re-imports the default/newest `.xlsx` in `data/`) |

### `POST /api/import` Examples

Upload a new `.xlsx` file directly into `data/` and import it into memory + `data/projects.json`:
```bash
curl -X POST -F "file=@path/to/Delivery_Process_Compliance_Feedback_Data.xlsx" http://localhost:3000/api/import
```

Re-import the default (or newest) `.xlsx` already in `data/`:
```bash
curl -X POST http://localhost:3000/api/import
```
