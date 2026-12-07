using Rentals;
using Rentals.Contracts.Rentals;
using Rentals.Workshop;
using Tarol.Messaging;
using Tarol.Results;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the two contexts talk through contract events (D-46). A returned rental is published with its bike and its
/// described damages, read from the rental's state right after the event; the workshop's check of the bike is published back,
/// and the rental notes it. Each context only knows the Contracts project.
/// </summary>
public sealed class ContractTests
{
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private static MessagingTest Application() => MessagingTest.At(Start)
        .System("rentals", ValueObjectJson.Options([RentalsJson.Default, WorkshopJson.Default]), o =>
        {
            o.Publications = PublicationSet.Combine(Rentals.GeneratedPublications.Set, Rentals.Workshop.GeneratedPublications.Set);
            o.Consumers = ConsumerSet.Combine(Rentals.GeneratedConsumers.Set, Rentals.Workshop.GeneratedConsumers.Set);
            o.Reactions = Rentals.GeneratedReactions.Set;
            o.Trust("rentals", t => t.AnyTenant());
            o.Trust("workshop", t => t.AnyTenant());
        });

    [Fact]
    public async Task A_returned_rental_is_checked_by_the_workshop_and_the_check_is_noted_on_the_rental()
    {
        var test = Application();
        var app = test["rentals"];
        var started = await app.When(new StartRental(BikeCode.Create("B-7").GetValueOrThrow(), null));
        var rental = (Id<Rental>)started.GetValueOrThrow().StreamId;
        test.Later(TimeSpan.FromMinutes(5));
        Assert.True((await app.When(new ReturnBike(rental))).IsSuccess);
        await test.Drain();

        var published = test.Transport.Published.Single(m => m.Type == "rentals.rental-returned");
        Assert.Equal(1, published.Version);
        var requested = app.Store.Recorded.Select(r => r.Event.Event).OfType<BikeCheck.Requested>().Single();
        // the rental's id through the Contracts project's marker: the same Guid
        Assert.Equal(rental.Value, requested.Rental.Value);
        // the bike isn't in Rental.Returned: the publication read it from the rental as it was right after the event
        Assert.Equal("B-7", requested.Bike.Value);
        Assert.Equal(0, requested.Damages);

        var check = app.Store.Recorded.Single(r => r.Event.Event is BikeCheck.Requested).StreamId;
        Assert.True((await app.When(new PassBikeCheck((Id<BikeCheck>)check))).IsSuccess);
        await test.Drain();

        Assert.Contains(test.Transport.Published, m => m.Type == "workshop.bike-checked");
        Assert.Contains("checked", app.Load(rental).NoteTexts);
    }

    [Fact]
    public async Task A_message_delivered_twice_checks_the_bike_once()
    {
        var test = Application();
        var app = test["rentals"];
        var rental = (Id<Rental>)(await app.When(new StartRental(BikeCode.Create("B-8").GetValueOrThrow(), null))).GetValueOrThrow().StreamId;
        test.Later(TimeSpan.FromMinutes(5));
        Assert.True((await app.When(new ReturnBike(rental))).IsSuccess);
        await test.Drain();
        var message = test.Transport.Published.Single(m => m.Type == "rentals.rental-returned");

        await test.Transport.Publish(message, CancellationToken.None);
        await test.Drain();

        Assert.Equal(1, app.Store.Recorded.Count(r => r.Event.Event is BikeCheck.Requested));
    }
}
