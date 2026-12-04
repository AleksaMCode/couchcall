# Shortcuts for working on Couchcall.

RELAY_DIR := relay
RELAY_BIN := bin/relay

.PHONY: build run test test-relay test-workflow coverage coverage-relay coverage-workflow
.PHONY: fmt lint audit workflow up down destroy

# --- Everything -------------------------------------------------------------

# Run all tests: the relay's and the workflow's.
test: test-relay test-workflow

# Run all tests and report how much of the code they cover.
coverage: coverage-relay coverage-workflow

# --- Relay (Go) -------------------------------------------------------------

# Build the relay binary into relay/bin/.
build:
	cd $(RELAY_DIR) && go build -trimpath -o $(RELAY_BIN) .

# Run the relay locally with the settings from .env. N8N_WEBHOOK_URL is not in
# .env because Compose fixes it for the container, so a local run defaults to
# n8n on localhost at N8N_PORT. Stop the relay container first (`docker compose stop
# relay`): Telegram allows only one receiver per bot token.
run:
	@test -f .env || { echo "No .env file. Copy .env.example to .env and fill it in."; exit 1; }
	set -a && . ./.env && set +a && \
		export N8N_WEBHOOK_URL="$${N8N_WEBHOOK_URL:-http://localhost:$${N8N_PORT:-5678}/webhook/couchcall}" && \
		cd $(RELAY_DIR) && go run .

# Run the relay's tests.
test-relay:
	cd $(RELAY_DIR) && go test ./...

# Run the relay's tests and report how much of its code they cover: one line
# per package, then the total. The details are written to relay/coverage.txt;
# `go tool cover -html=coverage.txt` in relay/ shows them line by line.
coverage-relay:
	cd $(RELAY_DIR) && go test -covermode=atomic -coverprofile=coverage.txt ./...
	cd $(RELAY_DIR) && go tool cover -func=coverage.txt | tail -n 1

# Format the relay's code (gofumpt, goimports, golines).
fmt:
	cd $(RELAY_DIR) && golangci-lint fmt

# Lint the relay's code and report unformatted files.
lint:
	cd $(RELAY_DIR) && golangci-lint run ./...

# Check the relay for known vulnerabilities (govulncheck).
audit:
	cd $(RELAY_DIR) && go run golang.org/x/vuln/cmd/govulncheck@latest ./...

# --- Workflow (n8n) ---------------------------------------------------------

# Copy the code files in n8n/code/ into the workflow files in n8n/workflows/.
# Run this after editing a code file. Needs Node.js; see n8n/README.md.
workflow:
	node n8n/sync.js

# Check that the workflow files match the code files, then run the tests of
# the workflow's code.
test-workflow:
	node n8n/sync.js --check
	cd n8n && node --test "test/*.test.js"

# Run the tests of the workflow's code and report how much of each code file
# they cover, with the lines that no test reaches.
coverage-workflow:
	cd n8n && node --test --experimental-test-coverage --test-coverage-include="code/**" "test/*.test.js"

# --- Stack (Docker Compose) -------------------------------------------------

# Build and start every service. Refuses to start when the media drive is not
# mounted, so nothing is ever downloaded onto the system disk by mistake.
# DATA_ROOT is resolved once, the way Compose does it (a value exported in the
# shell wins over .env), and that one value is both checked and passed on.
up:
	@test -f .env || { echo "No .env file. Copy .env.example to .env and fill it in."; exit 1; }
	@data_root="$${DATA_ROOT:-$$(. ./.env && printf '%s' "$$DATA_ROOT")}" && \
		{ mountpoint -q "$$data_root" || { echo "Drive not mounted at DATA_ROOT ($$data_root): stack not started."; exit 1; }; } && \
		DATA_ROOT="$$data_root" docker compose up -d --build

# Stop and remove the containers. Settings and data are kept.
down:
	docker compose down

# Stop everything and DELETE the named volumes and the relay image: every
# app's settings, the n8n workflows and credentials, and the Valkey data.
# Files on the media drive are not touched.
destroy:
	@printf "This deletes all app settings, n8n workflows and credentials. Type 'yes' to continue: " && \
		read answer && [ "$$answer" = "yes" ] || { echo "Cancelled."; exit 1; }
	docker compose down --volumes --remove-orphans --rmi local
