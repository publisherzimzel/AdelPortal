# AdelPortal (AdelProject)

**Yield Optimization AdOps Engine for the Adelion Ad Exchange**

AdelPortal automates SSP/DSP report collection from the Adelion dashboard, runs yield analysis, and surfaces prioritized AdOps recommendations — with audit-grade data provenance and CEO-ready exports.

> **Full capability overview for colleagues:** see [docs/TOOL_CAPABILITIES.txt](docs/TOOL_CAPABILITIES.txt)

## Features

- **Report collection** — SSP + DSP via Adelion stats API (primary) with UI fallback
- **Yield analysis** — blocking, targeting, bidfloor, DSP/RTB EP optimization
- **Data trust** — provenance, reconciliation, audit pack, Data Quality banner
- **Site × Partner matrix** — site-level demand partner block/review flags
- **Run comparison** — week-over-week and manual compare any two runs
- **CEO exports** — HTML/JSON executive packs
- **Action tracking** — Done / Snoozed / Applied on recommendations
- **Scheduled weekly reports** — JSON to `data/weekly-reports/` + optional webhook
- **AdOps dashboard** — React UI at `http://localhost:3001`
- **MCP server** — Cursor / AI assistant integration

## Quick Start

```bash
npm install
cp .env.example .env   # add credentials
npm run build
npm run start
```

Open **http://localhost:3001** → **Collect & Analyze**

## Environment Variables

| Variable | Description | Required |
|---|---|---|
| `ADELION_USERNAME` | Adelion dashboard email | Yes |
| `ADELION_PASSWORD` | Adelion dashboard password | Yes |
| `CLAUDE_API_KEY` | Anthropic API key (AI summary) | Recommended |
| `WEBHOOK_URL` | Slack/Teams webhook for weekly + refresh notifications | No |
| `PORT` | Server port (default 3001) | No |
| `HEADLESS` | Set `false` to show browser | No |

## Key API Endpoints

| Endpoint | Description |
|---|---|
| `GET /health` | Status, row counts, data quality, last refresh result |
| `POST /refresh` | Full collect + analyze pipeline |
| `GET /analysis` | Latest yield analysis |
| `GET /runs` | Collection run history |
| `GET /runs/compare/:a/:b` | Compare two runs |
| `GET /export/audit-pack` | Audit JSON |
| `GET /export/ceo-pack` | CEO HTML summary |
| `GET /export/site-partner-matrix.csv` | Site × partner matrix CSV |
| `POST /chat` | AdOps copilot |

## MCP Mode

```bash
npm run start:mcp
```

Tools: `login_adelion`, `get_ssp_report`, `get_dsp_report`, `analyze_yield`, `compare_runs`, `get_audit_pack`, `refresh_all`

## Project Structure

```
src/
├── playwright/    # Browser automation, API client, report collection
├── analysis/      # Yield engine, reconciliation, matrix, snapshot diff
├── services/      # Database, refresh, exports, scheduled reports
├── routes/        # Express API
├── dashboard/     # React UI
└── mcp/           # MCP server tools
```

## License

MIT
