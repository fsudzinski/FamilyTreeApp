namespace FamilyTreeApp.Api.Dtos.Invites;
using System.ComponentModel.DataAnnotations;

public class InviteDto
{
    public Guid Id { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime ExpiresAt { get; set; }
    public DateTime? UsedAt { get; set; }
    public string? UsedByEmail { get; set; }
}

/// <summary>Returned only when an invite is created: the token can't be shown again later.</summary>
public class CreatedInviteDto : InviteDto
{
    public string Token { get; set; } = string.Empty;
}

public class CheckInviteDto
{
    [Required]
    [StringLength(200)]
    public string Token { get; set; } = string.Empty;
}
