// A partial context (a model inside a hand-written project): extern types, defaults, apply, skip when; the generator writes only
// what the model declares, with its own usings.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = `context Care {
  partial
  namespace "Acme.Care"
}
extern enum Mode: None, Digital
aggregate Settings perTenant {
  active: Bool
  mode: Mode = Digital
  event Changed { active: Bool }
  event ModeSet { value: Mode  apply mode <- event.value }
}
command SetOn on Settings orStart {
  active: Bool
  skip when active == input.active
  emits Changed { active <- input.active }
}
command SetMode on Settings orStart {
  value: Mode
  skip when mode == input.value
  emits ModeSet { value <- input.value }
}
view SettingsView of Settings { shows active, mode }
`;

async function generate(text = model) {
    const r = await loadTexts([{ path: 'care.tarol', text }]);
    const errors = r.diagnostics.some(d => d.severity === 'error');
    return { diagnostics: r.diagnostics.map(d => d.message), out: errors ? undefined : generateNet(r.model).get('Care') };
}

describe('a partial context', () => {
    it('checks without a role map', async () => {
        expect((await generate()).diagnostics).toEqual([]);
    });

    it('writes no module, usings, role map or JSON options, and its files carry their usings', async () => {
        const { out } = await generate();
        const files = [...out!.files.keys()].sort();
        expect(files).toEqual(['Care.Model.Json.cs', 'Settings/SetMode.Change.cs', 'Settings/SetOn.Change.cs', 'Settings/Settings.Aggregate.cs',
            'Settings/Settings.Events.cs', 'Settings/SettingsView.View.cs']);
        expect(out!.files.get('Care.Model.Json.cs')).not.toContain('JsonSourceGenerationOptions');
        expect(out!.files.get('Settings/Settings.Aggregate.cs')).toContain('using Tarol.Primitives;');
    });

    // `dotnet format` wants them in this order, and IDE0005 is off because one list serves every file
    it('sorts the usings of its files, those of uses among them, and says why some may be unused', async () => {
        const { out } = await generate(model.replace('  partial\n', '  partial\n  uses "Zeta.Shared"\n  uses "Acme.Shared"\n'));
        for (const [path, text] of out!.files) {
            const lines = text.split('\n');
            expect(lines[1], path).toBe('#pragma warning disable IDE0005 // every generated file has the same usings, so some may be unused here');
            expect(lines.filter(l => l.startsWith('using ')), path).toEqual(['System.Text.Json.Serialization', 'Acme.Shared', 'Microsoft.AspNetCore.Authorization',
                'Microsoft.Extensions.DependencyInjection', 'Tarol.Changes', 'Tarol.Changes.AspNetCore', 'Tarol.Options', 'Tarol.Persistence', 'Tarol.Primitives',
                'Tarol.Queries', 'Tarol.Results', 'Tarol.Security', 'Tarol.StronglyTypedId', 'Tarol.Validations', 'Zeta.Shared'].map(n => `using ${n};`));
        }
    });

    it('sorts the global usings of a whole context the same way, those of uses among them', async () => {
        const text = model.replace('  partial\n', '  uses "Zeta.Shared"\n  uses "Acme.Shared"\n') + 'role Staff { can execute SetOn, SetMode  can read Settings }\n';
        const usings = (await generate(text)).out!.files.get('Care.Usings.cs')!.split('\n').filter(l => l.startsWith('global using '));
        expect(usings).toEqual(['System.Text.Json.Serialization', 'Acme.Shared', 'Microsoft.AspNetCore.Authorization',
            'Microsoft.Extensions.DependencyInjection', 'Tarol.Changes', 'Tarol.Changes.AspNetCore', 'Tarol.Options', 'Tarol.Persistence', 'Tarol.Primitives',
            'Tarol.Queries', 'Tarol.Results', 'Tarol.Security', 'Tarol.StronglyTypedId', 'Tarol.Validations', 'Zeta.Shared'].map(n => `global using ${n};`));
    });

    it('starts a field with its default, applies a field of another name and skips an unchanged command', async () => {
        const { out } = await generate(model.replace('view SettingsView', `command Note on Settings orStart {
  active: Bool
  quiet: Bool
  skip when input.quiet
  emits Changed from input
}
view SettingsView`));
        const aggregate = out!.files.get('Settings/Settings.Aggregate.cs')!;
        console.log(aggregate);
        expect(aggregate).toContain('public Mode Mode { get; private set; } = Mode.Digital;');
        expect(aggregate).toContain('if (Active == active)\n            return Result.Success();');
        expect(out!.files.get('Settings/Settings.Events.cs')).toContain('private void On(ModeSet e) => Mode = e.Value;');
    });

    it('reports an apply to no field, from no event field, or between types', async () => {
        expect((await generate(model.replace('apply mode <- event.value', 'apply mood <- event.value'))).diagnostics)
            .toEqual([expect.stringContaining('apply mood: no such state field')]);
        expect((await generate(model.replace('apply mode <- event.value', 'apply mode <- event.other'))).diagnostics)
            .toEqual([expect.stringContaining('ModeSet has no field other')]);
        expect((await generate(model.replace('apply mode <- event.value', 'apply active <- event.value'))).diagnostics)
            .toEqual([expect.stringContaining('apply active is Bool, the value is Mode')]);
    });

    it('reports a skip that is no condition', async () => {
        expect((await generate(model.replace('skip when active == input.active', 'skip when input.active and mode'))).diagnostics)
            .toEqual([expect.stringContaining('SetOn: skip when: and needs two conditions')]);
    });

    it('a context that is not partial still needs its grants', async () => {
        expect((await generate(model.replace('  partial\n', ''))).diagnostics).toEqual([
            expect.stringContaining('SetOn has an HTTP entry but no role may run it'),
            expect.stringContaining('SetMode has an HTTP entry but no role may run it'),
            expect.stringContaining('SettingsView: no role may read it')]);
    });

    it('passes an input that only skip when reads to the behaviour', async () => {
        const { out } = await generate(model.replace('view SettingsView', `command Note on Settings orStart {
  active: Bool
  quiet: Bool
  skip when input.quiet
  emits Changed from input
}
view SettingsView`));
        const aggregate = out!.files.get('Settings/Settings.Aggregate.cs')!;
        expect(aggregate).toContain('public Result Note(bool active, bool quiet)');
        expect(aggregate).toContain('if (quiet)\n            return Result.Success();');
    });
});
