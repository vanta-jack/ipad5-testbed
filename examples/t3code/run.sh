#!/bin/bash
# Known case the simulator does NOT reproduce. See README.md next to this file.
# Builds T3 Code's web client at the commit pair, starts an isolated T3 server, and grades each build with the
# sidebar collapsed and open.   usage: REPO=<t3code checkout with full history> examples/t3code/run.sh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
REPO="${REPO:?set REPO to a t3code checkout}"
WORK="${WORK:-$ROOT/runs/t3code}"
WT="$WORK/worktree"
GOOD=4c770c40c9 BAD=8394121945
mkdir -p "$WORK/builds"

for rev in $GOOD $BAD; do
  [ -f "$WORK/builds/$rev/index.html" ] && continue
  if [ -d "$WT" ]; then git -C "$WT" checkout -q --detach "$rev"; else git -C "$REPO" worktree add --detach "$WT" "$rev"; fi
  (cd "$WT" && vp i && cd apps/web && vp build)
  cp -R "$WT/apps/web/dist" "$WORK/builds/$rev"
done
[ -d "$WT" ] || git -C "$REPO" worktree add --detach "$WT" "$BAD"
[ -d "$WT/node_modules" ] || (cd "$WT" && vp i)

# The app shell only renders with a project; without one it redirects to onboarding.
if [ ! -d "$WORK/demo-project/.git" ]; then
  mkdir -p "$WORK/demo-project" && git -C "$WORK/demo-project" init -q
  (cd "$WT" && node apps/server/src/bin.ts project add "$WORK/demo-project" --base-dir "$WORK/t3home")
fi
(cd "$WT" && exec node apps/server/src/bin.ts serve --port 13800 --host 127.0.0.1 --base-dir "$WORK/t3home") > "$WORK/server.log" 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
for _ in $(seq 1 60); do curl -s -o /dev/null http://127.0.0.1:13800/ && break; sleep 1; done

BACKEND=http://127.0.0.1:13800
# A new simulator has no session with the server; the one-time pairing link printed at startup creates it.
PAIR="$(grep -o '/pair#token=[A-Za-z0-9_-]*' "$WORK/server.log" | head -1)"
FIRST=(--first "$PAIR")
for state in false true; do
  echo "== chat_thread_sidebar_open=$state"
  "$ROOT/bin/ipad5-test" --dir "$WORK/builds/$GOOD" --dir "$WORK/builds/$BAD" \
    --ls "chat_thread_sidebar_open=$state" --ready '[data-testid="composer-editor"]' --reps "${REPS:-2}" ${FIRST[@]+"${FIRST[@]}"} \
    --proxy /api=$BACKEND --proxy /ws=$BACKEND --proxy /oauth=$BACKEND --proxy /.well-known=$BACKEND --proxy /mcp=$BACKEND \
    --out "$WORK/out/sidebar-$state" "$@" || true
  FIRST=()
done
echo "On the physical iPad, $BAD with chat_thread_sidebar_open=false is killed; a pass above is the simulator missing it."
