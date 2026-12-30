// let name = value (D-76): a value a command computes once, before its first guard, for its guards, its events and later lets.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const base = `context Lists
value Source: Text (length 0..1000)
value Title: String (length 1..100)
record Parsed { definition: Text?  items: Int }
rule parse(source: Source) -> Parsed implemented in code
rule find(source: Source) -> Parsed? implemented in code
aggregate Checklist {
  title: Title
  draft: Source
  owner: String? pii
  tags: List<String>
  definition: Text = ""
  itemCount: Int = 0
  entity Line in lines { text: String  event Added creates { text: String } }
  states Draft initial, Published
  event Created { title: Title  draft: Source  tags: List<String>  -> Draft }
  event Published { definition: Text  itemCount: Int  -> Published }
  event Noted { note: Text?  who: String? pii }
  event Retitled { title: Title }
  error DraftInvalid unprocessable en "Mistakes."
  error Sure confirm en "Sure?"
}
command CreateChecklist creates Checklist internal { title: Title  draft: Source  tags: List<String>  emits Created from input }
command Release on Checklist internal { transitions Draft -> Published  emits Published { definition <- "x"  itemCount <- 1 } }
`;

async function load(body: string, kind = 'on Checklist') {
    const r = await loadTexts([{ path: 'l.tarol', text: `${base}command Go ${kind} internal {\n${body}\n}` }]);
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}

async function behaviour(body: string, kind?: string) {
    const r = await load(body, kind);
    expect(r.errors).toEqual([]);
    const code = generateNet(r.model).get('Lists')!.files.get('Lists/Checklists/Checklist.Aggregate.cs')
        ?? [...generateNet(r.model).get('Lists')!.files].find(([p]) => p.endsWith('Checklist.Aggregate.cs'))![1];
    const from = code.indexOf(' Go(');
    return code.slice(from, code.indexOf('\n    }', from));
}

const publish = `  transitions Draft, Published -> Published
  let parsed = parse(draft)
  guard readable: parsed.definition != null raises DraftInvalid
  emits Published { definition <- parsed.definition  itemCount <- parsed.items }`;

describe('let in a command (D-76)', () => {
    it('is computed once, after the transition check and before the guards, and a guard makes its member present', async () => {
        const code = await behaviour(publish);
        expect(code.match(/ListsRules\.Parse\(/g)).toHaveLength(1);
        expect(code.indexOf('State is not')).toBeLessThan(code.indexOf('var parsed = ListsRules.Parse(Draft);'));
        expect(code.indexOf('var parsed')).toBeLessThan(code.indexOf('if (parsed.Definition.IsNone)\n            return'));
        expect(code).toContain('new Published(parsed.Definition.GetValueOrThrow(), parsed.Items)');
    });

    it('stays before the guards wherever it is written, and a later let reads an earlier one', async () => {
        const code = await behaviour(`  guard some: n > 0 raises DraftInvalid
  let parsed = parse(draft)
  let n = parsed.items
  emits Published { definition <- "x"  itemCount <- n }`);
        expect(code.indexOf('var n = parsed.Items;')).toBeLessThan(code.indexOf('if (n <= 0)\n            return'));
    });

    it('writes an optional value as Option, personal data as nullable, and an input that may be absent as Option', async () => {
        const code = await behaviour(`  note: Text?
  let found = find(draft)
  let who = owner
  let note1 = input.note
  guard there: found != null raises DraftInvalid
  emits Noted { note <- note1  who <- who }
  emits Published { definition <- "x"  itemCount <- found.items }`);
        expect(code).toContain('Option<Parsed> found = ListsRules.Find(Draft);');
        expect(code).toContain('string? who = Owner;');
        expect(code).toContain('Option<string> note1 = note.ToOption();');
        expect(code).toContain('new Noted(note1, who)');
        expect(code).toContain('found.GetValueOrThrow().Items');
    });

    it('is a local of another name where the behaviour uses the name', async () => {
        const code = await behaviour(`  text: String
  let checklist = 1
  let now1 = now
  emits Retitled { title <- input.text }
  emits Published { definition <- "x"  itemCount <- checklist }
  emits Published when now1 < now { definition <- "x"  itemCount <- 0 }`);
        expect(code).toContain('var checklistValue = 1;');
    });

    it('works in a creating command, from its inputs', async () => {
        expect(await behaviour('  text: String\n  let full = "List " + input.text\n  emits Created { title <- full  draft <- full  tags <- filter(input.more, t => t != full) }\n  more: List<String>', 'creates Checklist'))
            .toContain('var full = "List " + text;');
    });

    it.each([
        ['an unknown name in it', '  let x = nothingHere\n  emits Published { definition <- "x"  itemCount <- 1 }\n  guard g: x == "" raises DraftInvalid', 'let x: unknown name nothingHere'],
        ['a field\'s name', '  let draft = 1\n  emits Published { definition <- "x"  itemCount <- draft }', 'let draft: draft is a field of Checklist already'],
        ['an input\'s name', '  n: Int\n  let n = 1\n  emits Published { definition <- "x"  itemCount <- n }', 'let n: n is an input already'],
        ['a name twice', '  let n = 1\n  let n = 2\n  emits Published { definition <- "x"  itemCount <- n }', 'let n: n is a let already'],
        ['a later let', '  let a1 = b1\n  let b1 = 1\n  emits Published { definition <- "x"  itemCount <- a1 }', 'let a1: unknown name b1'],
        ['a value nothing reads', '  let n = 1\n  emits Published { definition <- "x"  itemCount <- 1 }', 'let n: nothing reads it'],
        ['null', '  let n = null\n  emits Noted { note <- n }', 'let n: null has no type'],
        ['entities', '  let all1 = lines\n  emits Published { definition <- "x"  itemCount <- count(all1) }', 'let all1 holds Checklist\'s lines, which the command\'s events change'],
        ['skip when', '  let n = itemCount\n  skip when n == 1\n  emits Published { definition <- "x"  itemCount <- 1 }', 'skip when reads n, which let computes after it'],
        ['a command in code', '  let n = 1', 'the command is implemented in code, compute it there', 'on Checklist', ' implemented in code'],
        ['an absent value unchecked', '  let parsed = parse(draft)\n  emits Published { definition <- parsed.definition  itemCount <- 1 }', 'Published.definition is Text, the value is Text?'],
        // answering "sure" doesn't make the value present
        ['a check the user may confirm', '  let parsed = parse(draft)\n  guard g: parsed.definition != null raises Sure\n  emits Published { definition <- parsed.definition  itemCount <- 1 }', 'Published.definition is Text, the value is Text?']
    ] as [string, string, string, string?, string?][])('refuses %s', async (_, body, message, kind = 'on Checklist', code = '') => {
        const r = code ? await loadTexts([{ path: 'l.tarol', text: `${base}command Go ${kind} internal${code} {\n${body}\n}` }]).then(x => ({ errors: x.diagnostics.map(d => d.message) })) : await load(body, kind);
        expect(r.errors).toEqual(expect.arrayContaining([expect.stringContaining(message)]));
    });

    it('is still a name: a field may be called let', async () => {
        const r = await loadTexts([{ path: 'l.tarol', text: 'context X\naggregate Flat { let: Bool  event Offered { let: Bool } }\ncommand OfferFlat creates Flat internal { let: Bool  emits Offered from input }' }]);
        expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    });
});
