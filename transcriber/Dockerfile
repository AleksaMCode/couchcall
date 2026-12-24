# Build a single static binary, then copy it into a small image that has
# ffmpeg, which cuts the sound out of the videos.

FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /transcriber .

FROM alpine:3.23
# CA certificates are needed to reach OpenRouter over HTTPS. The upgrade is
# for the packages whose fixes are newer than the base image. Drop it once
# an Alpine image has them.
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client libcrypto3 libssl3 \
    && apk add --no-cache ca-certificates ffmpeg
COPY --from=build /transcriber /transcriber
# Not root. Compose runs the service as the user that owns the media files
# instead (PUID and PGID), so the subtitle files it saves belong to them.
USER 65532:65532
ENTRYPOINT ["/transcriber"]
