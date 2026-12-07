#!/bin/bash
set -e

# =============================================================================
# 1. User & Permission Setup
# =============================================================================
# Read requested UID/GID or default to 1000.
# PGIDS allows specifying supplementary group IDs (comma-separated, e.g. PGIDS=1000,3000,950).
PUID=${PUID:-1000}
PGID=${PGID:-1000}
SUP_GROUPS="${PGIDS:-$PGID}"

# Modify internal rclone-manager user to match the host UID/GID requested.
# Only performed when running as root inside the container.
if [ "$(id -u)" -eq 0 ]; then
    groupmod -o -g "$PGID" rclone-manager 2>/dev/null || true
    usermod -o -u "$PUID" rclone-manager 2>/dev/null || true

    # Hand the volumes to the requested user. Only a directory that does not belong to it yet is
    # walked, so a restart with the same PUID/PGID does not scan a large /data.
    for dir in /home/rclone-manager /data /config; do
        if [ "$(stat -c %u:%g "$dir" 2>/dev/null)" != "$PUID:$PGID" ]; then
            chown -R "$PUID:$PGID" "$dir" 2>/dev/null || true
        fi
    done

    # Enable user_allow_other in /etc/fuse.conf so non-root users (PUID/PGID) can mount with '--allow-other' (#303)
    if [ -f /etc/fuse.conf ]; then
        sed -i 's/#\s*user_allow_other/user_allow_other/' /etc/fuse.conf 2>/dev/null || true
        if ! grep -q "^user_allow_other" /etc/fuse.conf 2>/dev/null; then
            echo "user_allow_other" >> /etc/fuse.conf 2>/dev/null || true
        fi
    fi
fi

# =============================================================================
# 2. Legacy Migration & Backward Compatibility (#158)
# =============================================================================
# Detect if user is using old v0.2.0 volume mappings (/home/rclone-manager/...)
# while the new /config or /data roots are empty.

LEGACY_CONFIG_DIR="/home/rclone-manager/.config/rclone"
LEGACY_DATA_DIR="/home/rclone-manager/.local/share/com.rclone.manager.headless"

# Only migrate if the user hasn't provided a custom path already
if [ "$RCLONE_CONFIG" = "/config/rclone.conf" ]; then
    if [ -d "$LEGACY_CONFIG_DIR" ] && [ -n "$(ls -A $LEGACY_CONFIG_DIR 2>/dev/null)" ] && [ ! -f "/config/rclone.conf" ]; then
        echo "📂 Legacy rclone config detected. Redirecting RCLONE_CONFIG..."
        export RCLONE_CONFIG="${LEGACY_CONFIG_DIR}/rclone.conf"
    fi
fi

# Only migrate data dir if it's still pointing to the default /data
if [ "$RCLONE_MANAGER_DATA_DIR" = "/data" ]; then
    if [ -d "$LEGACY_DATA_DIR" ] && [ -n "$(ls -A $LEGACY_DATA_DIR 2>/dev/null)" ] && [ -z "$(ls -A /data 2>/dev/null)" ]; then
        echo "📂 Legacy app data detected. Redirecting RCLONE_MANAGER_DATA_DIR..."
        export RCLONE_MANAGER_DATA_DIR="$LEGACY_DATA_DIR"
        export RCLONE_MANAGER_CACHE_DIR="${LEGACY_DATA_DIR}/cache"
    fi
fi

# Rclone's cache (bisync listings, mount caches with files not uploaded yet) used to be in
# the home folder's .cache. The image now sets XDG_CACHE_HOME, so move it there once.
LEGACY_RCLONE_CACHE="/home/rclone-manager/.cache/rclone"
RCLONE_CACHE="${XDG_CACHE_HOME:-$HOME/.cache}/rclone"
if [ "$LEGACY_RCLONE_CACHE" != "$RCLONE_CACHE" ] && [ -d "$LEGACY_RCLONE_CACHE" ] && [ ! -e "$RCLONE_CACHE" ]; then
    echo "📂 Moving rclone's cache from $LEGACY_RCLONE_CACHE to $RCLONE_CACHE..."
    parent="$(dirname "$RCLONE_CACHE")"
    if [ ! -d "$parent" ]; then
        mkdir -p "$parent"
        if [ "$(id -u)" -eq 0 ]; then
            chown "$PUID:$PGID" "$parent"
        fi
    fi
    mv "$LEGACY_RCLONE_CACHE" "$RCLONE_CACHE" || echo "⚠️ Could not move rclone's cache; it stays in $LEGACY_RCLONE_CACHE."
elif [ "$LEGACY_RCLONE_CACHE" != "$RCLONE_CACHE" ] && [ -n "$(ls -A "$LEGACY_RCLONE_CACHE" 2>/dev/null)" ] && [ -e "$RCLONE_CACHE" ]; then
    echo "ℹ️ $RCLONE_CACHE already exists, so the old cache in $LEGACY_RCLONE_CACHE was not moved. Rclone doesn't use it any more; delete it once you've checked it holds nothing you need."
fi

# =============================================================================
# 3. Environment Cleanup
# =============================================================================
# The server reads RCLONE_MANAGER_* itself, so nothing is turned into command-line
# arguments: those are visible to every user through ps and /proc/<pid>/cmdline,
# the password included.

# A credential may come from a file (Docker secret), where `docker inspect` cannot show it.
for name in RCLONE_MANAGER_USER RCLONE_MANAGER_PASS; do
    file="${name}_FILE"
    if [ -z "${!name}" ] && [ -n "${!file}" ]; then
        export "$name=$(cat "${!file}")"
    fi
done

# Empty values (e.g. Compose `${UNSET_VAR}`) are dropped so they count as unset instead
# of being parsed as an empty host, port or path.
for name in RCLONE_MANAGER_HOST RCLONE_MANAGER_PORT RCLONE_MANAGER_USER \
            RCLONE_MANAGER_PASS RCLONE_MANAGER_TLS_CERT RCLONE_MANAGER_TLS_KEY; do
    if [ -z "${!name}" ]; then
        unset "$name"
    fi
done

# =============================================================================
# 4. Handover
# =============================================================================
# Execute using setpriv to securely drop privileges from root to the requested UID/GID
# while populating supplementary groups (PGIDS) for NFSv4 ACL compatibility.
# `exec` ensures the resulting process becomes PID 1 to gracefully receive
# termination signals issued by Docker stop commands.
if [ "$(id -u)" -eq 0 ]; then
    echo "Starting rclone-manager-server as UID $PUID, GID $PGID (Supplementary Groups: $SUP_GROUPS)..."
    exec setpriv \
        --reuid="$PUID" \
        --regid="$PGID" \
        --groups="$SUP_GROUPS" \
        --inh-caps=-all \
        /usr/local/bin/rclone-manager-server "$@"
else
    echo "Starting rclone-manager-server as unprivileged user (UID $(id -u))..."
    exec /usr/local/bin/rclone-manager-server "$@"
fi