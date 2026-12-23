using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Entities;
using FamilyTreeApp.Api.Services.Invites;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace FamilyTreeApp.Tests.Services.Invites;

public class InviteServiceTests
{
    private const string AdminId = "admin-user";
    private const string SetupCode = "a-long-enough-setup-code";

    private class FakeTime(DateTimeOffset now) : TimeProvider
    {
        public DateTimeOffset Now { get; set; } = now;
        public override DateTimeOffset GetUtcNow() => Now;
    }

    private readonly FakeTime _time = new(new DateTimeOffset(2026, 12, 1, 12, 0, 0, TimeSpan.Zero));

    private static AppDbContext CreateDbContext()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options;

        var db = new AppDbContext(options);
        db.Users.Add(new ApplicationUser { Id = AdminId, Email = "admin@example.com", UserName = "admin@example.com" });
        db.SaveChanges();
        return db;
    }

    private InviteService CreateService(AppDbContext db, string? setupCode = SetupCode) =>
        new(db, Options.Create(new RegistrationOptions { SetupCode = setupCode }), _time);

    private static void MakeAdmin(AppDbContext db, string userId)
    {
        var role = new IdentityRole(InviteService.AdminRole) { NormalizedName = InviteService.AdminRole.ToUpperInvariant() };
        db.Roles.Add(role);
        db.UserRoles.Add(new IdentityUserRole<string> { RoleId = role.Id, UserId = userId });
        db.SaveChanges();
    }

    [Fact]
    public async Task CreatedInvite_IsValid_AndOnlyItsHashIsStored()
    {
        var db = CreateDbContext();
        var service = CreateService(db);

        var invite = await service.CreateAsync(AdminId);

        Assert.Equal(InviteCheckResult.Invite, await service.CheckAsync(invite.Token));
        var stored = await db.Invites.SingleAsync();
        Assert.NotEqual(invite.Token, stored.TokenHash);
        Assert.Equal(InviteService.Hash(invite.Token), stored.TokenHash);
        Assert.Equal(_time.Now.UtcDateTime.Add(InviteService.InviteLifetime), stored.ExpiresAt);
    }

    [Fact]
    public async Task Invite_IsInvalid_AfterItExpires()
    {
        var db = CreateDbContext();
        var service = CreateService(db);
        var invite = await service.CreateAsync(AdminId);

        _time.Now = _time.Now.Add(InviteService.InviteLifetime).AddMinutes(1);

        Assert.Equal(InviteCheckResult.Invalid, await service.CheckAsync(invite.Token));
    }

    [Fact]
    public async Task Invite_IsInvalid_OnceUsed()
    {
        var db = CreateDbContext();
        var service = CreateService(db);
        var invite = await service.CreateAsync(AdminId);

        var stored = await db.Invites.SingleAsync();
        stored.UsedAt = _time.Now.UtcDateTime;
        await db.SaveChangesAsync();

        Assert.Equal(InviteCheckResult.Invalid, await service.CheckAsync(invite.Token));
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("not-a-real-token")]
    public async Task UnknownToken_IsInvalid(string token)
    {
        var db = CreateDbContext();
        var service = CreateService(db);
        await service.CreateAsync(AdminId);

        Assert.Equal(InviteCheckResult.Invalid, await service.CheckAsync(token));
    }

    [Fact]
    public async Task SetupCode_Works_OnlyWhileThereIsNoAdmin()
    {
        var db = CreateDbContext();
        var service = CreateService(db);

        Assert.Equal(InviteCheckResult.SetupCode, await service.CheckAsync(SetupCode));

        MakeAdmin(db, AdminId);

        Assert.Equal(InviteCheckResult.Invalid, await service.CheckAsync(SetupCode));
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("short")]
    public async Task MissingOrShortSetupCode_NeverOpensRegistration(string? setupCode)
    {
        var db = CreateDbContext();
        var service = CreateService(db, setupCode);

        Assert.Equal(InviteCheckResult.Invalid, await service.CheckAsync(setupCode ?? ""));
    }

    [Fact]
    public async Task Revoke_RemovesOwnUnusedInvite_Only()
    {
        var db = CreateDbContext();
        var service = CreateService(db);
        var invite = await service.CreateAsync(AdminId);

        Assert.False(await service.RevokeAsync("someone-else", invite.Id));
        Assert.True(await service.RevokeAsync(AdminId, invite.Id));
        Assert.Equal(InviteCheckResult.Invalid, await service.CheckAsync(invite.Token));
    }

    [Fact]
    public async Task Revoke_KeepsUsedInvite()
    {
        var db = CreateDbContext();
        var service = CreateService(db);
        var invite = await service.CreateAsync(AdminId);
        var stored = await db.Invites.SingleAsync();
        stored.UsedAt = _time.Now.UtcDateTime;
        await db.SaveChangesAsync();

        Assert.False(await service.RevokeAsync(AdminId, invite.Id));
        Assert.Single(await service.ListAsync(AdminId));
    }
}
