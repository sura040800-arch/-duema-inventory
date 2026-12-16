'use strict';

/**
 * A narrow, fail-closed replacement-effect selection primitive.
 *
 * Scope: one replacement window for one already-identified game event.
 * This is not a complete Duel Masters effect engine. Eligibility predicates,
 * card-specific replacement semantics, and event creation must be supplied
 * by separately verified rules modules.
 */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function resolveReplacementWindow(event, effects, context = {}, chooseEffect = null) {
  if (!event || typeof event.id !== 'string' || !event.id || typeof event.type !== 'string' || !event.type) {
    return { status: 'invalid', reason: 'event.id and event.type are required' };
  }
  if (!Array.isArray(effects)) {
    return { status: 'invalid', reason: 'effects must be an array' };
  }
  if (event.replacementApplied === true) {
    return { status: 'already-replaced', event: clone(event), appliedEffectId: event.replacedBy || null };
  }
  if (event.replacementWindowClosed === true) {
    return { status: 'already-processed', event: clone(event), appliedEffectId: null };
  }

  const eligible = [];
  for (const effect of effects) {
    if (!effect || typeof effect.id !== 'string' || !effect.id ||
        typeof effect.controllerId !== 'string' || typeof effect.canReplace !== 'function' ||
        typeof effect.replace !== 'function') {
      return { status: 'invalid', reason: 'each replacement effect needs id, controllerId, canReplace, and replace' };
    }
    try {
      if (effect.canReplace(clone(event), context) === true) eligible.push(effect);
    } catch (error) {
      return { status: 'unsupported', reason: 'replacement eligibility check failed: ' + (error && error.message || String(error)) };
    }
  }

  if (eligible.length === 0) {
    const unchanged = clone(event);
    unchanged.replacementWindowClosed = true;
    unchanged.replacementApplied = false;
    return { status: 'unchanged', event: unchanged, appliedEffectId: null };
  }

  // Comprehensive Rules 609.8a: a spell effect replacing its own movement
  // takes precedence over other replacement effects (selfReplacement is a
  // verified classification supplied by the card/effect rules module).
  const selfReplacementCandidates = eligible.filter(effect => effect.spellOwnMovementReplacement === true);
  const priorityPool = selfReplacementCandidates.length > 0 ? selfReplacementCandidates : eligible;
  const turnPlayerId = String(context.turnPlayerId || '');
  const priorityGroup = turnPlayerId
    ? priorityPool.filter(effect => effect.controllerId === turnPlayerId)
    : [];
  const candidates = priorityGroup.length > 0 ? priorityGroup : priorityPool;
  const chooserId = candidates[0].controllerId;
  if (candidates.some(effect => effect.controllerId !== chooserId)) {
    return { status: 'unsupported', reason: 'replacement priority cannot be determined from the supplied turn player' };
  }

  let selected;
  if (candidates.length === 1) {
    selected = candidates[0];
  } else {
    if (typeof chooseEffect !== 'function') {
      return { status: 'choice-required', chooserId, candidateIds: candidates.map(effect => effect.id) };
    }
    const selectedId = chooseEffect({
      chooserId,
      event: clone(event),
      candidateIds: candidates.map(effect => effect.id)
    });
    selected = candidates.find(effect => effect.id === selectedId);
    if (!selected) {
      return { status: 'invalid-choice', chooserId, candidateIds: candidates.map(effect => effect.id) };
    }
  }

  let replacementEvent;
  try {
    replacementEvent = selected.replace(clone(event), context);
  } catch (error) {
    return { status: 'unsupported', reason: 'replacement function failed: ' + (error && error.message || String(error)) };
  }
  if (!replacementEvent || typeof replacementEvent !== 'object' ||
      typeof replacementEvent.type !== 'string' || !replacementEvent.type) {
    return { status: 'unsupported', reason: 'replacement did not produce a valid replacement event' };
  }

  const result = clone(replacementEvent);
  result.id = event.id;
  result.replacementApplied = true;
  result.replacementWindowClosed = true;
  result.replacedBy = selected.id;
  result.replacedEventType = event.type;
  return {
    status: 'replaced',
    event: result,
    appliedEffectId: selected.id,
    chooserId
  };
}

const api = { resolveReplacementWindow };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIReplacement = api;