#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="/usr/local/bin:/opt/homebrew/bin:$HOME/.dotnet:$HOME/.docker/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"
node scripts/local.cjs rehearse
