// Fan-out (N-8): a reaction runs its change once for each element of a list the event carries. Tarol-Net runs an
// [OnEvent] factory that returns IEnumerable<T>; ThermoSphere wrote eight such factories by hand until the language said it.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const base = `context Fleet
value Name: String (length 1..40)
record Part { count: Int  kind: String  note: String? }
record Watched { goods: Goods  found: Mark? }
aggregate Goods {
  name: Name
  states In initial
  event Started { name: Name  -> In }
}
aggregate Truck {
  name: Name
  parts: List<Part>
  states Built initial
  event Built { name: Name  parts: List<Part>  watched: List<Watched>  -> Built }
}
aggregate Piece {
  truck: Truck
  name: Name
  note: String?
  states Made initial
  event Made { truck: Truck  name: Name  note: String?  -> Made }
}
aggregate Mark {
  goods: Goods
  states Set initial
  event Marked { goods: Goods  -> Set }
}
`;

async function load(extra: string) {
    const r = await loadTexts([{ path: 'fleet.tarol', text: base + extra }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

describe('fan-out (for each)', () => {
    it('makes one change per element, repeated, numbered and joined into a name', async () => {
        const r = await load(`command MakePiece creates Piece internal {
  truck: Truck
  name: Name
  note: String?
  reactsTo Truck.Built for each p in event.parts times p.count numbered n { truck <- event.stream  name <- event.name + " · " + n  note <- p.note }
  emits Made from input
}`);
        expect(r.errors).toEqual([]);
        const files = [...generateNet(r.model).get('Fleet')!.files.values()].join('\n');
        expect(files).toContain('public static IEnumerable<MakePiece> From(Truck.Built e, RecordedEvent recorded)');
        expect(files).toContain('foreach (var p in e.Parts)');
        expect(files).toContain('for (var repeat = 0; repeat < p.Count; repeat++)');
        expect(files).toContain('yield return new((Id<Truck>)recorded.StreamId, new Name(e.Name.Value + " · " + n), p.Note.ToNullable());');
    });

    it('skips elements where the condition fails and reads a compared optional as present', async () => {
        const r = await load(`command MarkGoods on Mark internal {
  reactsTo Truck.Built for each w in event.watched where w.found != null { mark <- w.found }
  emits Marked { goods <- goods }
}`);
        expect(r.errors).toEqual([]);
        const files = [...generateNet(r.model).get('Fleet')!.files.values()].join('\n');
        expect(files).toContain('if (w.Found.IsNone)\n                continue;');
        expect(files).toContain('yield return new(w.Found.GetValueOrThrow());');
    });

    it.each([
        ['a list', 'for each p in event.name { truck <- event.stream  name <- event.name }', 'for each takes a list, not Name'],
        ['a condition', 'for each p in event.parts where p.count { truck <- event.stream  name <- event.name }', 'for each … where needs a condition, not Int'],
        ['a whole number', 'for each p in event.parts times p.kind { truck <- event.stream  name <- event.name }', 'for each … times needs a whole number, not String'],
        ['a free name', 'for each e in event.parts { truck <- event.stream  name <- event.name }', 'e is a name of the generated factory'],
        ['a name no input has', 'for each name in event.parts { truck <- event.stream  name <- event.name }', 'name is already a field\'s name'],
        ['a known member', 'for each p in event.parts { truck <- event.stream  name <- p.colour }', 'Part has no member colour'],
        ['the input\'s type', 'for each p in event.parts { truck <- event.stream  name <- p.count }', 'name is Name, the value is Int'],
        ['no timing', 'for each p in event.parts { truck <- event.stream  name <- event.name }', 'can\'t be timed with after']
    ])('refuses a fan-out without %s', async (_, reacts, message) => {
        const after = message.includes('after') ? ' after at' : '';
        const r = await load(`aggregate Clock { at: DateTime  states On initial  event Ticked { at: DateTime  parts: List<Part>  name: Name  -> On } }
command MakePiece creates Piece internal {
  truck: Truck
  name: Name
  reactsTo ${after ? 'Clock.Ticked' + after : 'Truck.Built'} ${reacts}
  emits Made from input
}`);
        expect(r.errors.join('\n')).toContain(message);
    });
});
