#pragma warning disable TVAL006 // test data: value objects built without their rules
using Rentals;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Primitives;
using Tarol.Queries;
using Tarol.Results;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the list columns (D-29, D-30). Accessories is an array column a set filter finds rows by; History lives in the
/// row's JSON and follows the events' add, update and remove; NoteTexts is derived from it; MyRentals' OverdueFee follows an apply.
/// </summary>
public sealed class ListColumnTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private static async Task<Id<Rental>> Rent(ChangeTest test, string bike, params string[] accessories)
    {
        test.At(Start);
        var started = await test.When(new StartRental(new BikeCode(bike), null), Actor.User("rita"));
        var rental = (Id<Rental>)started.Result.GetValueOrThrow().StreamId;
        if (accessories.Length > 0)
        {
            var taken = await test.When(new TakeAccessories(rental, [.. accessories.Select(a => new Accessory(a))]), Actor.User("rita"));
            Assert.True(taken.Result.IsSuccess, $"TakeAccessories: {taken.Result}");
        }
        return rental;
    }

    [Fact]
    public async Task A_set_filter_finds_the_rentals_that_took_an_accessory()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var helmetAndLock = await Rent(test, "B-1", "helmet", "lock");
        var lockOnly = await Rent(test, "B-2", "lock");
        await Rent(test, "B-3");
        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        await rows.CatchUp();

        Assert.Equal(["helmet", "lock"], rows.Row(helmetAndLock.Value, tenant)!.Accessories);
        var query = new ListQuery(tenant.Value) { Sort = "started_at" };
        // the array shares a value with the set (overlap)
        var helmets = await rows.Search(query with { Sets = [SetFilter.Of("accessories", ["helmet"])] });
        Assert.Equal([helmetAndLock.Value], helmets.GetValueOrThrow().Items.Select(r => r.Id));
        var either = await rows.Search(query with { Sets = [SetFilter.Of("accessories", ["helmet", "lock"])] });
        Assert.Equal(new HashSet<Guid> { helmetAndLock.Value, lockOnly.Value }, either.GetValueOrThrow().Items.Select(r => r.Id).ToHashSet());
        var none = await rows.Search(query with { Sets = [SetFilter.Of("accessories", ["child seat"])] });
        Assert.Empty(none.GetValueOrThrow().Items);
        // an array column takes no equality filter (Tarol.Queries refuses it)
        await Assert.ThrowsAsync<ArgumentException>(async () => _ = await rows.Search(query with { Filters = [new ColumnFilter("accessories", "helmet")] }));
    }

    [Fact]
    public async Task History_follows_add_update_and_remove_in_the_rows_json()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var rental = await Rent(test, "B-1");
        test.At(Start.AddDays(1));
        Assert.True((await test.When(new MarkRentalOverdue(rental), Actor.System("overdue"))).Result.IsSuccess);
        Assert.True((await test.When(new SeeRentalNotes(rental), Actor.User("sam"))).Result.IsSuccess);
        Assert.True((await test.When(new ReturnBike(rental), Actor.User("rita"))).Result.IsSuccess);
        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        test.WithServices(rows.Services);                       // ClearSeenRentalNotes counts the rental's open invoices (D-58)
        await rows.CatchUp();

        Assert.Equal([("overdue", true), ("returned", false)], rows.Row(rental.Value, tenant)!.History.Select(n => (n.Text, n.Seen)));

        Assert.True((await test.When(new ClearSeenRentalNotes(rental), Actor.User("sam"))).Result.IsSuccess);
        await rows.CatchUp();
        Assert.Equal(["returned"], rows.Row(rental.Value, tenant)!.History.Select(n => n.Text));
        Assert.Equal(test.Load(rental).History, rows.Row(rental.Value, tenant)!.History);
    }

    [Fact]
    public async Task A_derived_column_is_computed_from_the_row_and_takes_a_set_filter()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var overdue = await Rent(test, "B-1");
        var onTime = await Rent(test, "B-2");
        test.At(Start.AddDays(1));
        Assert.True((await test.When(new MarkRentalOverdue(overdue), Actor.System("overdue"))).Result.IsSuccess);
        Assert.True((await test.When(new ReturnBike(onTime), Actor.User("rita"))).Result.IsSuccess);
        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        await rows.CatchUp();

        Assert.Equal(test.Load(overdue).NoteTexts, rows.Row(overdue.Value, tenant)!.NoteTexts);
        var query = new ListQuery(tenant.Value) { Sort = "started_at" };
        var found = await rows.Search(query with { Sets = [SetFilter.Of("note_texts", ["overdue"])] });
        Assert.Equal([overdue.Value], found.GetValueOrThrow().Items.Select(r => r.Id));
    }

    [Fact]
    public async Task An_apply_keeps_a_scalar_column_in_step()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        var rental = await Rent(test, "B-1");
        test.At(Start.AddDays(1));
        Assert.True((await test.When(new MarkRentalOverdue(rental), Actor.System("overdue"))).Result.IsSuccess);
        var rows = ProjectionTest<MyRentalsRow>.Over(test.Store);
        await rows.CatchUp();

        Assert.Equal(50m, rows.Row(rental.Value, tenant)!.OverdueFee);
        Assert.Equal(test.Load(rental).OverdueFee, rows.Row(rental.Value, tenant)!.OverdueFee);
    }
}
