# Build the fork directly. Both upstream base manifests support linux/amd64 and linux/arm64.
FROM photoprism/develop:261209-stonking@sha256:a2dc1f7f675fbdc82bca7b15fb69ce9f1487574e71cfbc18a4dc549a940b10d9 AS build
WORKDIR /src
ENV GOTOOLCHAIN=auto
COPY go.mod go.sum ./
RUN go mod download
COPY package*.json ./
COPY frontend/package.json ./frontend/
RUN npm ci --include=dev --ignore-scripts --no-audit --no-fund
COPY cmd ./cmd
COPY internal ./internal
COPY pkg ./pkg
# Keep native FaceNet optional. ONNX, remote vision, FFmpeg and ExifTool remain available.
ARG BRANDPRISM_INFERENCE=lean
RUN set -eu; \
    case "$BRANDPRISM_INFERENCE" in \
      lean) tags=sqlite_fts5,no_tensorflow ;; \
      full) tags=sqlite_fts5; mkdir -p /opt/brandprism/lib; cp -a /usr/lib/libtensorflow*.so* /opt/brandprism/lib/ ;; \
      *) echo "BRANDPRISM_INFERENCE must be lean or full" >&2; exit 1 ;; \
    esac; \
    go build -tags "$tags" -trimpath -buildvcs=false -ldflags="-s -w" -o /opt/brandprism/bin/photoprism ./cmd/photoprism; \
    if [ "$BRANDPRISM_INFERENCE" = lean ] && ldd /opt/brandprism/bin/photoprism | grep -q libtensorflow; then \
      echo "Unexpected TensorFlow dependency" >&2; exit 1; \
    fi
COPY frontend ./frontend
COPY assets ./assets
# Host checkouts can have a private umask. The runtime user must be able to read public assets.
RUN CUSTOM_NAME=BrandPrism npm run build --workspace frontend && \
    cp -r assets /opt/brandprism/ && chmod -R a+rX /opt/brandprism/assets

FROM photoprism/develop:stonking-slim@sha256:b8a374a8667f06d5f996fd85f0d8ff1eeda0029cd59ea2708e7be4b54a97742b
# Build tools and architecture emulators may create caches before a RUN starts.
# Docker copies image contents at /data into fresh named volumes.
ENV HOME=/tmp LD_LIBRARY_PATH=/opt/brandprism/lib:/usr/local/lib:/usr/lib
WORKDIR /opt/brandprism
COPY --from=build /opt/brandprism/ ./
COPY LICENSE NOTICE ./
COPY frontend/NOTICE ./frontend/NOTICE
COPY docker/brandprism/start.sh ./start.sh
# A private checkout may supply these files with mode 0600. Keep them root-owned.
RUN --mount=type=tmpfs,target=/tmp \
    sed -i 's/\r$//' start.sh && chmod 0555 start.sh && chmod 0444 LICENSE NOTICE frontend/NOTICE && \
    install -d -o 10001 -g 10001 -m 700 /data && \
    command -v ffmpeg && command -v exiftool && ./bin/photoprism --version
USER 10001:10001
RUN --mount=type=tmpfs,target=/tmp \
    test -r start.sh && test -x start.sh && test -r LICENSE && test -r NOTICE && test -r frontend/NOTICE && \
    test -r assets/static/build/assets.json && test -s assets/static/build/assets.json && \
    test "$(stat -c %u:%g:%a /data)" = 10001:10001:700 && entries="$(ls -A /data)" && test -z "$entries"
ENV HOME=/data
ENTRYPOINT ["/bin/sh", "/opt/brandprism/start.sh"]
