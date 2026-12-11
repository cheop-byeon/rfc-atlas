#!/usr/bin/env bash
# Download the public RFC Editor index into data/.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p data
curl -sSfL -o data/rfc-index.xml https://www.rfc-editor.org/rfc-index.xml
echo "saved data/rfc-index.xml ($(wc -c < data/rfc-index.xml | tr -d ' ') bytes)"
