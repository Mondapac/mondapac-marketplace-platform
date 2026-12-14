#!/usr/bin/env bash
# Throwaway codespace branch only (codespace/latest-main), for a team whose network cannot load the
# Codespaces web client: no terminal is needed. Started in the background by start.sh.
#  1. First start: waits for the operational test data loader to finish, then turns sharing on
#     (share.sh on), which restarts the apps behind public tunnels and runs start.sh again.
#  2. Sharing on: opens a password-protected Mailpit tunnel, waits for the apps, then pushes the
#     addresses, the sign-in material and a health summary, encrypted with auto-report.pub, to the
#     branch codespace/status. Only the holder of the private key can read it.
set -uo pipefail
cd "$(dirname "$0")/.."
SHARE=.local/share
LOGS=.local/logs
STATE=.local/codespace
mkdir -p "$SHARE" "$STATE"

if [ ! -f "$SHARE/enabled" ]; then
  # Wait for the loader to end, up to 90 minutes: by its process, not by a pid file, so a
  # wrapper that exited early never counts as the loader having finished.
  sleep 30
  for _ in $(seq 1 540); do
    pgrep -f 'scripts/ops-data/index.mjs' >/dev/null || pgrep -f 'ops-data.done' >/dev/null || break
    sleep 10
  done
  if [ ! -s "$STATE/ops-data.done" ]; then
    echo "the loader did not finish (see $LOGS/ops-data.log); sharing stays off so a rerun can use the local origins"
  else
    echo "loader finished ($(cat "$STATE/ops-data.done" 2>/dev/null || echo 'no done marker')); sharing on"
    exec bash .devcontainer/share.sh on
  fi
fi

# Mailpit behind a password, through its own tunnel (only while sharing is on).
mail=""
if [ -f "$SHARE/enabled" ]; then
if [ ! -f "$SHARE/mail-auth" ]; then
  (umask 077; echo "team:$(node -e "process.stdout.write(require('node:crypto').randomBytes(12).toString('base64url'))")" >"$SHARE/mail-auth")
fi
for pidfile in "$SHARE"/mailproxy.pid "$SHARE"/tunnel-mail.pid; do
  [ -f "$pidfile" ] && kill -TERM -- "-$(cat "$pidfile")" 2>/dev/null
  rm -f "$pidfile"
done
setsid nohup node .devcontainer/mail-proxy.mjs "$SHARE/mail-auth" >"$LOGS/mail-proxy.log" 2>&1 </dev/null &
echo $! >"$SHARE/mailproxy.pid"
setsid nohup cloudflared tunnel --no-autoupdate --url http://localhost:8026 >"$LOGS/tunnel-mail.log" 2>&1 </dev/null &
echo $! >"$SHARE/tunnel-mail.pid"
for _ in $(seq 1 60); do
  mail="$(grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' "$LOGS/tunnel-mail.log" | head -n 1)"
  [ -n "$mail" ] && break
  sleep 1
done
fi

# Wait for the apps (up to 15 minutes), then report.
code() { curl -s -o /dev/null -m 10 -w '%{http_code}' "$1"; }
for _ in $(seq 1 90); do
  [ "$(code http://localhost:3000/health)" = 200 ] && [ "$(code http://localhost:3002/sign-in)" != 000 ] && break
  sleep 10
done
sleep 20

report="$(mktemp)"
{
  echo "time: $(date -u +%FT%TZ)  commit: $(git rev-parse --short HEAD)"
  cat "$SHARE/urls.txt" 2>/dev/null || echo "sharing is off"
  echo "Mailpit      : ${mail:-not opened}  (user:password $(cat "$SHARE/mail-auth" 2>/dev/null))"
  echo
  for p in 3000/health 3001/sign-in 3002/sign-in 3003/ 8025/; do echo "local $p -> $(code "http://localhost:$p")"; done
  echo "ops-data.done: $(cat "$STATE/ops-data.done" 2>/dev/null || echo none)"
  echo "processes: $(pgrep -fa 'apps/api/dist/main|next|cloudflared' | wc -l)"
  echo "--- loader state (.local/ops-data/AU.json)"; cat .local/ops-data/AU.json 2>/dev/null
  for f in ops-data api worker photo-worker seller admin web; do
    echo "--- tail $f.log"; tail -n 15 "$LOGS/$f.log" 2>/dev/null
  done
} >"$report" 2>&1

key="$(mktemp)"; openssl rand -hex 32 >"$key"
openssl enc -aes-256-cbc -pbkdf2 -salt -pass "file:$key" -in "$report" -out "$report.enc"
openssl pkeyutl -encrypt -pubin -inkey .devcontainer/auto-report.pub -in "$key" -out "$key.enc"
export GIT_AUTHOR_NAME=codespace GIT_AUTHOR_EMAIL=codespace@users.noreply.github.com
export GIT_COMMITTER_NAME=codespace GIT_COMMITTER_EMAIL=codespace@users.noreply.github.com
tree="$(printf '100644 blob %s\tstatus.enc\n100644 blob %s\tkey.enc\n' \
  "$(git hash-object -w "$report.enc")" "$(git hash-object -w "$key.enc")" | git mktree)"
commit="$(git commit-tree "$tree" -m "codespace status $(date -u +%FT%TZ)")"
for i in 1 2 3 4; do
  git push -q -f origin "$commit:refs/heads/codespace/status" && { echo "status pushed"; break; }
  sleep $((i * 10))
done
rm -f "$report" "$report.enc" "$key" "$key.enc"
