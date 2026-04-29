#!/usr/bin/env sh
set -eu

BASE_URL="${BASE_URL:-http://localhost:3000}"
PHONE="${1:-+12025551234}"
SCAM_TYPE="${2:-tech_support}"

curl -sS "${BASE_URL}/test?phone=${PHONE}&scamType=${SCAM_TYPE}"
