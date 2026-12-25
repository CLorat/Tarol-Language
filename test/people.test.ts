// People and the order of reactions in the model's tests (D-83, D-84): `person rita: Rider` gives a step `by rita` what the
// role grants, decided by the generated access; `then waits` and `then runs` say which reaction runs when.
import { describe, expect, it } from 'vitest';
import { loadTexts } from '@tarol/language';
import { generateNet } from '@tarol/generator-net';

const desk = (tests: string, people = 'person ann: Agent\nperson lee: Lead, Agent') => `context Desk
aggregate Ticket {
  owner: User
  states Open initial, Closed
  event Opened { owner: User  -> Open }
  event Closed { -> Closed }
}
aggregate Letter {
  ticket: Ticket
  event Written { ticket: Ticket }
}
aggregate Count {
  ticket: Ticket
  event Counted { ticket: Ticket }
}
command OpenTicket creates Ticket { emits Opened { owner <- currentUser } }
command CloseTicket on Ticket { transitions Open -> Closed  emits Closed }
command WriteLetter creates Letter internal { ticket: Ticket  reactsTo Ticket.Closed { ticket <- event.stream }  emits Written from input }
command CountTicket creates Count internal { ticket: Ticket  reactsTo Ticket.Closed { ticket <- event.stream }  emits Counted from input }
role Agent claim "agent" { can execute OpenTicket  can execute CloseTicket where owner == currentUser  can read Ticket }
role Lead claim "team-lead" { can execute OpenTicket  can read Letter, Count }
${people}
${tests}`;
const steps = (text: string) => desk(`test Plays {\n  given OpenTicket by ann -> t\n${text}\n}`);

async function load(...texts: string[]) {
    const r = await loadTexts(texts.map((text, i) => ({ path: `m${i}.tarol`, text })));
    return { errors: r.diagnostics.filter(d => d.severity === 'error').map(d => d.message), model: r.model };
}
const testsOf = async (text: string) => {
    const { errors, model } = await load(text);
    expect(errors).toEqual([]);
    return generateNet(model).get('Desk')!.tests.get('Desk.Model.Tests.cs')!;
};

