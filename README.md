<p align="center">
  <img src="docs/assets/jangka-banner.svg" alt="Jangka" width="100%">
</p>

<p align="center">
  <b>Precise specs for product &amp; engineering teams.</b><br>
  A self-hosted workspace where an AI assistant interviews you, then writes the BRD, PRD or TSD.
</p>

<p align="center">
  <a href="https://github.com/iqbalr3000/jangka/releases"><img src="https://img.shields.io/github/v/release/iqbalr3000/jangka?include_prereleases&style=flat-square&color=1D4ED8" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1D4ED8?style=flat-square" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Docker-1D4ED8?style=flat-square&logo=docker&logoColor=white" alt="Docker">
  <img src="https://img.shields.io/badge/PostgreSQL-18-1D4ED8?style=flat-square&logo=postgresql&logoColor=white" alt="PostgreSQL 18">
  <img src="https://img.shields.io/badge/Node.js-24_LTS-1D4ED8?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS">
  <img src="https://img.shields.io/badge/TypeScript-strict-1D4ED8?style=flat-square&logo=typescript&logoColor=white" alt="TypeScript, strict mode">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#configuration">Configuration</a> ·
  <a href="#production-deployment">Production</a> ·
  <a href="#development">Development</a> ·
  <a href="#documentation">Docs</a>
</p>

<p align="center">
  <img src="docs/assets/screens.png" alt="Three Jangka screens: an interview for a delivery slot PRD with 9 of 12 sections ready to draft, a finished PRD with a user flow diagram on a phone, and the same PRD in dark mode" width="100%">
</p>

<p align="center">
  <sub>The interview, and a finished PRD on a phone in light and dark mode. Example data, taken from <code>main</code>; 1.0.0-rc.1 still has the previous layout.</sub>
</p>

<br>

## Why Jangka

Generic AI chat turns one prompt into a long, polished document full of invented assumptions.
Jangka asks first. The assistant **interviews** you, shows which template sections still need
information, and drafts each section into a **standardized template**. Sections it has no
information for stay empty.

It installs like Metabase: one Docker image plus Postgres. One instance serves one organization.
You bring your own LLM key, so your requirements stay on your server and go only to the LLM
provider you choose.

<br>

## Features

### Writing

- **Interview first.** A list next to the chat shows which sections are ready to draft and what the others still need.
- **Drafted section by section.** Text streams in live, and you can stop it at any time.
- **You approve every rewrite.** Ask for a change to a section and review the diff before accepting it.
- **Standard templates.** BRD, PRD and TSD are built in, and you can add your own.
- **Diagrams in the document.** Mermaid diagrams are edited as code and rendered in place.

### Working together

- **Traceability.** Requirements link from BRD to PRD to TSD, and a change upstream flags what it affects.
- **Reviews.** Assign reviewers, comment on sections, and approve or request changes.
- **Permissions by collection.** Groups get No access, View or Edit.
- **History.** Every section keeps its versions, and an audit log records who changed what.
- **Search.** Full-text search covers titles and document content.

### Running it

- **Your choice of AI.** Anthropic, Gemini or any OpenAI-compatible provider. Admins pick the model for the whole team.
- **Export.** DOCX and PDF.
- **Sign-in.** Email and password, or SSO with Google or any OIDC provider.
- **Encrypted secrets.** Provider keys and OIDC secrets are encrypted at rest with AES-256-GCM.
- **Nothing extra to run.** Postgres is the only dependency, and there is no telemetry.

<br>

## Quick start

Requires Docker with Compose v2. No checkout needed, only the compose file:

```bash
mkdir jangka && cd jangka
curl -fsSLO https://raw.githubusercontent.com/iqbalr3000/jangka/v1.0.0-rc.1/docker/docker-compose.yml
export MASTER_KEY="$(openssl rand -base64 32)"   # store it safely, see "Backups"
export PUBLIC_URL=http://localhost:3000           # the URL people open
export JANGKA_VERSION=1.0.0-rc.1                  # required: there is no `latest` until 1.0.0
docker compose up -d
```

The current release is **1.0.0-rc.1**, a release candidate: try it, but don't run production on it yet.
See the [release notes](docs/releases/v1.0.0-rc.1.md). Release candidates aren't tagged `latest`, so
`JANGKA_VERSION` must be set.

Images are published for `linux/amd64` and `linux/arm64` on Docker Hub (`iqbalr3000/jangka`) and
GHCR (`ghcr.io/iqbalr3000/jangka`). To use GHCR, change `image:` in the compose file.

Open `PUBLIC_URL`. The setup wizard asks for a one-time setup token, which is printed in the
app's log:

```bash
docker logs jangka 2>&1 | grep "SETUP TOKEN"
```

The wizard creates the organization and the first admin, and optionally an LLM provider.
LLM providers and SSO can be added later under **Admin**.

The bundled compose file runs Postgres 18 next to the app with a named volume (`pgdata`). To use
an existing Postgres instead, drop the `postgres` service and point `DATABASE_URL` at it.

<br>

## Configuration

