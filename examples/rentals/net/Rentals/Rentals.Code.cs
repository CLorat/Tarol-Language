namespace Rentals;

// The holes the model leaves to code (`tarol generate` lists them).
public static partial class RentalsRules
{
    /// <summary>The first 30 minutes are free, then 1 EUR per started 15 minutes.</summary>
    public static partial decimal RidePrice(TimeSpan duration)
        => duration <= TimeSpan.FromMinutes(30) ? 0m : Math.Ceiling((decimal)(duration - TimeSpan.FromMinutes(30)).Ticks / TimeSpan.FromMinutes(15).Ticks);
}
