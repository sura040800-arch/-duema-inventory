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

const api = { parseCost, parseCivilizations, prepareTwinpactPlay, resolveTwinpactCostReference };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpactPlay = api;
