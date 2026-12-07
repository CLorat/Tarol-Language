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
/// Hand-written: a copied column (D-34). An invoice's row holds its rental's bike, copied from the station's list of rentals,
/// so the invoices sort and filter by it without a join.
/// </summary>
public sealed class CopiedColumnTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private static async Task<Guid> Invoice(ChangeTest test, string bike)
    {
        test.At(Start);
        var started = await test.When(new StartRental(new BikeCode(bike), null), Actor.User("rita"));
        var rental = (Id<Rental>)started.Result.GetValueOrThrow().StreamId;
        test.At(Start.AddHours(2));
        Assert.True((await test.When(new ReturnBike(rental), Actor.User("rita"))).Result.IsSuccess);
        var issued = await test.When(new IssueInvoice(rental, new Euro(6m)), Actor.System("invoicing"));
        return issued.Result.GetValueOrThrow().StreamId;
    }

    [Fact]
    public async Task An_invoice_row_holds_its_rentals_bike_and_sorts_and_filters_by_it()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var second = await Invoice(test, "B-2");
        var first = await Invoice(test, "B-1");
        var rows = ProjectionTest<InvoicesRow>.Over(test.Store);
        await rows.CatchUp();

        Assert.Equal("B-1", rows.Row(first, tenant)!.RentalBike);
        Assert.Equal("B-2", rows.Row(second, tenant)!.RentalBike);
        var query = new ListQuery(tenant.Value) { Sort = "rental_bike" };
        var sorted = await rows.Search(query);
        Assert.Equal([first, second], sorted.GetValueOrThrow().Items.Select(r => r.Id));
        var b2 = await rows.Search(query with { Filters = [new ColumnFilter("rental_bike", "B-2")] });
        Assert.Equal([second], b2.GetValueOrThrow().Items.Select(r => r.Id));
    }
}
