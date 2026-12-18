using Microsoft.EntityFrameworkCore;
using System.ComponentModel.DataAnnotations;
using System.Text.Json.Serialization;

public class User
{
    public int Id { get; set; }
    [MaxLength(254)] public required string Email { get; set; }
    public string PasswordHash { get; set; } = "";
    public List<Trade> Trades { get; set; } = [];
}
public interface IOwned { int UserId { get; set; } }

public class TradingSession : IOwned
{
    public int Id { get; set; }
    [JsonIgnore] public int UserId { get; set; }
    public DateTime Start_time { get; set; } = DateTime.UtcNow;
    public DateTime? End_time { get; set; }
    public double? Duration { get; set; }
    [MaxLength(10), ConcurrencyCheck] public string Status { get; set; } = "active";
    [JsonIgnore] public List<CheckIn> Checks { get; set; } = [];
}
public class Trade : IOwned
{
    public int Id { get; set; }
    [JsonIgnore] public int UserId { get; set; }
    public int? Session_id { get; set; }
    public int IsDemo { get; set; }
    [MaxLength(60)] public string Instrument { get; set; } = "";
    [MaxLength(4)] public string Direction { get; set; } = "";
    [Precision(24, 10)] public decimal EntryPrice { get; set; }
    [Precision(24, 10)] public decimal ExitPrice { get; set; }
    [Precision(24, 10)] public decimal PositionSize { get; set; }
    [Precision(24, 10)] public decimal Pnl { get; set; }
    public string Session { get; set; } = "";
    public string Strategy { get; set; } = "";
    public string Emotion { get; set; } = "";
    public int DurationMinutes { get; set; }
    public DateOnly TradeDate { get; set; }
    public string Notes { get; set; } = "";
    public DateTime? Timestamp { get; set; }
}
public class CheckIn : IOwned
{
    [JsonIgnore] public int UserId { get; set; }
    public int Session_id { get; set; }
    [MaxLength(6)] public string Phase { get; set; } = "";
    public string Mood { get; set; } = "";
    public int Stress { get; set; }
    [MaxLength(1000)] public string Notes { get; set; } = "";
    public DateTime Recorded_at { get; set; } = DateTime.UtcNow;
}
public class Preferences : IOwned
{
    [Key, JsonIgnore] public int UserId { get; set; }
    public int FrequentTrades { get; set; } = 5;
    public int WindowMinutes { get; set; } = 30;
    public int ConsecutiveLosses { get; set; } = 3;
    public int LongSessionMinutes { get; set; } = 120;
}
public class CoachState : IOwned
{
    [JsonIgnore] public int UserId { get; set; }
    [Key] public int Session_id { get; set; }
    public string Dismissed_key { get; set; } = "";
    public DateTime? Break_until { get; set; }
}
public class Usage : IOwned
{
    public int UserId { get; set; }
    public DateOnly Day { get; set; }
    [ConcurrencyCheck] public int Calls { get; set; }
}
public class CacheEntry : IOwned
{
    public int UserId { get; set; }
    [MaxLength(48)] public string Market { get; set; } = "";
    public long ExpiresAt { get; set; }
    public string Proposal { get; set; } = "";
}

public class Journal(DbContextOptions<Journal> options, IHttpContextAccessor accessor) : DbContext(options)
{
    public int Owner => int.Parse(accessor.HttpContext!.User.FindFirst("sub")!.Value);
    public DbSet<User> Users => Set<User>();
    public DbSet<Trade> Trades => Set<Trade>();
    public DbSet<TradingSession> TradingSessions => Set<TradingSession>();
    public DbSet<CheckIn> SessionCheckIns => Set<CheckIn>();
    public DbSet<Preferences> CoachPreferences => Set<Preferences>();
    public DbSet<CoachState> CoachStates => Set<CoachState>();
    public DbSet<Usage> AiUsage => Set<Usage>();
    public DbSet<CacheEntry> AiCache => Set<CacheEntry>();

    protected override void OnModelCreating(ModelBuilder b)
    {
        void Owned<T>() where T : class, IOwned
        {
            var entity = b.Entity<T>();
            entity.HasQueryFilter(x => x.UserId == Owner);
            entity.HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.NoAction);
        }
        Owned<TradingSession>(); Owned<CheckIn>(); Owned<Preferences>(); Owned<CoachState>(); Owned<Usage>(); Owned<CacheEntry>();
        b.Entity<User>().HasIndex(x => x.Email).IsUnique();
        var trades = b.Entity<Trade>();
        trades.HasQueryFilter(x => x.UserId == Owner);
        trades.HasOne<User>().WithMany(x => x.Trades).HasForeignKey(x => x.UserId);
        trades.HasOne<TradingSession>().WithMany().HasForeignKey(x => new { x.UserId, x.Session_id })
            .HasPrincipalKey(x => new { x.UserId, x.Id }).OnDelete(DeleteBehavior.NoAction);
        trades.ToTable(t => t.HasCheckConstraint("CK_Trade", "EntryPrice > 0 AND ExitPrice > 0 AND PositionSize > 0 AND DurationMinutes >= 0 AND Direction IN ('BUY','SELL') AND ((IsDemo=1 AND Session_id IS NULL) OR (IsDemo=0 AND Session_id IS NOT NULL AND [Timestamp] IS NOT NULL))"));
        var sessions = b.Entity<TradingSession>();
        sessions.HasIndex(x => x.UserId).IsUnique().HasFilter("[Status] = 'active'");
        sessions.ToTable(t => t.HasCheckConstraint("CK_Session", "(Status='active' AND End_time IS NULL AND Duration IS NULL) OR (Status='completed' AND End_time IS NOT NULL AND End_time>=Start_time AND Duration IS NOT NULL AND Duration>=0)"));
        b.Entity<CheckIn>().HasKey(x => new { x.Session_id, x.Phase });
        b.Entity<CheckIn>().HasOne<TradingSession>().WithMany(x => x.Checks)
            .HasForeignKey(x => new { x.UserId, x.Session_id }).HasPrincipalKey(x => new { x.UserId, x.Id });
        b.Entity<CheckIn>().ToTable(t => t.HasCheckConstraint("CK_Check", "Stress BETWEEN 1 AND 5 AND Phase IN ('before','after')"));
        b.Entity<CoachState>().Property(x => x.Session_id).ValueGeneratedNever();
        b.Entity<CoachState>().HasOne<TradingSession>().WithMany()
            .HasForeignKey(x => new { x.UserId, x.Session_id }).HasPrincipalKey(x => new { x.UserId, x.Id });
        b.Entity<Preferences>().Property(x => x.UserId).ValueGeneratedNever();
        b.Entity<Usage>().HasKey(x => new { x.UserId, x.Day });
        b.Entity<CacheEntry>().HasKey(x => new { x.UserId, x.Market });
        foreach (var property in b.Model.GetEntityTypes().SelectMany(e => e.GetProperties()))
            if ((Nullable.GetUnderlyingType(property.ClrType) ?? property.ClrType) == typeof(DateTime))
                property.SetValueConverter(new Microsoft.EntityFrameworkCore.Storage.ValueConversion.ValueConverter<DateTime, DateTime>(
                    v => v, v => DateTime.SpecifyKind(v, DateTimeKind.Utc)));
    }
}
