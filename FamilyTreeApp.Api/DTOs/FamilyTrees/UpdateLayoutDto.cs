namespace FamilyTreeApp.Api.Dtos.FamilyTrees;
using System.ComponentModel.DataAnnotations;

/// <summary>New canvas positions for some or all people in a tree.</summary>
public class UpdateLayoutDto
{
    [Required]
    [MaxLength(5000)]
    public List<PersonPositionDto> Positions { get; set; } = [];
}

public class PersonPositionDto
{
    [Required]
    public Guid PersonId { get; set; }

    [Range(-1_000_000, 1_000_000)]
    public double X { get; set; }

    [Range(-1_000_000, 1_000_000)]
    public double Y { get; set; }
}
