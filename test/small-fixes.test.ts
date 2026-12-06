// Roadmap item 7, what ThermoSphere's live monitoring ran into: each was worked around in the model.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const fleet = `context Fleet
enum Kind: Reefer, Dry
aggregate Truck {
  kind: Kind
  states Active initial
  event Added published { kind: Kind  plates: List<String>  -> Active }
}
command AddTruck creates Truck { kind: Kind  plates: List<String>  emits Added from input }
role Admin { can execute AddTruck  can read Truck }
`;

const yard = (body: string, events = '') => `context Yard
record Slot { truck: String  minutes: Int }
aggregate Gate {
  cold: Bool
  slots: List<Slot>
  parent: Gate?
  states Idle initial
  event Opened { cold: Bool  -> Idle }
  event Toggled { cold: Bool  other: Gate }
  event Arrived { trucks: List<String>  door: String  add slots for each t in event.trucks { truck <- t  minutes <- 0 } }
  event Waited { truck: String  minutes: Int  update slots where x => x.truck == event.truck { minutes <- minutes + event.minutes } }
  ${events}
}
${body}
role Guard { can read Gate }
`;

async function load(text: string) {
    const r = await loadTexts([{ path: 'fleet.tarol', text: fleet }, { path: 'yard.tarol', text }]);
    const errors = r.diagnostics.filter(d => d.severity === 'error').map(d => d.message);
    return { errors, files: errors.length ? undefined : generateNet(r.model).get('Yard')!.files };
}

const opens = `command OpenGate creates Gate internal {
  cold: Bool
  reactsTo Fleet.Truck.Added { cold <- event.kind == Fleet.Kind.Reefer }
  emits Opened from input
}`;

describe('small language fixes (roadmap item 7)', () => {
    it("names another context's enum member", async () => {
        const { errors, files } = await load(yard(opens));
        expect(errors).toEqual([]);
        expect(files!.get('Gates/OpenGate.Change.cs')).toContain('new(e.Kind == Kind.Reefer)');
    });

    it('takes a keyword inside a kebab-case code', async () => {
        const { errors } = await load(yard(opens + `\nfinding gate-event-open warning about Gate g\n  when g.cold\n  en "Cold." de "Kalt."`));
        expect(errors).toEqual([]);
    });

    it('refuses a lambda parameter e where the generated code names the event e', async () => {
        const inReaction = opens.replace('event.kind == Fleet.Kind.Reefer', 'any(event.plates, e => e == "X")');
        expect((await load(yard(inReaction))).errors).toEqual([expect.stringContaining('OpenGate reacts to Truck.Added: e names the event in the generated code')]);
        const inEvent = yard(opens).replace('where x => x.truck == event.truck', 'where e => e.truck == event.truck');
        expect((await load(inEvent)).errors).toEqual([expect.stringContaining('Gate.Waited: e names the event in the generated code')]);
    });

    it("types event.stream as the id of the event's aggregate", async () => {
        const nest = `command Nest on Gate internal {
  other: Gate
  reactsTo Gate.Toggled { gate <- if event.cold then event.stream else event.other  other <- event.stream }
  emits Toggled { cold <- false  other <- input.other }
}`;
        const { errors, files } = await load(yard(opens + '\n' + nest));
        expect(errors).toEqual([]);
        expect(files!.get('Gates/Nest.Change.cs')).toContain('(Id<Gate>)recorded.StreamId');
    });

    it("refuses event.stream where another aggregate's id is expected: a keyed aggregate's id is derived, not the key", async () => {
        const wrong = `command Mark on Gate internal {
  truck: Fleet.Truck
  reactsTo Gate.Toggled { gate <- event.other  truck <- event.stream }
  emits Toggled { cold <- false  other <- gate }
}`;
        const { errors } = await load(yard(opens + '\n' + wrong));
        expect(errors).toContain('Mark: truck is Truck, the value is Gate');
    });

    it("adds one element per element of a list, and an update reads the element's own fields", async () => {
        const { errors, files } = await load(yard(opens));
        expect(errors).toEqual([]);
        const events = files!.get('Gates/Gate.Events.cs') ?? files!.get('Gates/Gate.Aggregate.cs')!;
        expect(events).toContain('Slots = [.. Slots, .. e.Trucks.Select(t => new Slot(t, 0))]');
        expect(events).toContain('x with { Minutes = x.Minutes + e.Minutes }');
        const notList = yard(opens).replace('add slots for each t in event.trucks', 'add slots for each t in event.door');
        expect((await load(notList)).errors).toEqual([expect.stringContaining('add slots for each t in …: String is no list')]);
    });

    it('lists every lowercase keyword in Keyword or Name, so a code may contain any of them', () => {
        const grammar = readFileSync(join(import.meta.dirname, '..', 'packages/language/src/language/tarol.langium'), 'utf8');
        const words = (rule: string) => {
            const start = grammar.indexOf(`${rule} returns string:`);
            return new Set([...grammar.slice(start, grammar.indexOf(';', start)).matchAll(/'([a-z]+)'/g)].map(m => m[1]!));
        };
        const covered = new Set([...words('Name'), ...words('Keyword')]);
        const all = [...new Set([...grammar.matchAll(/'([a-z]+)'/g)].map(m => m[1]!))];
        expect(all.filter(k => !covered.has(k))).toEqual([]);
    });
});
