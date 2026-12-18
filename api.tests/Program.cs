using Microsoft.EntityFrameworkCore;
using System.Security.Cryptography;

// Only this test executable references the SQLite provider.
var builder = WebApplication.CreateBuilder(args);
builder.Configuration["JWT_KEY"] = Convert.ToHexString(RandomNumberGenerator.GetBytes(48));
builder.WebHost.UseUrls("http://127.0.0.1:3101");
var file = Environment.GetEnvironmentVariable("TT_TEST_FILE") ?? Path.Combine(Path.GetTempPath(), $"tt-{Guid.NewGuid()}.db");
var app = Server.Create(builder, o => o.UseSqlite(new Microsoft.Data.Sqlite.SqliteConnectionStringBuilder { DataSource=file }.ToString()));
using (var scope=app.Services.CreateScope())
    await scope.ServiceProvider.GetRequiredService<Journal>().Database.EnsureCreatedAsync();
await app.RunAsync();
