#pragma warning disable TVAL006 // test data: value objects built without their rules
using Tarol.Audit;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Persistence;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: what the change log says about a duty's steps (D-93). The generated events name the step ([AuditItem]), so a step is
/// compared with itself, never with the one before it, and a dropped one is forgotten.
/// </summary>
public sealed class ChangeLogTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Each_step_has_its_own_values_in_the_log()
    {
        var tenant = Id<ITenant>.New();
        var codec = new EventCodec(Json).Add<Duty>();
        var test = ChangeTest.At(Start, new ChangeTestOptions { Codec = codec }).InTenant(tenant);
        var staff = Actor.User("sam");
        var duty = (Id<Duty>)(await test.When(new NameDuty(new DutyKey("first-aid"), "First aid", "FA", "First aid", Shift.Day), staff)).Result.GetValueOrThrow().StreamId;
        async Task Do<T>(T change) where T : IChange<Duty>
        {
            test.At(test.Clock.GetUtcNow().AddMinutes(1));
            Assert.True((await test.When(change, staff)).Result.IsSuccess);
        }
        await Do(new AddDutyStep(duty, new DutyKey("kit"), "Check the kit", true));
        await Do(new AddDutyStep(duty, new DutyKey("phone"), "Check the phone", true));
        await Do(new ChangeDutyStep(duty, new DutyKey("kit"), "Fill the kit", true));
        await Do(new DropDutyStep(duty, new DutyKey("kit")));
        await Do(new AddDutyStep(duty, new DutyKey("kit"), "Fill the kit", true));

        var log = new AuditHost(new AuditRegistry().Add<Duty>(), new InMemoryAuditStore(), test.Store, codec);
        await log.CatchUp(Ct);
        async Task<IEnumerable<(string?, AuditKind, string?, string?, string?)>> Rows(string item)
            => (await AuditLogs.Over(log, null).Query(new AuditQuery { Target = duty.Value, Item = item }, OperationContext.Start(staff, tenant, test.Clock), Ct)).GetValueOrThrow().Items
                .OrderBy(r => r.At).ThenBy(r => r.Field, StringComparer.Ordinal).Select(r => (r.Event, r.Kind, r.Field, r.Before, r.After));

        Assert.Equal(
        [
            ("duty.step_added", AuditKind.Created, "required", null, "true"),
            ("duty.step_added", AuditKind.Created, "text", null, "\"Check the kit\""),
            ("duty.step_changed", AuditKind.Changed, "text", "\"Check the kit\"", "\"Fill the kit\""),
            ("duty.step_dropped", AuditKind.Removed, null, null, null),
            ("duty.step_added", AuditKind.Created, "required", null, "true"),
            ("duty.step_added", AuditKind.Created, "text", null, "\"Fill the kit\""),
        ], await Rows("kit"));
        Assert.Equal(["required", "text"], (await Rows("phone")).Select(r => r.Item3));
    }
}
