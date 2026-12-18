#!/bin/sh
# Run from the repository root. Only source and deployment templates go to the VPS.
set -eu
umask 077
export LC_ALL=C COPYFILE_DISABLE=1
tar -czf tradetrack-server.tar.gz \
  .dockerignore compose.yaml deploy/.env.example deploy/Caddyfile deploy/init.sql \
  backend/Dockerfile backend/package.json backend/package-lock.json backend/tsconfig.json \
  backend/src/*.ts backend/src/services/*.ts backend/analysisData.ts backend/analysisService.ts \
  backend/aiProvider.ts backend/explanationValidation.ts backend/goldHistoryService.ts backend/historyCache.ts \
  services/analysisContract.ts services/backendOrigin.ts services/binance.ts services/kraken.ts \
  services/markets.ts services/referenceMarkets.ts utils/indicators.ts
