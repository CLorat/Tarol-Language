namespace Rentals;

/// <summary>
/// What the model leaves to code for the plans and places in a <see cref="Entry"/>: the lines are defined while the application runs,
/// so what each allows is known here only. In this example every plan has up to five sheets, and a place is on a plan of its own fact sheet.
/// </summary>
public partial class FactSheet
{
    private static readonly PlanRules Drawings = new() { Max = 5 };

    /// <summary>The scope of the pictures in a fact sheet's plans: an upload names it, <see cref="WriteFactSheet"/> and the event that keeps them.</summary>
    public static string PicturesOf(Id<FactSheet> factSheet) => $"fact-sheet/{factSheet}/entries";

    /// <summary>Without files no new picture is known: the change gives those that were uploaded for this fact sheet.</summary>
    public partial Result WriteFactSheet(IReadOnlyList<Entry> entries, DateTimeOffset now) => Write(entries, []);

    internal Result Write(IReadOnlyList<Entry> entries, IReadOnlyCollection<StoredFile> files)
    {
        var (noted, plans) = (new List<Entry>(entries.Count), new List<PlanOf>());
        foreach (var (i, entry) in entries.Index())
        {
            if (entry.Drawing.ToNullable() is not { } plan)
            {
                noted.Add(entry);
                continue;
            }

            var check = PlanCheck.Check(Drawings, plan, StoredAt(entry.Key)?.Drawing.ToNullable(), files);
            if (check.Errors.ToInvalid($"entries[{i}].drawing") is { } invalid)
                return invalid;
            plans.Add(new PlanOf(Id.Value, check.Plan));
            noted.Add(entry with { Drawing = check.Plan });   // with the sizes the pictures have, not those that were sent
        }

        foreach (var (i, entry) in entries.Index())
            if (entry.Spot.ToNullable() is { } place
                && PlaceCheck.Check(place, StoredAt(entry.Key)?.Spot.ToNullable(), [.. plans]).ToInvalid($"entries[{i}].spot") is { } invalid)
                return invalid;
        return noted.SequenceEqual(Entries) ? Result.Success() : Raise(new Noted(noted));
    }

    private Entry? StoredAt(string key) => Entries.FirstOrDefault(e => e.Key == key);
}

// The half of the change that the model can't say: which of the new pictures are there, and were uploaded for this fact sheet.
public sealed partial record WriteFactSheet : IReads<FactSheet, RentalsPlanFiles, IReadOnlyList<StoredFile>>
{
    ValueTask<Result<IReadOnlyList<StoredFile>>> IReads<FactSheet, RentalsPlanFiles, IReadOnlyList<StoredFile>>.Read(
        RentalsPlanFiles reader, FactSheet aggregate, ChangeContext context, CancellationToken cancellationToken)
        => reader.Usable(global::Rentals.FactSheet.PicturesOf(aggregate.Id), [.. Entries.SelectMany(e => e.Drawing.ToNullable() is { } plan
            ? PlanCheck.NewFiles(plan, aggregate.Entries.FirstOrDefault(x => x.Key == e.Key)?.Drawing.ToNullable()) : []).Distinct()], context, cancellationToken);

    Result IReads<FactSheet, RentalsPlanFiles, IReadOnlyList<StoredFile>>.Execute(FactSheet aggregate, IReadOnlyList<StoredFile> data, ChangeContext context)
        => aggregate.Write(Entries, data);
}

/// <summary>Which event keeps the pictures, as <see cref="RentalsFiles.AddRentalsFiles"/> says it for the plans whose place the model knows.</summary>
public static class FactSheetFiles
{
    /// <summary>Without it the pictures of a saved plan are deleted after a week.</summary>
    public static IServiceCollection AddFactSheetFiles(this IServiceCollection services)
        => services.KeepFiles<FactSheet, FactSheet.Noted>(static (factSheet, e) =>
            [new KeptFiles(FactSheet.PicturesOf(factSheet), e.Entries.SelectMany(static x => x.Drawing.ToNullable()?.Files ?? []))]);
}
