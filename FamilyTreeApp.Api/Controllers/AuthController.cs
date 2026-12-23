using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Dtos.Auth;
using FamilyTreeApp.Api.Dtos.Invites;
using FamilyTreeApp.Api.Entities;
using FamilyTreeApp.Api.Services.Auth;
using FamilyTreeApp.Api.Services.Invites;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Identity;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;

namespace FamilyTreeApp.Api.Controllers;

[ApiController]
[Route("api/auth")]
public class AuthController(
    UserManager<ApplicationUser> userManager,
    SignInManager<ApplicationUser> signInManager,
    RoleManager<IdentityRole> roleManager,
    AppDbContext dbContext,
    InviteService inviteService,
    AuthTokenService tokenService) : ControllerBase
{
    public const string AuthRateLimitPolicy = "auth";

    private readonly UserManager<ApplicationUser> _userManager = userManager;
    private readonly SignInManager<ApplicationUser> _signInManager = signInManager;
    private readonly RoleManager<IdentityRole> _roleManager = roleManager;
    private readonly AppDbContext _dbContext = dbContext;
    private readonly InviteService _inviteService = inviteService;
    private readonly AuthTokenService _tokenService = tokenService;

    [HttpPost("register")]
    [EnableRateLimiting(AuthRateLimitPolicy)]
    public async Task<IActionResult> Register(RegisterDto dto)
    {
        var inviteCheck = await _inviteService.CheckAsync(dto.InviteToken);
        if (inviteCheck == InviteCheckResult.Invalid)
        {
            return BadRequest(new { Message = "This invite link is invalid, expired or already used." });
        }

        var normalizedEmail = dto.Email.Trim().ToLowerInvariant();
        var existingUser = await _userManager.FindByEmailAsync(normalizedEmail);

        if (existingUser is not null)
        {
            return Conflict(new { Message = "Email is already registered." });
        }

        var user = new ApplicationUser
        {
            UserName = normalizedEmail,
            Email = normalizedEmail
        };

        // Creating the user and using up the invite happen together, or not at all.
        await using var transaction = await _dbContext.Database.BeginTransactionAsync();

        var result = await _userManager.CreateAsync(user, dto.Password);
        if (!result.Succeeded)
        {
            return BadRequest(result.Errors.Select(e => e.Description));
        }

        var roles = new List<string>();
        if (inviteCheck == InviteCheckResult.SetupCode)
        {
            if (!await _roleManager.RoleExistsAsync(InviteService.AdminRole))
            {
                await _roleManager.CreateAsync(new IdentityRole(InviteService.AdminRole));
            }
            await _userManager.AddToRoleAsync(user, InviteService.AdminRole);
            roles.Add(InviteService.AdminRole);
        }
        else if (!await _inviteService.TryConsumeAsync(dto.InviteToken, user.Id))
        {
            await transaction.RollbackAsync();
            return BadRequest(new { Message = "This invite link is invalid, expired or already used." });
        }

        await transaction.CommitAsync();

        _tokenService.SetCookie(Response, _tokenService.CreateToken(user.Id, normalizedEmail, roles));

        return CreatedAtAction(nameof(Me), null, ToDto(user, roles));
    }

    /// <summary>Lets the register page tell the visitor up front whether their link still works.</summary>
    [HttpPost("check-invite")]
    [EnableRateLimiting(AuthRateLimitPolicy)]
    public async Task<IActionResult> CheckInvite(CheckInviteDto dto)
    {
        var result = await _inviteService.CheckAsync(dto.Token);
        return Ok(new { Valid = result != InviteCheckResult.Invalid });
    }

    [HttpPost("login")]
    [EnableRateLimiting(AuthRateLimitPolicy)]
    public async Task<IActionResult> Login(LoginDto dto)
    {
        var normalizedEmail = dto.Email.Trim().ToLowerInvariant();
        var user = await _userManager.FindByEmailAsync(normalizedEmail);

        if (user is null)
        {
            return Unauthorized(new { Message = "Invalid email or password." });
        }

        // Counts failed attempts and locks the account for a while after too many.
        var result = await _signInManager.CheckPasswordSignInAsync(user, dto.Password, lockoutOnFailure: true);
        if (result.IsLockedOut)
        {
            return StatusCode(StatusCodes.Status429TooManyRequests,
                new { Message = "Too many failed sign-in attempts. Try again in a few minutes." });
        }
        if (!result.Succeeded)
        {
            return Unauthorized(new { Message = "Invalid email or password." });
        }

        var roles = await _userManager.GetRolesAsync(user);
        _tokenService.SetCookie(Response, _tokenService.CreateToken(user.Id, user.Email ?? normalizedEmail, roles));

        return Ok(ToDto(user, roles));
    }

    [HttpGet("me")]
    [Authorize]
    public async Task<IActionResult> Me()
    {
        var userId = User.FindFirstValue(JwtRegisteredClaimNames.Sub);
        if (string.IsNullOrWhiteSpace(userId))
        {
            return Unauthorized();
        }

        var user = await _userManager.FindByIdAsync(userId);
        if (user is null)
        {
            return Unauthorized();
        }

        return Ok(ToDto(user, await _userManager.GetRolesAsync(user)));
    }

    // No [Authorize]: clearing the cookie should also work when the token has already expired.
    [HttpPost("logout")]
    public IActionResult Logout()
    {
        _tokenService.ClearCookie(Response);
        return NoContent();
    }

    private static AuthUserDto ToDto(ApplicationUser user, IEnumerable<string> roles) => new()
    {
        Id = user.Id,
        Email = user.Email ?? string.Empty,
        IsAdmin = roles.Contains(InviteService.AdminRole)
    };
}
