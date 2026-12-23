using Microsoft.EntityFrameworkCore;
using FamilyTreeApp.Api.Entities;
using Microsoft.AspNetCore.Identity.EntityFrameworkCore;

namespace FamilyTreeApp.Api.Data;

public class AppDbContext(DbContextOptions<AppDbContext> options) : IdentityDbContext<ApplicationUser>(options)
{
    public DbSet<FamilyTree> FamilyTrees => Set<FamilyTree>();

    public DbSet<Person> Persons => Set<Person>();

    public DbSet<ParentChild> ParentChildRelationships => Set<ParentChild>();

    public DbSet<Invite> Invites => Set<Invite>();

    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        base.OnModelCreating(modelBuilder);

        modelBuilder.Entity<ApplicationUser>(entity =>
        {
            entity.HasIndex(u => u.Email).IsUnique();
            entity.Property(u => u.Email).HasMaxLength(255);
        });

        modelBuilder.Entity<Invite>(entity =>
        {
            entity.Property(i => i.TokenHash).HasMaxLength(64);
            entity.HasIndex(i => i.TokenHash).IsUnique();

            entity.HasOne(i => i.CreatedByUser)
                .WithMany()
                .HasForeignKey(i => i.CreatedByUserId)
                .OnDelete(DeleteBehavior.Cascade);

            entity.HasOne(i => i.UsedByUser)
                .WithMany()
                .HasForeignKey(i => i.UsedByUserId)
                .OnDelete(DeleteBehavior.SetNull);
        });

        modelBuilder.Entity<ParentChild>()
            .HasKey(pc => new { pc.ParentId, pc.ChildId });

        modelBuilder.Entity<ParentChild>()
            .HasOne(pc => pc.Parent)
            .WithMany(p => p.ParentRelationships)
            .HasForeignKey(pc => pc.ParentId)
            .OnDelete(DeleteBehavior.Restrict);

        modelBuilder.Entity<ParentChild>()
            .HasOne(pc => pc.Child)
            .WithMany(p => p.ChildRelationships)
            .HasForeignKey(pc => pc.ChildId)
            .OnDelete(DeleteBehavior.Restrict);
    }
}