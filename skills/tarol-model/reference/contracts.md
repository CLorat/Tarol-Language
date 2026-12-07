# Contracts between contexts

Each context is a project of its own; contexts talk through contracts, never through each other's domain events (D-46).
A **contract event** is the default: the sender owns it, the outbox publishes it, the receiver's inbox takes it once.

## Rules

1. Declare it in the sender: `contract event Name vN from Aggregate.Event { fields }`. Its message type is
   `<kebab context>.<kebab name>`.
2. A field without a value copies the event's field of that name, else the aggregate's (its state right after the event).
   A value reads `event.x` and the state by name; `event.stream` is the sender's id. No `now`, `today`, `currentUser`, no `pii`.
3. Keep the domain event small: enrich the contract from the state, not the event.
4. A receiver reacts to `<Context>.<Contract>` (the latest version) and maps its aggregate by name; no `after`, no `event.stream`.
5. A released version never changes (`tarol.lock.json`): declare `v2` beside `v1`.
6. Another context's types are fine to name (`Sensors.Kind`, `Assets.Asset`): they go to the Contracts project. A record
   another context names has no checks, no derived members and no id of its own context's aggregates.

## Example

```tarol
context Sensors { tenancy global  namespace "Plant.Sensors" }

enum Kind: Probe, Door

aggregate Sensor {
  serial: String
  kind: Kind
  states Unlinked initial, Linked
  event Registered { serial: String  kind: Kind  -> Unlinked }
  event Linked { asset: Guid  -> Linked }
}

/// A sensor was linked to an asset.
contract event SensorLinked v1 from Sensor.Linked {
  asset
  sensor <- event.stream
  serial
  kind
}

command RegisterSensor creates Sensor { serial: String  kind: Kind  emits Registered from input }
command LinkSensor on Sensor { asset: Guid  transitions Unlinked -> Linked  emits Linked from input }
role Admin { can execute RegisterSensor, LinkSensor  can read Sensor }
```

The receiver, in context `Assets`:

```tarol
command CountSensor on Asset internal {
  kind: Sensors.Kind
  reactsTo Sensors.SensorLinked { asset <- event.asset  kind <- event.kind }
  emits SensorCounted { sensors <- sensors + 1  kind <- input.kind }
}
```

## What it generates

- `<Root>.Contracts/Sensors/SensorLinkedV1.Contract.cs`: the record; the Contracts project also holds the types other
  contexts name and a marker class per aggregate named by id (`Id<Plant.Contracts.Assets.Asset>`, the same Guid).
- In Sensors: `[Publishes<Sensor.Linked>("sensors.sensor-linked", 1)]`, taking the event and the aggregate.
- In Assets: `[Consumes("sensors.sensor-linked", 1, Name = "Assets-CountSensor")]`; `for each` returns one change per element.
- The host: each context's module, `AddReactionWorker()`, `AddMessaging(…)` with each context's `GeneratedPublications.Set`,
  `GeneratedConsumers.Set` and `Trust("<context prefix>", …)`.

## Mistakes

| Mistake | Message |
|---|---|
| `reactsTo Sensors.Sensor.Linked` | `a domain event of another context; react to a contract event of Sensors` |
| `event Linked published` | `other contexts react to contract events, not to domain events` |
| a field neither event nor state has | `Sensor.Linked and Sensor have no colour to fill it with` |
| a record with `check`, named by another context | `its checks raise Sensors's errors, which Contracts can't reference (a project cycle)` |
| two contexts in one folder (`projects`) | `each context is a project of its own` |
