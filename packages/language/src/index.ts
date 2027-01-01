// @tarol/language: the grammar, the model (IR) and its checks.
export { baselineOf, lockFileOf, type LockFile } from './lock.js';
export { loadFolder, loadTexts, type LoadedModel } from './load.js';
export type { Diagnostic } from './build.js';
export { assignable, durationMs, runsReactions, severityConditions } from './build.js';
export * from './ir.js';
export { hasOwnKinds, isFormatted, looksUp, pictureEvents, picturesByHand, rulesOfInput, textWrites, type PicturesInEvent, type TextWrite } from './texts.js';
export { MAX_SHEETS, onPlans, placeCommands, planEvents, planRecords, plansByHand, planWrites, stepsTo, storedIn, thingText, type PlaceStep, type PlansInEvent } from './plans.js';
export { asksMark, asksRole, contextsWith, eventOwner, existingEntities, existingEntity, fanOutScope, lambdaScope, letField, presentLets, rowColumnType, rowsSource, valueScopeOf, type RowsSource, membersOf, presentAfter, presentRight, presentUnless, resolvePath, roleClaims, typeOf, type ExistingEntity, type PathTarget, type Scope } from './typing.js';
export { compareLock, compareUpcasts, eventAlias, lockOf, snake, type Lock, type LockedSearch } from './lock.js';
