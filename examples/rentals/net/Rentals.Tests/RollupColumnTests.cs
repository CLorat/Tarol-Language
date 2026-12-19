#pragma warning disable TVAL006 // test data: value objects built without their rules
using Rentals;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Queries;
using Tarol.Results;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the staff sort the station's rentals by a rollup column (D-50), the count of their open invoices. What the
/// rollups hold and the filters by them are the model's test StationRentalsCountOpenInvoices; a sort a model test can't say.
/// </summary>
public sealed class RollupColumnTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private static async Task<Id<Rental>> Returned(ChangeTest test, string bike)
    {
        test.At(Start);
        var started = await test.When(new StartRental(new BikeCode(bike), null, null), Actor.User("rita"));
        var rental = (Id<Rental>)started.Result.GetValueOrThrow().StreamId;
        test.At(Start.AddHours(2));
        Assert.True((await test.When(new ReturnBike(rental), Actor.User("rita"))).Result.IsSuccess);
        return rental;
    }

    private static async Task<Id<Invoice>> Issue(ChangeTest test, Id<Rental> rental, decimal amount = 6m)
    {
        var issued = await test.When(new IssueInvoice(rental, new Euro(amount)), Actor.System("invoicing"));
        return (Id<Invoice>)issued.Result.GetValueOrThrow().StreamId;
    }

    [Fact]
    public async Task The_rentals_sort_by_their_open_invoices()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var none = await Returned(test, "B-1");
        var two = await Returned(test, "B-2");
        var first = await Issue(test, two);
        await Issue(test, two);
        Assert.True((await test.When(new SettleInvoice(first), Actor.User("staff"))).Result.IsSuccess);
        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        await rows.CatchUp();

        var query = new ListQuery(tenant.Value) { Sort = "open_invoices", Descending = true };
        var sorted = await rows.Search(query);
        Assert.Equal([two.Value, none.Value], sorted.GetValueOrThrow().Items.Select(r => r.Id));
    }

    /// <summary>
    /// A max within a hierarchy (D-63): a ride shows the largest open invoice of its journey, its own and those of the returned
    /// rides that continue it, to any depth; a ride still out is not entered, nor the rides after it.
    /// </summary>
    [Fact]
    public async Task A_ride_shows_the_largest_open_invoice_of_the_returned_rides_that_continue_it()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var first = await Returned(test, "B-1");
        var second = await Returned(test, "B-2");
        var third = await Returned(test, "B-3");
        Assert.True((await test.When(new ContinueRental(second, first), Actor.User("staff"))).Result.IsSuccess);
        Assert.True((await test.When(new ContinueRental(third, second), Actor.User("staff"))).Result.IsSuccess);
        await Issue(test, first, 6m);
        var large = await Issue(test, third, 9m);
        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        await rows.CatchUp();

        Assert.Equal(9m, rows.Row(first.Value, tenant)!.JourneyLargestOpenInvoice);
        Assert.Equal(6m, rows.Row(first.Value, tenant)!.LargestOpenInvoice);
        Assert.Equal(9m, rows.Row(second.Value, tenant)!.JourneyLargestOpenInvoice);
        Assert.Null(rows.Row(second.Value, tenant)!.LargestOpenInvoice);
        var query = new ListQuery(tenant.Value) { Ranges = [new RangeFilter("journey_largest_open_invoice", RangeBound.AtLeast, 9m)] };
        Assert.Equal(new[] { first.Value, second.Value, third.Value }.Order(), (await rows.Search(query)).GetValueOrThrow().Items.Select(r => r.Id).Order());

        Assert.True((await test.When(new SettleInvoice(large), Actor.User("staff"))).Result.IsSuccess);
        await rows.CatchUp();
        Assert.Equal(6m, rows.Row(first.Value, tenant)!.JourneyLargestOpenInvoice);
        Assert.Null(rows.Row(second.Value, tenant)!.JourneyLargestOpenInvoice);

        // a ride still out is not entered: the rides after it no longer count for the first
        test.At(Start.AddHours(3));
        var out1 = (Id<Rental>)(await test.When(new StartRental(new BikeCode("B-4"), null, null), Actor.User("rita"))).Result.GetValueOrThrow().StreamId;
        var fourth = await Returned(test, "B-5");
        Assert.True((await test.When(new ContinueRental(out1, first), Actor.User("staff"))).Result.IsSuccess);
        Assert.True((await test.When(new ContinueRental(fourth, out1), Actor.User("staff"))).Result.IsSuccess);
        await Issue(test, fourth, 20m);
        await rows.CatchUp();
        Assert.Equal(6m, rows.Row(first.Value, tenant)!.JourneyLargestOpenInvoice);
        Assert.Equal(20m, rows.Row(out1.Value, tenant)!.JourneyLargestOpenInvoice);
    }
}
