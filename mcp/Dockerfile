# Build a single static binary, then copy it into an image that contains
# nothing else. The server only talks to n8n inside Docker, over plain HTTP,
# so the CA certificates of the base image are not used.
#
# Build it from the root of the repository, which also holds the shared
# module: docker build -f mcp/Dockerfile .

FROM golang:1.27-alpine AS build
WORKDIR /src/mcp
COPY shared/ /src/shared/
COPY mcp/go.mod mcp/go.sum ./
RUN go mod download
COPY mcp/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /mcp .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /mcp /mcp
EXPOSE 8090
ENTRYPOINT ["/mcp"]
