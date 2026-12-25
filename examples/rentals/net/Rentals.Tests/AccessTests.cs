#pragma warning disable TVAL006 // test data: value objects built without their rules
using System.Security.Claims;
using Microsoft.Extensions.DependencyInjection;
using Rentals;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Primitives;
using Tarol.Results;
using Tarol.Security;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the role map and the row rules together, in the registration a host writes. A <c>where</c> of the model is
/// a row rule's grant, so a host that forgets <c>AddRentalsRules()</c> refuses the rider everything the condition covers.
/// </summary>
public sealed class AccessTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);

    private readonly Id<ITenant> _tenant = Id<ITenant>.New();
    private readonly ChangeContext _context;

    public AccessTests()
        => _context = new ChangeContext(OperationContext.Start(Actor.User("test"), _tenant, TimeProvider.System), Start);

    [Theory]
    [InlineData("rita", "rider", true)]
    [InlineData("bob", "rider", false)]
    [InlineData("sam", "staff", true)]
    [InlineData("mia", "mechanic", false)]
    public async Task A_rider_changes_and_reads_their_own_rental_only(string user, string role, bool allowed)
    {
        var access = Access(rules: true);
        var rental = await RentalOf("rita");

        Assert.Equal(allowed, (await access.Check(new ReturnBike(rental.Id), rental, _context, User(user, role), Token)).IsSuccess);
        Assert.Equal(allowed, (await access.Check(Read<Rental>.Instance, rental, _context, User(user, role), Token)).IsSuccess);
        Assert.Equal(allowed, (await access.Check(Read<Rental>.Instance, rental, _context, User(user, role), Details, Token)).IsSuccess);
        // a restricted view needs a grant of its own, whatever the rows
        Assert.False((await access.Check(Read<Rental>.Instance, rental, _context, User(user, role), Details with { Restricted = true }, Token)).IsSuccess);
    }

    // the rider's `can read RentalReceipt` beside `can read Rental where rider == currentUser`: the view's own rule grants it
    [Theory]
    [InlineData("rita", "rider", true)]
    [InlineData("bob", "rider", false)]
    [InlineData("sam", "staff", false)]
    [InlineData("sam", "staff rider", false)]
    [InlineData("rita", "staff rider", true)]
    [InlineData("mia", "mechanic", false)]
    public async Task A_rider_reads_the_receipt_of_their_own_rental_and_nobody_else_does(string user, string roles, bool allowed)
    {
        var access = Access(rules: true);
        var rental = await RentalOf("rita");

        foreach (var view in Receipt)
        {
            Assert.Equal(allowed, (await access.Check(Read<Rental>.Instance, rental, _context, User(user, roles), view, Token)).IsSuccess);
            // the check of a host's start in Development, which refused to start without the view's rule
            Assert.True(access.MayBeGranted(typeof(Read<Rental>), view));
        }
    }

    [Theory]
    [InlineData("rider", true)]
    [InlineData("staff", true)]
    [InlineData("mechanic", false)]
    public async Task Findings_and_search_are_asked_for_without_a_row(string role, bool allowed)
        => Assert.Equal(allowed, (await Access(rules: true).CheckList<Rental>(_context, User("rita", role), Token)).IsSuccess);

    [Fact]
    public async Task Without_the_rules_a_grant_with_a_condition_grants_nothing()
    {
        var access = Access(rules: false);
        var rental = await RentalOf("rita");

        foreach (var rider in (ClaimsPrincipal[])[User("rita", "rider"), User("bob", "rider")])
        {
            Assert.False((await access.Check(new ReturnBike(rental.Id), rental, _context, rider, Token)).IsSuccess);
            Assert.False((await access.Check(Read<Rental>.Instance, rental, _context, rider, Token)).IsSuccess);
            Assert.False((await access.CheckList<Rental>(_context, rider, Token)).IsSuccess);
            foreach (var view in Receipt)
                Assert.False((await access.Check(Read<Rental>.Instance, rental, _context, rider, view, Token)).IsSuccess);
        }
        // nobody else may run it: the check of a host's start in Development names it
        Assert.False(access.MayBeGranted(typeof(TakeAccessories), null));
        Assert.All(Receipt, view => Assert.False(access.MayBeGranted(typeof(Read<Rental>), view)));
        Assert.True((await access.Check(new ReturnBike(rental.Id), rental, _context, User("sam", "staff"), Token)).IsSuccess);
    }

    private static CancellationToken Token => TestContext.Current.CancellationToken;

    private static ReadScope Details => new(typeof(RentalDetails), Restricted: false);

    // the restricted view and its photo
    private static ReadScope[] Receipt => [new(typeof(RentalReceipt), Restricted: true), new(typeof(RentalReceiptPhoto), Restricted: true)];

    private static ClaimsPrincipal User(string user, string roles)
        => new(new ClaimsIdentity([new Claim("sub", user), .. roles.Split(' ').Select(role => new Claim("role", role))], "test", "sub", "role"));

    private static IChangeAuthorization Access(bool rules)
    {
        var services = new ServiceCollection().AddLogging();
        services.AddTarol(GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map))).UseInMemoryStore().AddSecurity(_ => { });
        if (rules)
            services.AddRentalsRules();
        return services.BuildServiceProvider().GetRequiredService<IChangeAuthorization>();
    }

    private async Task<Rental> RentalOf(string rider)
    {
        var test = ChangeTest.At(Start, Json).InTenant(_tenant);
        var started = await test.When(new StartRental(new BikeCode("B-1"), null, null), Actor.User(rider));
        return test.Load((Id<Rental>)started.Result.GetValueOrThrow().StreamId);
    }
}
