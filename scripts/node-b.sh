#!/bin/sh
# Run a second node, "node B", on this machine, to test two nodes without a second
# network. Passes its arguments to docker compose, for example:
#   npm run node-b -- up -d --build
# See docs/TWO_NODES_ONE_MACHINE.md.
set -eu
cd "$(dirname "$0")/.."

# Gitignored (.env.*.local). Delete it, after "npm run node-b -- down -v", to start over.
ENV_FILE=.env.node-b.local
PROJECT=idk-b

if [ ! -f "$ENV_FILE" ]; then
  echo "Making $ENV_FILE with new secrets for node B."
  umask 077
  cat > "$ENV_FILE" <<SETTINGS
# Node B: a second node on this machine. Made by scripts/node-b.sh.
# Its own private network and ports, so it runs next to your node.
IDK_SUBNET_BASE=10.10.1
IDK_PORT=9080
IDK_HTTPS_PORT=9443
IDK_ADMIN_HTTPS_PORT=9444
IDK_APPS_HTTPS_PORT=9445
IDK_WG_PORT=51821
IDK_APPS_NETWORK=idk-b-apps
IDK_APPS_SUBNET_BASE=10.10.101
# Friends can't use a localhost address. Set the Public Endpoint in node B's Settings.
IDK_NODE_URL=https://localhost:9443
IDK_JWT_SECRET=$(openssl rand -hex 32)
IDK_GATEWAY_DB_PASSWORD=$(openssl rand -hex 32)
IDK_GUESTBOOK_DB_PASSWORD=$(openssl rand -hex 32)
IDK_MESSENGER_DB_PASSWORD=$(openssl rand -hex 32)
SETTINGS
fi

exec docker compose -p "$PROJECT" --env-file "$ENV_FILE" "$@"
