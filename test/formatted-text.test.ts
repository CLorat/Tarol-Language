// `FormattedText` (D-95): Tarol.RichText's text with headings, lists and links. What a text allows is said once, at the field that
// stores it, or left to code; a command the model writes holds the text to it before it raises the event.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadTexts, lockOf } from '@tarol/language';
import { generateNet, hostSteps } from '@tarol/generator-net';
import { generateUi } from '@tarol/generator-ui';

const RULES = '(headings 1..2, lists, bold, max 5000)';
const model = ({ type = 'FormattedText', rules = RULES, input = 'FormattedText', event = 'FormattedText', fields = '', members = '', command = '', emits = 'emits TextWritten from input', access = '', extra = '', kind = 'on' } = {}) => `context Shop
aggregate Guide {
  title: String
  /// What to do.
  text: ${type} ${rules}
${fields}  event Started { title: String }
  event TextWritten { text: ${event} }
${members}}
command StartGuide creates Guide { title: String  emits Started from input }
command WriteText ${kind} Guide ${command.startsWith('!') ? command.slice(1) : ''}{
  text: ${input}
  ${command.startsWith('!') ? '' : command}
  ${emits}
}
view GuideDetails of Guide { shows all }
role Writer { can execute StartGuide, WriteText${access}  can read Guide }
${extra}`;

const load = (text: string) => loadTexts([{ path: 'shop.tarol', text }]);
const errors = async (text: string) => (await load(text)).diagnostics.filter(d => d.severity === 'error').map(d => d.message);
async function net(text: string) {
    const r = await load(text);
    expect(r.diagnostics.filter(d => d.severity === 'error').map(d => d.message)).toEqual([]);
    return generateNet(r.model).get('Shop')!;
}
const aggregate = async (text: string) => (await net(text)).files.get('Guides/Guide.Aggregate.cs')!;
const ui = async (text: string) => { const f = generateUi((await load(text)).model); return { json: JSON.parse(f.get('tarol-ui.json')!), screens: f.get('screens.ts')! }; };

