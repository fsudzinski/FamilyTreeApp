using System.Security.Cryptography;
using System.Text;
using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Dtos.Invites;
using FamilyTreeApp.Api.Entities;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace FamilyTreeApp.Api.Services.Invites;

public class RegistrationOptions
{
    public const string SectionName = "Registration";

    /// <summary>
    /// One-time code that lets the first admin register without an invite. It only works while
    /// no admin exists, so it can stay in the configuration afterwards without opening sign-ups.
    /// </summary>
    public string? SetupCode { get; set; }
}

public enum InviteCheckResult
{
    Invalid,
    Invite,
    SetupCode,
}

public class InviteService(AppDbContext dbContext, IOptions<RegistrationOptions> registrationOptions, TimeProvider timeProvider)
{
    public const string AdminRole = "Admin";
    public static readonly TimeSpan InviteLifetime = TimeSpan.FromDays(7);
    /// <summary>Shorter setup codes are ignored, so a weak placeholder can't open registration.</summary>
    public const int MinSetupCodeLength = 16;

    private readonly AppDbContext _dbContext = dbContext;
    private readonly RegistrationOptions _registration = registrationOptions.Value;
    private readonly TimeProvider _time = timeProvider;

    private DateTime Now => _time.GetUtcNow().UtcDateTime;

    public async Task<CreatedInviteDto> CreateAsync(string userId)
    {
        var token = Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
        var invite = new Invite
        {
            Id = Guid.NewGuid(),
            TokenHash = Hash(token),
            CreatedByUserId = userId,
            CreatedAt = Now,
            ExpiresAt = Now.Add(InviteLifetime),
        };

        _dbContext.Invites.Add(invite);
        await _dbContext.SaveChangesAsync();

        return new CreatedInviteDto
        {
            Id = invite.Id,
            CreatedAt = invite.CreatedAt,
            ExpiresAt = invite.ExpiresAt,
            Token = token,
        };
    }

    public Task<List<InviteDto>> ListAsync(string userId) =>
        _dbContext.Invites
            .Where(i => i.CreatedByUserId == userId)
            .OrderByDescending(i => i.CreatedAt)
            .Select(i => new InviteDto
            {
                Id = i.Id,
                CreatedAt = i.CreatedAt,
                ExpiresAt = i.ExpiresAt,
                UsedAt = i.UsedAt,
                UsedByEmail = i.UsedByUser == null ? null : i.UsedByUser.Email,
            })
            .ToListAsync();

    /// <summary>Deletes an invite that hasn't been used yet. Used invites stay as a record of who joined.</summary>
    public async Task<bool> RevokeAsync(string userId, Guid inviteId)
    {
        var invite = await _dbContext.Invites
            .FirstOrDefaultAsync(i => i.Id == inviteId && i.CreatedByUserId == userId && i.UsedAt == null);
        if (invite is null) return false;

        _dbContext.Invites.Remove(invite);
        await _dbContext.SaveChangesAsync();
        return true;
    }

    public async Task<InviteCheckResult> CheckAsync(string token)
    {
        if (string.IsNullOrWhiteSpace(token)) return InviteCheckResult.Invalid;

        if (await IsSetupCodeAsync(token)) return InviteCheckResult.SetupCode;

        var hash = Hash(token.Trim());
        var now = Now;
        var valid = await _dbContext.Invites
            .AnyAsync(i => i.TokenHash == hash && i.UsedAt == null && i.ExpiresAt > now);

        return valid ? InviteCheckResult.Invite : InviteCheckResult.Invalid;
    }

    /// <summary>
    /// Marks the invite as used by the new user. Returns false if it was used or expired in the
    /// meantime (e.g. two people registering with the same link at once).
    /// </summary>
    public async Task<bool> TryConsumeAsync(string token, string userId)
    {
        var hash = Hash(token.Trim());
        var now = Now;
        var affected = await _dbContext.Invites
            .Where(i => i.TokenHash == hash && i.UsedAt == null && i.ExpiresAt > now)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(i => i.UsedAt, now)
                .SetProperty(i => i.UsedByUserId, userId));

        return affected == 1;
    }

    private async Task<bool> IsSetupCodeAsync(string token)
    {
        var setupCode = _registration.SetupCode?.Trim();
        if (string.IsNullOrEmpty(setupCode) || setupCode.Length < MinSetupCodeLength) return false;

        var matches = CryptographicOperations.FixedTimeEquals(
            SHA256.HashData(Encoding.UTF8.GetBytes(token.Trim())),
            SHA256.HashData(Encoding.UTF8.GetBytes(setupCode)));
        if (!matches) return false;

        var adminExists = await _dbContext.UserRoles
            .Join(_dbContext.Roles, ur => ur.RoleId, r => r.Id, (_, r) => r.NormalizedName)
            .AnyAsync(name => name == AdminRole.ToUpperInvariant());

        return !adminExists;
    }

    public static string Hash(string token) =>
        Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    private static string Base64UrlEncode(byte[] bytes) =>
        Convert.ToBase64String(bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_');
}
