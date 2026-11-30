using Rentals;
using Tarol.Persistence;
using Tarol.Primitives;
using Tarol.Validations;

namespace Rentals.Tests;

/// <summary>Hand-written: a MarkedOverdue stored at version 1 (no fee) reads as version 2 through the module's codec.</summary>
public sealed class UpcasterTests
{
    [Fact]
    public void A_version_1_payload_reads_with_no_fee()
    {
        var codec = new EventCodec(ValueObjectJson.Options(RentalsJson.Default));
        Rentals.GeneratedModule.Module.Aggregates!(codec);
        var e = Assert.IsType<Rental.MarkedOverdue>(codec.Decode(Rental.StreamType, new EventType("rental.marked_overdue", 1), "{}"u8));
        Assert.Equal(0m, e.Fee);
        Assert.Equal(new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero), e.At);
    }
}