describe('a formatted text in C#', () => {
    it('is a FormattedText that starts empty, or a FormattedText? that starts absent, never an Option', async () => {
        const { files } = await net(model());
        expect(files.get('Guides/Guide.Aggregate.cs')).toContain('public FormattedText Text { get; private set; } = FormattedText.Empty;');
        expect(files.get('Guides/Guide.Events.cs')).toContain('public sealed record TextWritten(FormattedText Text) : Event;');
        expect(files.get('Guides/WriteText.Change.cs')).toContain('public sealed partial record WriteText(Id<Guide> Guide, FormattedText Text) : IChange<Guide>, IValidatable');
        expect(files.get('Guides/GuideDetails.View.cs')).toContain('GuideDetails(Guid Id, string Title, FormattedText Text)');
        expect(files.get('Shop.Usings.cs')).toMatch(/global using Tarol\.Results;\nglobal using Tarol\.RichText;\nglobal using Tarol\.Security;/);
        expect(files.get('Shop.Json.cs')).toContain('[JsonSerializable(typeof(FormattedText))]');
        const optional = (await net(model({ type: 'FormattedText?', event: 'FormattedText?', input: 'FormattedText?' }))).files;
        expect(optional.get('Guides/Guide.Aggregate.cs')).toContain('public FormattedText? Text { get; private set; }\n');
        expect(optional.get('Guides/Guide.Events.cs')).toContain('TextWritten(FormattedText? Text)');
        expect(optional.get('Guides/WriteText.Change.cs')).toContain('FormattedText? Text)');
        expect([...optional.values()].join('\n')).not.toContain('Option<FormattedText>');
    });

    it('needs the package only where the model has one', async () => {
        const plain = model().replace(`FormattedText ${RULES}`, 'Text').replaceAll('FormattedText', 'Text');
        expect([...(await net(plain)).files.values()].join('\n')).not.toContain('Tarol.RichText');
    });

    it('writes the rules once, in one order, with what is allowed alone', async () => {
        const all = '(max 5000, inlines "acme.field", blocks "acme.check", textStyles "term", paragraphStyles "note", targets "machine", "role", webLinks, italic, bold, images, tables, lists, headings 1..3)';
        const checked = await aggregate(model({ rules: all }));
        expect(checked).toContain('/// <summary>What <see cref="Text"/> allows.</summary>\n    public static TextRules TextAllows { get; } = new() { Headings = [1, 2, 3], Lists = true, Tables = true, Images = true, Bold = true, '
            + 'Italic = true, WebLinks = true, Targets = ["machine", "role"], ParagraphStyles = ["note"], TextStyles = ["term"], Blocks = ["acme.check"], Inlines = ["acme.field"], Max = 5000 };');
        expect(await aggregate(model({ rules: '(headings 2)' }))).toContain('new() { Headings = [2] };');
    });

    it('holds a new text to them against the stored one, after the guards and before the event', async () => {
        expect(await aggregate(model({ command: 'guard named: title != "" raises NoTitle', members: '  error NoTitle conflict en "No title."\n' }))).toContain([
            '        if (Title == "")',
            '            return Error.Conflict(GuideErrors.NoTitle);',
            '        if (TextCheck.Check(TextAllows, text, Text, new HashSet<TextTarget>()).ToInvalid("text") is { } textRefused)',
            '            return textRefused;',
            '        return Raise(new TextWritten(text));'
        ].join('\n'));
    });

    it('checks an optional input only when it is there', async () => {
        expect(await aggregate(model({ type: 'FormattedText?', event: 'FormattedText?', input: 'FormattedText?' }))).toContain('if (text is not null && TextCheck.Check(TextAllows, text, Text, ');
    });

    it('follows an apply to the field that stores the text, and says the input\'s name', async () => {
        const text = model({ fields: '  note: FormattedText? (bold)\n', members: '  event NoteWritten { words: FormattedText?  apply note <- event.words }\n', emits: 'emits NoteWritten { words <- input.text }' });
        expect(await aggregate(text)).toContain('TextCheck.Check(NoteAllows, text, Note, new HashSet<TextTarget>()).ToInvalid("text")');
    });

    it('has no stored text to compare with on a creation and on a new entity', async () => {
        const creates = model().replace('title: String  emits Started from input', 'title: String  text: FormattedText  emits Started from input').replace('event Started { title: String }', 'event Started { title: String  text: FormattedText }');
        expect(await aggregate(creates)).toMatch(/Result<Guide> StartGuide[^]*?TextCheck\.Check\(TextAllows, text, null, new HashSet<TextTarget>\(\)\)[^]*?var guide = new Guide/);
        const entity = await net(model({ members: '  entity Step in steps {\n    hint: FormattedText (lists)\n    event Added creates { hint: FormattedText }\n  }\n', emits: 'emits Step.Added { hint <- input.text }' }));
        expect(entity.files.get('Guides/Guide.Aggregate.cs')).toContain('TextCheck.Check(Step.HintAllows, text, null, new HashSet<TextTarget>()).ToInvalid("text")');
        expect(entity.files.get('Guides/Step.Entity.cs')).toContain('public static TextRules HintAllows { get; } = new() { Lists = true };');
    });

    it.each([['targets "machine"', false], ['images', false], ['blocks "acme.check"', true], ['inlines "acme.field"', true]])('looks up what a new text names while it loads the aggregate: %s', async (rule, kinds) => {
        const { files, holes } = await net(model({ rules: `(${rule})` }));
        const change = files.get('Guides/WriteText.Change.cs')!, root = files.get('Guides/Guide.Aggregate.cs')!;
        expect(change).toContain(': ILoads<Guide, IReadOnlySet<TextTarget>>, IValidatable');
        expect(change).toContain(`var named = TextCheck.NewTargets(Text, existing.Text${kinds ? ', global::Shop.Guide.OwnTextKinds' : ''});\n        if (named.Count is > 0 and <= TextLimits.MaxNewTargets)\n            known.UnionWith(await existing.KnownTargets("text", named, reader, context, cancellationToken));`);
        expect(change).toContain('Execute(Guide guide, IReadOnlySet<TextTarget> data, ChangeContext context) => guide.WriteText(Text, data);');
        expect(root).toContain(`TextCheck.Check(TextAllows, text, Text, knownTargets${kinds ? ', OwnTextKinds' : ''}).ToInvalid("text")`);
        expect(root).toContain('internal partial ValueTask<IReadOnlySet<TextTarget>> KnownTargets(string text, IReadOnlySet<TextTarget> targets, IAggregateReader reader, ChangeContext context, CancellationToken cancellationToken);');
        expect(root.includes('internal static partial TextKinds OwnTextKinds { get; }')).toBe(kinds);
        expect(holes.map(h => h.signature.split('(')[0]).sort()).toEqual(kinds ? ['Guide.KnownTargets', 'Guide.OwnTextKinds -> TextKinds'] : ['Guide.KnownTargets']);
    });

    it('gives a guard in code what the client sent, not what was looked up', async () => {
        const { files, holes } = await net(model({ rules: '(targets "machine")', command: 'guard fine implemented in code raises NoTitle', members: '  error NoTitle conflict en "No title."\n' }));
        expect(files.get('Guides/Guide.Aggregate.cs')).toContain('private partial bool Fine(FormattedText text, DateTimeOffset now);');
        expect(holes.find(h => h.signature.startsWith('Guide.Fine'))!.signature).toBe('Guide.Fine(FormattedText text, DateTimeOffset now) -> bool');
    });

    it('leaves a field whose rules are in code to a command in code', async () => {
        const { files } = await net(model({ rules: '(rules in code)', command: '!implemented in code ', emits: '' }));
        const root = files.get('Guides/Guide.Aggregate.cs')!;
        expect(root).toContain('public FormattedText Text { get; private set; } = FormattedText.Empty;');
        expect(root).not.toContain('TextRules');
        expect(root).toContain('public partial Result WriteText(FormattedText text, DateTimeOffset now);');
    });

    it('copies a text the aggregate stores without rules of its own', async () => {
        const text = model({ fields: '  lastText: FormattedText\n', members: '  event Issued { apply lastText <- text }\n', extra: 'command IssueGuide on Guide { emits Issued }', access: ', IssueGuide' });
        const { files } = await net(text);
        expect(files.get('Guides/Guide.Events.cs')).toContain('private void On(Issued e) => LastText = Text;');
    });

    it('compares two texts, and marks the one a form started from', async () => {
        const text = model({ command: 'base: String\n  skip when input.text == text\n  guard current: input.base == mark(text) raises Changed', members: '  derived textMark: String = mark(text)\n  error Changed conflict en "Changed."\n' });
        const root = await aggregate(text);
        expect(root).toContain('if (text == Text)\n            return Result.Success();\n        if (@base != Text.Mark())');
        expect(root).toContain('public string TextMark => Text.Mark();');
        // a rule of the model's own keeps its name
        const own = 'rule mark(t: String) -> String = t';
        expect(await aggregate(model({ members: '  derived shown: String = mark(title)\n', extra: own }))).toContain('ShopRules.Mark(Title)');
    });

    it('starts an optional one absent: compared with null, then marked', async () => {
        const text = model({ type: 'FormattedText?', event: 'FormattedText?', command: 'base: String\n  guard current: text == null or input.base == mark(text) raises Changed', members: '  error Changed conflict en "Changed."\n' });
        expect(await aggregate(text)).toContain('if (!(Text is null || @base == Text.Mark()))');
    });

    it('is one plain paragraph in a model test', async () => {
        const { tests } = await net(model({ extra: 'test Writes {\n  given StartGuide { title <- "Saw" } -> guide\n  when WriteText { text <- "Switch it off." } on guide\n  then emits TextWritten\n}' }));
        const cs = [...tests.values()].join('\n');
        expect(cs).toContain('new WriteText(guide, FormattedText.Create([new TextPart { Kind = TextPartKinds.Paragraph, Runs = [new TextRun { Text = "Switch it off." }] }]))');
        expect(cs).toContain('using Tarol.RichText;');
    });

    it('is its JSON in a seed', async () => {
        const { files } = await net(model().replace('context Shop', 'context Shop { seed }'));
        const schema = JSON.parse(files.get('Shop.seed.schema.json')!);
        expect(schema.properties.steps.items.oneOf[1].properties.WriteText.properties.text).toEqual({ type: 'object', properties: { v: { const: 1 }, parts: { type: 'array', items: { type: 'object', required: ['kind'] } } }, required: ['v', 'parts'] });
    });

    it('is locked as a type; its rules may change at any time', async () => {
        const lock = async (rules: string) => JSON.stringify(lockOf((await load(model({ rules }))).model));
        expect(await lock(RULES)).toContain('"type":"FormattedText"');
        expect(await lock('(lists)')).toBe(await lock(RULES));
    });
});

