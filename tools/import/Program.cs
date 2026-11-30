// tarol import <folder> <Type> [<Type> …]: the extern declarations of the named C# types and the types they reference, for a model
// beside hand-written code. Reads the .cs files below <folder> as syntax (nothing is compiled or run) and writes .tarol text.
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Tarol.Import;

if (args.Length < 2)
{
    Console.Error.WriteLine("usage: tarol import <folder> <Type> [<Type> …]");
    return 2;
}

var folder = args[0];
var files = Directory.EnumerateFiles(folder, "*.cs", SearchOption.AllDirectories)
    .Where(f => !f.Split(Path.DirectorySeparatorChar).Any(p => p is "obj" or "bin"))
    .Order(StringComparer.Ordinal);
var trees = files.Select(f => CSharpSyntaxTree.ParseText(File.ReadAllText(f), path: f)).ToList();
var importer = new Importer(trees);
var text = importer.Import(args[1..]);
Console.Write(text);
foreach (var w in importer.Warnings)
    Console.Error.WriteLine($"tarol import: {w}");
return 0;
