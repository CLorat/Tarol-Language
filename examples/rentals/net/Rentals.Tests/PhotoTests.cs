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
/// the state; the generated file view serves it, and answers none for a rental without one. A seed gives no file. An edit
/// (ChangeRentalNote, D-70) keeps the stored photo when it is left out, a new one replaces it, and RemoveRentalPhoto clears it.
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

    private static FileRef NewPhoto(char hash) => new(Id<IFile>.New(), "image/jpeg", 2048, new string(hash, 64));

    private static async Task<(ChangeTest Test, Id<Rental> Id)> Started(FileRef? photo)
    {
        var test = ChangeTest.At(Start, Json);
        var started = await test.When(new StartRental(new BikeCode("B-1"), null, photo), Actor.User("rita"));
        return (test, (Id<Rental>)started.Result.GetValueOrThrow().StreamId);
    }

    [Fact]
    public async Task An_edit_without_a_photo_keeps_the_stored_one()
    {
        var photo = NewPhoto('a');
        var (test, id) = await Started(photo);

        var changed = await test.When(new ChangeRentalNote(id, "front light loose", null), Actor.User("rita"));

        Assert.True(changed.Result.IsSuccess);
        var rental = test.Load(id);
        Assert.Equal("front light loose", rental.Note);
        Assert.Equal(photo, rental.Photo);
    }

    [Fact]
    public async Task An_edit_with_a_new_photo_replaces_the_stored_one()
    {
        var (test, id) = await Started(NewPhoto('a'));
        var replacement = NewPhoto('b');

        await test.When(new ChangeRentalNote(id, null, replacement), Actor.User("rita"));

        Assert.Equal(replacement, test.Load(id).Photo);
    }

    [Fact]
    public async Task Removing_the_photo_clears_it()
    {
        var (test, id) = await Started(NewPhoto('a'));

        await test.When(new RemoveRentalPhoto(id), Actor.User("rita"));

        var rental = test.Load(id);
        Assert.Null(rental.Photo);
        Assert.True(RentalDetailsPhoto.From(rental).IsNone);
    }
}
