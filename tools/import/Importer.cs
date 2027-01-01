using System.Text;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace Tarol.Import;

/// <summary>Reads declarations from syntax and writes the model's extern declarations for them.</summary>
public sealed class Importer(IReadOnlyList<SyntaxTree> trees, IReadOnlySet<string>? partial = null)
{
    private readonly IReadOnlySet<string> _partial = partial ?? new HashSet<string>();

    private readonly Dictionary<string, List<BaseTypeDeclarationSyntax>> _types = Index(trees);
    private readonly SortedDictionary<string, string> _out = new(StringComparer.Ordinal);
    private readonly Queue<string> _todo = new();
    private readonly HashSet<string> _seen = new(StringComparer.Ordinal);

    public List<string> Warnings { get; } = [];

    // the model's path roots and keywords a parameter can't be named
    // (the grammar's keywords that are not names, from tarol.langium; a test keeps the list complete)
    internal static readonly HashSet<string> Reserved = new(StringComparer.Ordinal) { "Bool", "DELETE", "Date", "DateTime", "Decimal", "Duration", "FormattedText", "GET", "Guid", "Int", "List", "Long", "PATCH", "POST", "PUT", "Photo", "PlaceOnPlan", "PlanSheets", "String", "Text", "Time", "User", "aggregate", "all", "and", "can", "command", "context", "creates", "currentUser", "de", "deletes", "descending", "else", "emits", "en", "entry", "enum", "es", "event", "example", "extern", "false", "forCaller", "forbidden", "fr", "from", "given", "global", "guard", "if", "implemented", "initial", "input", "internal", "invariant", "it", "list", "namespace", "navigation", "nl", "not", "notEmpty", "notFound", "nothing", "now", "null", "ok", "or", "orStart", "partial", "perTenant", "pii", "published", "raises", "reactsTo", "restricted", "retention", "routePrefix", "rule", "screen", "states", "tenancy", "then", "to", "today", "transitions", "true", "unprocessable", "view", "when", "where" };

    private static Dictionary<string, List<BaseTypeDeclarationSyntax>> Index(IEnumerable<SyntaxTree> trees)
    {
        var index = new Dictionary<string, List<BaseTypeDeclarationSyntax>>(StringComparer.Ordinal);
        foreach (var t in trees)
            foreach (var d in t.GetRoot().DescendantNodes().OfType<BaseTypeDeclarationSyntax>())
                (index.TryGetValue(d.Identifier.Text, out var l) ? l : index[d.Identifier.Text] = []).Add(d);
        return index;
    }

    public string Import(IEnumerable<string> names)
    {
        foreach (var n in names) Want(n);
        while (_todo.TryDequeue(out var name)) Declare(name);
        var sb = new StringBuilder();
        sb.Append("// Imported by tarol import from C#: the model names these types, the generator writes nothing for them.\n");
        foreach (var (_, text) in _out) sb.Append('\n').Append(text);
        return sb.ToString();
    }

    private void Want(string name)
    {
        if (_types.ContainsKey(name) && _seen.Add(name)) _todo.Enqueue(name);
    }

    private void Declare(string name)
    {
        var decls = _types[name];
        var docs = Docs(decls[0]);
        switch (decls[0])
        {
            case EnumDeclarationSyntax e:
                _out[name] = $"{docs}extern enum {name}: {string.Join(", ", e.Members.Select(m => m.Identifier.Text))}\n";
                return;
            case RecordDeclarationSyntax r when r.ClassOrStructKeyword.IsKind(SyntaxKind.StructKeyword) && r.ParameterList?.Parameters.Count == 1:
                _out[name] = $"{docs}extern value {name}: {Type(r.ParameterList.Parameters[0].Type!)}{Constraints(r.ParameterList.Parameters[0])}\n";
                return;
            case RecordDeclarationSyntax r:
                foreach (var p in r.ParameterList?.Parameters ?? []) if (p.Type is { } t) Reach(t);
                _out[name] = $"{docs}extern record {name}{RecordFields(r)}\n";
                return;
            case ClassDeclarationSyntax c when IsAggregate(decls):
                _out[name] = Aggregate(name, decls.OfType<ClassDeclarationSyntax>().ToList(), docs);
                return;
            default:
                Warnings.Add($"{name}: not an enum, value object, record or aggregate; declare it yourself");
                return;
        }
    }

