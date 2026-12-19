#pragma warning disable TVAL006 // test data: value objects built without their rules
using Rentals;
using Tarol.Changes;
using Tarol.Files;
using Tarol.Kernel;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the rental's photo (Photo in the model, D-69). The change keeps the FileRef the endpoint stored in the event and
/// the state; the generated file view serves it, and answers none for a rental without one. A seed gives no file.
/// </summary>
public sealed class PhotoTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    [Fact]
    public async Task A_rental_keeps_its_photo_and_its_file_view_serves_it()
    {
        var test = ChangeTest.At(Start, Json);
        var photo = new FileRef(Id<IFile>.New(), "image/jpeg", 2048, new string('a', 64));
        var started = await test.When(new StartRental(new BikeCode("B-1"), null, photo), Actor.User("rita"));
        var rental = test.Load((Id<Rental>)started.Result.GetValueOrThrow().StreamId);

        Assert.Equal(photo, rental.Photo);
        Assert.Equal(photo, RentalDetailsPhoto.From(rental).GetValueOrThrow());
    }

    [Fact]
    public async Task A_rental_without_a_photo_has_none_to_serve()
    {
        var test = ChangeTest.At(Start, Json);
        var started = await test.When(new StartRental(new BikeCode("B-1"), null, null), Actor.User("rita"));
        var rental = test.Load((Id<Rental>)started.Result.GetValueOrThrow().StreamId);

        Assert.Null(rental.Photo);
        Assert.True(RentalDetailsPhoto.From(rental).IsNone);
    }
}
