#!/usr/bin/env bash
# Builds the image and checks it with the sample Compose file: it starts, reads the agents but can't change them, starts
# the runner's program, lets in only the right login, and keeps conversations in a new container.
# There is no login at a model's provider here, so an agent's answer has to be tried by hand.
# It uses its own project name and folder, so it can't touch a fleet that's already here. Port 4100 must be free.
set -euo pipefail
cd "$(dirname "$0")/.."

setup=$(mktemp -d)
compose() {
	docker compose --project-name fleet-check --project-directory "$setup" --file compose.yaml "$@"
}
finish() {
	status=$?
	[ "$status" = 0 ] || compose logs || true
	compose down --volumes --rmi local --timeout 5 >/dev/null 2>&1
	rm -rf "$setup"
	exit "$status"
}
trap finish EXIT

expect() { [ "$2" = "$3" ] || { echo "$1: expected $2, got $3" >&2; exit 1; }; echo "ok: $1"; }
status() { curl --silent --output /dev/null --write-out '%{http_code}' "$@"; }
home=http://localhost:4100/api/home
device=(--header 'Host: server.example:8443' --header 'X-Forwarded-Host: server.example:8443')

mkdir -p "$setup/agents/helper"
echo 'Be brief.' >"$setup/agents/helper/instructions.md"
printf 'runner: claude-code\nmodel: haiku\nlimits: { minutes: 1 }\n' >"$setup/agents/helper/agent.yaml"
printf 'FLEET_URL=https://server.example:8443\nFLEET_USER=me@example.com\n' >"$setup/.env"

# compose.yaml builds on this one. The label shows that it wasn't a published one instead.
docker build --tag ghcr.io/nexushomelab/fleet:latest --label "fleet.check=$setup" .
compose up --detach --build --wait
echo 'ok: it starts and is healthy'
expect 'it is the image that was just built' "$setup" \
	"$(docker inspect --format '{{index .Config.Labels "fleet.check"}}' "$(compose ps --quiet fleet)")"

expect 'it finds the agent' helper "$(curl --silent $home | jq --raw-output '.agents[] | select(.problem == null).name')"
expect 'the right login gets in' 200 "$(status "${device[@]}" --header 'Tailscale-User-Login: me@example.com' $home)"
expect 'another login does not' 403 "$(status "${device[@]}" --header 'Tailscale-User-Login: you@example.com' $home)"
expect 'it cannot change an agent' no \
	"$(compose exec --no-TTY fleet sh -c 'touch /agents/helper/x 2>/dev/null && echo yes || echo no')"

curl --silent --fail --header 'Origin: http://localhost:4100' --header 'Content-Type: application/json' \
	--data '{ "agent": "helper", "text": "Hi" }' http://localhost:4100/api/chats >/dev/null
answer() { compose exec --no-TTY fleet sh -c 'cat /data/conversations/*/chat.json' | jq --raw-output '.messages[-1] | .state + ": " + (.problem // "")'; }
for _ in $(seq 30); do
	[[ $(answer) == working* ]] || break
	sleep 1
done
answer
expect 'the runner says that it has no login' yes "$([[ $(answer) == failed:*[Ll]og*in* ]] && echo yes || echo no)"

compose up --detach --wait --force-recreate
expect 'the conversation is still there' 1 "$(curl --silent $home | jq '.chats | length')"
