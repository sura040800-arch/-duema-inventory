'use strict';

/**
 * Twinpact play-face selection.
 *
 * This creates a validated play intent for exactly one face. It does not pay
 * mana, move cards, check timing/permissions, or resolve effects; those remain
 * responsibilities of the full rules engine.
 */

const { normalizeTwinpact } = require('./twinpact.js');

function parseCost(value) {
  if (Number.isInteger(value) && value >= 0) return value;
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function parseCivilizations(value) {
  if (Array.isArray(value) && value.every(item => typeof item === 'string' && item.trim())) {
    return value.map(item => item.trim());
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  const parts = value.split(/[／/]/).map(item => item.trim()).filter(Boolean);
  return parts.length ? parts : null;
}

function prepareTwinpactPlay(card, { chosenSide = null, requiredCardType = null } = {}) {
  let twin;
  try {
    twin = normalizeTwinpact(card);
  } catch (error) {
    return { status: 'unsupported', reason: error.message };
  }

  const candidates = requiredCardType
    ? twin.sides.filter(side => side.cardTypes.includes(requiredCardType))
    : twin.sides;

  if (candidates.length === 0) {
    return { status: 'not-legal', reason: 'no Twinpact face matches the required card type' };
  }
  if (chosenSide === null && candidates.length > 1) {
    return {
      status: 'choice-required',
      physicalCardId: twin.id,
      eligibleSides: candidates.map(side => side.id)
    };
  }

  const side = chosenSide === null ? candidates[0] : candidates.find(item => item.id === chosenSide);
  if (!side) {
    return { status: 'not-legal', reason: 'chosen face is not eligible for this play' };
  }

  const cost = parseCost(side.cost);
  const civilizations = parseCivilizations(side.civilization);
  if (cost === null || !civilizations) {
    return {
      status: 'unsupported',
      reason: 'selected face is missing a verified numeric cost or civilization',
      physicalCardId: twin.id,
      selectedSide: side.id
    };
  }

  return {
    status: 'prepared',
    physicalCardId: twin.id,
    selectedSide: side.id,
    cardTypes: [...side.cardTypes],
    cost,
    civilizations,
    characteristics: JSON.parse(JSON.stringify(side)),
    limitations: [
      'mana payment is not performed',
      'play timing and permission checks are not performed',
      'card movement and effect resolution are not performed'
    ]
  };
}


/**
 * Selects one of the two printed costs when an effect refers to the card's
 * cost (Comprehensive Rules 201.2b/201.2c). The caller must identify who has
 * the choice; this is distinct from choosing a face to play.
 */
function resolveTwinpactCostReference(card, {
  chooserRole = null,
  chosenSide = null
} = {}) {
  let twin;
  try {
    twin = normalizeTwinpact(card);
  } catch (error) {
    return { status: 'unsupported', reason: error.message };
  }
  if (!['effect-user', 'revealing-player'].includes(chooserRole)) {
    return { status: 'unsupported', reason: 'cost-reference chooser role must be explicit' };
  }

  const options = twin.sides.map(side => ({
    sideId: side.id,
    cost: parseCost(side.cost)
  }));
  if (options.some(option => option.cost === null)) {
    return { status: 'unsupported', reason: 'one or more printed face costs are not verified numeric values' };
  }

  if (chosenSide === null) {
    return {
      status: 'choice-required',
      physicalCardId: twin.id,
      chooserRole,
      options
    };
  }
  const selected = options.find(option => option.sideId === chosenSide);
  if (!selected) return { status: 'invalid-choice', reason: 'selected side does not belong to this Twinpact' };
  return {
    status: 'resolved',
    physicalCardId: twin.id,
    chooserRole,
    selectedSide: selected.sideId,
    cost: selected.cost
  };
}


/**
 * Evaluate legality independently for each printed face.
 *
 * The injected adapter must be backed by a verified rule/card-effect
 * implementation and return exactly legal, not-legal, or unsupported.
 * This helper deliberately does not interpret prohibition text itself.
 */
function evaluateTwinpactFaceLegality(card, {
  evaluator = null,
  chosenSide = null,
  context = {}
} = {}) {
  let twin;
  try {
    twin = normalizeTwinpact(card);
  } catch (error) {
    return { status: 'unsupported', reason: error.message };
  }
  if (typeof evaluator !== 'function') {
    return { status: 'unsupported', reason: 'verified face-legality evaluator is required' };
  }

  const evaluations = [];
  for (const side of twin.sides) {
    let result;
    try {
      result = evaluator({
        physicalCardId: twin.id,
        side: JSON.parse(JSON.stringify(side)),
        context: JSON.parse(JSON.stringify(context))
      });
    } catch (error) {
      return { status: 'unsupported', reason: 'face-legality evaluator failed: ' + error.message, sideId: side.id };
    }
    if (!result || !['legal', 'not-legal', 'unsupported'].includes(result.status)) {
      return { status: 'unsupported', reason: 'face-legality evaluator returned an unknown result', sideId: side.id };
    }
    evaluations.push({
      sideId: side.id,
      status: result.status,
      reason: typeof result.reason === 'string' ? result.reason : null
    });
  }

  if (evaluations.some(item => item.status === 'unsupported')) {
    return { status: 'unsupported', physicalCardId: twin.id, evaluations };
  }
  const legalSides = evaluations.filter(item => item.status === 'legal').map(item => item.sideId);
  if (chosenSide !== null) {
    const chosen = evaluations.find(item => item.sideId === chosenSide);
    if (!chosen || chosen.status !== 'legal') {
      return {
        status: chosen && chosen.status === 'not-legal' ? 'not-legal' : 'invalid-choice',
        physicalCardId: twin.id,
        chosenSide,
        evaluations
      };
    }
    return { status: 'legal', physicalCardId: twin.id, chosenSide, evaluations };
  }
  if (legalSides.length === 0) {
    return { status: 'not-legal', physicalCardId: twin.id, evaluations };
  }
  if (legalSides.length === 1) {
    return { status: 'legal', physicalCardId: twin.id, chosenSide: legalSides[0], evaluations };
  }
  return { status: 'choice-required', physicalCardId: twin.id, legalSides, evaluations };
}

const api = { parseCost, parseCivilizations, prepareTwinpactPlay, resolveTwinpactCostReference, evaluateTwinpactFaceLegality };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpactPlay = api;
