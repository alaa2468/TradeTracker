using System;
using Microsoft.EntityFrameworkCore.Migrations;

#nullable disable

namespace TradeTrack.Migrations
{
    /// <inheritdoc />
    public partial class Initial : Migration
    {
        /// <inheritdoc />
        protected override void Up(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.CreateTable(
                name: "Users",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    Email = table.Column<string>(type: "nvarchar(254)", maxLength: 254, nullable: false),
                    PasswordHash = table.Column<string>(type: "nvarchar(max)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Users", x => x.Id);
                });

            migrationBuilder.CreateTable(
                name: "AiCache",
                columns: table => new
                {
                    UserId = table.Column<int>(type: "int", nullable: false),
                    Market = table.Column<string>(type: "nvarchar(48)", maxLength: 48, nullable: false),
                    ExpiresAt = table.Column<long>(type: "bigint", nullable: false),
                    Proposal = table.Column<string>(type: "nvarchar(max)", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AiCache", x => new { x.UserId, x.Market });
                    table.ForeignKey(
                        name: "FK_AiCache_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "AiUsage",
                columns: table => new
                {
                    UserId = table.Column<int>(type: "int", nullable: false),
                    Day = table.Column<DateOnly>(type: "date", nullable: false),
                    Calls = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_AiUsage", x => new { x.UserId, x.Day });
                    table.ForeignKey(
                        name: "FK_AiUsage_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "CoachPreferences",
                columns: table => new
                {
                    UserId = table.Column<int>(type: "int", nullable: false),
                    FrequentTrades = table.Column<int>(type: "int", nullable: false),
                    WindowMinutes = table.Column<int>(type: "int", nullable: false),
                    ConsecutiveLosses = table.Column<int>(type: "int", nullable: false),
                    LongSessionMinutes = table.Column<int>(type: "int", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CoachPreferences", x => x.UserId);
                    table.ForeignKey(
                        name: "FK_CoachPreferences_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "TradingSessions",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    UserId = table.Column<int>(type: "int", nullable: false),
                    Start_time = table.Column<DateTime>(type: "datetime2", nullable: false),
                    End_time = table.Column<DateTime>(type: "datetime2", nullable: true),
                    Duration = table.Column<double>(type: "float", nullable: true),
                    Status = table.Column<string>(type: "nvarchar(10)", maxLength: 10, nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_TradingSessions", x => x.Id);
                    table.UniqueConstraint("AK_TradingSessions_UserId_Id", x => new { x.UserId, x.Id });
                    table.CheckConstraint("CK_Session", "(Status='active' AND End_time IS NULL AND Duration IS NULL) OR (Status='completed' AND End_time IS NOT NULL AND End_time>=Start_time AND Duration IS NOT NULL AND Duration>=0)");
                    table.ForeignKey(
                        name: "FK_TradingSessions_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "CoachStates",
                columns: table => new
                {
                    Session_id = table.Column<int>(type: "int", nullable: false),
                    UserId = table.Column<int>(type: "int", nullable: false),
                    Dismissed_key = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Break_until = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_CoachStates", x => x.Session_id);
                    table.ForeignKey(
                        name: "FK_CoachStates_TradingSessions_UserId_Session_id",
                        columns: x => new { x.UserId, x.Session_id },
                        principalTable: "TradingSessions",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_CoachStates_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "SessionCheckIns",
                columns: table => new
                {
                    Session_id = table.Column<int>(type: "int", nullable: false),
                    Phase = table.Column<string>(type: "nvarchar(6)", maxLength: 6, nullable: false),
                    UserId = table.Column<int>(type: "int", nullable: false),
                    Mood = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Stress = table.Column<int>(type: "int", nullable: false),
                    Notes = table.Column<string>(type: "nvarchar(1000)", maxLength: 1000, nullable: false),
                    Recorded_at = table.Column<DateTime>(type: "datetime2", nullable: false)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_SessionCheckIns", x => new { x.Session_id, x.Phase });
                    table.CheckConstraint("CK_Check", "Stress BETWEEN 1 AND 5 AND Phase IN ('before','after')");
                    table.ForeignKey(
                        name: "FK_SessionCheckIns_TradingSessions_UserId_Session_id",
                        columns: x => new { x.UserId, x.Session_id },
                        principalTable: "TradingSessions",
                        principalColumns: new[] { "UserId", "Id" },
                        onDelete: ReferentialAction.Cascade);
                    table.ForeignKey(
                        name: "FK_SessionCheckIns_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id");
                });

            migrationBuilder.CreateTable(
                name: "Trades",
                columns: table => new
                {
                    Id = table.Column<int>(type: "int", nullable: false)
                        .Annotation("SqlServer:Identity", "1, 1"),
                    UserId = table.Column<int>(type: "int", nullable: false),
                    Session_id = table.Column<int>(type: "int", nullable: true),
                    IsDemo = table.Column<int>(type: "int", nullable: false),
                    Instrument = table.Column<string>(type: "nvarchar(60)", maxLength: 60, nullable: false),
                    Direction = table.Column<string>(type: "nvarchar(4)", maxLength: 4, nullable: false),
                    EntryPrice = table.Column<decimal>(type: "decimal(24,10)", precision: 24, scale: 10, nullable: false),
                    ExitPrice = table.Column<decimal>(type: "decimal(24,10)", precision: 24, scale: 10, nullable: false),
                    PositionSize = table.Column<decimal>(type: "decimal(24,10)", precision: 24, scale: 10, nullable: false),
                    Pnl = table.Column<decimal>(type: "decimal(24,10)", precision: 24, scale: 10, nullable: false),
                    Session = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Strategy = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Emotion = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    DurationMinutes = table.Column<int>(type: "int", nullable: false),
                    TradeDate = table.Column<DateOnly>(type: "date", nullable: false),
                    Notes = table.Column<string>(type: "nvarchar(max)", nullable: false),
                    Timestamp = table.Column<DateTime>(type: "datetime2", nullable: true)
                },
                constraints: table =>
                {
                    table.PrimaryKey("PK_Trades", x => x.Id);
                    table.CheckConstraint("CK_Trade", "EntryPrice > 0 AND ExitPrice > 0 AND PositionSize > 0 AND DurationMinutes >= 0 AND Direction IN ('BUY','SELL') AND ((IsDemo=1 AND Session_id IS NULL) OR (IsDemo=0 AND Session_id IS NOT NULL AND [Timestamp] IS NOT NULL))");
                    table.ForeignKey(
                        name: "FK_Trades_TradingSessions_UserId_Session_id",
                        columns: x => new { x.UserId, x.Session_id },
                        principalTable: "TradingSessions",
                        principalColumns: new[] { "UserId", "Id" });
                    table.ForeignKey(
                        name: "FK_Trades_Users_UserId",
                        column: x => x.UserId,
                        principalTable: "Users",
                        principalColumn: "Id",
                        onDelete: ReferentialAction.Cascade);
                });

            migrationBuilder.CreateIndex(
                name: "IX_CoachStates_UserId_Session_id",
                table: "CoachStates",
                columns: new[] { "UserId", "Session_id" });

            migrationBuilder.CreateIndex(
                name: "IX_SessionCheckIns_UserId_Session_id",
                table: "SessionCheckIns",
                columns: new[] { "UserId", "Session_id" });

            migrationBuilder.CreateIndex(
                name: "IX_Trades_UserId_Session_id",
                table: "Trades",
                columns: new[] { "UserId", "Session_id" });

            migrationBuilder.CreateIndex(
                name: "IX_TradingSessions_UserId",
                table: "TradingSessions",
                column: "UserId",
                unique: true,
                filter: "[Status] = 'active'");

            migrationBuilder.CreateIndex(
                name: "IX_Users_Email",
                table: "Users",
                column: "Email",
                unique: true);
        }

        /// <inheritdoc />
        protected override void Down(MigrationBuilder migrationBuilder)
        {
            migrationBuilder.DropTable(
                name: "AiCache");

            migrationBuilder.DropTable(
                name: "AiUsage");

            migrationBuilder.DropTable(
                name: "CoachPreferences");

            migrationBuilder.DropTable(
                name: "CoachStates");

            migrationBuilder.DropTable(
                name: "SessionCheckIns");

            migrationBuilder.DropTable(
                name: "Trades");

            migrationBuilder.DropTable(
                name: "TradingSessions");

            migrationBuilder.DropTable(
                name: "Users");
        }
    }
}
