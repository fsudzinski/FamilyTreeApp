namespace FamilyTreeApp.Api.Dtos.Auth;
using System.ComponentModel.DataAnnotations;

public class RegisterDto
{
    [Required]
    [EmailAddress]
    public string Email { get; set; } = string.Empty;

    [Required]
    [StringLength(100, MinimumLength = 8)]
    public string Password { get; set; } = string.Empty;

    /// <summary>Token from an invite link, or the one-time setup code for the first admin.</summary>
    [Required]
    [StringLength(200)]
    public string InviteToken { get; set; } = string.Empty;
}
