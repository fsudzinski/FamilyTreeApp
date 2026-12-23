namespace FamilyTreeApp.Api.Entities;

public class Person
{
    public Guid Id { get; set; }
    public string FirstName { get; set; } = string.Empty;
    public string LastName { get; set; } = string.Empty;
    public int? BirthYear { get; set; }
    public int? DeathYear { get; set; }
    /// <summary>Surname at birth, when it differs from the current one (e.g. changed at marriage).</summary>
    public string? BirthSurname { get; set; }

    /// <summary>Where the person sits on the tree canvas. Null until the layout is first saved.</summary>
    public double? PositionX { get; set; }
    public double? PositionY { get; set; }

    /// <summary>Trims an optional name; blank becomes null so "not set" has one representation.</summary>
    public static string? NormalizeOptionalName(string? value) =>
        string.IsNullOrWhiteSpace(value) ? null : value.Trim();
    public Guid FamilyTreeId { get; set; }
    public FamilyTree FamilyTree { get; set; } = null!;
    public List<ParentChild> ParentRelationships { get; set; } = [];
    public List<ParentChild> ChildRelationships { get; set; } = [];
}