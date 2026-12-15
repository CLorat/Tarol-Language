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
        var started = await test.When(new StartRental(new BikeCode(bike), null), Actor.User("rita"));
        var rental = (Id<Rental>)started.Result.GetValueOrThrow().StreamId;
        test.At(Start.AddHours(2));
        Assert.True((await test.When(new ReturnBike(rental), Actor.User("rita"))).Result.IsSuccess);
        return rental;
    }

    private static async Task<Id<Invoice>> Issue(ChangeTest test, Id<Rental> rental)
    {
        var issued = await test.When(new IssueInvoice(rental, new Euro(6m)), Actor.System("invoicing"));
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
}
