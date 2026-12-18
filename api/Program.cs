using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using System.IdentityModel.Tokens.Jwt;
using System.Threading.RateLimiting;
using System.Text;
using Microsoft.AspNetCore.RateLimiting;

var app = Server.Create(WebApplication.CreateBuilder(args));
using (var scope = app.Services.CreateScope())
    await scope.ServiceProvider.GetRequiredService<Journal>().Database.MigrateAsync();
await app.RunAsync();

public static class Server
{
    public static WebApplication Create(WebApplicationBuilder b, Action<DbContextOptionsBuilder>? testDatabase = null)
    {
        var secret = b.Configuration["JWT_KEY"];
        if (secret is not { Length: >= 32 }) throw new InvalidOperationException("Set JWT_KEY to a random secret of at least 32 characters.");
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(secret));
        b.Services.AddHttpContextAccessor();
        b.Services.AddDbContext<Journal>(testDatabase ?? (o => o.UseSqlServer(b.Configuration.GetConnectionString("Journal")
            ?? throw new InvalidOperationException("Set ConnectionStrings__Journal."))));
        b.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme).AddJwtBearer(o =>
        {
            o.MapInboundClaims = false;
            o.TokenValidationParameters = new()
            {
                ValidateIssuerSigningKey = true,
                IssuerSigningKey = key,
                ValidAlgorithms = [SecurityAlgorithms.HmacSha256],
                ValidateIssuer = true,
                ValidIssuer = "TradeTrack",
                ValidateAudience = true,
                ValidAudience = "journal",
                ValidateLifetime = true,
                ClockSkew = TimeSpan.FromSeconds(10)
            };
        });
        b.Services.AddAuthorization();
        b.Services.AddRateLimiter(o =>
        {
            o.RejectionStatusCode = 429;
            o.AddPolicy("auth", ctx => RateLimitPartition.GetFixedWindowLimiter(ctx.Connection.RemoteIpAddress?.ToString() ?? "local",
                _ => new FixedWindowRateLimiterOptions { PermitLimit = 20, Window = TimeSpan.FromMinutes(1) }));
        });
        b.Services.AddCors(o => o.AddDefaultPolicy(p => p.WithOrigins("http://localhost:8181", "http://127.0.0.1:8181", "http://localhost:8081", "http://127.0.0.1:8081")
            .AllowAnyHeader().AllowAnyMethod()));
        b.Services.AddEndpointsApiExplorer();
        b.Services.AddSwaggerGen();
        b.Services.AddMemoryCache();
        b.Services.AddHttpClient("Groq").ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        b.Services.AddHttpClient<Markets>(c => c.Timeout = TimeSpan.FromSeconds(12))
            .ConfigurePrimaryHttpMessageHandler(() => new HttpClientHandler { AllowAutoRedirect = false });
        b.WebHost.ConfigureKestrel(k => k.Limits.MaxRequestBodySize = 65536);
        var app = b.Build();
        if (app.Environment.IsDevelopment()) { app.UseSwagger(); app.UseSwaggerUI(); }
        app.UseCors();
        app.UseRateLimiter();
        app.UseAuthentication();
        app.UseAuthorization();
        app.Use(async (ctx, next) =>
        {
            ctx.Response.Headers.CacheControl = "no-store";
            try { await next(); }
            catch (DbUpdateException) { ctx.Response.StatusCode = 409; await ctx.Response.WriteAsJsonAsync(new { error = "Record conflicts with saved data. Refresh and retry." }); }
        });
        app.MapGet("/health", async (Journal db) => await db.Database.CanConnectAsync() ? Results.Ok(new { ready = true }) : Results.StatusCode(503));
        var auth = app.MapGroup("/auth").RequireRateLimiting("auth");
        auth.MapPost("/register", (Credentials c, Journal db) => Authenticate(c, db, true, key));
        auth.MapPost("/login", (Credentials c, Journal db) => Authenticate(c, db, false, key));
        var api = app.MapGroup("/v1").RequireAuthorization();
        JournalRoutes.Map(api);
        Markets.Map(api);
        return app;
    }

    public record Credentials(string Email, string Password);
    static async Task<IResult> Authenticate(Credentials c, Journal db, bool register, SymmetricSecurityKey key)
    {
        var email = c.Email?.Trim().ToLowerInvariant();
        if (email is not { Length: > 3 and <= 254 } || !new System.ComponentModel.DataAnnotations.EmailAddressAttribute().IsValid(email)
            || c.Password is not { Length: >= 10 and <= 128 })
            return Results.BadRequest(new { error = "Enter a valid email and a password of 10–128 characters." });
        var user = await db.Users.SingleOrDefaultAsync(u => u.Email == email);
        var hasher = new PasswordHasher<User>();
        if (register)
        {
            if (user != null) return Results.Conflict(new { error = "Email already registered." });
            user = new User { Email = email, Trades = JournalRoutes.Demo() };
            user.PasswordHash = hasher.HashPassword(user, c.Password);
            db.Users.Add(user);
            await db.SaveChangesAsync();
        }
        else if (user == null || hasher.VerifyHashedPassword(user, user.PasswordHash, c.Password) == PasswordVerificationResult.Failed)
            return Results.Json(new { error = "Incorrect email or password." }, statusCode: 401);
        var token = new JwtSecurityToken("TradeTrack", "journal", [new("sub", user.Id.ToString())],
            expires: DateTime.UtcNow.AddHours(8), signingCredentials: new(key, SecurityAlgorithms.HmacSha256));
        return Results.Ok(new { token = new JwtSecurityTokenHandler().WriteToken(token) });
    }
}
