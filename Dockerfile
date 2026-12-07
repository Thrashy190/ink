# syntax=docker/dockerfile:1

# The web app and the binary are built on the machine running the build, whatever the target: the web app is the same
# everywhere and Go cross-compiles, so an arm64 image costs no emulated compiling. Only the last stage is the target's.

# ---- Build the web app (React + TypeScript) ----
# Debian rather than Alpine: TypeScript 7, Vite and Tailwind ship native binaries built against glibc.
FROM --platform=$BUILDPLATFORM node:26-bookworm-slim AS web
WORKDIR /web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

# ---- Build the ink binary (the web app is embedded in it) ----
FROM --platform=$BUILDPLATFORM golang:1.27-bookworm AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY cmd ./cmd
COPY internal ./internal
COPY web/embed.go ./web/
COPY --from=web /web/dist ./web/dist
ARG VERSION=dev
ARG TARGETOS TARGETARCH
RUN CGO_ENABLED=0 GOOS=${TARGETOS:-linux} GOARCH=${TARGETARCH:-amd64} \
    go build -trimpath -ldflags "-s -w -X main.version=${VERSION}" -o /out/ink ./cmd/ink \
    && mkdir -p /out/data

# ---- Runtime: one static binary, no shell ----
FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/ink /ink
# Attachments: a volume mounted here starts out owned by the user Ink runs as
COPY --from=build --chown=nonroot:nonroot /out/data /data
ENV INK_ADDR=":8080" INK_DATA_DIR="/data"
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=5 CMD ["/ink", "healthcheck"]
ENTRYPOINT ["/ink"]
CMD ["serve"]
