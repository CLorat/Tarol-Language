// A model test step of a keyed command (key (…) orStart) binds the stream it found or started (-> path), so a later step or
// then finding names it; a command on a given item binds nothing.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Net
aggregate Host {
  name: String
  states Up initial, Down
  event Added { name: String  -> Up }
  event Failed { -> Down }
}
aggregate Route {
  key source, target
  source: Host
  target: Host
  states New initial, Open
  event Started { source: Host  target: Host }
  event Opened { -> Open }
}
list Hosts of Host { columns name, state }
command AddHost creates Host { name: String  emits Added from input }
command FailHost on Host { transitions Up -> Down  emits Failed { } }
command OpenRoute on Route key (input.source, input.target) orStart {
  source: Host
  target: Host
  transitions New -> Open
  emits Opened { }
}
finding route-to-down warning about Route r
  when r.state == Open and r.target.state == Down
role Admin { can execute AddHost, FailHost, OpenRoute  can read Host, Route }
test RouteToDown {
  given AddHost { name <- "a" } -> a
  given AddHost { name <- "b" } -> b
  given OpenRoute { source <- a  target <- b } -> path
  then no finding route-to-down on path
  given FailHost on b
  then finding route-to-down on path
}
`;

describe('model tests of keyed commands', () => {
    it('binds the stream a keyed command found or started', async () => {
        const r = await loadTexts([{ path: 'net.tarol', text: model }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
        const tests = generateNet(r.model).get('Net')!.tests.get('Net.Model.Tests.cs')!;
        expect(tests).toContain('var path = (Id<Route>)outcome3.Result.GetValueOrThrow().StreamId;');
        expect(tests).toContain('{ Id = path.Value }');
    });
});
