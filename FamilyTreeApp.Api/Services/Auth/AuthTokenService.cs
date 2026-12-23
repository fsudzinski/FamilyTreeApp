using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Text;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

namespace FamilyTreeApp.Api.Services.Auth;

public class JwtOptions
{
    public const string SectionName = "Jwt";
    /// <summary>Minimum key length in bytes for HMAC-SHA256.</summary>
    public const int MinKeyBytes = 32;

    public string Key { get; set; } = string.Empty;
    public string Issuer { get; set; } = string.Empty;
    public string Audience { get; set; } = string.Empty;
}

public class AuthCookieOptions
{
    public const string SectionName = "Auth";
    public const string CookieName = "auth_token";
    public const string RoleClaimType = "role";

    /// <summary>Send the cookie only over HTTPS. Must be true in production; false for local http.</summary>
    public bool CookieSecure { get; set; } = true;

    /// <summary>How long a session lasts without activity. It is renewed while the app is used.</summary>
    public double SessionHours { get; set; } = 8;
}

/// <summary>Creates the signed session token and writes it to (or clears) the HTTP-only cookie.</summary>
public class AuthTokenService(IOptions<JwtOptions> jwtOptions, IOptions<AuthCookieOptions> cookieOptions)
{
    private readonly JwtOptions _jwt = jwtOptions.Value;
    private readonly AuthCookieOptions _cookie = cookieOptions.Value;

    public TimeSpan SessionLifetime => TimeSpan.FromHours(_cookie.SessionHours);

    public static SymmetricSecurityKey SigningKey(string key) => new(Encoding.UTF8.GetBytes(key));

    public string CreateToken(string userId, string email, IEnumerable<string> roles)
    {
        var claims = new List<Claim>
        {
            new(JwtRegisteredClaimNames.Sub, userId),
            new(JwtRegisteredClaimNames.Email, email),
            new(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString()),
        };
        claims.AddRange(roles.Select(role => new Claim(AuthCookieOptions.RoleClaimType, role)));

        var token = new JwtSecurityToken(
            _jwt.Issuer,
            _jwt.Audience,
            claims,
            expires: DateTime.UtcNow.Add(SessionLifetime),
            signingCredentials: new SigningCredentials(SigningKey(_jwt.Key), SecurityAlgorithms.HmacSha256));

        return new JwtSecurityTokenHandler().WriteToken(token);
    }

    /// <summary>Issues a fresh token with the same user and roles as the current one.</summary>
    public string RenewToken(ClaimsPrincipal principal) =>
        CreateToken(
            principal.FindFirstValue(JwtRegisteredClaimNames.Sub) ?? string.Empty,
            principal.FindFirstValue(JwtRegisteredClaimNames.Email) ?? string.Empty,
            principal.FindAll(AuthCookieOptions.RoleClaimType).Select(c => c.Value));

    public void SetCookie(HttpResponse response, string token) =>
        response.Cookies.Append(AuthCookieOptions.CookieName, token, BuildCookieOptions(DateTime.UtcNow.Add(SessionLifetime)));

    public void ClearCookie(HttpResponse response) =>
        response.Cookies.Delete(AuthCookieOptions.CookieName, BuildCookieOptions(expires: null));

    private CookieOptions BuildCookieOptions(DateTime? expires) => new()
    {
        HttpOnly = true,
        Secure = _cookie.CookieSecure,
        SameSite = SameSiteMode.Strict,
        Path = "/",
        Expires = expires,
    };
}
