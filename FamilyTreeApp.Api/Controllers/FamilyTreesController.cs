using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Dtos.FamilyTrees;
using FamilyTreeApp.Api.Dtos.Persons;
using FamilyTreeApp.Api.Dtos.TreeComparison;
using FamilyTreeApp.Api.Entities;
using FamilyTreeApp.Api.Services.CurrentUser;
using FamilyTreeApp.Api.Services.Relationships;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace FamilyTreeApp.Api.Controllers;

[ApiController]
[Route("api/familytrees")]
public class FamilyTreesController(AppDbContext dbContext, IUserContext userContext, IFamilyTreeComparisonService comparisonService) : ControllerBase
{
    private readonly AppDbContext _dbContext = dbContext;
    private readonly IUserContext _userContext = userContext;
    private readonly IFamilyTreeComparisonService _comparisonService = comparisonService;

    [HttpPost]
    [Authorize]
    public async Task<IActionResult> CreateFamilyTree(CreateFamilyTreeDto dto)
    {
        var userId = _userContext.UserId;

        // TODO exception if user has been deleted but token is still valid?

        var familyTree = new FamilyTree
        {
            Id = Guid.NewGuid(),
            Name = dto.Name.Trim(),
            Visibility = dto.Visibility,
            OwnerId = userId
        };

        _dbContext.FamilyTrees.Add(familyTree);
        await _dbContext.SaveChangesAsync();

        var result = new FamilyTreeDto
        {
            Id = familyTree.Id,
            Name = familyTree.Name,
            OwnerId = familyTree.OwnerId,
            Visibility = familyTree.Visibility
        };

        return CreatedAtAction(
            nameof(GetFamilyTreeById),
            new { id = familyTree.Id },
            result
        );
    }

    /// <summary>Creates a tree with all its people and parent-child links in one save.</summary>
    [HttpPost("merged")]
    [Authorize]
    public async Task<IActionResult> CreateMergedFamilyTree(CreateMergedFamilyTreeDto dto)
    {
        var userId = _userContext.UserId;

        if (dto.People.Select(p => p.Key).Distinct().Count() != dto.People.Count)
            return BadRequest(new { Message = "Each person must have a unique key." });

        var personIds = dto.People.ToDictionary(p => p.Key, _ => Guid.NewGuid());

        var pairs = dto.Relationships
            .Select(r => (r.ParentKey, r.ChildKey))
            .Distinct()
            .ToList();

        if (pairs.Any(p => !personIds.ContainsKey(p.ParentKey) || !personIds.ContainsKey(p.ChildKey)))
            return BadRequest(new { Message = "A connection refers to a person who is not in the tree." });

        if (pairs.Any(p => p.ParentKey == p.ChildKey))
            return BadRequest(new { Message = "Can't be related to self." });

        if (pairs.GroupBy(p => p.ChildKey).Any(g => g.Count() > 2))
            return BadRequest(new { Message = "A person can't have more than 2 parents." });

        if (new DFSCycleDetector(pairs).HasCycle())
            return BadRequest(new { Message = "A person cannot become it's own ancestor" });

        var familyTree = new FamilyTree
        {
            Id = Guid.NewGuid(),
            Name = dto.Name.Trim(),
            Visibility = dto.Visibility,
            OwnerId = userId
        };

        _dbContext.FamilyTrees.Add(familyTree);
        _dbContext.Persons.AddRange(dto.People.Select(p => new Person
        {
            Id = personIds[p.Key],
            FirstName = p.FirstName.Trim(),
            LastName = p.LastName.Trim(),
            BirthYear = p.BirthYear,
            DeathYear = p.DeathYear,
            BirthSurname = Person.NormalizeOptionalName(p.BirthSurname),
            PositionX = p.PositionX,
            PositionY = p.PositionY,
            FamilyTreeId = familyTree.Id
        }));
        _dbContext.ParentChildRelationships.AddRange(pairs.Select(p => new ParentChild
        {
            ParentId = personIds[p.ParentKey],
            ChildId = personIds[p.ChildKey]
        }));

        // A single SaveChanges runs in one transaction: either the whole tree is saved or nothing is.
        await _dbContext.SaveChangesAsync();

        var result = new MergedFamilyTreeDto
        {
            Tree = new FamilyTreeDto
            {
                Id = familyTree.Id,
                Name = familyTree.Name,
                OwnerId = familyTree.OwnerId,
                Visibility = familyTree.Visibility
            },
            PersonIds = personIds
        };

        return CreatedAtAction(nameof(GetFamilyTreeById), new { id = familyTree.Id }, result);
    }

