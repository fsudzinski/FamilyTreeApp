namespace FamilyTreeApp.Api.Entities;

/// <summary>A single-use link that lets someone create an account.</summary>
public class Invite
{
    public Guid Id { get; set; }

    /// <summary>SHA-256 of the token in the link. The token itself is never stored.</summary>
    public string TokenHash { get; set; } = string.Empty;

    public string CreatedByUserId { get; set; } = string.Empty;
    public ApplicationUser CreatedByUser { get; set; } = null!;

    public DateTime CreatedAt { get; set; }
    public DateTime ExpiresAt { get; set; }

    public DateTime? UsedAt { get; set; }
    public string? UsedByUserId { get; set; }
    public ApplicationUser? UsedByUser { get; set; }
}
