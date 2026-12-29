// An aggregate that links two others: references as list columns, an enum in a key, and tests that name an event two
// aggregates share. From Tarol-Atlas's Link (docs/upstream/tarol-language-01 … 03 there).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Map
enum LinkKind: Calls, Reads
aggregate Node {
  name: String
  event Added { name: String }
}
aggregate Link {
  key source, target, kind
  source: Node
  target: Node
  kind: LinkKind
  via: Node?
  states New initial, Active
  event Started { source: Node  target: Node  kind: LinkKind }
  event Added { via: Node?  -> Active }
}
command AddNode creates Node { name: String  emits Added { name <- input.name } }
command AddLink on Link key (input.source, input.target, input.kind) orStart {
  source: Node
  target: Node
  kind: LinkKind
  via: Node?
  reads Node at input.source
  reads Node at input.target
  transitions New -> Active
  emits Added { via <- input.via }
}
list Links of Link {
  columns source, target, kind sort default, via, state
  filter source, target, via
}
command RenameNode on Node implemented in code {
  node: Node
  name: String
  reads Node at input.node
}
role Editor { can execute AddNode, AddLink, RenameNode  can read Node, Link }
test LinkAdded {
  given AddNode { name <- "a" } by ada -> a
  given AddNode { name <- "b" } by ada -> b
  when AddLink { source <- a target <- b kind <- Calls } by ada
  then emits Added
}
`;

async function generate(text = model) {
    const r = await loadTexts([{ path: 'map.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, out: errors.length ? undefined : generateNet(r.model).get('Map') };
}

describe('references between aggregates', () => {
    it('checks', async () => expect((await generate()).errors).toEqual([]));

    it('stores a reference in a list row as its Guid, so the list filters by it', async () => {
        const row = (await generate()).out!.files.get('Links/LinksRow.Projection.cs')!;
        expect(row).toContain('public sealed partial record LinksRow(Guid Id, Guid Source, Guid Target, [Sort] LinkKind Kind, Guid? Via, LinkState State)');
        expect(row).toContain('this with { Source = e.Source.Value, Target = e.Target.Value, Kind = e.Kind }');
        expect(row).toContain('Via = e.Via.Map(static v => v.Value).ToNullable()');
        expect(row).toContain('public sealed record Links(Guid? Source, Guid? Target, Guid? Via, LinksSort Sort = LinksSort.Kind)');
    });

    it('derives a key with an enum from the enum\'s name', async () => {
        const root = (await generate()).out!.files.get('Links/Link.Aggregate.cs')!;
        expect(root).toContain('Id<Link>.Derive("link", source.Value, target.Value, kind.ToString())');
    });

    it('finds a test\'s event on the aggregate of the command before it', async () => {
        const tests = (await generate()).out!.tests.get('Map.Model.Tests.cs')!;
        expect(tests).toContain('Assert.Single(outcome3.Events.OfType<Link.Added>())');
    });

    it('refuses a test\'s event that the command before it can\'t emit', async () => {
        expect((await generate(model.replace('then emits Added\n', 'then emits Started { name <- "x" }\n'))).errors)
            .toEqual(['LinkAdded: Started has no field name']);
        expect((await generate(model.replace('then emits Added\n', 'then emits Removed\n'))).errors)
            .toEqual(['LinkAdded: then emits Removed is no event of Link (the command before acts on Link)']);
    });

    it('passes a read aggregate to the behaviour only when it reads its fields', async () => {
        const out = (await generate()).out!;
        expect(out.files.get('Links/Link.Aggregate.cs')).toContain('public Result AddLink(Option<Id<Node>> via)');
        expect(out.files.get('Links/AddLink.Change.cs')).toContain('link.AddLink(Via)');
    });

    it('names a passed read apart from an input of the same name', async () => {
        const out = (await generate()).out!;
        expect(out.files.get('Nodes/Node.Aggregate.cs')).toContain('public partial Result RenameNode(Id<Node> node, string name, Node nodeAggregate, DateTimeOffset now);');
    });

    it('refuses reading the fields of one of two reads of the same aggregate', async () => {
        expect((await generate(model.replace('emits Added { via <- input.via }', 'emits Added { via <- input.via }\n  guard g: Node.name != "" raises Nope')
            .replace('list Links', 'error Nope conflict\nlist Links'))).errors)
            .toContain('AddLink reads 2 Nodes; Node.<field> can\'t say which (read them only to check they exist)');
    });

    it('generates JSON metadata only, so a value object is written as it is read', async () => {
        // The fast path would write {"value":"x"} past ValueObjectJson's resolver; the store reads "x" (Tarol-Atlas's seed).
        expect((await generate()).out!.files.get('Map.Json.cs'))
            .toContain('GenerationMode = JsonSourceGenerationMode.Metadata)]');
    });
});

describe('optional inputs in guards', () => {
    const model = `context Map
enum Level: Low, High
aggregate Node {
  level: Level?
  note: String?
  event Assessed { level: Level?  note: String? }
  error NoteMissing invalid
}
command CreateNode creates Node { emits Assessed { } }
command AssessNode on Node {
  level: Level?
  note: String?
  guard noted: input.level == null or input.note != null raises NoteMissing at note
  emits Assessed { level <- input.level  note <- input.note }
}
role Editor { can execute CreateNode, AssessNode  can read Node }
`;

    it('compares an absent enum or text input with null, as it is a T? parameter', async () => {
        const r = await loadTexts([{ path: 'map.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const root = generateNet(r.model).get('Map')!.files.get('Nodes/Node.Aggregate.cs')!;
        expect(root).toContain('public Result AssessNode(Level? level, string? note)');
        expect(root).toContain('if (!(level is null || note is not null))\n            return Invalid.Field("note", NodeErrors.NoteMissing);');
    });
});