describe('the request of a command with a formatted text (D-97)', () => {
    const endpoint = async (text: string, file = 'Guides/WriteText.Change.cs') => (await net(text)).files.get(file)!.split('\n').find(l => l.startsWith('[Endpoint('));

    it('may be as long as its texts, of each command with one and of no other', async () => {
        expect(await endpoint(model())).toBe('[Endpoint("POST /guides/{guide}/write-text", MaxBody = 3 * TextLimits.MaxBytes + 64 * 1024)]');
        expect(await endpoint(model(), 'Guides/StartGuide.Change.cs')).toBe('[Endpoint("POST /guides")]');
    });

    it('counts two texts, one the model leaves to code, and keeps a route of its own', async () => {
        const two = model({ fields: '  note: FormattedText? (bold)\n', members: '  event NoteWritten { note: FormattedText? }\n', command: 'note: FormattedText?', emits: 'emits TextWritten from input\n  emits NoteWritten from input' });
        expect(await endpoint(two)).toContain('", MaxBody = 6 * TextLimits.MaxBytes + 64 * 1024)]');
        expect(await endpoint(model({ rules: '(rules in code)', command: '!implemented in code ', emits: '' }))).toContain('", MaxBody = 3 * TextLimits.MaxBytes + 64 * 1024)]');
        expect(await endpoint(model({ command: 'route PUT "/guides/{guide}/text"' }))).toBe('[Endpoint("PUT /guides/{guide}/text", MaxBody = 3 * TextLimits.MaxBytes + 64 * 1024)]');
    });

    it('is that of an internal command that has a route all the same', async () => {
        expect(await endpoint(model({ command: 'route PUT "/guides/{guide}/text"' }).replace('command WriteText on Guide {', 'command WriteText on Guide internal {')))
            .toBe('[Endpoint("PUT /guides/{guide}/text", MaxBody = 3 * TextLimits.MaxBytes + 64 * 1024)]');
    });

    it('has no entry and no limit where the command has none', async () => {
        expect((await net(model({ kind: 'on' }).replace('command WriteText on Guide {', 'command WriteText on Guide internal {').replace(', WriteText  can', '  can'))).files.get('Guides/WriteText.Change.cs')).not.toContain('MaxBody');
    });
});

