using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Results;
using Tarol.RichText;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: a repair guide's text (FormattedText in the model, D-95). The generated change looks up what a new text names, holds the
/// text to the rules of the model against the stored one, and refuses a text that was started from an older one.
/// </summary>
public sealed class RepairGuideTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly Actor Mo = Actor.User("mo");

    private static TextPart Part(string kind, string words, int level = 0) => new() { Kind = kind, Level = level, Runs = [new TextRun { Text = words }] };

    private static FormattedText LinkTo(object guide) => FormattedText.Create([new TextPart
    {
        Kind = TextPartKinds.Paragraph,
        Runs = [new TextRun { Text = "First " }, new TextRun { Target = "guide", Id = guide.ToString()! }]
    }]);

    private static async Task<Id<RepairGuide>> Add(ChangeTest test, string title)
        => (Id<RepairGuide>)(await test.When(new AddRepairGuide(title), Mo)).Result.GetValueOrThrow().StreamId;

    private static ChangeTest Workshop() => ChangeTest.At(new DateTimeOffset(2026, 11, 2, 10, 0, 0, TimeSpan.Zero), Json).InTenant(Id<ITenant>.New());

    private static async Task<string> Refusal(ChangeTest test, WriteRepairGuide change)
        => (await test.When(change, Mo)).Result.TryGetValue(out Violation? violation) ? string.Join(' ', Assert.IsType<Invalid>(violation).Errors.Select(e => $"{e.Field}={e.Code}")) : "nothing";

    [Fact]
    public async Task A_text_is_saved_and_read_back_as_it_was()
    {
        var test = Workshop();
        var guide = await Add(test, "Change a tube");
        Assert.Equal(FormattedText.Empty, test.Load(guide).Text);
        var text = FormattedText.Create([Part(TextPartKinds.Heading, "Change a tube", 1), Part(TextPartKinds.Number, "Take the wheel off.", 1), Part(TextPartKinds.Number, "Lift the tyre.", 1)]);

        var saved = await test.When(new WriteRepairGuide(guide, text, test.Load(guide).TextMark), Mo);

        Assert.True(saved.Result.IsSuccess, saved.Result.ToString());
        Assert.Equal(text, RepairGuideDetails.From(test.Load(guide)).Text);
        Assert.Equal(text.Mark(), RepairGuideDetails.From(test.Load(guide)).TextMark);
        // the same text again is no change
        Assert.Empty((await test.When(new WriteRepairGuide(guide, text, text.Mark()), Mo)).Events);
    }

    [Fact]
    public async Task What_the_model_does_not_allow_is_refused_at_its_part()
    {
        var test = Workshop();
        var guide = await Add(test, "Change a tube");
        var text = FormattedText.Create([Part(TextPartKinds.Heading, "Too deep", 3)]);

        Assert.Equal($"text.{text.Parts[0].Id}=Text.NotAllowed", await Refusal(test, new WriteRepairGuide(guide, text, FormattedText.Empty.Mark())));
    }

    [Fact]
    public async Task A_link_leads_to_a_guide_that_is_there()
    {
        var test = Workshop();
        var guide = await Add(test, "Change a tube");
        var other = await Add(test, "Take a wheel off");

        var missing = LinkTo(Id<RepairGuide>.New());
        Assert.Equal($"text.{missing.Parts[0].Id}=Text.TargetUnknown", await Refusal(test, new WriteRepairGuide(guide, missing, FormattedText.Empty.Mark())));
        Assert.True((await test.When(new WriteRepairGuide(guide, LinkTo(other), FormattedText.Empty.Mark()), Mo)).Result.IsSuccess);
    }
}