    // the fields of a positional record, so the model can read them and build one (add … { … }); none when a parameter has no
    // model type or its name would change (the generated code names the C# property by the field)
    private string RecordFields(RecordDeclarationSyntax r)
    {
        var ps = r.ParameterList?.Parameters ?? [];
        if (ps.Count == 0) return "";
        var fields = new List<string>();
        foreach (var p in ps)
        {
            var n = p.Identifier.Text;
            // a record with a formatted text, a plan or a place is named without its fields: the model takes no such text there, and a plan or a
            // place is then the C#'s own matter, whose commands and columns tarol check would ask about otherwise
            if (p.Type is null || Type(p.Type) is not { } t || Alone(t) || Param(n) != char.ToLowerInvariant(n[0]) + n[1..]) return "";
            fields.Add($"{Param(n)}: {t}{Pii(p.AttributeLists)}");
        }
        return " { " + string.Join("  ", fields) + " }";
    }

    // [PersonalData] is pii, with Subject = nameof(X.Child) pii of child (an optional type only: an erased subject reads as null)
    private static string Pii(SyntaxList<AttributeListSyntax> lists)
    {
        var a = lists.SelectMany(l => l.Attributes).FirstOrDefault(x => x.Name.ToString() is "PersonalData" or "PersonalDataAttribute");
        if (a is null) return "";
        var subject = a.ArgumentList?.Arguments.FirstOrDefault(x => x.NameEquals?.Name.Identifier.Text == "Subject")?.Expression;
        var name = subject is InvocationExpressionSyntax { Expression: IdentifierNameSyntax { Identifier.Text: "nameof" } } call
            ? call.ArgumentList.Arguments[0].Expression.ToString().Split('.')[^1] : null;
        return name is null ? " pii" : $" pii of {Param(name)}";
    }

    private static bool IsAggregate(List<BaseTypeDeclarationSyntax> decls) => decls.OfType<ClassDeclarationSyntax>()
        .Any(c => c.BaseList?.Types.Any(t => t.Type is GenericNameSyntax { Identifier.Text: "AggregateRoot" }) == true);

    private string Aggregate(string name, List<ClassDeclarationSyntax> parts, string docs)
    {
        // -p: the model owns part of it; what the C# has is marked extern
        var partial = _partial.Contains(name);
        var field = partial ? "  extern " : "  ";
        var sb = new StringBuilder(docs).Append($"{(partial ? "partial" : "extern")} aggregate {name} {{\n");
        var members = parts.SelectMany(p => p.Members).ToList();
        // state: public properties with a (private) setter
        foreach (var p in members.OfType<PropertyDeclarationSyntax>()
                     .Where(p => p.Modifiers.Any(SyntaxKind.PublicKeyword) && !p.Modifiers.Any(SyntaxKind.StaticKeyword) && p.AccessorList?.Accessors.Any(a => a.IsKind(SyntaxKind.SetAccessorDeclaration)) == true))
        {
            if (Type(p.Type) is not { } t) continue;
            sb.Append($"{field}{Param(p.Identifier.Text)}: {t}{Pii(p.AttributeLists)}\n");
        }
        // the key: the IdOf overload whose parameters a static Begin takes too (load or start needs both), else the longest
        var begins = members.OfType<MethodDeclarationSyntax>().Where(m => m.Identifier.Text == "Begin" && m.Modifiers.Any(SyntaxKind.StaticKeyword))
            .Select(m => string.Join(",", m.ParameterList.Parameters.Select(p => p.Type?.ToString()))).ToHashSet(StringComparer.Ordinal);
        if (members.OfType<MethodDeclarationSyntax>().Where(m => m.Identifier.Text == "IdOf" && m.Modifiers.Any(SyntaxKind.StaticKeyword))
                .OrderByDescending(m => begins.Contains(string.Join(",", m.ParameterList.Parameters.Select(p => p.Type?.ToString()))))
                .ThenByDescending(m => m.ParameterList.Parameters.Count).FirstOrDefault() is { } key
            && Params(key.ParameterList) is { } keyParams)
            sb.Append($"  key ({keyParams})\n");
        // behaviours: public instance methods that return Result
        foreach (var m in members.OfType<MethodDeclarationSyntax>()
                     .Where(m => m.Modifiers.Any(SyntaxKind.PublicKeyword) && !m.Modifiers.Any(SyntaxKind.StaticKeyword) && m.ReturnType.ToString() is "Result")
                     .GroupBy(m => m.Identifier.Text).Select(g => g.OrderByDescending(m => m.ParameterList.Parameters.Count).First())
                     .OrderBy(m => m.SpanStart))
        {
            if (Params(m.ParameterList) is { } ps) sb.Append($"  behaviour {m.Identifier.Text}({ps})\n");
            else Warnings.Add($"{name}.{m.Identifier.Text}: a parameter has no model type (a delegate?); call it from a change of your own");
        }
        return sb.Append("}\n").ToString();
    }

    private string? Params(ParameterListSyntax list)
    {
        var ps = new List<string>();
        foreach (var p in list.Parameters)
        {
            if (p.Type is null || Type(p.Type) is not { } t) return null;
            ps.Add($"{Param(p.Identifier.Text)}: {t}");
        }
        return string.Join(", ", ps);
    }

