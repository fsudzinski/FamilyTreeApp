namespace FamilyTreeApp.Api.Dtos.FamilyTrees;
using System.ComponentModel.DataAnnotations;
using FamilyTreeApp.Api.Enums;

/// <summary>
/// A whole tree saved in one request, e.g. the merged preview from the tree comparison.
/// People are identified by client-side keys; the server assigns the real ids.
/// </summary>
public class CreateMergedFamilyTreeDto
{
    [Required]
    [StringLength(100)]
    public string Name { get; set; } = string.Empty;

    public TreeVisibility Visibility { get; set; }

    [Required]
    [MinLength(1)]
    public List<MergedPersonDto> People { get; set; } = [];

    [Required]
    public List<MergedRelationshipDto> Relationships { get; set; } = [];
}

public class MergedPersonDto
{
    [Required]
    public Guid Key { get; set; }

    [Required]
    [StringLength(100)]
    public string FirstName { get; set; } = string.Empty;

    [Required]
    [StringLength(100)]
    public string LastName { get; set; } = string.Empty;

    [Range(1, 9999)]
    public int? BirthYear { get; set; }

    [Range(1, 9999)]
    public int? DeathYear { get; set; }

    [StringLength(100)]
    public string? BirthSurname { get; set; }

    /// <summary>Optional spot on the tree canvas.</summary>
    [Range(-1_000_000, 1_000_000)]
    public double? PositionX { get; set; }

    [Range(-1_000_000, 1_000_000)]
    public double? PositionY { get; set; }
}

public class MergedRelationshipDto
{
    [Required]
    public Guid ParentKey { get; set; }

    [Required]
    public Guid ChildKey { get; set; }
}

public class MergedFamilyTreeDto
{
    public FamilyTreeDto Tree { get; set; } = null!;

    /// <summary>Client key → id of the person created for it.</summary>
    public Dictionary<Guid, Guid> PersonIds { get; set; } = [];
}
