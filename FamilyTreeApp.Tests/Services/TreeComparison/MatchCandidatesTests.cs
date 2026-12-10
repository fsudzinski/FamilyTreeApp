using FamilyTreeApp.Api.Data;
using FamilyTreeApp.Api.Entities;
using FamilyTreeApp.Api.Services.CurrentUser;
using FamilyTreeApp.Api.Services.TreeComparison;
using Microsoft.EntityFrameworkCore;

namespace FamilyTreeApp.Tests.Services.TreeComparison;

public class MatchCandidatesTests
{
    private const string UserId = "test-user";

    private class FakeUserContext : IUserContext
    {
        public string UserId { get; set; } = MatchCandidatesTests.UserId;
    }

    private static AppDbContext CreateDbContext() =>
        new(new DbContextOptionsBuilder<AppDbContext>()
            .UseInMemoryDatabase(Guid.NewGuid().ToString())
            .Options);

    private static FamilyTree AddTree(AppDbContext db)
    {
        var tree = new FamilyTree { Id = Guid.NewGuid(), Name = "Tree", OwnerId = UserId };
        db.FamilyTrees.Add(tree);
        return tree;
    }

    private static Person AddPerson(AppDbContext db, FamilyTree tree, string firstName, string lastName, string? birthSurname = null)
    {
        var person = new Person
        {
            Id = Guid.NewGuid(),
            FirstName = firstName,
            LastName = lastName,
            BirthSurname = birthSurname,
            FamilyTreeId = tree.Id,
            FamilyTree = tree
        };
        db.Persons.Add(person);
        return person;
    }

    private static void AddParent(AppDbContext db, Person parent, Person child) =>
        db.ParentChildRelationships.Add(new ParentChild { ParentId = parent.Id, ChildId = child.Id });

    private static async Task<List<(string A, string B)>> Match(AppDbContext db, FamilyTree treeA, FamilyTree treeB)
    {
        await db.SaveChangesAsync();
        var service = new FamilyTreeComparisonService(db, new FakeUserContext());
        var candidates = await service.GetMatchCandidates(treeA.Id, treeB.Id);
        return candidates.Select(c => (c.PersonA.LastName, c.PersonB.LastName)).ToList();
    }

    [Fact]
    public async Task SameName_Matches()
    {
        var db = CreateDbContext();
        var treeA = AddTree(db);
        var treeB = AddTree(db);
        AddPerson(db, treeA, "Maria", "Kowalska");
        AddPerson(db, treeB, "Maria", "Kowalska");

        Assert.Single(await Match(db, treeA, treeB));
    }

    [Fact]
    public async Task BirthSurname_MatchesCurrentSurnameInOtherTree()
    {
        var db = CreateDbContext();
        var treeA = AddTree(db);
        var treeB = AddTree(db);
        AddPerson(db, treeA, "Maria", "Kowalska", birthSurname: "Nowak");
        AddPerson(db, treeB, "Maria", "Nowak");

        Assert.Equal([("Kowalska", "Nowak")], await Match(db, treeA, treeB));
    }

    [Fact]
    public async Task SameBirthSurname_MatchesDifferentCurrentSurnames()
    {
        var db = CreateDbContext();
        var treeA = AddTree(db);
        var treeB = AddTree(db);
        AddPerson(db, treeA, "Jan", "Kowalski", birthSurname: "Nowak");
        AddPerson(db, treeB, "Jan", "Wiśniewski", birthSurname: "Nowak");

        Assert.Single(await Match(db, treeA, treeB));
    }

    [Fact]
    public async Task DifferentSurnames_DoNotMatch()
    {
        var db = CreateDbContext();
        var treeA = AddTree(db);
        var treeB = AddTree(db);
        AddPerson(db, treeA, "Maria", "Kowalska", birthSurname: "Nowak");
        AddPerson(db, treeB, "Maria", "Wiśniewska");

        Assert.Empty(await Match(db, treeA, treeB));
    }

    [Fact]
    public async Task ParentCheck_AcceptsMotherUnderHerBirthSurname()
    {
        var db = CreateDbContext();
        var treeA = AddTree(db);
        var treeB = AddTree(db);
        var motherA = AddPerson(db, treeA, "Maria", "Kowalska", birthSurname: "Nowak");
        var childA = AddPerson(db, treeA, "Anna", "Kowalska");
        AddParent(db, motherA, childA);
        var motherB = AddPerson(db, treeB, "Maria", "Nowak");
        var childB = AddPerson(db, treeB, "Anna", "Kowalska");
        AddParent(db, motherB, childB);

        var matches = await Match(db, treeA, treeB);

        Assert.Contains(("Kowalska", "Kowalska"), matches);
        Assert.Contains(("Kowalska", "Nowak"), matches);
    }

    [Fact]
    public async Task ParentCheck_RejectsChildWithDifferentParents()
    {
        var db = CreateDbContext();
        var treeA = AddTree(db);
        var treeB = AddTree(db);
        var parentA = AddPerson(db, treeA, "Jan", "Kowalski");
        var childA = AddPerson(db, treeA, "Anna", "Kowalska");
        AddParent(db, parentA, childA);
        var parentB = AddPerson(db, treeB, "Marek", "Kowalski");
        var childB = AddPerson(db, treeB, "Anna", "Kowalska");
        AddParent(db, parentB, childB);

        Assert.DoesNotContain(("Kowalska", "Kowalska"), await Match(db, treeA, treeB));
    }
}
