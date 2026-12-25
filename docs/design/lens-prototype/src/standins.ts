// Stand-ins for rules the models implement in C#: a prototype's shortcut, written from the rule's doc comment.
import { Span, type StandIns } from './interp.js';
export const standIns: StandIns = {
    // "the first 30 minutes are free, then 1 EUR per started 15 minutes" (examples/rentals/model/context.tarol)
    'Rentals.ridePrice': d => Math.max(0, Math.ceil(((d as Span).ms / 6e4 - 30) / 15)),
};
