#!/usr/bin/env bash
set -euo pipefail
release_root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
release_jar="${CAMPUS_JAR:-$release_root/backend/target/campus-parcel-0.4.0.jar}"
if [ ! -r "$release_jar" ]; then
    printf '找不到 JAR：%s\n' "$release_jar" >&2
    exit 1
fi
: "${MYSQL_URL:?需要 MYSQL_URL}"
: "${MYSQL_USER:?需要 MYSQL_USER}"
: "${MYSQL_PASSWORD:?需要 MYSQL_PASSWORD}"
if [ "${CACHE_BACKEND:-memory}" = redis ]; then
    : "${REDIS_URL:?Redis 模式需要 REDIS_URL}"
fi
if [ "${MINIO_ENABLED:-false}" = true ]; then
    : "${MINIO_ENDPOINT:?需要 MINIO_ENDPOINT}"
    : "${MINIO_ACCESS_KEY:?需要 MINIO_ACCESS_KEY}"
    : "${MINIO_SECRET_KEY:?需要 MINIO_SECRET_KEY}"
fi
export SERVER_ADDRESS="${SERVER_ADDRESS:-127.0.0.1}" PORT="${PORT:-8000}"
exec "${JAVA_BIN:-java}" -Xms128m -Xmx384m -jar "$release_jar"