describe('people in the tests (D-83)', () => {
    it('runs a step by a person with their roles, through the generated access', async () => {
        const text = await testsOf(steps('  when CloseTicket by lee\n  then error "Auth.Forbidden"'));
        expect(text).toContain('AddTarolSecurity(DeskSecurity.Map).AddDeskRules()');
        expect(text).toContain('ChangeTest.At(new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero), Json, Access)');
        expect(text).toContain('test.When(new OpenTicket(), Actor.User("ann"), As("ann", "agent"))');
        expect(text).toContain('Actor.User("lee"), As("lee", "team-lead", "agent"))');
    });

    it('leaves a step by the system, and one without by, unchecked', async () => {
        const text = await testsOf(desk('test Alone {\n  given OpenTicket -> t\n  when CloseTicket on t by system\n  then ok\n}'));
        expect(text).not.toContain('Access');
        expect(text).not.toContain('Tarol.Security');
        expect(text).toContain('Actor.User("system"));');
    });

    it('changes nothing in a model without people', async () => {
        const text = await testsOf(desk('test Plays {\n  given OpenTicket by ann -> t\n  when CloseTicket by zed\n  then ok\n}', ''));
        expect(text).not.toContain('As(');
        expect(text).toContain('Actor.User("zed"));');
    });

    it('checks the access of a test that runs reactions too', async () => {
        const text = await testsOf(steps('  given CloseTicket by ann\n  then reactions'));
        expect(text).toContain('GeneratedReactions.Set, new ReactionTestOptions { StateOptions = Json, Authorization = Access })');
    });

    it('refuses a name nobody has, so a misspelt one is no unchecked step', async () => {
        expect((await load(steps('  when CloseTicket by an\n  then ok'))).errors).toEqual([
            'Plays: CloseTicket by an: the model declares people, and an is none of them (person an: <Role>, or by system for a step nobody\'s access decides)']);
    });

    it('refuses a person declared twice, a role twice and a person called system', async () => {
        const none = 'test Opens {\n  when OpenTicket\n  then ok\n}';
        expect((await load(desk(none, 'person ann: Agent\nperson ann: Lead'))).errors).toEqual(['person ann is declared twice; a name is one person in the whole model']);
        expect((await load(desk(none, 'person ann: Agent, Agent'))).errors).toEqual(['person ann has the role Agent twice']);
        expect((await load(desk(none, 'person system: Agent'))).errors).toEqual(["person system: the system is nobody's name; `by system` runs unchecked, as reactions do"]);
        expect((await load(desk(none, 'person ann: Agnet'))).errors[0]).toContain("Could not resolve reference to RoleDecl named 'Agnet'");
    });

    it('lets another context name the person, whose role there may be the first one\'s', async () => {
        const shop = `context Shop\naggregate Order {\n  event Placed { }\n}\ncommand PlaceOrder creates Order { emits Placed }\nrole Buyer claim "agent" { can execute PlaceOrder  can read Order }\ntest Places {\n  when PlaceOrder by ann\n  then ok\n}`;
        const { errors, model } = await load(desk(''), shop);
        expect(errors).toEqual([]);
        expect(generateNet(model).get('Shop')!.tests.get('Shop.Model.Tests.cs')).toContain('As("ann", "agent")');
        const { model: other } = await load(desk('', 'person ann: Shop.Buyer'), shop);
        expect(other.contexts.find(c => c.name === 'Desk')!.people).toEqual([{ name: 'ann', roles: ['Shop.Buyer'], claims: ['agent'], docs: [] }]);
    });

    it('refuses a person where no generated access could decide: no role, or a partial context', async () => {
        const shop = (partial: string) => `context Shop${partial}\naggregate Order {\n  event Placed { }\n}\ncommand PlaceOrder creates Order { emits Placed }\ntest Places {\n  when PlaceOrder by ann\n  then ok\n}`;
        expect((await load(desk(''), shop(''))).errors).toContain('Places: PlaceOrder by ann: Shop declares no role, so nobody may run its commands (role … { can execute PlaceOrder }, or by system)');
        expect((await load(desk(''), shop(' { partial }'))).errors).toContain("Places: PlaceOrder by ann: Shop is partial, its access is written by hand, and a generated test can't decide it (by system runs the step unchecked)");
    });

    it('keeps person, waits and runs usable as field names', async () => {
        const text = 'context Q\naggregate Visit {\n  person: Text\n  event Noted { person: Text  waits: Int  runs: Int }\n}\ncommand Note creates Visit internal { person: Text  waits: Int  runs: Int  emits Noted from input }';
        expect((await load(text)).errors).toEqual([]);
    });
});

describe('the order of reactions (D-84)', () => {
    it('says what waits, runs one reaction alone and reads what it emitted', async () => {
        const text = await testsOf(steps('  given CloseTicket by ann\n  then waits WriteLetter\n  then runs CountTicket\n  then emits Counted { ticket <- t }\n  then waits WriteLetter\n  then reactions\n  then emits Written'));
        expect(text).toContain('var waiting1 = (await test.Waiting()).Select(row => row.Reaction);\n        Assert.Contains("WriteLetter", waiting1);');
        expect(text).toContain('var attempts1 = await test.Run("CountTicket");');
        expect(text).toContain('Assert.True(attempts1.Count > 0, "CountTicket does not wait: nothing it reacts to is due");');
        expect(text).toContain('Assert.Single(reacted1.OfType<Count.Counted>());');
        expect(text).toContain('var attempts2 = await test.Drain();');
    });

    it('refuses a command that reacts to nothing, a step before any command and another context\'s reaction', async () => {
        expect((await load(steps('  then runs CloseTicket'))).errors).toEqual(['Plays: then runs CloseTicket: CloseTicket reacts to no event (reactsTo …); run it with when CloseTicket']);
        expect((await load(desk('test Early {\n  then waits WriteLetter\n  when OpenTicket\n  then ok\n}'))).errors).toEqual(['Early: a then before any given or when']);
        const shop = 'context Shop\naggregate Order {\n  event Placed { }\n}\ncommand PlaceOrder creates Order { emits Placed }\nrole Buyer { can execute PlaceOrder  can read Order }\ntest Places {\n  when PlaceOrder\n  then runs Desk.WriteLetter\n}';
        expect((await load(desk(''), shop)).errors).toEqual(["Places: then runs WriteLetter: a test runs the reactions of Shop, and WriteLetter is another context's"]);
    });
});
