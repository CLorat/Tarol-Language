# Contract queries and commands

A context answers questions and takes requests from other contexts only through contracts (D-46). Prefer a contract event
([contracts](contracts.md)); a query is for showing another context's data, a command for a real request (D-47, D-48).

## Rules

1. `contract query Name vN (filter, …) from List { column … }` in the owner: the parameters are filters of the list, the
   columns its columns. No `state` parameter, no personal data, list or record column. The state travels as its name.
2. A view asks it: `asks Ctx.Name(arg, …) as member [en "…"]`. An argument is a field of the view's aggregate or `id`, of the
   parameter's type. The view shows the rows the owner's list holds when it is read.
3. A command never asks. A reaction keeps a projection of the other context's contract events instead.
4. `contract command Name vN -> Change` in the receiver: an `internal` change of an id and inputs (no key, reads, loads, no
   personal data). Its fields are the target's id (named after the aggregate) and the inputs.
5. `send Ctx.Name from Aggregate.Event { field <- value }` in the sender: sent when the event commits; fields are filled as a
   contract event's are. Every required field is given; an optional one not given is none.
6. A released version never changes (`tarol.lock.json`): declare `v2` beside `v1`.

## Example

```tarol
context Workshop { tenancy perTenant  namespace "Rentals.Workshop" }

aggregate BikeCheck {
  rental: Guid
  bike: String
  damages: Int
  states Waiting initial
  event Requested { rental: Guid  bike: String  damages: Int  -> Waiting }
}
command RequestBikeCheck creates BikeCheck internal { rental: Guid  bike: String  damages: Int  emits Requested from input }
list BikeChecks of BikeCheck { columns bike sort, rental, damages, state  filter rental }
role Mechanic { can read BikeCheck }

/// The checks of one rental's bike.
contract query RentalBikeChecks v1 (rental) from BikeChecks { bike  damages  state }
/// The station staff ask for a check of a bike that is out.
contract command CheckBike v1 -> RequestBikeCheck
```

In `Rentals`:

```tarol
view RentalDetails of Rental {
  shows all
  asks Workshop.RentalBikeChecks(id) as bikeChecks en "Bike checks" de "Radprüfungen"
}
send Workshop.CheckBike from Rental.BikeCheckAsked {
  rental <- event.stream
  bike
  damages <- describedDamages
}
```

## What it generates

- Contracts: `RentalBikeChecksV1`, `RentalBikeChecksV1Row` and `IRentalBikeChecksV1Port.Ask(query, tenant, ct)`;
  `CheckBikeV1` and `ICheckBikeV1Port.Send(command, tenant, key, ct)` returning `Result` (accepted, or the refusal).
- The owner: `RentalBikeChecksV1Adapter` (the list's read store, every page), `CheckBikeV1Adapter` (runs the change as the
  system actor `Workshop`), `[Consumes("rentals.workshop.check-bike", 1)]` on the change, one per sending context, and
  `AddWorkshopContracts(services)`, which the host calls.
- The asker: `RentalDetails.From(rental, ViewContext, CancellationToken)`, asking through the port. The sender:
  `[Publishes<Rental.BikeCheckAsked>("rentals.workshop.check-bike", 1)]`, under its own prefix.

## Mistakes

| Mistake | Message |
|---|---|
| a parameter that is no filter | `note is no filter of Excursions; a parameter is one of its filters` |
| `asks` in a reaction | `a reaction never asks another context (D-46): keep a projection of its contract events` |
| `asks Quality.FlowEvents(reference)` | `reference is a String, but flow is a Flow` |
| a contract command of a person's command | `make EscalateJob internal` |
| a send without a required field | `fill dock (Workshop.Repair v1 requires it)` |