describe('the pictures in a formatted text (D-97)', () => {
    const files = async (text: string) => { const r = await load(text); return { cs: (await net(text)).files.get('Shop.Files.cs'), steps: hostSteps(r.model.contexts[0]!) }; };

    it('are kept by the event that stores the text, in one scope of the aggregate', async () => {
        const { cs, steps } = await files(model({ rules: '(images)' }));
        expect(cs).toContain('public static string ScopeOf(Id<Guide> guide) => $"guide/{guide}/text";');
        expect(cs).toContain('        services.KeepFiles<Guide, Guide.TextWritten>(static (guide, e) => [new KeptFiles(ScopeOf(guide), PicturesOf(e.Text))]);\n        return services;');
        expect(cs).not.toContain('Guide.Started');
        expect(steps).toEqual(['services.AddShopFiles(), and .AddScopedFiles() on AddTarol(…), or the pictures in a text are deleted after a week, also from a saved one (Guide)']);
        expect((await net(model({ rules: '(images)' }))).files.get('Shop.Usings.cs')).toContain('global using Tarol.Files;');
    });

    it('are kept by every event: two texts in one, an entity\'s, and one that copies a text', async () => {
        const { cs } = await files(model({ rules: '(images)', event: 'FormattedText  note: FormattedText?', fields: '  note: FormattedText? (images)\n  shared: FormattedText (images)\n',
            members: '  event Issued { shared: FormattedText }\n  entity Step in steps {\n    hint: FormattedText (images)\n    event Added creates { hint: FormattedText }\n  }\n', command: 'note: FormattedText?',
            extra: 'command IssueGuide on Guide { emits Issued { shared <- text } }', access: ', IssueGuide' }));
        expect(cs).toContain('services.KeepFiles<Guide, Guide.TextWritten>(static (guide, e) => [new KeptFiles(ScopeOf(guide), [.. PicturesOf(e.Text), .. PicturesOf(e.Note)])]);');
        expect(cs).toContain('services.KeepFiles<Guide, Guide.Issued>(static (guide, e) => [new KeptFiles(ScopeOf(guide), PicturesOf(e.Shared))]);');
        expect(cs).toContain('services.KeepFiles<Guide, Step.Added>(static (guide, e) => [new KeptFiles(ScopeOf(guide), PicturesOf(e.Hint))]);');
    });

    it('may be in the data of an own kind, which its code names', async () => {
        const { cs, steps } = await files(model({ rules: '(blocks "acme.gallery")' }));
        expect(cs).toContain('PicturesOf(e.Text, Guide.OwnTextKinds)');
        expect(cs).toContain('TextWords.Targets(text, kinds)');
        expect(steps[0]).toContain('where your code lets a text show pictures');
    });

    it('are said where only code knows the rules, and not where the rules allow none', async () => {
        const code = await files(model({ rules: '(rules in code)', command: '!implemented in code ', emits: '' }));
        expect(code.cs).toContain('services.KeepFiles<Guide, Guide.TextWritten>(');
        expect(code.steps).toEqual(['services.AddShopFiles(), and .AddScopedFiles() on AddTarol(…), where your code lets a text show pictures, or they are deleted after a week, also from a saved one (Guide)']);
        expect(await files(model())).toEqual({ cs: undefined, steps: [] });
        // a text that code puts into an event, and no field holds
        expect((await files(model({ members: '  event Sent { words: FormattedText }\n' }))).cs).toContain('KeepFiles<Guide, Guide.Sent>(');
    });

    it('are kept by an event whose text goes into one field with pictures and one without, and only the texts that may show one are asked', async () => {
        const { cs, steps } = await files(model({ rules: '(images)', fields: '  plain: FormattedText (bold)\n  note: FormattedText? (bold)\n', event: 'FormattedText  note: FormattedText?  apply plain <- event.text',
            command: 'note: FormattedText?', kind: 'on' }).replace('command WriteText on Guide {', 'command WriteText on Guide implemented in code {').replace('emits TextWritten from input', ''));
        expect(cs).toContain('services.KeepFiles<Guide, Guide.TextWritten>(static (guide, e) => [new KeptFiles(ScopeOf(guide), PicturesOf(e.Text))]);');
        expect(steps[0]).toContain('or the pictures in a text are deleted');
        // one text that surely shows some makes the event sure, whatever another one of it does
        expect((await files(model({ rules: '(images)', event: 'FormattedText  words: FormattedText?', command: '!implemented in code ', emits: '' }))).steps[0]).toContain('or the pictures in a text are deleted');
    });

    it('are read from the texts of each aggregate with its own kinds only, and the host hears of those that surely show some', async () => {
        const { cs, steps } = await files(model({ rules: '(images, blocks "acme.gallery")', extra: 'aggregate Leaflet {\n  text: FormattedText (images)\n  event Printed { text: FormattedText }\n}\n'
            + 'aggregate Poster {\n  text: FormattedText (rules in code)\n  event Hung { text: FormattedText }\n}' }));
        expect(cs).toContain('PicturesOf(e.Text, Guide.OwnTextKinds)');
        expect(cs).toContain('services.KeepFiles<Leaflet, Leaflet.Printed>(static (leaflet, e) => [new KeptFiles(ScopeOf(leaflet), PicturesOf(e.Text))]);');
        expect(cs).toContain('services.KeepFiles<Poster, Poster.Hung>(');
        expect(steps).toEqual(['services.AddShopFiles(), and .AddScopedFiles() on AddTarol(…), or the pictures in a text are deleted after a week, also from a saved one (Guide, Leaflet)']);
    });

    it('are the pictures of a text, not the other things it names', async () => {
        const { cs } = await files(model({ rules: '(images, targets "guide")' }));
        expect(cs).toContain('if (target.Kind == TextTarget.Image && Id<IFile>.TryParse(target.Id, null, out var id))');
    });

    it('are the application\'s to keep where the model doesn\'t know the event, and generate says so', async () => {
        const extern = (members: string) => files(`context Shop\nextern aggregate Guide {\n  title: String\n${members}}\ncommand WriteText on Guide implemented in code { text: FormattedText }\nrole Writer { can execute WriteText }`);
        const step = (why: string) => `services.KeepFiles<Guide, …>(…) for each event whose text may show pictures, and .AddScopedFiles() on AddTarol(…), or they are deleted after a week, also from a saved text (${why})`;
        const byHand = { cs: undefined, steps: [step('Guide is extern: nothing is generated for its events')] };
        expect(await extern('  text: FormattedText\n  event Written { text: FormattedText }\n')).toEqual(byHand);
        expect(await extern('  text: FormattedText (images)\n')).toEqual(byHand);
        expect(await extern('')).toEqual(byHand);
        // the field alone says it, where no command of the model takes the text
        expect((await files('context Shop\nextern aggregate Guide {\n  text: FormattedText\n}')).steps).toEqual(byHand.steps);
        expect(await extern('  text: FormattedText (bold)\n  event Written { text: FormattedText }\n')).toEqual({ cs: undefined, steps: [] });
        expect(await extern('  text: FormattedText (bold)\n')).toEqual({ cs: undefined, steps: [] });
        // the root is hand-written, and with it the event that stores the text
        const partial = 'context Shop\npartial aggregate Guide {\n  title: String\n}\ncommand WriteText on Guide implemented in code { text: FormattedText }\nrole Writer { can execute WriteText }';
        expect((await files(partial)).steps).toEqual([step('the model has no event of Guide that holds its text')]);
    });
});

