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
/// Hand-written: rollup columns (D-47). A station rental's row counts its open invoices and collects its invoices from the
/// invoices' list (<c>count Invoices by rental where state == Open</c>, <c>collect Invoices.id by rental</c>), kept in step by
/// Tarol-Net when an invoice is issued or settled, so the staff sort and filter by them without a join.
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
    public async Task A_rental_row_counts_its_open_invoices_and_collects_its_invoices()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var none = await Returned(test, "B-1");
        var two = await Returned(test, "B-2");
        var first = await Issue(test, two);
        var second = await Issue(test, two);
        Assert.True((await test.When(new SettleInvoice(first), Actor.User("staff"))).Result.IsSuccess);
        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        await rows.CatchUp();

        var row = rows.Row(two.Value, tenant)!;
        Assert.Equal(1, row.OpenInvoices);
        Assert.Equal(new[] { first.Value, second.Value }.Order(), row.Invoices.Order());
        Assert.Equal(0, rows.Row(none.Value, tenant)!.OpenInvoices);
        Assert.Empty(rows.Row(none.Value, tenant)!.Invoices);

        var query = new ListQuery(tenant.Value) { Sort = "open_invoices", Descending = true };
        var sorted = await rows.Search(query);
        Assert.Equal([two.Value, none.Value], sorted.GetValueOrThrow().Items.Select(r => r.Id));
        var open = await rows.Search(query with { Filters = [new ColumnFilter("open_invoices", 0)] });
        Assert.Equal([none.Value], open.GetValueOrThrow().Items.Select(r => r.Id));

        Assert.True((await test.When(new SettleInvoice(second), Actor.User("staff"))).Result.IsSuccess);
        await rows.CatchUp();
        Assert.Equal(0, rows.Row(two.Value, tenant)!.OpenInvoices);
        Assert.Equal(2, rows.Row(two.Value, tenant)!.Invoices.Length);
    }
}
