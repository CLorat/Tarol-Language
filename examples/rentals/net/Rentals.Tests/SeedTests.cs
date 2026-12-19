using System.Text;
using Microsoft.Extensions.DependencyInjection;
using Rentals;
using Tarol.Changes;
using Tarol.Kernel;
using Tarol.Queries;
using Tarol.Security;
using Tarol.StronglyTypedId;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>
/// Hand-written: the generated seed loader (D-62). <c>seed/rentals.json</c> runs through the commands as <c>System("Seed")</c>,
/// its references by a rental's bike (its title) or by the name a step gives it with <c>as</c>; a broken seed stops at its
/// step and says why. The host's <c>RunIfEmpty</c> fills an empty store once.
/// </summary>
public sealed class SeedTests
{
    private static readonly System.Text.Json.JsonSerializerOptions Json = ValueObjectJson.Options(RentalsJson.Default);
    private static readonly DateTimeOffset Start = new(2026, 11, 2, 10, 0, 0, TimeSpan.Zero);
    private static readonly string Seed = Path.Combine(AppContext.BaseDirectory, "seed", "rentals.json");

    private static async Task<int> Run(ChangeTest test, Stream file)
        => await RentalsSeed.Run(test.Pipeline, test.Context(Actor.System("Seed")), file, TestContext.Current.CancellationToken);

    private static Task<int> Run(ChangeTest test, string json) => Run(test, new MemoryStream(Encoding.UTF8.GetBytes(json)));

    [Fact]
    public async Task The_example_seed_runs_its_steps_through_the_commands()
    {
        var tenant = Id<ITenant>.New();
        var test = ChangeTest.At(Start, Json).InTenant(tenant);
        await using var file = File.OpenRead(Seed);

        Assert.Equal(7, await Run(test, file));

        var rows = ProjectionTest<StationRentalsRow>.Over(test.Store);
        await rows.CatchUp();
        var rentals = (await rows.Search(new ListQuery(tenant.Value))).GetValueOrThrow().Items.OrderBy(r => r.Bike, StringComparer.Ordinal).ToList();
        Assert.Equal(["B-1", "B-2"], rentals.Select(r => r.Bike));
        Assert.Equal(["Helmet", "Lock"], rentals[1].Accessories);
        var ride = test.Load((Id<Rental>)rentals[0].Id);
        Assert.Equal(DamageKind.Flat, Assert.Single(ride.Damages).Kind);
    }

    [Theory]
    [InlineData("""{ "StartRental": { "bike": "B-1" } }, { "ReturnBike": { "rental": "B-9" } }""", "seed step 2 (ReturnBike): unknown Rental B-9")]
    [InlineData("""{ "StartRental": { "bike": "B-1" }, "as": "x" }, { "SettleInvoice": { "invoice": "x" } }""", "seed step 2 (SettleInvoice): unknown Invoice x")]
    [InlineData("""{ "StartRental": { "bike": "B-1" }, "as": "x" }, { "StartRental": { "bike": "B-2" }, "as": "x" }""", "seed step 2 (StartRental x): an earlier step named a Rental x")]
    [InlineData("""{ "StartRental": { "bike": "" } }""", "seed step 1 (StartRental): Failure(")]
    [InlineData("""{ "StartRental": { "bike": "B-123456789012345678901" } }""", "seed step 1 (StartRental B-123456789012345678901): Failure(")]
    [InlineData("""{ "StartRental": { "bike": "B-1" } }, { "ReportDamage": { "rental": "B-1", "kind": "Puncture" } }""", "seed step 2 (ReportDamage): ")]
    [InlineData("""{ "StartRental": { "bike": "B-1", "colour": "red" } }""", "seed step 1 (StartRental B-1): no input colour")]
    // a seed gives no file (D-69): the photo is no input of a seed step
    [InlineData("""{ "StartRental": { "bike": "B-1", "photo": { "id": "0193f5a0-0000-7000-8000-000000000001" } } }""", "seed step 1 (StartRental B-1): no input photo")]
    [InlineData("""{ "StartRental": { "note": "no bike" } }""", "seed step 1 (StartRental): bike is missing")]
    [InlineData("""{ "RentBike": { "bike": "B-1" } }""", "seed step 1 (RentBike): RentBike is no command of Rentals")]
    [InlineData("""{ "StartRental": { "bike": "B-1" }, "ReturnBike": { "rental": "B-1" } }""", "seed step 1: a step names one command, not 2")]
    public async Task A_broken_seed_stops_at_its_step_and_says_why(string steps, string message)
    {
        var test = ChangeTest.At(Start, Json).InTenant(Id<ITenant>.New());

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => Run(test, $$"""{ "steps": [{{steps}}] }"""));

        Assert.StartsWith(message, refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_value_its_rules_refuse_names_the_rule()
    {
        var test = ChangeTest.At(Start, Json).InTenant(Id<ITenant>.New());

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => Run(test, """{ "steps": [{ "StartRental": { "bike": "" } }] }"""));

        Assert.Contains("Bike", refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task A_refused_command_stops_the_seed_with_its_error()
    {
        var test = ChangeTest.At(Start, Json).InTenant(Id<ITenant>.New());

        // a bike is out once (unique bike ignoring case): the second rental of B-2 is refused
        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => Run(test, """
            { "steps": [{ "StartRental": { "bike": "B-2" } }, { "StartRental": { "bike": "b-2" } }] }
            """));

        Assert.StartsWith("seed step 2 (StartRental b-2): Failure(", refused.Message, StringComparison.Ordinal);
        Assert.Contains(RentalErrors.BikeOut, refused.Message, StringComparison.Ordinal);
    }

    [Fact]
    public async Task The_host_seeds_an_empty_store_once()
    {
        var services = new ServiceCollection().AddLogging();
        services.AddTarol(GeneratedModule.Module.With(new SecurityModule(RentalsSecurity.Map))).UseInMemoryStore();
        services.AddRentalsRules();
        await using var provider = services.BuildServiceProvider();
        var tenant = Id<ITenant>.New();
        var cancellationToken = TestContext.Current.CancellationToken;

        Assert.True(await RentalsSeed.RunIfEmpty(provider, Seed, tenant, cancellationToken));
        Assert.False(await RentalsSeed.RunIfEmpty(provider, Seed, tenant, cancellationToken));
    }
}
