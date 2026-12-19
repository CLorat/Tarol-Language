#pragma warning disable TVAL006 // test data: value objects built without their rules
using System.Security.Claims;
using Rentals;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Queries;
using Tarol.Results;
using Tarol.Sagas;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the group inbox's list scope (D-65). The model's tests read the projection without the endpoint, so this
/// test applies the generated <see cref="WarrantyClaimInboxScope"/> the way Tarol-Net's list endpoint does: each handler finds the
/// claim, someone else finds nothing, and a caller without a subject finds nothing either.
/// </summary>
public sealed class InboxScopeTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    [Theory]
    [InlineData("sam", 1)]
    [InlineData("sue", 1)]
    [InlineData("staff", 0)]
    [InlineData(null, 0)]
    public async Task The_inbox_shows_a_claim_to_its_handlers_only(string? sub, int expected)
    {
        var tenant = Id<ITenant>.New();
        var test = ReactionTest.At(Start, GeneratedReactions.Set, Json).InTenant(tenant);
        var started = await test.When(new StartWarrantyCase(new BikeCode("B-9"), ["sam", "sue"]), Actor.User("staff"));
        Assert.True(started.Result.IsSuccess, $"StartWarrantyCase: {started.Result}");
        Assert.All(await test.Drain(), a => Assert.True(a.Verdict == Verdict.Done, $"reaction {a.Row.Reaction}: {a.Verdict} {a.Reason}"));
        var rows = ProjectionTest<WarrantyClaimInboxRow>.Over(test.Store);
        await rows.CatchUp();

        var principal = new ClaimsPrincipal(new ClaimsIdentity(sub is null ? [] : [new Claim("sub", sub)], "test"));
        var context = new ChangeContext(OperationContext.Start(Actor.User(sub ?? "anonymous"), tenant, TimeProvider.System), Start);
        var scope = await new WarrantyClaimInboxScope().Scope(context, principal, CancellationToken.None);
        var page = (await rows.Search(new ListQuery(tenant.Value) { Count = true }.Within(scope))).GetValueOrThrow();
        Assert.Equal(expected, page.Total);
    }
}
