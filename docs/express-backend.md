# Run and demonstrate the TradeTrack Express backend

For a hosted Linux server, follow the [VPS deployment guide](vps-deployment.md). The instructions below cover local development.

```text
Expo app ── GET market data / POST analysis (JSON) ──> Express on port 3001
   │                                                     │
   └── Device SQLite                                     ├── Binance / Kraken / Frankfurter / Gold API
       Trades, sessions, coach data                      ├── Groq
                                                        └── Cache and quota state on the server
```

The journal, sessions, dashboard, analytics and Psychology Coach use device SQLite. Production Express stores public observations, proposal caches and quota state in PostgreSQL. Local development defaults to `backend/.data/state.json` when PGHOST is unset. Short-lived display snapshots stay in memory. There is no account or journal sync service.

**Presentation explanation.** “TradeTrack has two data paths. The Expo app reads and writes personal records directly in device SQLite, so I can log trades and sessions offline. For market data it calls our independently running Express API over HTTP. For AI analysis, Express retrieves market history, calculates indicators, and sends public market observations to Groq with a server-side key. The frontend receives the validated result as JSON.”

## Terminal 1 — Express

Run these commands from the project root with Node.js 22.16 or later.

```bash
npm --prefix backend ci
cp -n backend/.env.example backend/.env
chmod 600 backend/.env
HOST=0.0.0.0 npm --prefix backend start
```

The `HOST` override allows Wi-Fi connections. For computer-only testing, run `npm --prefix backend start` with the default `HOST=127.0.0.1`. Express compiles and starts independently of Expo. Use a second terminal to check it.

```bash
curl -fsS http://localhost:3001/health
curl -fsS http://localhost:3001/v1/markets/crypto/binance
curl -fsS http://localhost:3001/v1/markets/crypto/kraken
curl -fsS 'http://localhost:3001/v1/markets/reference?pair=EUR%2FUSD'
curl -fsS 'http://localhost:3001/v1/markets/reference?pair=XAU%2FUSD'
```

