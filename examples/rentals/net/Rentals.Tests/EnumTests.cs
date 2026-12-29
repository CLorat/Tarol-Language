using System.Text.Json;

namespace Rentals.Tests;

/// <summary>Hand-written: an enum of the model is read by the name of a member; a number, which any int could be, is refused.</summary>
public sealed class EnumTests
{
    [Theory]
    [InlineData("99")]
    [InlineData("\"99\"")]
    [InlineData("0")]
    public void A_number_is_no_kind_of_damage(string json)
        => Assert.Throws<JsonException>(() => JsonSerializer.Deserialize(json, RentalsJson.Default.DamageKind));

    [Fact]
    public void A_kind_of_damage_is_its_name()
    {
        Assert.Equal(DamageKind.Brakes, JsonSerializer.Deserialize("\"Brakes\"", RentalsJson.Default.DamageKind));
        Assert.Equal("\"Brakes\"", JsonSerializer.Serialize(DamageKind.Brakes, RentalsJson.Default.DamageKind));
    }
}
