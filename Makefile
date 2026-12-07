# ink — common tasks. `make help` lists them.
VERSION ?= $(shell git describe --tags --always 2>/dev/null || echo dev)
LDFLAGS := -s -w -X main.version=$(VERSION)

# The Postgres tests run in throwaway schemas of the database that `make db` starts.
INK_TEST_DATABASE_URL ?= postgres://ink:ink@localhost:5433/ink?sslmode=disable
export INK_TEST_DATABASE_URL

WEB_SOURCES := $(shell find web/src web/public -type f 2>/dev/null) web/index.html web/vite.config.ts web/tsconfig.json web/package-lock.json
GO_DIRS := cmd internal web/embed.go

.PHONY: help web web-dev build run db test fmt vet webcheck check vuln docker up down logs clean

help: ## Show this help
	@grep -E '^[a-z-]+:.*## ' $(MAKEFILE_LIST) | awk -F':.*## ' '{printf "  make %-9s %s\n", $$1, $$2}'

web/node_modules/.package-lock.json: web/package-lock.json
	cd web && npm ci

web/dist/index.html: web/node_modules/.package-lock.json $(WEB_SOURCES)
	cd web && npm run build

web: web/dist/index.html ## Build the web app (React + TypeScript) into web/dist

web-dev: web/node_modules/.package-lock.json ## Web app with hot reload on :5173, using the ink running on :8080
	cd web && npm run dev

build: web ## Build bin/ink (the web app is embedded in it)
	go build -trimpath -ldflags "$(LDFLAGS)" -o bin/ink ./cmd/ink

run: build db ## Build and start Ink on http://127.0.0.1:8080
	./bin/ink serve

db: ## Start only Postgres (localhost:5433), for development and tests
	docker compose up -d --wait db

test: db ## Run the Go tests, including the Postgres ones
	go test ./...

fmt: ## Format the Go code
	gofmt -w $(GO_DIRS)

vet: ## Static checks
	go vet ./...

webcheck: web/node_modules/.package-lock.json ## Type-check, test and build the web app
	cd web && npm run typecheck && npm test && npm run build

check: vet test webcheck ## Every offline check CI runs: run it before finishing
	@test -z "$$(gofmt -l $(GO_DIRS))" || { echo "gofmt needed:"; gofmt -l $(GO_DIRS); exit 1; }

# Online, unlike check: both look the vulnerabilities up in their databases
vuln: web/node_modules/.package-lock.json ## Known vulnerabilities the server can reach, or high ones in the web app
	go run golang.org/x/vuln/cmd/govulncheck@v1.10.0 ./...
	cd web && npm audit --omit=dev --audit-level=high

docker: ## Build the Docker image as ink:local
	docker build -t ink:local --build-arg VERSION=$(VERSION) .

# The whole stack in Docker from this checkout: the image built here and the bundled Postgres, whatever .env says
up: docker ## Build the image and start Ink with its own Postgres (http://localhost:8080)
	INK_IMAGE=ink:local docker compose --profile db up -d

down: ## Stop the containers; notes stay in the db-data volume
	docker compose --profile db down

logs: ## Follow the containers' logs
	docker compose --profile db logs -f

clean: ## Remove build output
	rm -rf bin
	find web/dist -mindepth 1 ! -name .gitkeep -delete
