// An event on an entity that is there already (`emits Damage.Repaired at input.damage`): the behaviour finds the entity by its id,
// answers 404 when it is gone, and raises the event on it. The command's expressions may name it (`damage.cost`).
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const model = ({ command = 'damage: Guid  emits Damage.Repaired at input.damage', fields = '', members = '', kind = 'on' } = {}) => `context Shop
aggregate Trailer {
  plate: String
${fields}  entity Damage in damages {
    what: String
    cost: Decimal?
    event Reported creates { what: String }
    event Estimated { cost: Decimal? }
    event Repaired deletes { }
  }
  event Bought { plate: String }
  event Checked { }
${members}}
command BuyTrailer creates Trailer { plate: String  emits Bought from input }
command ReportDamage on Trailer { what: String  emits Damage.Reported from input }
command Change ${kind} Trailer { ${command} }
view TrailerDetails of Trailer { shows all }
role Writer { can execute BuyTrailer, ReportDamage, Change  can read Trailer }
`;
const load = (text: string) => loadTexts([{ path: 'shop.tarol', text }]);
const errors = async (text: string) => (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
async function net(text: string) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Shop')!.files;
}
const behaviour = async (text: string) => /public Result Change\([^]*?\n    \}\n/.exec((await net(text)).get('Trailers/Trailer.Aggregate.cs')!)![0];

describe('an event on an existing entity', () => {
    it('is raised on the entity the command finds by its id', async () => {
        const files = await net(model());
        expect(files.get('Trailers/Trailer.Aggregate.cs')).toContain([
            '    public Result Change(Guid damage)',
            '    {',
            '        if (!Damages.TryGet((Id<Damage>)damage, out var damageItem))',
            '            return Error.NotFound("Damage.NotFound");',
            '        return damageItem.Raise(new Damage.Repaired());',
            '    }'
        ].join('\n'));
        const entity = files.get('Trailers/Damage.Entity.cs')!;
        expect(entity).toContain('    internal new Success Raise(Deleted e) => base.Raise(e);');
        expect(entity).not.toContain('Raise(Event e)');
    });

    it('is looked up once, before a skip, a guard and a value read it', async () => {
        const text = await behaviour(model({
            command: 'damage: Guid  cost: Decimal?  skip when damage.cost == null  guard known: damage.what != "" raises Nameless  emits Damage.Estimated at input.damage { cost <- damage.cost }  emits Damage.Repaired at input.damage',
            members: '  error Nameless conflict en "No name."\n'
        }));
        expect(text.match(/TryGet/g)).toHaveLength(1);
        expect(text.indexOf('TryGet')).toBeLessThan(text.indexOf('if (damageItem.Cost.IsNone)'));
        expect(text).toContain('if (damageItem.What == "")');
        expect(text).toContain('damageItem.Raise(new Damage.Estimated(damageItem.Cost));\n        return damageItem.Raise(new Damage.Repaired());');
    });

    it('stands beside events of the aggregate and of another entity', async () => {
        const text = await behaviour(model({ command: 'first: Guid  second: Guid  emits Checked  emits Damage.Repaired at input.first  emits Damage.Repaired at input.second when plate != ""' }));
        expect(text).toContain('out var damageItem))');
        expect(text).toContain('out var damageItem2))');
        expect(text).toContain('Raise(new Checked());\n        damageItem.Raise(new Damage.Repaired());\n        if (Plate != "")\n            damageItem2.Raise(new Damage.Repaired());\n        return Result.Success();');
    });

    it('gives its variable a name that nothing else has', async () => {
        expect(await behaviour(model({ command: 'damage: Guid  damageItem: Decimal?  emits Damage.Estimated at input.damage { cost <- input.damageItem }' }))).toContain('out var damageItem2))');
    });

    it.each([
        ['another type', { command: 'damage: String  emits Damage.Repaired at input.damage' }, 'Change: at input.damage names a Damage by its id: damage: Guid'],
        ['an id that may be absent', { command: 'damage: Guid?  emits Damage.Repaired at input.damage' }, 'Change: at input.damage names a Damage by its id: damage: Guid'],
        ['an unknown input', { command: 'emits Damage.Repaired at input.damage' }, 'Change: at input.damage: no input input.damage'],
        ['a new aggregate', { kind: 'creates', command: 'plate: String  damage: Guid  emits Bought from input  emits Damage.Repaired at input.damage' }, 'Change creates Trailer, which has no Damage yet: emit an event that creates one'],
        ['a field of the same name', { fields: '  damage: String?\n' }, 'Change: damage is the Damage its event is on, and a field of Trailer too; rename that one'],
        ['two entities, so that the name says which of neither', { command: 'first: Guid  second: Guid  skip when damage.cost == null  emits Damage.Repaired at input.first  emits Damage.Repaired at input.second' }, 'Change: skip when: unknown name damage.cost'],
        ['a member it has not', { command: 'damage: Guid  skip when damage.size == null  emits Damage.Repaired at input.damage' }, 'Change: skip when: Damage has no member size']
    ])('refuses %s', async (_, change, message) => {
        expect(await errors(model(change))).toContain(message);
    });
});
