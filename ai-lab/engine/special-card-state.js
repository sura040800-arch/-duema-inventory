'use strict';

/**
 * Small, fail-closed state helpers for explicitly verified special-card rules.
 * These helpers do not implement a complete zone/event/continuous-effect engine.
 */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Comprehensive Rules 811.2b: a GR creature leaving the battle zone returns to super GR. */
function resolveGRDeparture(card, intendedDestination) {
  if (!card || typeof card !== 'object' || !card.id || typeof intendedDestination !== 'string') {
    return { status: 'invalid', reason: 'card.id and intendedDestination are required' };
  }
  if (card.isGRCreature !== true || intendedDestination === 'battle') {
    return { status: 'unchanged', destination: intendedDestination, card: clone(card) };
  }
  return {
    status: 'redirected-by-game-rule',
    destination: 'superGR',
    position: 'bottom',
    card: clone(card),
    isReplacementEffect: false,
    rule: '811.2b'
  };
}

/**
 * Comprehensive Rules 805.5: flipping a psychic creature keeps the same
 * creature identity, phase, effects, and current attack.
 */
function flipPsychicFace(permanent, nextFaceId) {
  if (!permanent || typeof permanent !== 'object' || !permanent.id ||
      permanent.specialKind !== 'psychic' || !Array.isArray(permanent.faces) ||
      typeof nextFaceId !== 'string' || !permanent.faces.includes(nextFaceId)) {
    return { status: 'invalid', reason: 'a psychic permanent and one of its face ids are required' };
  }
  if (permanent.activeFaceId === nextFaceId) {
    return { status: 'unchanged', permanent: clone(permanent), entersBattlefield: false, triggersEnterBattlefield: false };
  }
  const next = clone(permanent);
  next.activeFaceId = nextFaceId;
  return {
    status: 'flipped',
    permanent: next,
    sameCreature: true,
    preservesPhase: true,
    preservesOngoingEffects: true,
    preservesAttack: true,
    entersBattlefield: false,
    triggersEnterBattlefield: false,
    rule: '805.5'
  };
}

const api = { resolveGRDeparture, flipPsychicFace };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAISpecialCardState = api;