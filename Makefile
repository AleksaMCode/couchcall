# Shortcuts for working on Couchcall.

RELAY_DIR := relay
RELAY_BIN := bin/relay
SHARED_DIR := shared
MCP_DIR := mcp
TRANSCRIBER_DIR := transcriber

# The formatter for the workflow's JavaScript. It is fetched by npx when first
# used, so nothing is installed into the repository. The version is fixed so
# that everyone, and the pipeline, formats the same way.
PRETTIER := npx --yes prettier@3.10.2

.PHONY: build run test test-relay test-mcp test-shared test-transcriber test-workflow
.PHONY: coverage coverage-relay coverage-mcp coverage-shared coverage-transcriber coverage-workflow
.PHONY: fmt fmt-relay fmt-mcp fmt-shared fmt-transcriber fmt-workflow fmt-check-workflow
.PHONY: lint lint-relay lint-mcp lint-shared lint-transcriber
.PHONY: audit workflow up down destroy destroy-all

# --- Everything -------------------------------------------------------------

# Run all tests: the relay's, the MCP server's, the shared module's, the
# transcriber's and the workflow's.
test: test-relay test-mcp test-shared test-transcriber test-workflow

# Run all tests and report how much of the code they cover.
coverage: coverage-relay coverage-mcp coverage-shared coverage-transcriber coverage-workflow

# Format all code: the relay's, the MCP server's, the shared module's, the
# transcriber's and the workflow's.
fmt: fmt-relay fmt-mcp fmt-shared fmt-transcriber fmt-workflow

# Lint the code. The Go modules have a linter; the workflow's
# JavaScript has a formatter, and `make fmt-check-workflow` reports what is
# not formatted.
lint: lint-relay lint-mcp lint-shared lint-transcriber

# --- Relay (Go) -------------------------------------------------------------

# Build the relay binary into relay/bin/.
build:
	cd $(RELAY_DIR) && go build -trimpath -o $(RELAY_BIN) .

# Run the relay locally with the settings from .env. N8N_WEBHOOK_URL and
# N8N_COMMANDS_WEBHOOK_URL are not in .env because Compose fixes them for the
# container, so a local run defaults to n8n on localhost at N8N_PORT. Stop the relay container first (`docker compose stop
# relay`): Telegram allows only one receiver per bot token.
run:
	@test -f .env || { echo "No .env file. Copy .env.example to .env and fill it in."; exit 1; }
	set -a && . ./.env && set +a && \
		export N8N_WEBHOOK_URL="$${N8N_WEBHOOK_URL:-http://localhost:$${N8N_PORT:-5678}/webhook/couchcall}" && \
		export N8N_COMMANDS_WEBHOOK_URL="$${N8N_COMMANDS_WEBHOOK_URL:-http://localhost:$${N8N_PORT:-5678}/webhook/couchcall-commands}" && \
		export N8N_SUBTITLES_WEBHOOK_URL="$${N8N_SUBTITLES_WEBHOOK_URL:-http://localhost:$${N8N_PORT:-5678}/webhook/couchcall-subtitle-commands}" && \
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
fmt-relay:
	cd $(RELAY_DIR) && golangci-lint fmt

# Lint the relay's code and report unformatted files.
lint-relay:
	cd $(RELAY_DIR) && golangci-lint run ./...

# Check the Go modules for known vulnerabilities (govulncheck).
audit:
	cd $(RELAY_DIR) && go run golang.org/x/vuln/cmd/govulncheck@latest ./...
	cd $(MCP_DIR) && go run golang.org/x/vuln/cmd/govulncheck@latest ./...
	cd $(SHARED_DIR) && go run golang.org/x/vuln/cmd/govulncheck@latest ./...
	cd $(TRANSCRIBER_DIR) && go run golang.org/x/vuln/cmd/govulncheck@latest ./...

# --- MCP server (Go) --------------------------------------------------------

# Run the MCP server's tests.
test-mcp:
	cd $(MCP_DIR) && go test ./...

# Run the MCP server's tests and report how much of its code they cover, as
# `coverage-relay` does. The details are written to mcp/coverage.txt.
coverage-mcp:
	cd $(MCP_DIR) && go test -covermode=atomic -coverprofile=coverage.txt ./...
	cd $(MCP_DIR) && go tool cover -func=coverage.txt | tail -n 1

# Format the MCP server's code (gofumpt, goimports, golines).
fmt-mcp:
	cd $(MCP_DIR) && golangci-lint fmt

# Lint the MCP server's code and report unformatted files.
lint-mcp:
	cd $(MCP_DIR) && golangci-lint run ./...

# --- Shared (Go) ------------------------------------------------------------

# The module that the relay and the MCP server both use: the client of the
# n8n webhooks, and the commands.

# Run the shared module's tests.
test-shared:
	cd $(SHARED_DIR) && go test ./...

# Run the shared module's tests and report how much of its code they cover, as
# `coverage-relay` does. The details are written to shared/coverage.txt.
coverage-shared:
	cd $(SHARED_DIR) && go test -covermode=atomic -coverprofile=coverage.txt ./...
	cd $(SHARED_DIR) && go tool cover -func=coverage.txt | tail -n 1

# Format the shared module's code (gofumpt, goimports, golines).
fmt-shared:
	cd $(SHARED_DIR) && golangci-lint fmt

# Lint the shared module's code and report unformatted files.
lint-shared:
	cd $(SHARED_DIR) && golangci-lint run ./...

# --- Transcriber (Go) -------------------------------------------------------

# Run the transcriber's tests.
test-transcriber:
	cd $(TRANSCRIBER_DIR) && go test ./...

# Run the transcriber's tests and report how much of its code they cover, as
# `coverage-relay` does. The details are written to transcriber/coverage.txt.
coverage-transcriber:
	cd $(TRANSCRIBER_DIR) && go test -covermode=atomic -coverprofile=coverage.txt ./...
	cd $(TRANSCRIBER_DIR) && go tool cover -func=coverage.txt | tail -n 1

# Format the transcriber's code (gofumpt, goimports, golines).
fmt-transcriber:
	cd $(TRANSCRIBER_DIR) && golangci-lint fmt

# Lint the transcriber's code and report unformatted files.
lint-transcriber:
	cd $(TRANSCRIBER_DIR) && golangci-lint run ./...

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

# Format the workflow's JavaScript: the code files, the tests and sync.js
# (Prettier, set up in n8n/.prettierrc.json). Then copy the code files into
# the workflow files, because formatting may have changed them.
fmt-workflow:
	cd n8n && $(PRETTIER) --write .
	node n8n/sync.js

# Report files of the workflow's JavaScript that are not formatted, without
# changing them.
fmt-check-workflow:
	cd n8n && $(PRETTIER) --check .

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

# The same as destroy, and also DELETE every image the stack uses, including
# the pulled ones (n8n, Radarr, Sonarr and so on). The next start downloads
# them again.
destroy-all:
	@printf "This deletes all app settings, n8n workflows and credentials, and every image of the stack. Type 'yes' to continue: " && 		read answer && [ "$$answer" = "yes" ] || { echo "Cancelled."; exit 1; }
	docker compose down --volumes --remove-orphans --rmi all
