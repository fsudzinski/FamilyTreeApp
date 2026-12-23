using FamilyTreeApp.Api.Services.CurrentUser;
using FamilyTreeApp.Api.Services.Invites;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace FamilyTreeApp.Api.Controllers;

/// <summary>Invite links for new accounts. Only admins can create them.</summary>
[ApiController]
[Route("api/invites")]
[Authorize(Roles = InviteService.AdminRole)]
public class InvitesController(InviteService inviteService, IUserContext userContext) : ControllerBase
{
    private readonly InviteService _inviteService = inviteService;
    private readonly IUserContext _userContext = userContext;

    [HttpGet]
    public async Task<IActionResult> GetInvites() =>
        Ok(await _inviteService.ListAsync(_userContext.UserId));

    [HttpPost]
    public async Task<IActionResult> CreateInvite()
    {
        var invite = await _inviteService.CreateAsync(_userContext.UserId);
        return StatusCode(StatusCodes.Status201Created, invite);
    }

    [HttpDelete("{id:guid}")]
    public async Task<IActionResult> RevokeInvite(Guid id) =>
        await _inviteService.RevokeAsync(_userContext.UserId, id) ? NoContent() : NotFound();
}
