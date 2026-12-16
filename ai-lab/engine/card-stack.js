'use strict';

/**
 * Structural helper for Comprehensive Rules 801.4 reconstitution.
 *
 * This module does not decide card legality itself. The caller MUST inject
 * an official, versioned canExistAlone predicate and a card-type classifier.
 * If either is missing, the operation fails closed.
 */

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function reconstructEvolutionStack(cardsUnder, departingElement, rules = {}) {
  if (!Array.isArray(cardsUnder) || !departingElement || typeof departingElement !== 'object') {
    return { status: 'invalid', reason: 'cardsUnder and departingElement are required' };
  }
  if (typeof rules.canExistAlone !== 'function' || typeof rules.getBattlefieldKind !== 'function') {
    return { status: 'unsupported', reason: 'official single-card battlefield legality and card-type classification are required' };
  }
  if (cardsUnder.some(card => !card || typeof card !== 'object' || !card.id)) {
    return { status: 'invalid', reason: 'every underlying physical card must have an id' };
  }

  const graveyard = [];
  let survivorIndex = -1;
  for (let i = 0; i < cardsUnder.length; i++) {
    let canRemain;
    try {
      canRemain = rules.canExistAlone(clone(cardsUnder[i]), {
        rulesVersion: rules.rulesVersion || '1.54',
        departingElement: clone(departingElement)
      });
    } catch (error) {
      return { status: 'unsupported', reason: 'single-card legality check failed: ' + (error && error.message || String(error)) };
    }
    if (canRemain === true) {
      survivorIndex = i;
      break;
    }
    if (canRemain !== false) {
      return { status: 'unsupported', reason: 'single-card legality check did not return a definite boolean', cardId: cardsUnder[i].id };
    }
    graveyard.push(clone(cardsUnder[i]));
  }

  if (survivorIndex < 0) {
    return {
      status: 'no-survivor',
      battlefieldStack: [],
      graveyard: cardsUnder.map(clone),
      entersBattlefield: false,
      enterBattlefieldTriggers: false,
      preserveExistingEffects: true
    };
  }

  const survivor = clone(cardsUnder[survivorIndex]);
  let kind;
  try {
    kind = rules.getBattlefieldKind(clone(survivor));
  } catch (error) {
    return { status: 'unsupported', reason: 'battlefield kind classification failed: ' + (error && error.message || String(error)) };
  }
  if (!['creature', 'tamashii', 'other'].includes(kind)) {
    return { status: 'unsupported', reason: 'battlefield kind must be creature, tamashii, or other', cardId: survivor.id };
  }

  return {
    status: 'reconstructed',
    battlefieldStack: cardsUnder.slice(survivorIndex).map(clone),
    survivorId: survivor.id,
    graveyard,
    phaseRule: kind === 'creature' || kind === 'tamashii' ? 'inherit-departing-element' : 'upright',
    entersBattlefield: false,
    enterBattlefieldTriggers: false,
    preserveExistingEffects: true,
    preserveTurnPresenceHistory: true
  };
}

const api = { reconstructEvolutionStack };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAICardStack = api;