describe('a text that may show no picture any more', () => {
    it.each([['a project of its own', 'Shop', ''], ['a project it shares', 'App', 'Shop/']])('makes generate say once which scope the saved pictures have, as the generated one goes: %s', (_, folder, below) => {
        const dir = mkdtempSync(join(tmpdir(), 'tarol-pictures-'));
        try {
            mkdirSync(join(dir, 'model'));
            writeFileSync(join(dir, 'tarol.json'), JSON.stringify({ net: 'net', skills: false, projects: { Shop: folder, Yard: 'App' } }));
            writeFileSync(join(dir, 'model', 'yard.tarol'), 'context Yard\naggregate Bay {\n  name: String\n  event Opened { name: String }\n}');
            const generate = (rules: string, more = '') => {
                writeFileSync(join(dir, 'model', 'shop.tarol'), model({ rules, extra: more }));
                const r = spawnSync(process.execPath, ['--import', 'tsx', join(import.meta.dirname, '..', 'packages', 'cli', 'src', 'main.ts'), 'generate', dir], { encoding: 'utf8' });
                expect(r.stderr).toBe('');
                return r.stdout.split('\n').filter(l => l.startsWith('  host: no text'));
            };
            const leaflet = (rule: string) => `aggregate Leaflet {\n  text: FormattedText (${rule})\n  event Printed { text: FormattedText }\n}`;
            const file = join(dir, 'net', folder, `${below}Shop.Files.cs`);
            const says = (a: string) => `  host: no text of ${a} may show a picture any more, but the saved ones still do. To go on showing them, keep its KeepFiles and its scope $"${a.toLowerCase()}/{${a.toLowerCase()}}/text" in a file of your own, as ${below}Shop.Files.cs had them`;
            expect(generate('(images, bold)', leaflet('images'))).toEqual([]);
            expect(generate('(bold)', leaflet('images'))).toEqual([says('Guide')]);
            expect(existsSync(file)).toBe(true);
            expect(generate('(bold)', leaflet('bold'))).toEqual([says('Leaflet')]);
            expect(existsSync(file)).toBe(false);
            expect(generate('(bold)', leaflet('bold'))).toEqual([]);
        } finally { rmSync(dir, { recursive: true, force: true }); }
    });
});

