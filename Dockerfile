# =============================================================================
# RClone Manager Server — Multi-stage Docker Build
# =============================================================================
#
# Usage:
#   docker build -t rclone-manager .
#   docker run -d -p 8080:8080 -v rclone-data:/data -v rclone-config:/config rclone-manager
#
# Environment variables:
#   PUID / PGID           — Set container user/group ID (default: 1000)
#   PGIDS                 — Supplementary group IDs, comma-separated (e.g. 1000,3000)
#   RCLONE_MANAGER_HOST   — Bind address (default in this image: 0.0.0.0)
#   RCLONE_MANAGER_PORT   — Listen port (default: 8080)
#   RCLONE_MANAGER_USER   — Basic auth username
#   RCLONE_MANAGER_PASS   — Basic auth password
#   RCLONE_MANAGER_USER_FILE / RCLONE_MANAGER_PASS_FILE — Read them from a file (Docker secret) instead
#   RCLONE_MANAGER_ALLOWED_HOSTS — Domain names that may open a server without a password under its port, comma-separated
#   RCLONE_MANAGER_SECRET — Optional master password for rcman encrypted credentials. Without it (and without an OS keyring)
#                           secrets are kept in memory only and are lost on restart.
#   RCLONE_MANAGER_SECRET_PATH — If file exists and SECRET is unset, treat as password file (Docker secret). Otherwise, custom path for encrypted credential store.
#   RCLONE_MANAGER_SECRET_FILE — Explicit password file path for rcman encrypted credentials
#   RCLONE_MANAGER_TLS_CERT / RCLONE_MANAGER_TLS_KEY — TLS certificate paths
#   HOME                  — Folder the file browser opens as Home (default: /home/rclone-manager). Point it at a
#                           folder inside a mounted volume instead of mounting a share at /home/rclone-manager,
#                           which the entrypoint re-owns to PUID/PGID.
#   XDG_CACHE_HOME        — Rclone's cache (default in this image: /data/cache), so it stays out of HOME
#
# Volumes:
#   /data                 — Persistent storage (app data, and the rclone you update from the app)
#   /config               — Rclone configuration directory
# =============================================================================

# -----------------------------------------------------------------------------
# Stage 1: Frontend (Angular)
# -----------------------------------------------------------------------------
FROM node:lts-bookworm-slim AS frontend

WORKDIR /app

# Install npm dependencies first to leverage Docker layer caching
COPY package*.json ./
RUN npm ci

# Only what `ng build` reads, so a Rust change does not rebuild the frontend
COPY angular.json tsconfig*.json ./
COPY src ./src
COPY resources/i18n ./resources/i18n
RUN npm run build

# -----------------------------------------------------------------------------
# Stage 2: Server (Rust). The frontend is embedded in the executable.
# -----------------------------------------------------------------------------
FROM rust:bookworm AS server

RUN apt-get update && apt-get install -y --no-install-recommends \
        libclang-dev \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY backend ./backend
COPY resources/i18n ./resources/i18n
COPY resources/updater.pub ./resources/updater.pub
COPY --from=frontend /app/dist/rclone-manager/browser ./dist/rclone-manager/browser

RUN CARGO_PROFILE_RELEASE_STRIP=true cargo build \
    --manifest-path backend/Cargo.toml --release -p rclone-manager-server

# -----------------------------------------------------------------------------
# Stage 3: The latest rclone, from its official release, checked against the release's SHA256SUMS
# -----------------------------------------------------------------------------
FROM debian:bookworm-slim AS rclone

ARG TARGETARCH

RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        unzip \
    && rm -rf /var/lib/apt/lists/*

# A new rclone release changes this file, which rebuilds everything below it instead of
# reusing the cached layers of an older release.
ADD https://downloads.rclone.org/version.txt /tmp/version.txt

RUN set -eu; \
    release="$(cut -d' ' -f2 /tmp/version.txt)"; \
    zip="rclone-${release}-linux-${TARGETARCH}.zip"; \
    cd /tmp; \
    curl -fsSO "https://downloads.rclone.org/${release}/${zip}"; \
    curl -fsS "https://downloads.rclone.org/${release}/SHA256SUMS" | grep " ${zip}\$" | sha256sum -c -; \
    unzip -q "${zip}"; \
    install -m 755 "rclone-${release}-linux-${TARGETARCH}/rclone" /usr/local/bin/rclone

# -----------------------------------------------------------------------------
# Stage 4: Runtime
# -----------------------------------------------------------------------------
FROM debian:bookworm-slim

LABEL maintainer="Zarestia-Dev" \
      org.opencontainers.image.title="RClone Manager" \
      org.opencontainers.image.description="Web-based rclone management interface (server)" \
      org.opencontainers.image.source="https://github.com/Zarestia-Dev/rclone-manager"

# Install runtime dependencies
# Note: 'setpriv' (util-linux) is used for privilege dropping in the entrypoint
RUN apt-get update && apt-get install -y --no-install-recommends \
        ca-certificates \
        curl \
        fuse3 \
        util-linux \
    && rm -rf /var/lib/apt/lists/* \
    && (sed -i 's/#\s*user_allow_other/user_allow_other/' /etc/fuse.conf 2>/dev/null || true)

# Create the internal app user
# The default UID/GID is 1000, but is dynamically overridden by PUID/PGID in entrypoint.sh
RUN groupadd -g 1000 rclone-manager \
    && useradd -m -u 1000 -g rclone-manager -s /bin/bash rclone-manager

# Create required directories and set baseline ownership
RUN mkdir -p \
        /app/certs \
        /config \
        /data \
        /home/rclone-manager/.local/share/com.rclone.manager.headless \
        /home/rclone-manager/.config/rclone \
    && chown -R rclone-manager:rclone-manager \
        /app \
        /config \
        /data \
        /home/rclone-manager

WORKDIR /app

# Copy the built backend binary
COPY --from=server /app/backend/target/release/rclone-manager-server /usr/local/bin/rclone-manager-server
COPY --from=rclone /usr/local/bin/rclone /usr/local/bin/rclone

# UI, translations, and templates are embedded in the executable.

# Copy and setup the runtime entrypoint script
# Moving this to the end ensures that changes to entrypoint.sh don't invalidate
# the heavy compilation layers above.
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# Port 53682 (OAuth callback) is deliberately not exposed: rclone binds it to the
# container's loopback, so publishing it has no effect. Use host networking.
EXPOSE 8080

# Healthcheck ensures the container marks itself unhealthy if the API stops responding
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD if [ -n "$RCLONE_MANAGER_TLS_CERT" ]; then \
          curl -sfk https://localhost:${RCLONE_MANAGER_PORT:-8080}/health || exit 1; \
        else \
          curl -sf http://localhost:${RCLONE_MANAGER_PORT:-8080}/health || exit 1; \
        fi

# Define mount points for persistent storage
# /data: Application local data and runtime-downloaded rclone binary
# /config: User's rclone.conf configuration file
VOLUME ["/data", "/config"]

# Environment variables for application storage and rclone
ENV HOME=/home/rclone-manager \
    XDG_DATA_HOME=/home/rclone-manager/.local/share \
    XDG_CONFIG_HOME=/home/rclone-manager/.config \
    RCLONE_CONFIG=/config/rclone.conf \
    RCLONE_MANAGER_INSTALLATION_TYPE=docker \
    RCLONE_MANAGER_HOST=0.0.0.0 \
    RCLONE_MANAGER_DATA_DIR=/data \
    RCLONE_MANAGER_LOG_DIR=/data/logs \
    RCLONE_MANAGER_CACHE_DIR=/data/cache \
    XDG_CACHE_HOME=/data/cache

ENTRYPOINT ["/usr/local/bin/entrypoint.sh"]
CMD []
