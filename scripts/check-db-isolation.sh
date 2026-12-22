#!/bin/sh
# Check, on a running node, that each database answers only its own app: the guestbook
# and the messenger can not reach the gateway's database or each other's, and the gateway
# can not reach theirs.
# Needs Docker and a node that is up. Run it for your node:
#   npm run test:isolation
# or for node B (see docs/TWO_NODES_ONE_MACHINE.md):
#   COMPOSE="docker compose -p idk-b --env-file .env.node-b.local" npm run test:isolation
set -eu
cd "$(dirname "$0")/.."

COMPOSE=${COMPOSE:-docker compose}
FAILED=0

# Exit 0 when a TCP connection to $1:$2 opens within 3 seconds, else 1.
PROBE='
const [host, port] = process.argv.slice(1);
const socket = require("net").connect({ host, port: Number(port) });
socket.on("connect", () => process.exit(0));
socket.on("error", () => process.exit(1));
setTimeout(() => process.exit(1), 3000);
'

# expect <connects|refused> <from service> <host> <port> <what it checks>
expect() {
  if $COMPOSE exec -T "$2" node -e "$PROBE" "$3" "$4" >/dev/null 2>&1; then
    result=connects
  else
    result=refused
  fi

  if [ "$result" = "$1" ]; then
    echo "ok   $5"
  else
    echo "FAIL $5 ($2 -> $3:$4 $result)"
    FAILED=1
  fi
}

# The database's address on its own network, to check the address too, not only the name.
address_of() {
  docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}} {{end}}' \
    "$($COMPOSE ps -q "$1")" | awk '{print $1}'
}

GATEWAY_DB_IP=$(address_of gateway-db)
GUESTBOOK_DB_IP=$(address_of guestbook-db)
MESSENGER_DB_IP=$(address_of messenger-db)

expect connects gateway gateway-db 5432 "the gateway reaches its database"
expect connects guestbook guestbook-db 5432 "the guestbook reaches its database"
expect refused guestbook gateway-db 5432 "the guestbook can not reach the gateway's database by name"
expect refused guestbook "$GATEWAY_DB_IP" 5432 "the guestbook can not reach the gateway's database by address"
expect refused gateway guestbook-db 5432 "the gateway can not reach the guestbook's database by name"
expect refused gateway "$GUESTBOOK_DB_IP" 5432 "the gateway can not reach the guestbook's database by address"
expect connects messenger messenger-db 5432 "the messenger reaches its database"
expect refused messenger gateway-db 5432 "the messenger can not reach the gateway's database by name"
expect refused messenger "$GATEWAY_DB_IP" 5432 "the messenger can not reach the gateway's database by address"
expect refused messenger guestbook-db 5432 "the messenger can not reach the guestbook's database by name"
expect refused messenger "$GUESTBOOK_DB_IP" 5432 "the messenger can not reach the guestbook's database by address"
expect refused guestbook messenger-db 5432 "the guestbook can not reach the messenger's database by name"
expect refused guestbook "$MESSENGER_DB_IP" 5432 "the guestbook can not reach the messenger's database by address"
expect refused gateway messenger-db 5432 "the gateway can not reach the messenger's database by name"
expect refused gateway "$MESSENGER_DB_IP" 5432 "the gateway can not reach the messenger's database by address"

# The gateway still resolves .idknet names through CoreDNS on idknet.
if $COMPOSE exec -T gateway node -e 'require("dns").lookup("check.idknet", (err) => process.exit(err ? 1 : 0))'; then
  echo "ok   the gateway resolves .idknet names"
else
  echo "FAIL the gateway resolves .idknet names"
  FAILED=1
fi

exit "$FAILED"