describe('a reaction that copies a text to another aggregate', () => {
    const copies = ({ from = '(images)', to = '(images)', member = 'text', head = 'command CopyText on Manual', give = 'manual <- event.manual  ', body = 'emits Copied from input' } = {}) => `context Shop
aggregate Source {
  text: FormattedText ${from}
  event Sent { manual: Manual  text: FormattedText }
}
aggregate Manual {
  text: FormattedText ${to}
  event Started { }
  event Copied { text: FormattedText }
}
command StartManual creates Manual { emits Started }
${head} { text: FormattedText  reactsTo Source.Sent { ${give}text <- event.${member} }  ${body} }
role Writer { can execute StartManual }`;
    const said = async (text: string) => (await load(text)).diagnostics.map(d => `${d.severity}: ${d.message}`);

    it('is refused where the text may show pictures: they belong to the aggregate they were uploaded for', async () => {
        expect(await said(copies())).toEqual([
            'error: CopyText.text copies Source.Sent.text, whose text may show pictures, and a picture belongs to the Source it was uploaded for, so Manual can\'t keep it: '
            + 'the reaction fails at every attempt, and CopyText never happens. Implement CopyText in code and leave the pictures out']);
        expect(await said(copies({ from: '(rules in code)', to: '(bold)' }))).toEqual([expect.stringMatching(/^warning: CopyText\.text copies Source\.Sent\.text\. Where your code lets that text show pictures: a picture belongs to the Source/)]);
        expect(await said(copies({ from: '(bold)', to: '(bold)' }))).toEqual([]);
        expect(await said(copies({ head: 'command CopyText on Manual implemented in code', body: '' }))).toEqual([]);
    });

    it('is not where an aggregate reacts to its own event: the pictures are its own', async () => {
        const own = (stream: string) => model({ rules: '(images)', fields: '  sent: FormattedText (images)\n', members: '  event Sent { guide: Guide  sent: FormattedText }\n',
            extra: `command KeepSent on Guide { sent: FormattedText  reactsTo Guide.TextWritten { guide <- event.${stream}  sent <- event.text }  emits Noted from input }` })
            .replace('  event Sent { guide: Guide  sent: FormattedText }\n', '  event Noted { sent: FormattedText }\n');
        expect(await said(own('stream'))).toEqual([]);
        const other = own('stream').replace('event TextWritten { text: FormattedText }', 'event TextWritten { text: FormattedText  next: Guide? }').replace('guide <- event.stream', 'guide <- event.next');
        expect((await said(other)).join()).toContain('error: KeepSent.sent copies Guide.TextWritten.text, whose text may show pictures');
    });

    it('is refused where the text may hold what the other field doesn\'t allow', async () => {
        const more = async (from: string, to: string) => (await said(copies({ from, to }))).map(x => /which may hold (.*); text of Manual doesn't allow that/.exec(x)?.[1] ?? x);
        expect(await more('(headings 1..3, lists, bold, targets "guide", "step", max 9000)', '(headings 1..2, bold, targets "guide", max 5000)')).toEqual(['headings 3, lists, targets "step", max 9000']);
        expect(await more('(bold)', '(bold, max 5000)')).toEqual(['more than 5000 characters']);
        expect(await more('(bold, max 100)', '(headings 1..3, lists, bold, max 5000)')).toEqual([]);
        expect(await more('(bold, max 100)', '(bold)')).toEqual([]);
    });
});

describe('a formatted text in the UI manifest', () => {
    it('is a kind of field with the rules of what it is stored in, and a view says which members are texts', async () => {
        const { json, screens } = await ui(model());
        expect(json.hints.writeText).toEqual({ text: 'formatted' });
        expect(json.texts).toEqual({ writeText: { text: { headings: [1, 2], lists: true, bold: true, max: 5000 } } });
        expect(json.reads.guideDetails.texts).toEqual(['text']);
        expect(screens).toContain('export const texts = {');
        expect(screens).toContain('hints, texts, errorFields,');
    });

    it('says code where only the application knows the rules, and gives the field\'s to a command in code', async () => {
        const inCode = { command: '!implemented in code ', emits: '' };
        expect((await ui(model({ rules: '(rules in code)', ...inCode }))).json.texts.writeText.text).toBe('code');
        expect((await ui(model({ rules: '(bold)', ...inCode }))).json.texts.writeText.text).toEqual({ bold: true });
        expect((await ui(model({ rules: '(bold)', ...inCode }).replace('{\n  text: FormattedText\n', '{\n  words: FormattedText\n'))).json.texts.writeText.words).toBe('code');
    });

    it('stays as it was in a model without one', async () => {
        const { json, screens } = await ui(model().replace(`FormattedText ${RULES}`, 'Text').replaceAll('FormattedText', 'Text'));
        expect(json).not.toHaveProperty('texts');
        expect(json.reads.guideDetails).not.toHaveProperty('texts');
        expect(screens).not.toContain('texts');
        expect(screens).not.toContain('formatted');
    });
});

describe('the rules of a formatted text', () => {
    it.each([
        ['(headings)', 'headings names the levels a text may have, 1 to 3 (headings 1..2, headings 1)'],
        ['(headings 1..4)', 'headings names the levels'], ['(headings 0..2)', 'headings names the levels'], ['(headings 3..1)', 'headings names the levels'],
        ['(lists 2)', 'lists takes no value'], ['(bold "x")', 'bold takes no value'], ['(tables in code)', 'tables takes no value'],
        ['(targets)', 'targets names what is allowed (targets "machine")'], ['(targets "Machine")', 'targets "Machine": a name is lowercase letters, digits and hyphens (targets "machine")'],
        ['(targets "image")', 'targets "image": a picture is allowed by images'], ['(targets "a", "a")', 'targets names one twice'],
        ['(blocks "check")', 'blocks "check": a name is lowercase letters, digits and hyphens, after the owner\'s name and a dot (blocks "acme.check")'],
        ['(textStyles "a.b")', 'textStyles "a.b"'], ['(max 0)', 'max is a whole number of characters (max 5000), not 0'], ['(max 1.5)', 'max is a whole number'],
        ['(lists, lists)', 'lists is said twice'], ['(underline)', 'underline is no rule of a formatted text (headings 1..2, lists,'], ['(length 1..5)', 'length is no rule of a formatted text'],
        ['(notEmpty)', 'notEmpty is no rule'], ['(rules)', 'rules in code: the application says'], ['(rules in code, lists)', 'rules in code stands alone'], ['(lists, rules in code)', 'rules in code stands alone']
    ])('refuse %s', async (rules, message) => {
        expect(await errors(model({ rules }))).toContainEqual(expect.stringContaining(`text: ${message}`));
    });

    it('are said where the text is stored, or left to code', async () => {
        expect(await errors(model({ rules: '' }))).toEqual(['Guide.text: say what the text allows: text: FormattedText (headings 1..2, lists, bold, max 5000); or (rules in code) where the application decides it']);
        expect(await errors(model({ input: 'FormattedText (lists)' }))).toEqual(['WriteText.text: what a text allows is said once, where it is stored (the aggregate\'s or entity\'s field); drop it here']);
        expect(await errors(model({ event: 'FormattedText (lists)' }))).toEqual(['TextWritten.text: what a text allows is said once, where it is stored (the aggregate\'s or entity\'s field); drop it here']);
    });

    it('stand on no other type', async () => {
        const said = 'unknown constraint lists (length, range, min, max, scale, count, pattern, email, notEmpty)';
        expect(await errors(model({ extra: 'value Name: String (lists)' }))).toEqual([`Name: ${said}`]);
        expect(await errors(model().replace('Guide { title: String  emits', 'Guide { title: String (lists)  emits'))).toEqual([`title: ${said}`]);
    });
});

describe('a formatted text is refused', () => {
    const at = 'a formatted text is a field of an aggregate or entity, a member of its event or a command\'s input';
    it.each([
        ['in a list', model({ fields: '  others: List<FormattedText>\n' }), 'List<FormattedText> is not stored: one text has headings and lists of its own, or an entity holds one text each'],
        ['in a record', model({ extra: 'record Page { text: FormattedText }' }), `text: ${at}, not of record Page`],
        ['in an operation', model({ extra: 'operation Improve implemented in code { route POST "/api/improve"  text: FormattedText  returns String }', access: ', Improve' }), `text: ${at}, not of the operation Improve`],
        ['in a rule', model({ extra: 'rule blank(t: FormattedText) -> Bool = true' }), at],
        ['as personal data', model({ type: 'FormattedText?', event: 'FormattedText? pii', rules: '(lists) pii' }), 'text: personal data in a formatted text isn\'t offered yet; keep it in a Text? pii beside it'],
        ['with an initial value', model({ rules: '(lists) = "x"' }), 'text: a formatted text has no initial value; a required one starts empty, an optional one absent'],
        ['as searchable', model({ fields: '  searchable text\n' }), 'Guide: searchable text is a formatted text; search reads text (write its words into a Text field in code: TextWords.Search)'],
        ['as a derived member', model({ members: '  derived copy: FormattedText = text\n' }), at],
        ['as a key', model({ members: '  unique text raises Taken\n  error Taken conflict en "Taken."\n' }), 'Guide: unique text is a formatted text; a key is a single value'],
        ['as an aggregate\'s key', model({ fields: '  key text\n' }), 'key text of Guide is FormattedText; a key is made of Guid, String, Int, Long, Date, ids and enums (a time as its Date and an Int hour)'],
        ['as a list\'s column', model({ extra: 'list Guides of Guide { columns title, text }' }), 'Guides: text is a formatted text; a row holds none (its view shows it)'],
        ['as a list\'s filter', model({ extra: 'list Guides of Guide { columns title  filter text }' }), 'Guides: text is a formatted text; a row holds none (its view shows it)'],
        ['in a finding', model({ type: 'FormattedText?', event: 'FormattedText?', extra: 'finding unwritten warning about Guide g when g.text == null en "No text."' }), 'finding unwritten reads text, a formatted text, which a row doesn\'t hold; write it in code'],
        ['as a view\'s title', model().replace('shows all', 'shows all  title text'), 'GuideDetails: title text is a formatted text; a title is one line of text'],
        ['ordered', model({ command: 'guard more: input.text > text raises Odd', members: '  error Odd conflict en "Odd."\n' }), 'WriteText.more: orders FormattedText and FormattedText'],
        ['compared with a plain text', model({ command: 'guard more: input.text == title raises Odd', members: '  error Odd conflict en "Odd."\n' }), 'WriteText.more: compares FormattedText with String'],
        ['as what a test expects', model({ extra: 'test Writes {\n  given StartGuide { title <- "Saw" } -> guide\n  when WriteText { text <- "Off." } on guide\n  then emits TextWritten { text <- "Off." }\n}' }),
            'Writes: text is a formatted text; its parts have ids a test can\'t foresee, compare it in a test of the host'],
        ['as a number in a test', model({ extra: 'test Writes {\n  given StartGuide { title <- "Saw" } -> guide\n  when WriteText { text <- 1 } on guide\n  then emits TextWritten\n}' }), 'Writes: WriteText.text is a formatted text; a test gives its words, which become one paragraph (text <- "Switch it off.")']
    ])('%s', async (_, text, message) => {
        expect(await errors(text)).toContain(message);
    });

    it.each([
        ['mark(title)', 'only a formatted text has a mark, and this is String'], ['mark(input.text, text)', 'mark takes one formatted text (mark(text))'], ['mark(note)', 'FormattedText? may be absent; compare it with null first']
    ])('a mark of anything else: %s', async (call, message) => {
        expect(await errors(model({ fields: '  note: FormattedText?\n', command: `guard current: ${call} == "x" raises Odd`, members: '  error Odd conflict en "Odd."\n' }))).toContainEqual(expect.stringContaining(message));
    });
});

describe('a command that writes a formatted text', () => {
    const second = { fields: '  note: FormattedText? (bold)\n', members: '  event NoteWritten { note: FormattedText? }\n' };
    it.each([
        ['is in code where the rules are', model({ rules: '(rules in code)' }), 'WriteText: TextWritten.text: the rules of text are in code, so WriteText is implemented in code and checks the text with them (TextCheck.Check)'],
        ['stores it', model({ members: '  event Sent { words: FormattedText }\n', emits: 'emits Sent { words <- input.text }' }), 'WriteText: Sent.words is stored in no field of Guide, so no rules hold for it; add words: FormattedText (…) to it'],
        ['has it in an event', model({ emits: 'emits Started { title <- "x" }' }), 'WriteText.text goes into no event, so nothing stores or checks it; remove it, or map it (emits … { text <- input.text })'],
        ['takes it from an input', model({ command: 'let kept = input.text', emits: 'emits TextWritten { text <- kept }' }), 'WriteText: TextWritten.text: a formatted text comes from an input or is a text Guide stores already; anything else is implemented in code, which checks it'],
        ['has one set of rules for it', model({ ...second, emits: 'emits TextWritten from input\n  emits NoteWritten { note <- input.text }' }), 'WriteText.text is stored in text and note, whose rules differ; a form shows one set of rules, so give each an input of its own'],
        ['finds the entity\'s text in code', model({ members: '  entity Step in steps {\n    text: FormattedText (lists)\n    event Added creates { }\n    event Changed { text: FormattedText }\n  }\n', command: 'step: Guid', emits: 'emits Step.Changed at input.step { text <- input.text }' }),
            'WriteText: Step.Changed.text: a text of an existing Step is checked against the one it has, which the model doesn\'t find; implement WriteText in code'],
        ['loads nothing on a creation', model({ rules: '(targets "machine")' }).replace('title: String  emits Started from input', 'title: String  text: FormattedText  emits Started from input').replace('event Started { title: String }', 'event Started { title: String  text: FormattedText }'),
            'StartGuide.text may name things that are looked up first (targets), and a command that creates Guide loads nothing; create it without the text and write it with a command on Guide'],
        ['loads one thing', model({ rules: '(images)', command: 'loads names: List<String> by "Names.All"' }), 'WriteText.text may name things that are looked up first (images), and the command loads names already; implement it in code'],
        ['reads nothing its aggregate names beside it', model({ rules: '(targets "machine")', fields: '  after: Guide\n', command: 'reads Guide at after\n  guard open: Guide.title != "" raises Closed', members: '  error Closed conflict en "Closed."\n' }).replace('title: String  emits Started', 'title: String  after: Guide  emits Started').replace('event Started { title: String }', 'event Started { title: String  after: Guide }'),
            'WriteText.text may name things that are looked up first (targets), and the command reads the Guide its Guide names already; a change loads one thing beside its Guide, so write the text with a command of its own'],
        ['asks no list beside it', model({ rules: '(blocks "acme.check")', fields: '  after: Guide?\n', command: 'guard last: not any(Guides where after == this) raises Used', members: '  error Used conflict en "Used."\n', extra: 'list Guides of Guide { columns title, after }' }),
            'WriteText.text may name things that are looked up first (blocks), and its guard asks a list already; a command loads data or asks a list, not both'],
        ['finds the aggregate by its id', model({ rules: '(targets "machine")' }).replace('aggregate Guide {', 'aggregate Guide perTenant {').replace('command StartGuide creates Guide {', 'command StartGuide on Guide orStart {'),
            'WriteText.text may name things that are looked up first (targets): that needs a Guide found by its id, not by its tenant; implement it in code']
    ])('%s', async (_, text, message) => {
        expect(await errors(text)).toContain(message);
    });

    it('is the language\'s own type: a model that declares it drops the line', async () => {
        expect(await errors(model({ extra: 'extern record FormattedText' }))).toContainEqual(expect.stringContaining("but found `FormattedText`"));
    });

    it('may leave a text out or clear it', async () => {
        const optional = { type: 'FormattedText?', event: 'FormattedText?' };
        expect(await aggregate(model({ ...optional, extra: 'command ClearText on Guide { emits TextWritten { text <- null } }', access: ', ClearText' }))).toContain('return Raise(new TextWritten(null));');
    });
});
