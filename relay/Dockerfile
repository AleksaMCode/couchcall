# Build a single static binary, then copy it into an image that contains
# nothing else except CA certificates (needed to reach Telegram over HTTPS).
#
# Build it from the root of the repository, which also holds the shared
# module: docker build -f relay/Dockerfile .

FROM golang:1.27-alpine AS build
WORKDIR /src/relay
COPY shared/ /src/shared/
COPY relay/go.mod relay/go.sum ./
RUN go mod download
COPY relay/ ./
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /relay .

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /relay /relay
ENTRYPOINT ["/relay"]