For analysis, run `nano backend/.env` and set `GROQ_API_KEY` to a free-tier Groq key. Set `AI_FREE_TIER_CONFIRMED=true` after confirming the account is free-tier and that it can use `openai/gpt-oss-20b`. Generate a separate demo code with `openssl rand -hex 24` and put it in `AI_ACCESS_CODE`. Restart Express, open `/health`, and enter the demo code on the Kraken or Forex **Analyze Market** panel. A health status of `configured` means the required settings are present. A successful analysis with a provider response ID verifies the real call. [Groq quickstart](https://console.groq.com/docs/quickstart)

Optionally add a free `GOLD_API_KEY` for completed Gold daily averages. Gold spot and the public Crypto and Forex displays work without keys.

## Terminal 2 — Expo on Android over Wi-Fi

Put the phone and computer on the same trusted Wi-Fi. On macOS, use this command to find the computer's Wi-Fi IPv4 address.

```bash
ipconfig getifaddr en0
```

If that prints nothing, read the IPv4 address in **System Settings → Wi-Fi → Details → TCP/IP**. Open `http://<computer-LAN-IP>:3001/health` in the phone browser and check that it says `TradeTrack Express`. Set `EXPO_PUBLIC_MARKET_BACKEND_URL` in the ignored root `.env.local` to the current address, for example `http://192.168.1.50:3001`. Recheck the address after moving to the lab network and restart Expo if it changes. [Expo environment variables](https://docs.expo.dev/guides/environment-variables/)

```bash
npm ci
npx expo start --go --lan
```

Scan the QR code with a compatible Expo Go app to run this branch's frontend. An APK installed before this migration can still contain the old backend URL. For Expo web on the same computer, use `EXPO_PUBLIC_MARKET_BACKEND_URL=http://localhost:3001 npx expo start --web` and add the browser origin to `CORS_ORIGINS` in `backend/.env` if it differs from `http://localhost:8081`. Native requests work without a browser origin.

If the phone browser cannot open the health endpoint, check the bind address, macOS firewall, and whether the Wi-Fi isolates clients. If an Android app build blocks plain HTTP, use an HTTPS origin or a local Android debug build with the Android SDK installed. The Expo SDK 58 debug template allows cleartext traffic. [Expo SDK 58 debug manifest](https://raw.githubusercontent.com/expo/expo/sdk-58/templates/expo-template-bare-minimum/android/app/src/debug/AndroidManifest.xml)

```bash
EXPO_PUBLIC_MARKET_BACKEND_URL=http://192.168.1.50:3001 npx expo run:android --device
```

## Demonstration

1. Start Express while Expo is stopped. Run the health and market requests above. Show the Express process and its method, route, status, and timing logs.
2. Open the Agent on Android. Switch between Binance, Kraken, Forex, and Gold. Show the GET requests reaching the local Express process.
3. Choose a Kraken or Forex pair. Enter the demo code, select the age confirmation if applicable, and tap **Analyze Market**. Show the POST and the result with provider, model, observation timestamps, and calculated indicators. Repeat on the same pair while the proposal is valid to demonstrate the cache. The existing app exposes the analysis controls for Kraken and Forex. Gold's daily-average history is insufficient for analysis.
4. With the Expo app already loaded, stop Express and disable connectivity. Add a journal trade or start a session. Reconnect before reloading in Expo Go so Metro can serve the development bundle, then check that the record persisted.
5. Explain that the AI receives public market observations and server-calculated indicators. The REST request from the app contains the source and pair, with the demo code in an authorization header. Groq credentials and personal journal data stay off that request.

| Route | Request |
| --- | --- |
| `GET /health` | Readiness for the process and credential configuration |
| `GET /v1/markets/crypto/:exchange` | Binance or Kraken quotes and hourly history |
| `GET /v1/markets/reference?pair=EUR%2FUSD` | Forex or Gold quote and daily history |
| `GET /v1/gold/history` | Optional standalone daily-average response |
| `POST /v1/analysis` | JSON such as `{"source":"binance","pair":"BTC/USDT"}` and Bearer demo code |

Analysis validates the market allowlist and response schema. Express applies per-IP rate limits, a shared 60-second minimum model cooldown, one in-flight analysis, and a 20-call UTC-day model budget. The backend reserves quota before calling Groq and persists it across restarts. Gold history has a separate cache and cooldown. Rate-limit responses carry `Retry-After`.

## Verification commands

```bash
npm run lint
npm run typecheck
npm test
npm --prefix backend test
EXPO_OFFLINE=1 EXPO_PUBLIC_MARKET_BACKEND_URL=http://192.168.1.50:3001 npx expo export --platform android --output-dir /tmp/tradetrack-express-android
```

The app and legacy suite passed 117 tests, including SQLite and coaching regressions. The five Express tests run against a local HTTP server with provider fixtures and cover valid AI output, persisted quotas, and client handling of malformed responses. Lint, TypeScript, the Express build, and the Android bundle export passed.

| Rehearsal check | Result |
| --- | --- |
| Independent Express startup | The Wi-Fi address returned `/health` before Expo started. |
| Expo to Express | The Agent displayed live Bitcoin prices and hourly charts from Binance and Kraken, EUR/USD rates and history from Frankfurter, and Gold spot. Chrome sent the requests to the configured Wi-Fi origin. |
| Local data and coaching | Created a session and check-in with browser networking offline. Saved a trade while networking was offline and Express was stopped. After reconnecting and reloading, the records persisted, the Coach showed the check-in, and Dashboard and Analytics reflected the trade. |
| HTTP behavior | Observed valid JSON, expected 400 and 405 errors, matching Binance responses within the cache window, and a 429 with `Retry-After`. The Agent reported missing Groq configuration and marked retained crypto prices stale after Express stopped. |
| Android preparation | Expo Go served the Android manifest and icon on the Wi-Fi address, and the exported Android bundle contained the configured Express origin. |

Live Groq, keyed Gold history, and the physical Android walkthrough remain to be verified. Successful AI responses in the automated tests used fixtures. No capacity benchmark was conducted.
