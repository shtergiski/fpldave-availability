#!/usr/bin/env bash
# Fails when any commit in the range changed, renamed or deleted a stored capture.
set -euo pipefail
range="$1"
bad=$(git log --no-renames --diff-filter=a --name-status --format='commit %h' "$range" -- captures/ | grep -E '^[A-Z]\s' || true)
if [ -n "$bad" ]; then
  echo "Stored captures must never change. Offending entries:"
  echo "$bad"
  exit 1
fi
echo "Captures in $range are additions only."
