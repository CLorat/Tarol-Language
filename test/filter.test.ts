// filter(list, x => condition): the elements that meet the condition, in order. An event carries the part of a list a
// reaction fans out over (ThermoSphere: a logistics flow's open placements, the goods outside their range), so the
// hand-written fan-out only maps.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Flows
record Stop { place: String  done: Bool }
aggregate Trip {
  stops: List<Stop>
  event Planned { stops: List<Stop> }
  event Sent { open: List<Stop> }
  derived openStops: List<Stop> = filter(stops, s => not s.done)
}
command PlanTrip creates Trip { stops: List<Stop>  emits Planned from input }
command SendTrip on Trip {
  guard some: any(filter(stops, s => not s.done)) raises Done
  emits Sent { open <- filter(stops, s => not s.done) }
}
error Done conflict
role Planner { can execute PlanTrip, SendTrip }
`;

async function load(replace?: [string, string]) {
    return loadTexts([{ path: 'flows.tarol', text: replace ? model.replace(replace[0], replace[1]) : model }]);
}

describe('filter', () => {
    it('keeps the elements that meet the condition, as a list of the same element', async () => {
        const r = await load();
        expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
        const files = [...generateNet(r.model).get('Flows')!.files.values()].join('\n');
        expect(files).toContain('Stops.Where(s => !s.Done).ToList()');
    });

    it('takes a condition, not a value', async () => {
        const r = await load(['emits Sent { open <- filter(stops, s => not s.done) }', 'emits Sent { open <- filter(stops, s => s.place) }']);
        expect(r.diagnostics.map(d => d.message)).toEqual([expect.stringContaining('filter: x => … must be a condition, not String')]);
    });

    it('gives a list of the element type, so the event field must match', async () => {
        const r = await load(['event Sent { open: List<Stop> }', 'event Sent { open: List<String> }']);
        expect(r.diagnostics.filter(d => d.severity === 'error').length).toBeGreaterThan(0);
    });
});
