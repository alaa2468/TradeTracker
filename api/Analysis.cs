using Microsoft.EntityFrameworkCore;
using System.Text.Json;
using System.Net.Http.Headers;

public static class Analysis
{
    const string Model = "openai/gpt-oss-20b";
    public record Macd(double Line, double Signal, double Histogram, int Fast = 12, int Slow = 26, int SignalPeriod = 9);
    public record Metrics(double Rsi14, double Sma20, double Sma50, double Ema20, double Ema50, Macd Macd);
    static double[] Ema(double[] values, int period)
    {
        var series = new double[values.Length - period + 1];
        series[0] = values.Take(period).Average();
        for (int i = 1; i < series.Length; i++)
            series[i] = series[i - 1] + 2.0 / (period + 1) * (values[i + period - 1] - series[i - 1]);
        return series;
    }
    public static Metrics Calculate(double[] v)
    {
        if (v.Length < 100 || v.Any(x => x <= 0 || !double.IsFinite(x))) throw new InvalidDataException();
        double gain = 0, loss = 0;
        for (int i = 1; i < v.Length; i++)
        {
            double change = v[i] - v[i - 1], weight = i <= 14 ? 1 : 13.0 / 14;
            gain = gain * weight + Math.Max(change, 0) / 14;
            loss = loss * weight + Math.Max(-change, 0) / 14;
        }
        var fast = Ema(v, 12);
        var lines = Ema(v, 26).Select((slow, i) => fast[i + 14] - slow).ToArray();
        var signal = Ema(lines, 9)[^1];
        return new(loss == 0 ? (gain == 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss), v[^20..].Average(), v[^50..].Average(),
            Ema(v, 20)[^1], Ema(v, 50)[^1], new(lines[^1], signal, lines[^1] - signal));
    }
    static IResult Unavailable(string error, int statusCode = 503) => Results.Json(new { error }, statusCode: statusCode);
    public static async Task<IResult> Run(Markets.Market market, Journal db, Markets markets, IConfiguration config, IHttpClientFactory factory, HttpContext ctx)
    {
        if (!Markets.Valid(market)) return Results.BadRequest();
        var name = market.Source + ":" + market.Pair;
        var cached = await db.AiCache.SingleOrDefaultAsync(x => x.Market == name);
        if (cached?.ExpiresAt > Markets.Now)
            return Results.Ok(new { cached = true, proposal = JsonSerializer.Deserialize<JsonElement>(cached.Proposal) });
        if (string.IsNullOrWhiteSpace(config["GROQ_API_KEY"]) || config["AI_FREE_TIER_CONFIRMED"] != "true")
            return Unavailable("Groq requires a server key and a confirmed free account.");
        var today = DateOnly.FromDateTime(DateTime.UtcNow);
        var usage = await db.AiUsage.SingleOrDefaultAsync(x => x.Day == today);
        if (usage?.Calls >= 10)
        {
            ctx.Response.Headers.RetryAfter = Math.Ceiling((DateTime.UtcNow.Date.AddDays(1) - DateTime.UtcNow).TotalSeconds).ToString();
            return Unavailable("Daily analysis limit reached. Try again after midnight UTC.", 429);
        }
        var daily = market.Source == "frankfurter";
        Markets.Series series;
        try { series = await markets.History(market); }
        catch { return Unavailable("Market history unavailable. Try another source."); }
        var rows = series.Rows.Where(p => daily || p.Time + 3600000 <= series.FetchedAt).ToArray();
        if (rows.Length < 100) return Unavailable("Insufficient completed observations.");
        long dataAsOf = rows[^1].Time + (daily ? 0 : 3599999);
        long deadline = dataAsOf + (daily ? 432000000 : 7200000);
        if (deadline <= Markets.Now) return Unavailable("Market history is stale.");
        var values = rows.Select(p => p.Value).ToArray();
        var indicators = Calculate(values);
        // Reserve before any billable request. Optimistic concurrency rejects simultaneous updates.
        if (usage == null) db.Add(new Usage { UserId = db.Owner, Day = today, Calls = 1 }); else usage.Calls++;
        await db.SaveChangesAsync();
        var interval = daily ? "1d" : "1h";
        var observationKind = daily ? "daily-reference" : "closed-candle";
        var inverse = market.Pair == "USD/EUR";
        var schema = new
        {
            type = "object",
            additionalProperties = false,
            required = new[] { "action" },
            properties = new
            {
                action = new { type = "string", @enum = new[] { "BUY", "SELL", "WAIT" } }
            }
        };
        using var request = new HttpRequestMessage(HttpMethod.Post, "https://api.groq.com/openai/v1/chat/completions");
        request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", config["GROQ_API_KEY"]);
        request.Content = JsonContent.Create(new
        {
            model = Model,
            reasoning_effort = "low",
            max_completion_tokens = 2048,
            response_format = new { type = "json_schema", json_schema = new { name = "market_action", strict = true, schema } },
            messages = new[]{
                new {role="system",content="For an educational simulation choose a hypothetical BUY, SELL or WAIT based only on the supplied data. Prefer WAIT when evidence conflicts. No real orders or personalized advice."},
                new {role="user",content=JsonSerializer.Serialize(new {market,interval,observationKind,inverse,dataAsOf,indicators,recentValues=values[^12..]})}
            }
        });
        string action, providerRequestId;
        try
        {
            var client = factory.CreateClient("Groq");
            client.Timeout = TimeSpan.FromSeconds(25);
            using var response = await client.SendAsync(request);
            if ((int)response.StatusCode == 429) { ctx.Response.Headers.RetryAfter = "60"; return Unavailable("Groq rate limit reached.", 429); }
            response.EnsureSuccessStatusCode();
            var envelope = await response.Content.ReadFromJsonAsync<JsonElement>();
            var choice = envelope.GetProperty("choices")[0];
            var message = choice.GetProperty("message");
            if (envelope.GetProperty("model").GetString() != Model || choice.GetProperty("finish_reason").GetString() != "stop"
                || (message.TryGetProperty("refusal", out var refusal) && refusal.ValueKind != JsonValueKind.Null)) throw new InvalidDataException();
            providerRequestId = envelope.GetProperty("id").GetString()!;
            action = JsonSerializer.Deserialize<JsonElement>(message.GetProperty("content").GetString()!).GetProperty("action").GetString()!;
            if (action is not ("BUY" or "SELL" or "WAIT") || providerRequestId is not { Length: >= 3 and <= 200 }) throw new InvalidDataException();
        }
        catch { return Unavailable("Groq did not return a valid analysis. Check model access and connectivity."); }
        var generatedAt = Markets.Now;
        var expiresAt = Math.Min(deadline, generatedAt + 900000);
        if (expiresAt <= generatedAt) return Unavailable("History expired. Refresh and retry.");
        // Derive every factual statement from the same observations the model saw.
        static string Compare(double a, double b) => a > b ? "above" : a < b ? "below" : "equal to";
        var conflict = Math.Sign(indicators.Ema20 - indicators.Ema50) != Math.Sign(indicators.Macd.Histogram);
        var proposal = JsonSerializer.SerializeToElement(new
        {
            version = 1,
            market,
            model = Model,
            provider = "Groq",
            providerRequestId,
            generatedAt,
            expiresAt,
            dataAsOf,
            series.FetchedAt,
            interval,
            observationKind,
            derivedFrom = inverse ? "EUR/USD" : null,
            observations = values.Length,
            lastValue = values[^1],
            indicators,
            action,
            explanation = $"EMA 20 is {Compare(indicators.Ema20, indicators.Ema50)} EMA 50. MACD is {Compare(indicators.Macd.Line, indicators.Macd.Signal)} its signal line. RSI is {Compare(indicators.Rsi14, 50)} its midpoint.",
            conflictingSignals = new[] { conflict ? "EMA trend and MACD momentum differ." : "EMA trend and MACD momentum agree, but both can lag reversals." },
            uncertainty = conflict ? "high" : "medium",
            uncertaintyExplanation = "Only historical prices are available. News and liquidity can change the outlook.",
            risks = new[] { "Past observations cannot guarantee future returns.", daily ? "Daily reference rates are not executable quotes." : "Crypto prices can move sharply within an hour." }
        }, new JsonSerializerOptions(JsonSerializerDefaults.Web) { DefaultIgnoreCondition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull });
        if (cached == null) { cached = new CacheEntry { UserId = db.Owner, Market = name }; db.Add(cached); }
        cached.Proposal = proposal.GetRawText(); cached.ExpiresAt = expiresAt;
        await db.SaveChangesAsync();
        return Results.Ok(new { cached = false, proposal });
    }
}