| Variable               | Required | Default | Notes                                                                                                          |
| ---------------------- | -------- | ------- | -------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`         | yes      |         | `postgres://user:pass@host:5432/db`                                                                            |
| `MASTER_KEY`           | yes      |         | 32 bytes, base64 (`openssl rand -base64 32`). Encrypts provider API keys and OIDC client secrets.              |
| `PUBLIC_URL`           | yes      |         | External URL, e.g. `https://docs.example.com`. Used for cookies, the CSRF origin check and OIDC redirect URIs. |
| `PORT`                 | no       | `3000`  |                                                                                                                |
| `APP_ROLE`             | no       | `all`   | `api` (HTTP only), `worker` (export and diagram jobs only) or `all` (both in one process).                     |
| `LOG_LEVEL`            | no       | `info`  | `fatal` … `trace`. Logs are JSON on stdout.                                                                    |
| `SESSION_TTL_DAYS`     | no       | `30`    | Rolling session lifetime.                                                                                      |
| `FORCE_PASSWORD_LOGIN` | no       | `false` | Re-enables password login when SSO is misconfigured and everyone is locked out. Unset it afterwards.           |
| `ENABLE_FAKE_LLM`      | no       | `false` | Offers a deterministic fake provider. For development and tests only.                                          |
| `TRUST_PROXY`          | no       | `false` | Set when exactly one reverse proxy sits in front: client IPs (rate limits, audit) come from `X-Forwarded-For`. |

The app refuses to start when a variable is missing or invalid, and the error names the
variable. Values are never echoed.

<br>

## Production deployment

### TLS and reverse proxy

Put the app behind a proxy that terminates TLS, and set `PUBLIC_URL` to the `https://` address.
Assistant replies stream over Server-Sent Events, so disable response buffering for `/api/`.
With nginx:

```nginx
location / {
  proxy_pass http://127.0.0.1:3000;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  proxy_buffering off;          # SSE: send tokens as they arrive
  proxy_read_timeout 300s;      # long drafting runs
}
```

### Separate worker

Exports and diagram renders run headless Chromium. The default `APP_ROLE=all` runs them in the
same container. To keep heavy jobs away from request handling, run the same image twice:

- `APP_ROLE=api`, which publishes the port
- `APP_ROLE=worker`, with no port

Both use the same `DATABASE_URL` and `MASTER_KEY`. Jobs go through Postgres (pg-boss), so nothing
else is needed.

<br>

## Backups

Back up two things:

1. **The database**, for example nightly:

   ```bash
   docker compose exec -T postgres \
     pg_dump -U jangka -Fc jangka > jangka-$(date +%F).dump
   ```

   Restore with `pg_restore --clean --if-exists -d jangka`.

2. **`MASTER_KEY`**, kept separately from the dump, for example in a password manager. Without it,
   stored LLM API keys and OIDC client secrets can't be decrypted. Documents remain readable, but
   every provider and SSO secret has to be re-entered.

Export files expire after 24 hours and don't need a backup.

<br>

## Upgrading

Set `JANGKA_VERSION` to the new release (see the release notes for upgrade steps), then:

```bash
docker compose pull
docker compose up -d
```

Database migrations run automatically when the app starts. Take a database backup first, because
migrations are forward-only. If a migration fails, the app logs `migrations failed` and exits
without serving traffic.

<br>

## Development

Requires Node 24 and pnpm (`corepack enable`).

```bash
pnpm install
cp .env.example .env          # set MASTER_KEY
pnpm db:dev:up                # dev Postgres on :5432
pnpm dev                      # api + web + worker in watch mode; web on http://localhost:5173
```

Checks:

```bash
pnpm typecheck && pnpm lint
pnpm test:db:up && pnpm test  # integration tests against a throwaway Postgres on :54329
pnpm test:e2e                 # Playwright, against the built app
pnpm test:perf                # NFR-007 timings with 5,000 documents (not part of CI)
```

Build and run the Docker image from source:

```bash
docker build -f docker/Dockerfile -t iqbalr3000/jangka:dev .
JANGKA_VERSION=dev docker compose -f docker/docker-compose.yml up -d
```

### Project layout

```
apps/web              Vite + React SPA
apps/api              Hono REST + SSE; serves the built web app in production
apps/worker           pg-boss consumers: export, diagram render
packages/db           Drizzle schema and migrations
packages/shared       Zod schemas, DTOs, error codes, crypto
packages/templates    BRD / PRD / TSD template definitions
packages/llm          provider adapters and generation pipelines
packages/permissions  pure permission resolver
packages/export       TipTap JSON → HTML / DOCX
```

Conventions and hard rules for contributors are in [`CLAUDE.md`](CLAUDE.md).

<br>

## Documentation

| Document                               | What's in it                                |
| -------------------------------------- | ------------------------------------------- |
| [`docs/PRD.md`](docs/PRD.md)           | Product requirements: what and why          |
| [`docs/DESIGN.md`](docs/DESIGN.md)     | UX / UI, design tokens, brand               |
| [`docs/SPEC.md`](docs/SPEC.md)         | Technical spec and feature list             |
| [`docs/plans/`](docs/plans/)           | Roadmap and per-feature specs               |
| [`docs/adr/`](docs/adr/)               | Architecture decision records               |
| [`docs/releases/`](docs/releases/)     | Release notes per version                   |
| [`docs/assets/`](docs/assets/)         | Banner, screenshots, logo and app icons     |

<br>

## License

[MIT](LICENSE) © 2026 iqbalr3000