    private static string Param(string name)
    {
        var n = name.TrimStart('@');
        n = char.ToLowerInvariant(n[0]) + n[1..];
        return Reserved.Contains(n) ? n + "Value" : n;
    }

    /// <summary>The model's type of a C# type, or null when it has none (a delegate, a dictionary).</summary>
    private string? Type(TypeSyntax type)
    {
        switch (type)
        {
            case NullableTypeSyntax n: return Type(n.ElementType) is { } t ? t + "?" : null;
            case PredefinedTypeSyntax p:
                return p.Keyword.Text switch
                {
                    "string" => "String", "int" => "Int", "long" => "Long", "decimal" => "Decimal", "bool" => "Bool", _ => null,
                };
            case ArrayTypeSyntax a: return Type(a.ElementType) is { } e ? $"List<{e}>" : null;
            case GenericNameSyntax g:
                var arg = g.TypeArgumentList.Arguments.Count == 1 ? g.TypeArgumentList.Arguments[0] : null;
                return g.Identifier.Text switch
                {
                    "Option" when arg is not null => Type(arg) is { } o ? o + "?" : null,
                    "Id" when arg is not null => Named(arg.ToString()),
                    "List" or "IReadOnlyList" or "IEnumerable" or "EntitySet" when arg is not null => Type(arg) is { } l && !Alone(l) ? $"List<{l}>" : null,
                    _ => null,
                };
            case QualifiedNameSyntax q: return Type(q.Right);
            case IdentifierNameSyntax i:
                return i.Identifier.Text switch
                {
                    "DateTimeOffset" => "DateTime", "DateOnly" => "Date", "TimeOnly" => "Time", "TimeSpan" => "Duration", "Guid" => "Guid",
                    "String" => "String", "Boolean" => "Bool",
                    var own when Alone(own) && !_types.ContainsKey(own) => own,   // Tarol.RichText's and Tarol.Plans'
                    var other => Named(other),
                };
            default: return null;
        }
    }

    // the types the model has in no list, and that this import writes into no record
    private static bool Alone(string type) => type.TrimEnd('?') is "FormattedText" or "PlanSheets" or "PlaceOnPlan";

    private string Named(string name)
    {
        var simple = name.Split('.')[^1];
        if (_types.ContainsKey(simple)) Want(simple);
        else Warnings.Add($"{simple}: not found below the folder; declare it (extern …) yourself");
        return simple;
    }

    private void Reach(TypeSyntax type) => _ = Type(type);

    private static string Constraints(ParameterSyntax p)
    {
        var parts = new List<string>();
        foreach (var a in p.AttributeLists.SelectMany(l => l.Attributes))
        {
            var args = a.ArgumentList?.Arguments.Select(x => x.ToString()).ToList() ?? [];
            switch (a.Name.ToString())
            {
                case "Length" when args.Count == 2: parts.Add($"length {args[0]}..{args[1]}"); break;
                case "Length" when args.Count == 1 && args[0].StartsWith("Max", StringComparison.Ordinal): parts.Add($"length <= {args[0].Split('=')[1].Trim()}"); break;
                case "Range" when args.Count == 2 && !args[0].Contains('='): parts.Add($"range {args[0].Trim('"')}..{args[1].Trim('"')}"); break;
                case "Range" when args.Count == 1 && args[0].StartsWith("Min", StringComparison.Ordinal): parts.Add($"min {args[0].Split('=')[1].Trim()}"); break;
                case "Scale" when args.Count == 1: parts.Add($"scale {args[0]}"); break;
                case "Pattern" when args.Count >= 1: parts.Add($"pattern {args[0].TrimStart('@')}"); break;
                case "Email": parts.Add("email"); break;
                case "NotEmpty": parts.Add("notEmpty"); break;
            }
        }
        return parts.Count == 0 ? "" : $" ({string.Join(", ", parts)})";
    }

    private static string Docs(SyntaxNode node)
    {
        var summary = node.GetLeadingTrivia().Select(t => t.GetStructure()).OfType<DocumentationCommentTriviaSyntax>()
            .SelectMany(d => d.Content.OfType<XmlElementSyntax>()).FirstOrDefault(e => e.StartTag.Name.ToString() == "summary");
        if (summary is null) return "";
        var text = string.Join(" ", summary.Content.ToString().Split('\n').Select(l => l.Trim().TrimStart('/').Trim()).Where(l => l.Length > 0));
        text = System.Text.RegularExpressions.Regex.Replace(text, "<[^>]+>", "");
        return text.Length == 0 ? "" : $"/// {text}\n";
    }
}
