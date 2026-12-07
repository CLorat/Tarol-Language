using Rentals;
using Tarol.Kernel;
using Tarol.Changes;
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

/// <summary>
/// Hand-written: a contract command (D-48). The station staff ask the workshop to check a bike that is out; Rentals sends the
/// workshop's command CheckBike when the request commits, and the workshop runs it as its change RequestBikeCheck. In process,
/// the workshop's adapter runs it as a system actor and answers accepted or refused with the reason.
/// </summary>
public sealed class ContractCommandTests
{
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task A_check_asked_at_the_station_is_sent_to_the_workshop_which_runs_it()
    {
        var test = MessagingTest.At(Start)
            .System("rentals", ValueObjectJson.Options([RentalsJson.Default, WorkshopJson.Default]), o =>
            {
                o.Publications = PublicationSet.Combine(Rentals.GeneratedPublications.Set, Rentals.Workshop.GeneratedPublications.Set);
                o.Consumers = ConsumerSet.Combine(Rentals.GeneratedConsumers.Set, Rentals.Workshop.GeneratedConsumers.Set);
                o.Trust("rentals", t => t.AnyTenant());
                o.Trust("workshop", t => t.AnyTenant());
            });
        var app = test["rentals"];
        var rental = (Id<Rental>)(await app.When(new StartRental(BikeCode.Create("B-3").GetValueOrThrow(), null))).GetValueOrThrow().StreamId;
        Assert.True((await app.When(new AskBikeCheck(rental))).IsSuccess);
        await test.Drain();

        var sent = test.Transport.Published.Single(m => m.Type == "rentals.workshop.check-bike");
        Assert.Equal(1, sent.Version);
        var requested = app.Store.Recorded.Select(r => r.Event.Event).OfType<BikeCheck.Requested>().Single();
        Assert.Equal((rental.Value, "B-3"), (requested.Rental.Value, requested.Bike.Value));

        // a returned bike is no longer out: the station's request is refused before anything is sent
        test.Later(TimeSpan.FromMinutes(5));
        Assert.True((await app.When(new ReturnBike(rental))).IsSuccess);
        Assert.False((await app.When(new AskBikeCheck(rental))).IsSuccess);
    }

    [Fact]
    public async Task In_process_the_workshop_accepts_the_command_or_refuses_it_with_the_reason_and_runs_a_key_once()
    {
        var test = ChangeTest.At(Start, ValueObjectJson.Options([RentalsJson.Default, WorkshopJson.Default]));
        Rentals.Contracts.Workshop.ICheckBikeV1Port port = new CheckBikeV1Adapter(test.Pipeline, test.Clock);
        var rental = Id<Rental>.New().UnsafeAs<Rentals.Contracts.Rentals.Rental>();

        Assert.True((await port.Send(new(rental, BikeCode.Create("B-4").GetValueOrThrow(), 2), Guid.Empty, "ask-1", CancellationToken.None)).IsSuccess);
        Assert.True((await port.Send(new(rental, BikeCode.Create("B-4").GetValueOrThrow(), 2), Guid.Empty, "ask-1", CancellationToken.None)).IsSuccess);
        var requested = test.Store.Recorded.Where(r => r.Event.Event is BikeCheck.Requested).ToList();
        Assert.Single(requested);
        Assert.Equal("Workshop", requested[0].Context.Actor.Id);

#pragma warning disable TVAL006 // a bike code the sender didn't check: the workshop's change refuses it
        var refused = await port.Send(new(rental, new BikeCode(""), 0), Guid.Empty, null, CancellationToken.None);
#pragma warning restore TVAL006
        Assert.True(refused.TryGetValue(out Violation? why));
        Assert.Contains("Bike", why.ToString(), StringComparison.Ordinal);
    }
}
