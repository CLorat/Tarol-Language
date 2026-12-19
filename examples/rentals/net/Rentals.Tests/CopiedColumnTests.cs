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
/// Hand-written: the invoices sort by a copied column (D-34), their rental's bike. What the row holds and the filter by it are
/// the model's test InvoicesHoldTheirRentalsBike; a sort a model test can't say.
/// </summary>
public sealed class CopiedColumnTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private static async Task<Guid> Invoice(ChangeTest test, string bike)
    {
        test.At(Start);
        var started = await test.When(new StartRental(new BikeCode(bike), null, null), Actor.User("rita"));
        var rental = (Id<Rental>)started.Result.GetValueOrThrow().StreamId;
        test.At(Start.AddHours(2));
        Assert.True((await test.When(new ReturnBike(rental), Actor.User("rita"))).Result.IsSuccess);
        var issued = await test.When(new IssueInvoice(rental, new Euro(6m)), Actor.System("invoicing"));
        return issued.Result.GetValueOrThrow().StreamId;
    }

    [Fact]
    public async Task The_invoices_sort_by_their_rentals_bike()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var second = await Invoice(test, "B-2");
        var first = await Invoice(test, "B-1");
        var rows = ProjectionTest<InvoicesRow>.Over(test.Store);
        await rows.CatchUp();

        var query = new ListQuery(tenant.Value) { Sort = "rental_bike" };
        var sorted = await rows.Search(query);
        Assert.Equal([first, second], sorted.GetValueOrThrow().Items.Select(r => r.Id));
    }
}
