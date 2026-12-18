#!/bin/sh
# Local macOS demo only. A private Unix socket keeps PostgreSQL off the network.
set -eu
cd "$(dirname "$0")/../backend"
umask 077
dir="$PWD/.data/demo"
mkdir -p "$dir"
chmod 700 "$dir"
bin="$dir/node_modules/@embedded-postgres/darwin-x64/native/bin"
if [ ! -x "$bin/postgres" ]; then
  npm install --prefix "$dir" --ignore-scripts --no-audit --no-fund @embedded-postgres/darwin-x64@17.12.0-beta.19
fi
if [ ! -f "$dir/cluster/PG_VERSION" ]; then
  "$bin/initdb" -D "$dir/cluster" -U postgres --auth-local=trust --auth-host=reject --locale=C -E UTF8
fi
exec "$bin/postgres" -D "$dir/cluster" -k "$dir" -h '' -p 55439
