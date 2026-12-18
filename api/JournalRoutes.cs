using Microsoft.EntityFrameworkCore;

public static class JournalRoutes
{
    public static List<Trade> Demo() => Enumerable.Range(1, 30).Select(i =>
    {
        var win = i % 6 is 2 or 3 or 4 ? i % 4 == 0 : i % 3 != 0;
        var basis = i % 5 is 0 or 4 ? 140 : 85;
        return new Trade
        {
            Instrument = new[] { "XAU/USD", "EUR/USD", "GBP/USD", "USD/JPY", "BTC/USD" }[i % 5],
            Strategy = new[] { "Breakout", "Trend Following", "Support/Resistance", "Scalping", "Mean Reversion" }[i % 5],
            Session = new[] { "London", "New York", "Tokyo", "Sydney", "London/NY Overlap" }[i % 5],
            Emotion = new[] { "Calm", "Confident", "Stressed", "Frustrated", "Nervous", "Excited" }[i % 6],
            Direction = i % 2 == 0 ? "BUY" : "SELL",
            DurationMinutes = 15 + i * 12 % 180,
            EntryPrice = i % 5 == 0 ? 2650.5m : i % 5 == 4 ? 68400 : 1.085m,
            ExitPrice = i % 5 == 0 ? 2662 : i % 5 == 4 ? 68950 : 1.089m,
            PositionSize = 1,
            Pnl = win ? basis + i * 13 % 120 : -(basis * .85m + i * 17 % 110),
            Notes = win ? "Followed trading plan rules." : "Entered too early before confirmation.",
            IsDemo = 1,
            TradeDate = DateOnly.FromDateTime(DateTime.UtcNow.AddDays(i - 30))
        };
    }).ToList();
    public record Feeling(string Mood, int Stress, string Notes)
    {
        public bool Valid => Mood is "Calm" or "Confident" or "Excited" or "Nervous" or "Stressed" or "Frustrated"
            && Stress is >= 1 and <= 5 && Notes is { Length: <= 1000 };
        public CheckIn Row(int owner, string phase) => new() { UserId = owner, Phase = phase, Mood = Mood, Stress = Stress, Notes = Notes.Trim() };
    }
    static IResult Error(string error) => Results.BadRequest(new { error });
    static async Task<IResult> Save(Journal db) { await db.SaveChangesAsync(); return Results.NoContent(); }
    public static void Map(RouteGroupBuilder api)
    {
        api.MapGet("/journal", async (Journal db) => new
        {
            trades = await db.Trades.OrderByDescending(x => x.TradeDate).ThenByDescending(x => x.Timestamp).ThenByDescending(x => x.Id).ToListAsync(),
            sessions = await db.TradingSessions.OrderByDescending(x => x.Id).ToListAsync(),
            checkIns = await db.SessionCheckIns.OrderByDescending(x => x.Recorded_at).ToListAsync(),
            preferences = await db.CoachPreferences.SingleOrDefaultAsync() ?? new Preferences(),
            states = await db.CoachStates.ToListAsync()
        });
        api.MapPost("/demo", async (Journal db) =>
        {
            db.Trades.RemoveRange(await db.Trades.Where(x => x.IsDemo == 1).ToListAsync());
            foreach (var t in Demo()) { t.UserId = db.Owner; db.Add(t); }
            return await Save(db);
        });
        api.MapPost("/sessions", async (Feeling? input, Journal db) =>
        {
            if (input is { Valid: false }) return Error("Choose a valid mood and stress level.");
            var session = new TradingSession { UserId = db.Owner };
            if (input != null) session.Checks.Add(input.Row(db.Owner, "before"));
            db.Add(session);
            return await Save(db);
        });
        api.MapPost("/sessions/{id:int}/end", async (int id, Journal db) =>
        {
            var s = await db.TradingSessions.SingleOrDefaultAsync(x => x.Id == id && x.Status == "active");
            if (s == null) return Results.NotFound();
            s.Status = "completed"; s.End_time = DateTime.UtcNow; s.Duration = (s.End_time.Value - s.Start_time).TotalSeconds;
            return await Save(db);
        });
        api.MapPost("/sessions/{id:int}/check-in", async (int id, Feeling input, Journal db) =>
        {
            if (!input.Valid) return Error("Invalid check-in.");
            var s = await db.TradingSessions.SingleOrDefaultAsync(x => x.Id == id && x.Status == "completed");
            if (s == null) return Results.NotFound();
            s.Checks.Add(input.Row(db.Owner, "after"));
            return await Save(db);
        });
        api.MapPut("/preferences", async (Preferences p, Journal db) =>
        {
            if (p.FrequentTrades is < 2 or > 100 || p.WindowMinutes is < 1 or > 240 || p.ConsecutiveLosses is < 2 or > 20 || p.LongSessionMinutes is < 15 or > 720)
                return Error("Invalid coaching thresholds.");
            p.UserId = db.Owner;
            var old = await db.CoachPreferences.SingleOrDefaultAsync();
            if (old == null) db.Add(p); else db.Entry(old).CurrentValues.SetValues(p);
            return await Save(db);
        });
        api.MapPut("/sessions/{id:int}/coach", async (int id, CoachState state, Journal db) =>
        {
            if (!await db.TradingSessions.AnyAsync(x => x.Id == id && x.Status == "active")) return Results.NotFound();
            if (state.Break_until > DateTime.UtcNow.AddMinutes(6) || state.Dismissed_key is not { Length: <= 4096 }) return Error("Invalid break.");
            state.Session_id = id; state.UserId = db.Owner;
            var old = await db.CoachStates.SingleOrDefaultAsync(x => x.Session_id == id);
            if (old == null) db.Add(state); else db.Entry(old).CurrentValues.SetValues(state);
            return await Save(db);
        });
        api.MapPost("/trades", (Trade t, Journal db) => WriteTrade(null, t, db));
        api.MapPut("/trades/{id:int}", (int id, Trade t, Journal db) => WriteTrade(id, t, db));
        api.MapDelete("/trades/{id:int}", async (int id, Journal db) =>
        {
            var t = await db.Trades.SingleOrDefaultAsync(x => x.Id == id && x.IsDemo == 0);
            if (t == null) return Results.NotFound();
            db.Remove(t); return await Save(db);
        });
    }
    static async Task<IResult> WriteTrade(int? id, Trade t, Journal db)
    {
        if (t.IsDemo != 0 || t.Direction is not ("BUY" or "SELL") || string.IsNullOrWhiteSpace(t.Instrument)
            || t.Instrument.Length > 60 || string.IsNullOrWhiteSpace(t.Strategy) || t.DurationMinutes < 0
            || t.PositionSize <= 0 || t.EntryPrice <= 0 || t.ExitPrice <= 0 || t.TradeDate == default
            || t.Notes == null || t.Emotion == null || t.Session == null) return Error("Invalid trade.");
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable);
        var old = id.HasValue ? await db.Trades.SingleOrDefaultAsync(x => x.Id == id && x.IsDemo == 0) : null;
        if (id.HasValue && old == null) return Results.NotFound();
        var session = old == null ? await db.TradingSessions.SingleOrDefaultAsync(x => x.Status == "active")
            : await db.TradingSessions.SingleAsync(x => x.Id == old.Session_id);
        if (session == null) return Error("Start a session first.");
        t.Timestamp = t.Timestamp?.ToUniversalTime() ?? old?.Timestamp ?? DateTime.UtcNow;
        if (t.Timestamp < session.Start_time || t.Timestamp > (session.End_time ?? DateTime.UtcNow)
            || Math.Abs(t.TradeDate.DayNumber - DateOnly.FromDateTime(t.Timestamp.Value).DayNumber) > 1)
            return Error("Trade time must be within its session and not in the future.");
        t.Id = id ?? 0; t.UserId = db.Owner; t.Session_id = session.Id;
        if (old == null) db.Add(t); else db.Entry(old).CurrentValues.SetValues(t);
        await db.SaveChangesAsync(); await tx.CommitAsync();
        return Results.NoContent();
    }
}
