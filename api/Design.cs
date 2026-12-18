using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Design;

public class Design : IDesignTimeDbContextFactory<Journal>
{
    public Journal CreateDbContext(string[] args) => new(new DbContextOptionsBuilder<Journal>()
        .UseSqlServer(Environment.GetEnvironmentVariable("ConnectionStrings__Journal") ?? "Server=localhost;Database=TradeTrack;Integrated Security=true")
        .Options, new HttpContextAccessor());
}
