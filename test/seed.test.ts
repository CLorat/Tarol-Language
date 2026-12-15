// The seed loader (D-62): `seed` in a context's block generates `<Context>Seed` and `<Context>.seed.schema.json`. A step names
// a command with its input as the API takes it; a reference is the name of an item an earlier step created, its title (the
// input its creation sets the title from) or its step's `as`. The loader itself is run by the example's SeedTests (.NET).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet, jsonName, seedCommands } from '@tarol/generator-net';

const model = (block: string, more = '') => `context Desk { ${block} }
value TeamName: String (length 1..40)
enum Kind: Bug, Wish
record Place { room: String  floor: Int? }
aggregate Team {
  name: TeamName
  searchable title name
  event Formed { name: TeamName }
}
aggregate Ticket {
  team: Team
  reason: String
  code: String
  watchers: List<Team>
  kind: Kind
  place: Place?
  unique code raises CodeTaken
  error CodeTaken conflict
  event Opened { team: Team  reason: String  code: String  watchers: List<Team>  kind: Kind  place: Place? }
  event Moved { team: Team }
}
aggregate Note {
  text: String
  event Written { text: String }
}
command FormTeam creates Team { name: TeamName  emits Formed from input }
command OpenTicket creates Ticket {
  team: Team
  reason: String
  code: String
  watchers: List<Team>
  kind: Kind
  place: Place?
  emits Opened from input
}
command MoveTicket on Ticket { team: Team  emits Moved from input }
command WriteNote creates Note { text: String  emits Written { text <- "note: " + input.text } }
role Clerk { can execute FormTeam, OpenTicket, MoveTicket, WriteNote }
${more}`;

const load = async (block: string, more = '') => {
    const r = await loadTexts([{ path: 'desk.tarol', text: model(block, more) }]);
    const errors = r.diagnostics.filter(d => d.severity === "error").map(d => d.message);
    return { errors, model: r.model };
};

describe('the seed loader', () => {
    it('is generated for a context that says seed, and only then', async () => {
        const without = await load('tenancy perTenant');
        expect(without.errors).toEqual([]);
        expect([...generateNet(without.model).get('Desk')!.files.keys()].filter(f => /seed/i.test(f))).toEqual([]);
        const seeded = await load('tenancy perTenant  /// What a new desk starts with.\n seed');
        expect(seeded.errors).toEqual([]);
        const files = generateNet(seeded.model).get('Desk')!.files;
        expect([...files.keys()].filter(f => /seed/i.test(f))).toEqual(['Desk.Seed.cs', 'Desk.seed.schema.json']);
        const loader = files.get('Desk.Seed.cs')!;
        expect(loader).toContain('public static class DeskSeed');
        expect(loader).toContain('/// What a new desk starts with.');
        // the other files are the same with or without the loader
        const plain = generateNet(without.model).get('Desk')!.files;
        for (const [path, text] of plain) expect(files.get(path)).toBe(text);
    });

    it('refuses a second seed', async () => {
        expect((await load('seed  seed')).errors).toEqual(['context Desk says seed twice; keep one']);
    });

    it('names a created item by the input its title comes from: the search title, else a view\'s title, else a one-column unique key', async () => {
        const { model: m } = await load('seed');
        const by = (name: string) => seedCommands(m.contexts[0]!).find(s => s.command.name === name)!;
        expect(by('FormTeam').title).toBe('name');
        expect(by('OpenTicket').title).toBe('code');
        // a title the creation computes is no input: such an item is named by its step's "as"
        expect(by('WriteNote').title).toBeUndefined();
        expect(by('MoveTicket').title).toBeUndefined();
        const titled = await load('seed', 'view TicketView of Ticket { shows all  title reason }');
        expect(seedCommands(titled.model.contexts[0]!).find(s => s.command.name === 'OpenTicket')!.title).toBe('reason');
    });

    it('resolves the target and every reference to the context\'s aggregates, requires what is neither optional nor a list', async () => {
        const { model: m } = await load('seed');
        const open = seedCommands(m.contexts[0]!).find(s => s.command.name === 'OpenTicket')!;
        expect(open.references).toEqual([{ json: 'team', aggregate: 'Team' }, { json: 'watchers', aggregate: 'Team' }]);
        expect(open.required).toEqual(['team', 'reason', 'code', 'kind']);
        expect(open.lists).toEqual(['watchers']);
        const move = seedCommands(m.contexts[0]!).find(s => s.command.name === 'MoveTicket')!;
        expect(move.members.map(x => x.json)).toEqual(['ticket', 'team']);
        expect(move.references.map(r => r.aggregate)).toEqual(['Ticket', 'Team']);
        const loader = generateNet(m).get('Desk')!.files.get('Desk.Seed.cs')!;
        expect(loader).toContain('new SeedCommand<OpenTicket>("OpenTicket", "Ticket", Json.GetTypeInfo<OpenTicket>(), static (p, c, x, t) => p.Run(c, x, cancellationToken: t))');
        expect(loader).toContain('{ Members = ["team", "reason", "code", "watchers", "kind", "place"], Required = ["team", "reason", "code", "kind"], Lists = ["watchers"], References = [new("team", "Team"), new("watchers", "Team")], Title = "code" },');
        expect(loader).toContain('public static SeedRunner Runner { get; } = new("Desk", [');
    });

    it('writes the file\'s JSON schema: a step per command, references by name, values with their rules, absence as null', async () => {
        const { model: m } = await load('seed');
        const schema = JSON.parse(generateNet(m).get('Desk')!.files.get('Desk.seed.schema.json')!);
        const steps = schema.properties.steps.items.oneOf;
        expect(steps.map((s: { required: string[] }) => s.required[0])).toEqual(['FormTeam', 'OpenTicket', 'MoveTicket', 'WriteNote']);
        const open = steps[1].properties.OpenTicket;
        expect(open.required).toEqual(['team', 'reason', 'code', 'kind']);
        expect(open.properties.team).toMatchObject({ type: 'string', description: 'The name of a Team an earlier step created.' });
        expect(open.properties.watchers.type).toBe('array');
        expect(open.properties.kind).toEqual({ enum: ['Bug', 'Wish'] });
        expect(open.properties.place.type).toEqual(['object', 'null']);
        expect(open.properties.place.properties.floor.type).toEqual(['integer', 'null']);
        expect(steps[0].properties.FormTeam.properties.name).toEqual({ type: 'string', minLength: 1, maxLength: 40 });
        expect(steps[0].properties.as.type).toBe('string');
        expect(open.additionalProperties).toBe(false);
    });

    it('names JSON members as System.Text.Json\'s camel case does', () => {
        expect(jsonName('Rental')).toBe('rental');
        expect(jsonName('BusinessDomain')).toBe('businessDomain');
        expect(jsonName('URLPath')).toBe('urlPath');
        expect(jsonName('ID')).toBe('id');
        expect(jsonName('dueOn')).toBe('dueOn');
    });
});
