# PinPilot AI — Universal Pinterest Automation Platform

PinPilot AI is a modular, zero-cost-ready, open-architecture Pinterest marketing and automation platform built with Next.js 15 (App Router), TypeScript, Tailwind CSS, SQLite (`better-sqlite3`), and Drizzle ORM.

## Core Architecture & Capabilities

1. **Universal AI Provider Manager (`/api/providers`)**
   - Supports 5 distinct protocol adapters:
     - `openai_chat` (OpenAI, OpenRouter, Groq, Mistral, Together, Ollama `/v1/chat/completions`)
     - `openai_responses` (`/v1/responses`)
     - `anthropic_messages` (`/v1/messages` with `x-api-key`)
     - `google_gemini` (`@google/genai` Interactions API for server environment keys + Gemini REST for custom endpoints)
     - `custom_http` (arbitrary JSON HTTP APIs with template interpolation and dot-path extraction)
   - Unlimited custom providers, live connection testing, model discovery, manual model registration, and task-specific model routing (`research`, `article_writing`, `seo`, `image_prompt`, `content_rewriting`).
   - All API keys are encrypted at rest with AES-256-GCM and never returned to browser clients.

2. **Universal MCP Server Manager (`/api/mcp`)**
   - Streamable HTTP and SSE JSON-RPC 2.0 MCP client (explicitly reports stdio incompatibility in serverless/web runtimes).
   - Tool discovery (`tools/list`), input schema validation, per-tool enable/disable and permission tiers, execution audit logging, and untrusted output sandboxing so tool outputs are never treated as system instructions.

3. **Universal Skill Manager (`/api/skills`)**
   - Supports `SKILL.md` (YAML frontmatter + Markdown), plain Markdown, JSON definitions, ZIP skill packages (with zip-slip path traversal rejection), and custom skills.
   - Topological skill chaining with dependency validation and circular execution loop prevention.

4. **Custom Prompt Library (`/api/prompts`)**
   - Unlimited prompts with version history, duplication, `{{variable}}` extraction and substitution, multi-prompt composition pipelines, and execution history.

5. **Website & WordPress Manager (`/api/websites`)**
   - Multi-website registry with WordPress REST API (Application Passwords, Bearer, Custom Headers), sitemap XML and RSS feed discovery, local product/post indexing, duplicate overlap scoring, and draft/publish pushing.

6. **Niche Research, Content Planner & AI Article Studio (`/api/research`, `/api/content-plans`, `/api/articles`)**
   - Honest data provenance: every research result clearly distinguishes `ai_estimate` from `live_api` and never fabricates live search volume.
   - Bulk and manual content calendar planning with one-click conversion to full SEO articles, FAQs, internal links, rewrite/expand/SEO-optimize passes, and duplicate similarity checks.

7. **Pin Studio & Local 1000×1500 SVG Renderer (`/api/pins`, `/api/assets/[filename]`)**
   - Zero-cost deterministic 1000×1500 SVG Pin Renderer with unlimited configurable templates (`editorial_split`, `full_bleed_band`, `minimal_frame`) and multi-variation generation.

8. **Official Pinterest API v5 Integration (`/api/pinterest`, `/api/pinterest/auth/url`, `/auth/callback`)**
   - Official OAuth 2.0 popup flow (or direct verified access token), board creation/sync, live Pin publishing, and official analytics sync. Publishing is never simulated.

9. **Persistent Scheduler & External Cron (`/api/scheduler`, `/api/scheduler/tick`)**
   - SQLite job queue defaulting to `Asia/Karachi`, enforcing daily publishing caps, minimum intervals, duplicate pin guards, and recurrence.
   - Supports zero-cost external triggers via GitHub Actions (`.github/workflows/scheduler-cron.yml`) secured by `X-Cron-Secret`.

10. **DAG Automation Workflow Engine & 10 Specialized AI Agents (`/api/workflows`, `/api/agents`)**
    - Parallel topological layer execution, safe condition evaluation (no `eval`), output-to-input mapping, human-in-the-loop approval pause/resume, nested sub-workflows, and 10 configurable specialized agents with controlled delegation depth limits.

---

## Quick Start (Local Development)

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env.local
# Edit .env.local with ENCRYPTION_KEY, CRON_SECRET, and optional PINTEREST_CLIENT_ID / PINTEREST_CLIENT_SECRET

# 3. Start the application (SQLite DB and migrations initialize automatically at ./data/pinpilot.db)
npm run dev
```

On first visit to `http://localhost:3000`, claim the workspace admin account (name, email, and password).

---

## Environment Variables

See `.env.example` for the full reference:

