using System.Globalization;
using System.Text.Json;
using Microsoft.Extensions.Caching.Memory;

public class Markets(HttpClient http, IMemoryCache cache, IConfiguration config)
{
    public record Market(string Source, string Pair);
    public record Point(long Time, double Value)
    {
        public string Date => DateTimeOffset.FromUnixTimeMilliseconds(Time).ToString("yyyy-MM-dd");
    }
    public record Series(Point[] Rows, long FetchedAt);
    public static long Now => DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    const long Hour = 3600000;
    public static bool Valid(Market m) => m.Source switch
    {
        "binance" => m.Pair is "BTC/USDT" or "ETH/USDT",
        "kraken" => m.Pair is "BTC/USD" or "ETH/USD",
        "frankfurter" => m.Pair is "EUR/USD" or "USD/EUR" or "GBP/USD" or "USD/JPY",
        _ => false
    };
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/markets/crypto/{exchange}", async (string exchange, Markets markets) =>
        {
            if (exchange is not ("kraken" or "binance")) return Results.BadRequest();
            return Results.Ok(await Task.WhenAll(from asset in new[] { "BTC", "ETH" }
                                                 from resource in new[] { "quote", "history" }
                                                 select markets.Crypto(exchange, asset, resource)));
        });
        api.MapGet("/markets/reference", async (string pair, Markets markets) =>
        {
            if (pair == "XAU/USD") return Results.Ok(await markets.Gold());
            var m = new Market("frankfurter", pair);
            if (!Valid(m)) return Results.BadRequest();
            try
            {
                var data = await markets.History(m);
                var last = data.Rows[^1];
                var points = data.Rows.TakeLast(32).Select(x => new { date = x.Date, value = x.Value });
                return Results.Ok(new
                {
                    retryAt = 0,
                    quote = new { kind = "daily-reference", asOf = last.Date, value = last.Value, data.FetchedAt },
                    history = new { kind = "daily-reference", points, data.FetchedAt }
                });
            }
            catch { return Results.Json(new { error = "Reference rates unavailable." }, statusCode: 503); }
        });
        api.MapPost("/analysis", Analysis.Run);
    }
    async Task<JsonElement> Fetch(string url, string? goldKey = null)
    {
        using var request = new HttpRequestMessage(HttpMethod.Get, url);
        if (goldKey != null) request.Headers.Add("x-api-key", goldKey);
        using var response = await http.SendAsync(request);
        response.EnsureSuccessStatusCode();
        return await response.Content.ReadFromJsonAsync<JsonElement>();
    }
    static double Price(JsonElement value)
    {
        var n = double.Parse(value.ToString(), CultureInfo.InvariantCulture);
        return n > 0 && double.IsFinite(n) ? n : throw new InvalidDataException();
    }
    static long Day(JsonElement date) => new DateTimeOffset(DateOnly.ParseExact(date.GetString()!, "yyyy-MM-dd", CultureInfo.InvariantCulture)
        .ToDateTime(TimeOnly.MinValue, DateTimeKind.Utc)).ToUnixTimeMilliseconds();
    async Task<JsonElement> Kraken(string asset, bool history)
    {
        var symbol = asset == "BTC" ? "XBTUSD" : "ETHUSD";
        var path = history ? $"OHLC?pair={symbol}&interval=60" : $"Ticker?pair={symbol}";
        var json = await Fetch("https://api.kraken.com/0/public/" + path);
        if (json.GetProperty("error").GetArrayLength() != 0) throw new InvalidDataException();
        return json.GetProperty("result").EnumerateObject().Single(p => p.Name != "last" &&
            (p.Name == symbol || p.Name == (asset == "BTC" ? "XXBTZUSD" : "XETHZUSD"))).Value;
    }
    const string Binance = "https://data-api.binance.vision/api/v3/";
    async Task<object> Crypto(string exchange, string asset, string resource)
    {
        try
        {
            var market = new Market(exchange, asset + (exchange == "kraken" ? "/USD" : "/USDT"));
            if (resource == "quote")
            {
                var quote = await cache.GetOrCreateAsync(("quote", market), async e =>
                {
                    e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(10);
                    var price = exchange == "kraken" ? Price((await Kraken(asset, false)).GetProperty("c")[0])
                        : Price((await Fetch(Binance + "ticker/price?symbol=" + asset + "USDT")).GetProperty("price"));
                    return new { price, fetchedAt = Now };
                });
                return new { asset, resource, value = quote };
            }
            var series = await History(market);
            var candles = series.Rows.TakeLast(24).Select(p => new { openTime = p.Time, closeTime = p.Time + Hour - 1, close = p.Value });
            return new { asset, resource, value = new { candles, series.FetchedAt } };
        }
        catch { return new { asset, resource, error = "Exchange data unavailable. Try again later." }; }
    }
    public async Task<Series> History(Market market)
    {
        if (!Valid(market)) throw new InvalidDataException();
        if (cache.TryGetValue<Series>(market, out var saved)) return saved!;
        var daily = market.Source == "frankfurter";
        Point[] rows;
        if (daily)
        {
            var pair = (market.Pair == "USD/EUR" ? "EUR/USD" : market.Pair).Split('/');
            var json = await Fetch($"https://api.frankfurter.dev/v2/rates?base={pair[0]}&quotes={pair[1]}&from={DateTime.UtcNow.AddDays(-220):yyyy-MM-dd}");
            rows = json.EnumerateArray().Select(p =>
            {
                if (p.GetProperty("base").GetString() != pair[0] || p.GetProperty("quote").GetString() != pair[1]) throw new InvalidDataException();
                var rate = Price(p.GetProperty("rate"));
                return new Point(Day(p.GetProperty("date")), market.Pair == "USD/EUR" ? 1 / rate : rate);
            }).ToArray();
        }
        else
        {
            var asset = market.Pair[..3];
            var kraken = market.Source == "kraken";
            var json = kraken ? await Kraken(asset, true) : await Fetch(Binance + $"klines?symbol={asset}USDT&interval=1h&limit=201");
            rows = json.EnumerateArray().TakeLast(201).Select(p => new Point(p[0].GetInt64() * (kraken ? 1000 : 1), Price(p[4]))).ToArray();
        }
        if (rows.Length < 2 || rows[^1].Time > Now || rows.Zip(rows.Skip(1), (a, b) => b.Time - a.Time).Any(d => daily ? d <= 0 : d != Hour))
            throw new InvalidDataException();
        return cache.Set(market, new Series(rows, Now), TimeSpan.FromSeconds(daily ? 900 : 20));
    }
    async Task<object> Gold()
    {
        var data = new Dictionary<string, object> { { "retryAt", 0 } };
        try
        {
            data["quote"] = (await cache.GetOrCreateAsync("gold-spot", async e =>
            {
                e.AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(15);
                var p = await Fetch("https://api.gold-api.com/price/XAU");
                if (p.GetProperty("symbol").GetString() != "XAU") throw new InvalidDataException();
                return new { kind = "spot", asOf = p.GetProperty("updatedAt").GetDateTimeOffset(), value = Price(p.GetProperty("price")), fetchedAt = Now };
            }))!;
        }
        catch { data["quoteError"] = "Gold spot unavailable."; }
        if (string.IsNullOrWhiteSpace(config["GOLD_API_KEY"])) data["historyError"] = "Gold history requires a server API key.";
        else try
            {
                data["history"] = (await cache.GetOrCreateAsync("gold-history", async e =>
                {
                    e.AbsoluteExpirationRelativeToNow = TimeSpan.FromDays(1);
                    var today = new DateTimeOffset(DateTime.UtcNow.Date).ToUnixTimeSeconds();
                    var json = await Fetch($"https://api.gold-api.com/history?symbol=XAU&startTimestamp={today - 45 * 86400}&endTimestamp={today - 1}&groupBy=day&aggregation=avg&orderBy=asc", config["GOLD_API_KEY"]);
                    var points = json.EnumerateArray().Select(p => new { date = p.GetProperty("day").GetString(), value = Price(p.GetProperty("avg_price")) }).ToArray();
                    return new { kind = "daily-average", points, fetchedAt = Now };
                }))!;
            }
            catch { data["historyError"] = "Gold history unavailable."; }
        return data;
    }
}