    [HttpGet]
    [Authorize]
    public async Task<IActionResult> GetFamilyTrees()
    {
        var userId = _userContext.UserId;
        
        var familytrees = await _dbContext.FamilyTrees
        .Where(ft => ft.OwnerId == userId)
        .Select(ft => new FamilyTreeDto
        {
            Id = ft.Id,
            Name = ft.Name,
            OwnerId = ft.OwnerId,
            Visibility = ft.Visibility
        })
        .ToListAsync();

        return Ok(familytrees);
    }

    [HttpGet("{id:guid}")]
    [Authorize]
    public async Task<IActionResult> GetFamilyTreeById(Guid id)
    {
        var userId = _userContext.UserId;
        
        var familyTree = await _dbContext.FamilyTrees
        .Where(ft => ft.Id == id && ft.OwnerId == userId)
        .Select(ft => new FamilyTreeDto
        {
            Id = ft.Id,
            Name = ft.Name,
            OwnerId = ft.OwnerId,
            Visibility = ft.Visibility
        })
        .FirstOrDefaultAsync();

        if (familyTree is null)
            return NotFound();

        return Ok(familyTree);
    }

    [HttpDelete("{id:guid}")]
    [Authorize]
    public async Task<IActionResult> DeleteFamilyTreeById(Guid id)
    {
        var userId = _userContext.UserId;

        var isOwner = await _dbContext.FamilyTrees
            .AnyAsync(ft => ft.Id == id && ft.OwnerId == userId);

        if (!isOwner)
            return NotFound();

        await using var transaction = await _dbContext.Database.BeginTransactionAsync();

        await _dbContext.ParentChildRelationships
            .Where(r => r.Parent.FamilyTreeId == id || r.Child.FamilyTreeId == id)
            .ExecuteDeleteAsync();

        var deletedCount = await _dbContext.FamilyTrees
            .Where(ft => ft.Id == id && ft.OwnerId == userId)
            .ExecuteDeleteAsync();

        if (deletedCount == 0)
        {
            await transaction.RollbackAsync();
            return NotFound();
        }

        await transaction.CommitAsync();

        return NoContent();
    }

    [HttpPut("{id:guid}")]
    [Authorize]
    public async Task<IActionResult> UpdateFamilyTree(Guid id, UpdateFamilyTreeDto dto)
    {
        var userId = _userContext.UserId;
        
        var affectedRows = await _dbContext.FamilyTrees
            .Where(ft => ft.Id == id && ft.OwnerId == userId)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(ft => ft.Name, dto.Name.Trim())
                .SetProperty(ft => ft.Visibility, dto.Visibility)
            );

        if (affectedRows == 0)
            return NotFound();

        return NoContent();
    }

    [HttpGet("{id:guid}/persons")]
    [Authorize]
    public async Task<IActionResult> GetPersonsByFamilyTreeId(Guid id)
    {
        var userId = _userContext.UserId;

        var persons = await _dbContext.Persons
            .Where(p => p.FamilyTreeId == id && p.FamilyTree.OwnerId == userId)
            .Select(p => new PersonDto
            {
                Id = p.Id,
                FirstName = p.FirstName,
                LastName = p.LastName,
                BirthYear = p.BirthYear,
                DeathYear = p.DeathYear,
                BirthSurname = p.BirthSurname,
                PositionX = p.PositionX,
                PositionY = p.PositionY,
                FamilyTreeId = p.FamilyTreeId
            })
            .ToListAsync();

        var familyTreePersons = new FamilyTreePersonsDto
        {
            FamilyTreeeId = id,
            Persons = persons
        };

        return Ok(familyTreePersons);
    }

    /// <summary>Saves where people sit on the canvas. People not in this tree are ignored.</summary>
    [HttpPut("{id:guid}/layout")]
    [Authorize]
    public async Task<IActionResult> UpdateLayout(Guid id, UpdateLayoutDto dto)
    {
        var userId = _userContext.UserId;

        var isOwner = await _dbContext.FamilyTrees
            .AnyAsync(ft => ft.Id == id && ft.OwnerId == userId);

        if (!isOwner)
            return NotFound();

        var positions = dto.Positions
            .GroupBy(p => p.PersonId)
            .ToDictionary(g => g.Key, g => g.Last());

        var people = await _dbContext.Persons
            .Where(p => p.FamilyTreeId == id && positions.Keys.Contains(p.Id))
            .ToListAsync();

        foreach (var person in people)
        {
            person.PositionX = positions[person.Id].X;
            person.PositionY = positions[person.Id].Y;
        }

        await _dbContext.SaveChangesAsync();

        return NoContent();
    }

        [HttpGet("{treeAId:guid}/compare/{treeBId:guid}")]
    [Authorize]
    public async Task<ActionResult<List<MatchCandidates>>> Compare(
        Guid treeAId,
        Guid treeBId)
    {
        var candidates = await _comparisonService
            .GetMatchCandidates(treeAId, treeBId);

        return Ok(candidates);
    }
}