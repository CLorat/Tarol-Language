#pragma warning disable TVAL006 // test data: value objects built without their rules
using Microsoft.Extensions.DependencyInjection;
using Rentals;
using Rentals.Contracts.Rentals;
using Rentals.Workshop;
using Tarol.Changes;
using Tarol.Changes.AspNetCore;
using Tarol.Kernel;
using Tarol.Queries;
using Tarol.Results;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: a contract query (D-47). The rental's view asks the workshop for the checks of its bike; the workshop answers
/// from its list of bike checks through the adapter the host registers. Rentals knows only the Contracts project's port.
/// </summary>
public sealed class ContractQueryTests
{
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task A_rental_shows_the_workshops_checks_of_its_bike_as_they_are_now()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, ValueObjectJson.Options([RentalsJson.Default, WorkshopJson.Default])).InTenant(tenant);
        var rita = Actor.User("rita");
        var rental = (Id<Rental>)(await test.When(new StartRental(new BikeCode("B-7"), null), rita)).Result.GetValueOrThrow().StreamId;
        var other = (Id<Rental>)(await test.When(new StartRental(new BikeCode("B-9"), null), rita)).Result.GetValueOrThrow().StreamId;
        var marker = rental.UnsafeAs<Rentals.Contracts.Rentals.Rental>();
        var check = (await test.When(new RequestBikeCheck(marker, new BikeCode("B-7"), 1), Actor.System("workshop"))).Result.GetValueOrThrow().StreamId;
        await test.When(new RequestBikeCheck(other.UnsafeAs<Rentals.Contracts.Rentals.Rental>(), new BikeCode("B-9"), 0), Actor.System("workshop"));

        var rows = ProjectionTest<BikeChecksRow>.Over(test.Store);
        await rows.CatchUp();
        var services = new ServiceCollection().AddSingleton<IReadModels>(rows.Models);
        WorkshopContracts.AddWorkshopContracts(services);
        await using var provider = services.BuildServiceProvider();
        var context = new ViewContext(test.Context(rita), Start) { Services = provider };

        var view = await RentalDetails.From(test.Load(rental), context, CancellationToken.None);
        var asked = Assert.Single(view.BikeChecks);
        Assert.Equal(((Guid)check, "B-7", 1, "Waiting"), (asked.Id, asked.Bike, asked.Damages, asked.State));

        // the answer is the workshop's list as it is now, not a copy kept by Rentals
        Assert.True((await test.When(new PassBikeCheck((Id<BikeCheck>)check), Actor.User("mia"))).Result.IsSuccess);
        await rows.CatchUp();
        Assert.Equal("Passed", Assert.Single((await RentalDetails.From(test.Load(rental), context, CancellationToken.None)).BikeChecks).State);

        // another tenant asks for its own rows only
        var elsewhere = new ViewContext(OperationContext.Start(rita, Id<ITenant>.New(), test.Clock), Start) { Services = provider };
        Assert.Empty((await RentalDetails.From(test.Load(rental), elsewhere, CancellationToken.None)).BikeChecks);
    }
}
