namespace Rentals;

public partial class RepairGuide
{
    /// <summary>
    /// A guide is there when it can be loaded: the reader stays in the tenant, and every mechanic reads all guides of it. Of a picture only the id's form is
    /// asked here, as an id of another form names no file and nothing else would refuse it. The rest is the store's to judge: the save is refused
    /// (409 File.NotUsable) unless it was uploaded for this guide, by this writer or kept before.
    /// </summary>
    internal async partial ValueTask<IReadOnlySet<TextTarget>> KnownTargets(string text, IReadOnlySet<TextTarget> targets, IAggregateReader reader, ChangeContext context, CancellationToken cancellationToken)
    {
        var known = new HashSet<TextTarget>();
        foreach (var target in targets)
            if (target.Kind == TextTarget.Image ? Id<IFile>.TryParse(target.Id, null, out _)
                : target.Kind == "guide" && Id<RepairGuide>.TryParse(target.Id, null, out var id) && (await reader.Load(id, context.Operation, cancellationToken)).IsSome)
                known.Add(target);
        return known;
    }
}
