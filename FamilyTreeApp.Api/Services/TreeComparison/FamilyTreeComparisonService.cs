namespace FamilyTreeApp.Api.Services.TreeComparison;

using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Dtos.Relationships;
using FamilyTreeApp.Api.Services.CurrentUser;
using Microsoft.EntityFrameworkCore;
using FamilyTreeApp.Api.Dtos.TreeComparison;
using FamilyTreeApp.Api.Dtos.Persons;

public class FamilyTreeComparisonService(AppDbContext dbContext, IUserContext userContext) : IFamilyTreeComparisonService
{
    private readonly AppDbContext _dbContext = dbContext;
    private readonly IUserContext _userContext = userContext;

    public async Task<List<MatchCandidates>> GetMatchCandidates(Guid treeAId, Guid treeBId)
    {
        var personsA = await GetPersonsByFamilyTreeId(treeAId);
        var personsB = await GetPersonsByFamilyTreeId(treeBId);

        var relationshipsA = await GetRelationshipsByFamilyTreeIdAsync(treeAId);
        var relationshipsB = await GetRelationshipsByFamilyTreeIdAsync(treeBId);

        var graphA = BuildGraph(personsA, relationshipsA);
        var graphB = BuildGraph(personsB, relationshipsB);

        return GenerateMatchCandidates(graphA, graphB);        
    }

    private async Task<List<PersonDto>> GetPersonsByFamilyTreeId(Guid id)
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
                FamilyTreeId = p.FamilyTreeId
            })
            .ToListAsync();

        return persons;
    }

    private async Task<List<RelationshipDto>> GetRelationshipsByFamilyTreeIdAsync(Guid id)
    {
        var relationships = await _dbContext.ParentChildRelationships
        .Where(r => r.Parent.FamilyTreeId == id)
        .Select(r => new RelationshipDto
        {
            ParentId = r.ParentId,
            ChildId = r.ChildId
        })
        .ToListAsync();

        return relationships;
    }

    private class FamilyTreeGraph
    {
        public List<PersonDto> Persons { get; init; } = [];
        public List<RelationshipDto> Relationships { get; init; } = [];
        public Dictionary<Guid, PersonDto> PersonsById { get; init; } = [];
        public Dictionary<(string FirstName, string LastName), List<PersonDto>> PersonsByName { get; init; } = [];
        public Dictionary<string, List<PersonDto>> PersonsByFirstName { get; init; } = [];
        public Dictionary<(string FirstName, string LastName, int? BirthYear), List<PersonDto>> PersonsByNameAndBirthYear { get; init; } = [];
        public Dictionary<Guid, HashSet<Guid>> ParentsByChild { get; init; } = [];
        public Dictionary<Guid, HashSet<Guid>> ChildrenByParent { get; init; } = [];
    }

    private FamilyTreeGraph BuildGraph(
        List<PersonDto> persons,
        List<RelationshipDto> relationships)
    {
        var graph = new FamilyTreeGraph
        {
            Persons = persons,
            Relationships = relationships,

            PersonsById = persons.ToDictionary(p => p.Id),

            PersonsByName = persons
                .GroupBy(p => (p.FirstName, p.LastName))
                .ToDictionary(g => g.Key, g => g.ToList()),

            PersonsByFirstName = persons
                .GroupBy(p => p.FirstName)
                .ToDictionary(g => g.Key, g => g.ToList()),

            PersonsByNameAndBirthYear = persons
                .GroupBy(p => (p.FirstName, p.LastName, p.BirthYear))
                .ToDictionary(g => g.Key, g => g.ToList()),

            ParentsByChild = relationships
                .GroupBy(r => r.ChildId)
                .ToDictionary(
                    g => g.Key,
                    g => g.Select(r => r.ParentId).ToHashSet()),

            ChildrenByParent = relationships
                .GroupBy(r => r.ParentId)
                .ToDictionary(
                    g => g.Key,
                    g => g.Select(r => r.ChildId).ToHashSet())
        };

        return graph;
    }

    private List<MatchCandidates> GenerateMatchCandidates(
        FamilyTreeGraph graphA,
        FamilyTreeGraph graphB)
    {
        var candidates = new List<MatchCandidates>();

        foreach (var personA in graphA.Persons)
        {
            // match by name: same first name and a shared surname (current or at birth)
            if (!graphB.PersonsByFirstName.TryGetValue(personA.FirstName, out var personsB))
                continue;
            
            // check if parents match
            foreach (var personB in personsB.Where(personB => SurnamesOverlap(personA, personB)))
            {
                var parentsA = graphA.ParentsByChild.GetValueOrDefault(personA.Id) ?? [];
                var parentsB = graphB.ParentsByChild.GetValueOrDefault(personB.Id) ?? [];
                
                if (parentsA.Count == 0 || parentsB.Count == 0)
                {
                    candidates.Add(new MatchCandidates
                    {
                        PersonA = personA,
                        PersonB = personB,
                    });
                }
                else
                {
                    int parent_matches = 0;

                    foreach (var parentAId in parentsA)
                    {
                        var parentA = graphA.PersonsById[parentAId];

                        foreach (var parentBId in parentsB)
                        {
                            var parentB = graphB.PersonsById[parentBId];

                            if (parentA.FirstName == parentB.FirstName && SurnamesOverlap(parentA, parentB)) parent_matches += 1;
                        }
                    }
                    
                    if (parent_matches == Math.Min(parentsA.Count, parentsB.Count))
                    {
                        candidates.Add(new MatchCandidates
                        {
                            PersonA = personA,
                            PersonB = personB,
                        });
                    }

                }
            }
        }

        return candidates;
    }

    /// <summary>
    /// True when the two people share a surname, counting the birth surname too, so that
    /// "Maria Kowalska (born Nowak)" in one tree matches "Maria Nowak" in another.
    /// </summary>
    public static bool SurnamesOverlap(PersonDto a, PersonDto b)
    {
        static IEnumerable<string> Surnames(PersonDto person) =>
            string.IsNullOrWhiteSpace(person.BirthSurname)
                ? [person.LastName]
                : [person.LastName, person.BirthSurname];

        return Surnames(a).Intersect(Surnames(b)).Any();
    }
}
