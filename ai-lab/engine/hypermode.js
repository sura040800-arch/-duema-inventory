'use strict';

/** Dynamic characteristic view for Comprehensive Rules 816.2–816.3. */
function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function getHypermodeView(card) {
  if (!card || typeof card !== 'object' || !card.id || typeof card.zone !== 'string') {
    return { status: 'invalid', reason: 'card.id and card.zone are required' };
  }
  const normalAbilities = Array.isArray(card.normalAbilities) ? clone(card.normalAbilities) : [];
  const hyperAbilities = Array.isArray(card.hyperAbilities) ? clone(card.hyperAbilities) : [];
  const hasHypermode = card.hasHypermode === true;
  const active = hasHypermode && card.zone === 'battle' && card.hyperModeReleased === true;
  if (active && !Number.isFinite(card.hyperPower)) {
    return { status: 'unsupported', reason: 'released hypermode requires a verified hyperPower value' };
  }
  return {
    status: 'ok',
    active,
    power: active ? card.hyperPower : card.normalPower,
    abilities: active ? normalAbilities.concat(hyperAbilities) : normalAbilities,
    normalAbilities,
    hyperAbilitiesActive: active,
    rule: active ? '816.2' : '816.3'
  };
}

/**
 * Checks only the general timing restrictions for Hyperize (Q&A 44840).
 * Card-specific costs, tap requirements, and printed conditions must be
 * checked separately before activation is declared legal.
 */
function checkHyperizeTiming(card, game) {
  if (!card || card.hasHypermode !== true) {
    return { allowed: false, reason: 'card has no verified hypermode' };
  }
  if (card.zone !== 'battle') return { allowed: false, reason: 'card is not in the battle zone' };
  if (card.hyperModeReleased === true) return { allowed: false, reason: 'hypermode is already released' };
  if (!game || game.step !== 'main') return { allowed: false, reason: 'hyperize timing requires the main step' };
  if (game.isResolvingEffect === true) return { allowed: false, reason: 'an effect is resolving' };
  if (!Number.isInteger(game.pendingEffectsCount) || game.pendingEffectsCount < 0) {
    return { allowed: false, reason: 'pending effect state is unknown' };
  }
  if (game.pendingEffectsCount > 0) return { allowed: false, reason: 'effects are waiting' };
  return {
    allowed: true,
    timingVerified: true,
    cardSpecificConditionsRequired: true
  };
}

const api = { getHypermodeView, checkHyperizeTiming };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIHypermode = api;