| Variable | Required | Purpose |
| --- | --- | --- |
| `GEMINI_API_KEY` | Optional (server-side) | Enables the built-in server Gemini AI provider. Users can also add any custom OpenRouter, Groq, Ollama, OpenAI, or Anthropic provider in Settings. |
| `APP_URL` | Required for OAuth | Public base URL of the running app (used for Pinterest OAuth redirect URI `/auth/callback`). |
| `SQLITE_DB_PATH` | Optional | Path to the SQLite database file (defaults to `./data/pinpilot.db`). |
| `ENCRYPTION_KEY` | Recommended (Prod) | 32+ character secret used for AES-256-GCM encryption of stored API keys and tokens. |
| `PINPILOT_ADMIN_PASSCODE` | Optional | Optional server-side passcode required during initial admin claim or workspace unlock. |
| `CRON_SECRET` | Recommended | Secret sent via `X-Cron-Secret` header to authorize `POST /api/scheduler/tick`. |
| `PINTEREST_CLIENT_ID` | Optional | Official Pinterest App ID for OAuth 2.0. |
| `PINTEREST_CLIENT_SECRET` | Optional | Official Pinterest App Secret for OAuth 2.0. |
| `ALLOW_LOCAL_OLLAMA` | Optional | Set to `true` only on self-hosted machines to allow `http://localhost:11434` Ollama calls. |

---

## Database Schema & Migrations

- Drizzle ORM schema: `db/schema.ts` (34 tables covering auth, AI providers/models, MCP servers/tools/logs, skills, prompts/versions/runs, websites/WordPress/products, research, content plans, articles, pin designs/assets/pins, Pinterest accounts/boards, workflows/nodes/edges/executions/logs, agents/logs, scheduled jobs, analytics snapshots, extensions, audit logs, and API usage).
- Initial SQL migration: `db/migrations/0001_initial.sql` (applied automatically at startup via `lib/db/index.ts`).
- Database backup: Admins can download a consistent SQLite snapshot at any time via `GET /api/admin/backup`.
- **Migrating to PostgreSQL**: Swap `drizzle-orm/better-sqlite3` for `drizzle-orm/node-postgres` (or `drizzle-orm/neon-http`) in `lib/db/index.ts` and replace `sqliteTable` imports with `pgTable` in `db/schema.ts` without modifying business logic in `lib/*`.

---

## Deployment Options (Zero-Cost Compatible)

### 1. Standard Node.js / VPS / Render / Fly.io / Shared Node Hosting
```bash
npm ci
npm run build
npm run start
```
Mount a persistent volume to `./data` so `pinpilot.db` and `./data/uploads/pins` persist across restarts.

### 2. GitHub Actions Free-Tier Scheduler Cron
Configure `PINPILOT_APP_URL` and `PINPILOT_CRON_SECRET` in your GitHub repository secrets. The included `.github/workflows/scheduler-cron.yml` triggers `POST /api/scheduler/tick` every 15 minutes automatically.

### 3. Serverless (Vercel / Cloudflare)
Because local SQLite files are ephemeral on serverless platforms, point Drizzle at a free-tier LibSQL/Turso or PostgreSQL database and store rendered pin assets in S3/R2 when deploying to serverless functions.

---

## API Reference Overview

All endpoints (except `/api/auth`, `/auth/callback`, and `/api/scheduler/tick`) require an `Authorization: Bearer <token>` header obtained from `/api/auth`.

- `GET/POST /api/auth` — Auth status, first-run admin claim, sign-in, sign-out.
- `GET /api/dashboard` — Live workspace metrics, recent workflow executions, and audit trail.
- `GET/PATCH /api/settings` — Timezone (`Asia/Karachi`), scheduler limits, approval rules, task model map.
- `GET/POST/PATCH/DELETE /api/providers` — Manage AI providers, test connection, discover models, add manual models.
- `GET/POST/PATCH/DELETE /api/mcp` — Manage MCP servers, discover tools, toggle permissions, execute tools.
- `GET/POST/PATCH/DELETE /api/skills` — Manage/upload skills (`SKILL.md`, Markdown, JSON, ZIP) and resolve skill chains.
- `GET/POST/PATCH/DELETE /api/prompts` — Manage prompts, versions, duplicate, compose preview, live test.
- `GET/POST/PATCH/DELETE /api/websites` — Manage websites, test WordPress REST, discover posts/sitemap/RSS.
- `GET /api/pinterest/auth/url` & `GET /auth/callback` — Official Pinterest OAuth 2.0 flow.
- `GET/POST/DELETE /api/pinterest` — Connect verified token, sync/create boards, live pin publish.
- `GET/POST /api/research` — Niche, keyword, and trend research (`ai_estimate` provenance).
- `GET/POST/PATCH/DELETE /api/content-plans` — Bulk AI calendar & manual plans, approval, convert to article.
- `GET/POST/PATCH/DELETE /api/articles` — Generate SEO articles, rewrite/expand/SEO-optimize, publish WordPress draft.
- `GET/POST/DELETE /api/pins` — Manage 1000×1500 templates, render pin variations, generate SEO metadata, delete pins.
- `GET/POST/PATCH/DELETE /api/workflows` — Manage DAG workflows, run executions, approve/reject paused runs.
- `GET/POST/PATCH /api/agents` — Configure and run the 10 specialized AI agents with delegation.
- `GET/POST/PATCH/DELETE /api/scheduler` & `POST /api/scheduler/tick` — Queue scheduled jobs and run scheduler ticks.
- `GET/POST /api/analytics` — Sync official Pinterest v5 analytics and run advisory optimization analysis.
- `GET/POST/PATCH /api/extensions` — Inspect and register modular extensions with dependency resolution.
- `GET /api/admin/backup` — Admin-only SQLite snapshot download.

---

## Automated Tests

```bash
npx --yes tsx --test lib/security/security.test.ts lib/engines/engines.test.ts
```
