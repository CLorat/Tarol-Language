namespace Rentals;

public partial class RepairGuide
{
    /// <summary>A guide is there when it can be loaded: the reader stays in the tenant, and every mechanic reads all guides of it.</summary>
    internal async partial ValueTask<IReadOnlySet<TextTarget>> KnownTargets(string text, IReadOnlySet<TextTarget> targets, IAggregateReader reader, ChangeContext context, CancellationToken cancellationToken)
    {
        var known = new HashSet<TextTarget>();
        foreach (var target in targets)
            if (target.Kind == "guide" && Id<RepairGuide>.TryParse(target.Id, null, out var id) && (await reader.Load(id, context.Operation, cancellationToken)).IsSome)
                known.Add(target);
        return known;
    }
}
