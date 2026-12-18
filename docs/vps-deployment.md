# TradeTrack on a Linux VPS

Run one Express instance, PostgreSQL 17 and Caddy on one machine. Only Caddy publishes ports. The API makes outbound HTTPS calls to market providers and Groq. PostgreSQL holds server caches, quotas and cooldowns. Device SQLite holds trades, sessions, check-ins and coach data. Server backups do not cover the phone. No journal sync is implemented.

## 1. Prepare the host

Start with a clean Ubuntu 24.04 LTS VPS, 2 vCPUs, 2 GB RAM and 20 GB SSD for a small deployment. These are starting estimates, not load-tested limits. Allow more RAM for builds if needed. Use a sudo-enabled SSH user with key authentication. Restrict SSH to trusted addresses. Allow inbound TCP 80 and 443, outbound DNS and HTTPS. Keep 3001, 5432 and 2019 closed. Check provider firewall rules as Docker can bypass host firewall rules for published ports.

Point an A record for your chosen API hostname to the VPS IPv4 address. Add AAAA only with working IPv6 routing and firewall rules. Use DNS-only mode with no additional proxy. Verify DNS resolves to this server and ports 80 and 443 are free. [Caddy automatic HTTPS](https://caddyserver.com/docs/automatic-https) handles certificate issuance, renewal and redirects. Keep its volumes.

On the VPS, install [Docker Engine and Compose](https://docs.docker.com/engine/install/ubuntu/) if absent.

```bash
sudo apt update
sudo apt install -y ca-certificates curl openssl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF_DOCKER
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF_DOCKER
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

## 2. Transfer the release

On the laptop, from the project root, replace the SSH destination. The archive uses an explicit file list and includes no local environment, databases, keys or app bundle.

```bash
sh deploy/package.sh
scp tradetrack-server.tar.gz deployer@YOUR_SERVER:~/
```

On the VPS, use a fresh directory per release and one shared environment file. Compose uses the fixed project name `tradetrack` across releases.

```bash
umask 077
mkdir -p ~/tradetrack/releases
release=$(mktemp -d "$HOME/tradetrack/releases/release.XXXXXXXX")
cd "$release"
tar -xzf ~/tradetrack-server.tar.gz
pwd
```

## 3. Configure secrets once

On first installation only, generate two different database passwords without displaying them. Keep the environment file outside the release. Back it up encrypted. Never send it to Expo or commit it.

```bash
envfile="$HOME/tradetrack/.env"
( set -C
  umask 077
  awk '/^(POSTGRES_PASSWORD|APP_DB_PASSWORD)=/ {next} {print}' deploy/.env.example > "$envfile" &&
  printf 'POSTGRES_PASSWORD=%s\nAPP_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" >> "$envfile"
)
chmod 600 "$envfile"
nano "$envfile"
```

Set `API_DOMAIN` to the bare DNS name without scheme, path or port. Leave `CORS_ORIGINS` empty for Android and iOS. For web clients list only exact HTTPS frontend origins separated by commas. Native clients do not rely on CORS for authentication.

Market quotes work without provider secrets. For AI, confirm free-tier access first, set `AI_FREE_TIER_CONFIRMED=true`, paste the server-only `GROQ_API_KEY` and set a separate `AI_ACCESS_CODE` generated with `openssl rand -hex 24`. Enter just that code in the app. Keep it private and rotate it if shared unintentionally. Optional `GOLD_API_KEY` enables gold history. Use single quotes around values containing dollar signs. Never put secrets in EXPO_PUBLIC variables. Avoid printing full Compose config or container environments.

The API limits each IP to 120 requests/minute and analysis to 10/minute. It reserves Groq calls before sending, including failures, with a shared 60-second cooldown and 20 calls per UTC day. Do not run another service using the same provider quota. Local JSON state is separate. When switching an existing key, stop the old backend and leave provider keys disabled until the next UTC day and any outstanding provider cooldowns have expired. The same precaution applies after restoring an older backup.

## 4. Start and verify

Run from the extracted release. Recreate this shell function in each SSH session.

```bash
ttcompose() { sudo docker compose --env-file "$HOME/tradetrack/.env" "$@"; }
ttcompose config --quiet
ttcompose pull db proxy
ttcompose build --pull api
ttcompose run --rm --no-deps proxy caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
ttcompose up -d --wait --wait-timeout 180
ttcompose ps
ttcompose logs --tail=50 api proxy
domain=$(sed -n 's/^API_DOMAIN=//p' "$HOME/tradetrack/.env")
curl -fsS "https://$domain/health"
curl -fsS -o /dev/null -w '%{http_code}\n' "https://$domain/ready"
curl -fsS "https://$domain/v1/markets/reference?pair=EUR%2FUSD"
ttcompose exec -T db psql -U postgres -d tradetrack -c 'TABLE tradetrack.schema_versions'
```

Expect healthy services, a trusted TLS certificate, Express JSON, readiness 204, a market response and schema version 1. Repeat HTTPS checks from a phone on cellular. Verify only 80 and 443 are published by Compose. A configured AI status only confirms settings. Test a real analysis with the code when ready to consume quota. If certificate issuance fails, check DNS, firewall and proxy logs. Configure an external uptime check for /ready. Restart policies recover exited containers. Health failures alone do not trigger Docker restarts.

## 5. Migrations, backups and recovery

On an empty volume, `deploy/init.sql` provisions a non-superuser role and its own schema. Express applies ordered migrations in `backend/src/services/postgresStorage.ts` in a transaction before listening. Append future migrations and test them on a restored copy. A PostgreSQL advisory lock prevents two API processes from sharing the quota. Keep one replica. Production refuses to start without PostgreSQL. Only the private Docker bridge uses unencrypted database TCP in this stack. Off-host database connections require verified TLS.

Never use `docker compose down -v` on this installation. Initialization runs once. Changing the password file alone does not rotate existing roles. Use `ttcompose exec db psql -U postgres -d tradetrack` and interactive `\password tradetrack` or `\password postgres`, then update the corresponding environment values and recreate services.

Back up daily and before upgrades. Run these commands in the release directory with the function above.

```bash
umask 077
mkdir -p ~/tradetrack/backups
backup="$HOME/tradetrack/backups/$(date -u +%Y%m%dT%H%M%SZ).dump"
ttcompose exec -T db pg_dump -U postgres -d tradetrack -Fc -n tradetrack > "$backup" &&
ttcompose exec -T db pg_restore --list < "$backup" >/dev/null &&
sha256sum "$backup"
```

Keep encrypted copies off the VPS and regularly test a restore. Use the same PostgreSQL major version. For a non-destructive rehearsal, create a fresh database with a unique name. The existing app role must be present.

```bash
ttcompose exec -T db createdb -U postgres tradetrack_rehearsal
ttcompose exec -T db pg_restore -U postgres -d tradetrack_rehearsal --single-transaction < "$backup"
ttcompose exec -T db psql -U postgres -d tradetrack_rehearsal -c 'TABLE tradetrack.schema_versions'
```

For disaster recovery only, first take a fresh backup and confirm the selected dump. The next commands **replace the live application schema**. Use only a trusted dump. [PostgreSQL restore options](https://www.postgresql.org/docs/17/app-pgrestore.html)

```bash
ttcompose stop proxy api
ttcompose exec -T db pg_restore -U postgres -d tradetrack --clean --if-exists --single-transaction < "$backup" &&
ttcompose up -d --wait
```

## 6. Android APK and future updates

Development still uses the ignored root `.env.local` and the [local Express instructions](express-backend.md). For the hosted APK, open the linked project in the [Expo environment dashboard](https://docs.expo.dev/eas/environment-variables/manage/). Create or edit the project variable `EXPO_PUBLIC_MARKET_BACKEND_URL` in **production** with plaintext visibility. Use the verified HTTPS origin only, with no path, query or login. The hosted profile in `eas.json` inherits the standalone [APK configuration](https://docs.expo.dev/build-reference/apk/) and selects production. On the laptop, from the project root, use the authorized Expo account and existing Android signing key.

```bash
npm ci
npx eas-cli@latest login
npx eas-cli@latest env:list --environment production
npx eas-cli@latest build --platform android --profile hosted
```

Check the public variable before starting the build. Review any quota or billing prompt. Download and install the signed APK from the completed build. Preserve the package ID, signing key and increasing version code for upgrades. Avoid uninstalling the old app because that can erase SQLite. With Metro and the laptop off, check markets on cellular, then log a test session and trade in airplane mode, reopen the app and confirm persistence. Reconnect for live data and analysis.

For backend updates, run the tests, create and copy a new archive, extract into a fresh release as in step 2, keep the same environment file, back up and repeat step 4. Add `--build` to the up command when deploying changed sources. Expect brief downtime. For rollback, rebuild and start the previous release, restoring the matching backup first if migrations are incompatible. Plan major PostgreSQL upgrades separately. Rebuild the APK for mobile changes or a new backend origin. Compatible server updates at the same origin require no new APK.

For local verification use `npm test`, `npx expo lint`, `npx tsc --noEmit`, `npm --prefix backend ci` and `npm --prefix backend test`. For the optional integration test set `TRADETRACK_TEST_PG=1`, PGHOST, PGUSER, PGPASSWORD and PGDATABASE=tradetrack_test for a dedicated disposable database with schema creation privileges. It creates tables and writes test rows.
