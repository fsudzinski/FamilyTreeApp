using System.Threading.RateLimiting;
using Microsoft.EntityFrameworkCore;
using FamilyTreeApp.Api.Controllers;
using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Services.Auth;
using FamilyTreeApp.Api.Services.Invites;
using FamilyTreeApp.Api.Services.Relationships;
using FamilyTreeApp.Api.Services.TreeComparison;
using FamilyTreeApp.Api.Entities;
using Microsoft.AspNetCore.Identity;
using Microsoft.IdentityModel.Tokens;
using FamilyTreeApp.Api.Services.CurrentUser;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using FamilyTreeApp.Api.Dtos.TreeComparison;

var builder = WebApplication.CreateBuilder(args);

var jwtOptions = builder.Configuration.GetSection(JwtOptions.SectionName).Get<JwtOptions>() ?? new JwtOptions();

builder.Services.Configure<JwtOptions>(builder.Configuration.GetSection(JwtOptions.SectionName));
builder.Services.Configure<AuthCookieOptions>(builder.Configuration.GetSection(AuthCookieOptions.SectionName));
builder.Services.Configure<RegistrationOptions>(builder.Configuration.GetSection(RegistrationOptions.SectionName));

// Add services to the container.
builder.Services.AddEndpointsApiExplorer();
builder.Services.AddControllers();
builder.Services.AddSwaggerGen();
builder.Services.AddDbContext<AppDbContext>(options =>
{
    options.UseNpgsql(
        builder.Configuration.GetConnectionString("DefaultConnection"));
});
builder.Services.AddSingleton(TimeProvider.System);
builder.Services.AddScoped<IRelationshipService, RelationshipService>();
builder.Services.AddScoped<InviteService>();
builder.Services.AddSingleton<AuthTokenService>();
builder.Services.AddIdentity<ApplicationUser, IdentityRole>(options =>
    {
        options.Lockout.AllowedForNewUsers = true;
        options.Lockout.MaxFailedAccessAttempts = 5;
        options.Lockout.DefaultLockoutTimeSpan = TimeSpan.FromMinutes(15);
        options.Password.RequiredLength = 8;
    })
    .AddEntityFrameworkStores<AppDbContext>()
    .AddDefaultTokenProviders();
builder.Services.AddAuthentication(options =>
    {
        options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
        options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
    })
    .AddJwtBearer(options =>
    {
        options.MapInboundClaims = false;

        options.TokenValidationParameters =
            new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidateAudience = true,
                ValidateLifetime = true,
                ValidateIssuerSigningKey = true,
                ClockSkew = TimeSpan.FromMinutes(1),

                ValidIssuer = jwtOptions.Issuer,
                ValidAudience = jwtOptions.Audience,
                IssuerSigningKey = AuthTokenService.SigningKey(jwtOptions.Key),
                RoleClaimType = AuthCookieOptions.RoleClaimType,
            };

        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                context.Token = context.Request.Cookies[AuthCookieOptions.CookieName];
                return Task.CompletedTask;
            },
            // Sliding session: once half of the token's lifetime has passed, send a fresh one,
            // so the user stays signed in while they keep using the app.
            OnTokenValidated = context =>
            {
                if (context.Principal is not null)
                {
                    var tokens = context.HttpContext.RequestServices.GetRequiredService<AuthTokenService>();
                    if (context.SecurityToken.ValidTo - DateTime.UtcNow < tokens.SessionLifetime / 2)
                    {
                        tokens.SetCookie(context.Response, tokens.RenewToken(context.Principal));
                    }
                }
                return Task.CompletedTask;
            },
        };
    });
builder.Services.AddAuthorization();
builder.Services.AddHttpContextAccessor();
builder.Services.AddScoped<IUserContext, UserContext>();
builder.Services.AddCors(options =>
{
    options.AddPolicy("DevCors", policy =>
    {
        policy
            .WithOrigins("http://localhost:5173")
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials();
    });
});
builder.Services.AddScoped<IFamilyTreeComparisonService, FamilyTreeComparisonService>();

// Login, register and invite checks: a few attempts per minute per IP address.
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    options.AddPolicy(AuthController.AuthRateLimitPolicy, context =>
        RateLimitPartition.GetFixedWindowLimiter(
            context.Connection.RemoteIpAddress?.ToString() ?? "unknown",
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = 10,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0,
            }));
});

var app = builder.Build();

// Configure the HTTP request pipeline.
if (app.Environment.IsDevelopment())
{
    app.UseSwagger();
    app.UseSwaggerUI();
}

app.UseHttpsRedirection();

app.UseCors("DevCors");

app.UseRateLimiter();

app.UseAuthentication();
app.UseAuthorization();

app.MapControllers();

app.Run();
