#pragma warning disable TVAL006 // test data: value objects built without their rules
using Rentals;
using Rentals.Contracts.Rentals;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Queries;
using Tarol.Results;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the generated finding rental-out-long (D-39, FD-1) over its generated row. Its severity follows the state, only
/// today moves it, and a rider's scope (the row's owner column, as RentalFindingScope restricts it) hides other riders' rentals.
/// </summary>
public sealed class FindingTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private sealed class Scoped(ListScope scope) : IFindingAccess
    {
        public ValueTask<ListScope?> Scope<TAggregate>(CancellationToken cancellationToken)
            where TAggregate : Tarol.Primitives.AggregateRoot<TAggregate>, Tarol.Primitives.IAggregateRoot<TAggregate>
            => ValueTask.FromResult<ListScope?>(scope);
    }

    private static async Task<string[]> Findings(ProjectionTest<RentalOutLongFindingRow> rows, Id<ITenant> tenant, DateTimeOffset now, IFindingAccess? access = null)
    {
        await rows.CatchUp();
        var page = (await rows.Findings(RentalsFindings.Rules).List(new FindingsQuery(tenant.Value, FindingClock.At(now, TimeZoneInfo.Utc)),
            access ?? FindingAccess.All, CancellationToken.None)).GetValueOrThrow();
        return [.. page.Items.Select(f => $"{f.Severity} {f.Values["bike"]} {f.Values["since"]}")];
    }

    [Fact]
    public async Task A_long_ride_is_a_warning_then_an_error_once_overdue_and_only_today_moves_it()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var started = await test.When(new StartRental(new BikeCode("B-1"), null), Actor.User("rita"));
        var ride = (Id<Rental>)started.Result.GetValueOrThrow().StreamId;
        var rows = ProjectionTest<RentalOutLongFindingRow>.Over(test.Store);

        Assert.Empty(await Findings(rows, tenant, Start.AddDays(7)));
        Assert.Equal(["Warning B-1 2026-11-02T10:00:00Z"], await Findings(rows, tenant, Start.AddDays(7).AddMinutes(1)));
        var written = rows.Host.Position;
        Assert.Equal(["Warning B-1 2026-11-02T10:00:00Z"], await Findings(rows, tenant, Start.AddDays(30)));
        Assert.Equal(written, rows.Host.Position);                                          // a later day reads, it writes nothing

        test.At(Start.AddDays(1));
        Assert.True((await test.When(new MarkRentalOverdue(ride), Actor.System("overdue-check"))).Result.IsSuccess);
        Assert.Equal(["Error B-1 2026-11-02T10:00:00Z"], await Findings(rows, tenant, Start.AddDays(8)));
    }

    [Fact]
    public async Task A_rider_sees_the_findings_of_their_own_rentals_only()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        Assert.True((await test.When(new StartRental(new BikeCode("B-1"), null), Actor.User("rita"))).Result.IsSuccess);
        Assert.True((await test.When(new StartRental(new BikeCode("B-2"), null), Actor.User("rolf"))).Result.IsSuccess);
        var rows = ProjectionTest<RentalOutLongFindingRow>.Over(test.Store);
        var late = Start.AddDays(10);

        Assert.Equal(2, (await Findings(rows, tenant, late)).Length);
        Assert.Equal(["Warning B-1 2026-11-02T10:00:00Z"], await Findings(rows, tenant, late, new Scoped(ListScope.Where("rider", "rita"))));
        Assert.Empty(await Findings(rows, tenant, late, new Scoped(ListScope.None)));
    }
}
