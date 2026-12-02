#!/usr/bin/env bash
# usage: probe.sh <integration> <name> <curl args...>
# Reads the key read-only from the OpenCode DB and feeds the auth header via stdin; never prints it.
set -euo pipefail
integ="$1"; name="$2"; shift 2
out="${PROBE_DIR:-/tmp/opencode/imagegen-probe}/$name"
python3 - "$integ" <<'PY' | curl -sS -H @- -D "$out.headers" -o "$out.body" -w '%{http_code} %{content_type} %{size_download}B %{time_total}s\n' "$@"
import sqlite3, os, json, sys
db = sqlite3.connect(f"file:{os.path.expanduser('~/.local/share/opencode/opencode.db')}?mode=ro", uri=True)
row = db.execute("select value from credential where integration_id=? and active=1 order by time_updated desc limit 1", (sys.argv[1],)).fetchone()
print("Authorization: Bearer " + json.loads(row[0])["key"])
PY
