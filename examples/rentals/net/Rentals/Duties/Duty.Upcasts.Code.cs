using System.Text.Json.Nodes;

namespace Rentals;

/// <summary>"First aid (FA)" becomes the name "First aid" and the badge "FA"; a name without brackets is its own badge.</summary>
public sealed partial class DutyNamedV1ToIntroduced
{
    /// <inheritdoc />
    public partial void Upcast(JsonObject payload)
    {
        var text = payload["name"]!.GetValue<string>();
        var open = text.LastIndexOf(" (", StringComparison.Ordinal);
        var split = open > 0 && text.EndsWith(')');
        payload["name"] = split ? text[..open] : text;
        payload["badge"] = split ? text[(open + 2)..^1] : text;
    }
}
