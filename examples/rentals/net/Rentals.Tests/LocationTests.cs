using Rentals;
using Tarol.Results;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>Hand-written: the record's check (model: check dock >= 1 raises DockUnknown at dock) runs in Tarol.Validations, and so does its station's length.</summary>
public sealed class LocationTests
{
    [Fact]
    public void A_dock_below_one_is_unknown_at_its_field()
    {
        Assert.True(new Location("Main", 0).Validated().TryGetValue(out Violation? violation));
        var error = Assert.Single(Assert.IsType<Invalid>(violation).Errors);
        Assert.Equal(("Dock", RentalsErrors.DockUnknown), (error.Field, error.Code));
        Assert.True(new Location("Main", 3).Validated().IsSuccess);
    }

    [Fact]
    public void A_station_is_as_long_as_its_field_says()
    {
        Assert.True(new Location(new string('x', 61), 3).Validated().TryGetValue(out Violation? violation));
        var error = Assert.Single(Assert.IsType<Invalid>(violation).Errors);
        Assert.Equal(("Station", ValidationCodes.Length), (error.Field, error.Code));
    }

    [Fact]
    public void A_depot_dock_is_derived_and_not_written()
    {
        Assert.True(new Location("Depot", 901).InDepot);
        Assert.DoesNotContain("inDepot", System.Text.Json.JsonSerializer.Serialize(new Location("Depot", 901), RentalsJson.Default.Location));
    }
}
