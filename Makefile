# ECHO: one command per job. Ports: web 8481, API 8480, Postgres 55480, mail sink 8482, static test server 8489.
.PHONY: dev seed evaluate test e2e load-test reset build typecheck openapi record

dev:        ## full stack in Docker (first start builds the fingerprint index: about 7 minutes)
	docker compose up --build -d --wait
	@echo "web http://localhost:8481  api http://localhost:8480/openapi.json"

seed:       ## regenerate fixtures (embeddings, communities, fingerprint index, batch scan), then load Postgres
	node data/simulators/generate.ts
	node apps/api/src/migrate.ts && node apps/api/src/seed.ts --reset

evaluate:   ## fingerprint evaluation against the hidden truth (dev/test split) -> data/fixtures/evaluation.json
	node data/simulators/evaluate.ts

test:       ## unit (coverage >= 85% of domain logic) + API contract tests in Docker against a throwaway Postgres
	docker compose --profile test run --rm --build test

e2e:        ## Playwright against the static export (needs Google Chrome)
	npm run build -w @echo/web
	npx playwright test

load-test:  ## HTTP concurrency against a running API (start it with RATE_LIMIT=1000000)
	node tests/performance/load.ts http://127.0.0.1:8480 32 10

reset:
	docker compose down -v
	docker compose up --build -d --wait

build:      ## static export for GitHub Pages
	NEXT_PUBLIC_BASE_PATH=/projects/echo-music-graph/demo npm run build -w @echo/web

typecheck:
	npx tsc -p . && (cd apps/web && npx tsc --noEmit -p .)

openapi:
	node -e "import('./apps/api/src/server.ts').then(async (m) => { const app = await m.build({ logger: false }); await app.ready(); require('fs').writeFileSync('docs/openapi.json', JSON.stringify(app.swagger(), null, 1)); await app.close(); process.exit(0); })"

record:     ## captioned demo recording -> docs/video/demo.mp4
	node scripts/record-demo.ts
