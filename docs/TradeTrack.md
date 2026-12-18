# TradeTrack presentation guide

## Choose the database before the demo

**SQL Server mode** uses the ASP.NET Core API in `api/`, EF Core migrations and SQL Server. Double-click `START-TRADETRACK.command` on a compatible Intel Mac with Docker Desktop, Node 22.16 or later and Chrome. Docker must have permission to start. Local development uses SQL Server 2022 Developer in Docker with the developer license terms accepted by the Compose configuration. Allow time and disk space for the first image download. The database uses a named volume and a randomly generated password saved in the ignored `.tradetrack/secrets.env`. Keep that file private and backed up with your volume. The launcher binds SQL to loopback port 14333, runs the API on 3101, waits for database readiness and opens Expo in Chrome on 8181. The local developer connection uses the container administrator. Use a restricted database login for any future hosted instance.

This Intel Mac runs Monterey 12.7.6. Its installed Docker Desktop requires macOS 14 or later. To use SQL Server here without Docker, supply a reachable SQL Server database in the ignored file `.tradetrack/api.env`. Use a dedicated TradeTrack database with permission to apply migrations and a valid TLS certificate. Replace all placeholders. Never put this in Expo settings.

```dotenv
ConnectionStrings__Journal="Server=<host>,<port>;Database=TradeTrack;User ID=<login>;Password=<password>;Encrypt=True"
```

**Rehearsal mode** starts with `REHEARSE-TRADETRACK.command`. It runs the same API routes against a separate EF SQLite test file in `.tradetrack/rehearsal.db`. Use fictional accounts only. This mode cannot demonstrate SQL Server or SQL Server migrations. Its users and trades do not transfer to SQL Server. Both modes leave earlier on-device SQLite records and legacy PostgreSQL files alone.

Use `STOP-TRADETRACK.command` between runs. It stops managed processes and the managed SQL container, retaining data. If startup fails, check `.tradetrack/api.log` and `.tradetrack/expo.log`, then run Stop before retrying. Open [TradeTrack](http://localhost:8181) and [Swagger](http://127.0.0.1:3101/swagger) manually if needed.

## Explain the architecture

Expo Router displays the React Native and TypeScript screens. The app sends JSON over HTTP to one ASP.NET Core 10 API. The API hashes passwords with ASP.NET Core Identity and signs eight-hour JWTs. Tokens stay in memory, so a page reload needs another login. The API uses the signed account ID for queries. EF Core links trades, moods and break state to the same user's sessions. Dashboard and Analytics calculate statistics from the returned journal. Coaching rules run on the device. Only public prices and indicators go to Groq.

## Demo sequence

1. Choose **Create account**. Use a fictional email and a unique password of 10–128 characters. Sign out on Dashboard, then sign in again.
2. Select **Demo examples** and **All Time**. Show the 30 examples, net P/L and win rate. In **Analytics**, explain how wins, losses and emotional tags are grouped. These are sample associations, not evidence that a mood causes a loss.
3. In **Sessions**, switch to **My trades**, press **Start Session**, select **Nervous** and stress **4**, then **Save and start session**. Explain the five-minute break suggestion. The default rules also flag three consecutive losses, five entries in 30 minutes and two hours in a session.
4. Choose **Log a trade** and **+ Log Trade**. Use EUR/USD, BUY, entry 1.08, exit 1.09, size 1, manual profit 100 and strategy Breakout. Leave the time blank. Save and show the Journal entry and its session number. End the session and record an after-session mood. Reload, log in again and find the same entry.
5. In SQL Server mode, use a SQL client connected to TradeTrack and run the query below with the demo email. Compare the ID, session and P/L with Journal. Do not display passwords, connection strings or tokens.

```sql
SELECT TOP (5) t.Id, t.Instrument, t.Direction, t.Pnl, t.Session_id, t.[Timestamp]
FROM dbo.Trades AS t JOIN dbo.Users AS u ON u.Id = t.UserId
WHERE u.Email = 'replace-with-demo-email@example.test'
  AND t.IsDemo = 0 AND t.Instrument = 'EUR/USD'
ORDER BY t.Id DESC;
```

6. Show Swagger's registration, login, journal, session, trade and analysis operations. Protected endpoints require a signed bearer token. Swagger runs only in Development.
7. Open **AI Trading Agent**, show the live crypto feeds, then choose **Forex** and **EUR/USD**. These are daily reference rates. If eligible, confirm the adult checkbox and press **Analyze Market**. Show the observation time, RSI, moving averages and MACD. Groq chooses a hypothetical action. The API computes the explanation from the indicators. No orders are placed. A repeated request within 15 minutes can reuse the saved proposal. Ten uncached model attempts are allowed per account per UTC day. Failed provider calls count. Gold history requires an optional key and gold analysis is disabled.
8. With no internet, demonstrate journal and coaching using a running local database. Clearly identify unavailable live feeds or AI. Never present rehearsal data as SQL Server evidence.

## Configuration and verification

The launcher reads only the needed server settings from the existing ignored `backend/.env` and optional overrides in `.tradetrack/api.env`. Groq requires `GROQ_API_KEY` and `AI_FREE_TIER_CONFIRMED=true` on a verified free account. Gold history uses `GOLD_API_KEY`. No shared AI access code is needed. The earlier Express, PostgreSQL and on-device implementations are retained as legacy source. They are outside the current launch path.

Local Intel Mac builds are in the ignored `.tradetrack/server` and `.tradetrack/rehearsal` directories. To rebuild after C# changes, use the .NET 10 SDK and run the commands below from the project root.

```sh
dotnet publish api -c Release -r osx-x64 --self-contained true -o .tradetrack/server
dotnet publish api.tests -c Release -r osx-x64 --self-contained true -o .tradetrack/rehearsal
```

For Windows, install Node, .NET 10 SDK, Docker Desktop with Linux containers and Chrome. Run `npm ci`, start Docker and use `npm run demo:start` and `npm run demo:stop`. The launcher builds the .NET project when a local Mac executable is unavailable. The SQL container needs an x86-64 environment. An existing SQL Server connection also works without Docker.

With the launchers stopped, `node scripts/test-restart.cjs` checks persistence and quota enforcement with a temporary SQLite file. Run `npm test`, `npm run lint`, `npm run typecheck` and `dotnet build api`. With a disposable database running, `npm run demo:test` creates two random accounts and exercises the API. Add `-- --live` to call public providers and request one Groq analysis. It leaves test accounts in that database. The production API applies migrations automatically at startup. Verify the migration history in dbo.__EFMigrationsHistory.

## Future Android build

Use the existing EAS **preview** APK profile. Configure `EXPO_PUBLIC_API_URL` in the preview environment to point to a reachable HTTPS API origin without a path. The earlier `EXPO_PUBLIC_MARKET_BACKEND_URL` remains a compatibility fallback. Only a public origin belongs in that variable. Phone localhost points to the phone. The Mac launchers intentionally listen on loopback. A physical phone needs a separately reachable API. After arranging hosting and authorizing an upload, the build command is `npx eas-cli@latest build --platform android --profile preview`. No APK, hosting or Play release is part of the local demonstration.
