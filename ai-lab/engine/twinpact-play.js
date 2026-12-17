'use strict';

/** Twinpact declarations: one physical card, one chosen side, one action. */
const { normalizeTwinpact } = require('./twinpact.js');

function parseCost(value) {
  if (Number.isInteger(value) && value >= 0) return value;
  if (typeof value !== 'string' || !/^\d+$/.test(value.trim())) return null;
  const parsed = Number(value.trim());
  return Number.isSafeInteger(parsed) ? parsed : null;
}
function parseCivilizations(value) {
  if (Array.isArray(value) && value.every(item => typeof item === 'string' && item.trim())) return value.map(item => item.trim());
  if (typeof value !== 'string' || !value.trim()) return null;
  const parts = value.split(/[／/]/).map(item => item.trim()).filter(Boolean);
  return parts.length ? parts : null;
}
const ACTION_CARD_TYPE = Object.freeze({ 'cast-spell': 'spell', 'summon-creature': 'creature' });

function prepareTwinpactPlay(card, { chosenSide = null, requiredCardType = null } = {}) {
  let twin;
  try { twin = normalizeTwinpact(card); }
  catch (error) { return { status: 'unsupported', reason: error.message }; }
  const candidates = requiredCardType ? twin.sides.filter(side => side.cardTypes.includes(requiredCardType)) : twin.sides;
  if (!candidates.length) return { status: 'not-legal', reason: 'no side matches the declared action type' };
  if (chosenSide === null && candidates.length > 1) {
    return { status: 'choice-required', physicalCardId: twin.id, eligibleSides: candidates.map(side => side.id) };
  }
  const side = chosenSide === null ? candidates[0] : candidates.find(item => item.id === chosenSide);
  if (!side) return { status: 'not-legal', reason: 'chosen side does not match the declared action type' };
  const cost = parseCost(side.cost), civilizations = parseCivilizations(side.civilization);
  if (cost === null || !civilizations) return {
    status: 'unsupported', reason: 'selected side is missing a verified numeric cost or civilization',
    physicalCardId: twin.id, selectedSide: side.id
  };
  return {
    status: 'prepared', physicalCardId: twin.id, selectedSide: side.id,
    cardTypes: [...side.cardTypes], cost, civilizations,
    characteristics: JSON.parse(JSON.stringify(side)),
    limitations: ['mana payment is not performed', 'play timing and permission checks are not performed', 'card movement and effect resolution are not performed']
  };
}

/**
 * Evaluate a single proposed action on a single physical Twinpact.
 * The adapter sees the selected characteristics AND the declared action.
 * It must implement the scope of the actual prohibition/effect.
 */
function evaluateTwinpactPlayLegality(card, { action = null, chosenSide = null, evaluator = null, context = {} } = {}) {
  let twin;
  try { twin = normalizeTwinpact(card); }
  catch (error) { return { status: 'unsupported', reason: error.message }; }
  if (!Object.prototype.hasOwnProperty.call(ACTION_CARD_TYPE, action)) {
    return { status: 'unsupported', reason: 'an explicit supported play action is required' };
  }
  if (typeof evaluator !== 'function') return { status: 'unsupported', reason: 'verified action-legality evaluator is required' };
  const prepared = prepareTwinpactPlay(card, { chosenSide, requiredCardType: ACTION_CARD_TYPE[action] });
  if (prepared.status !== 'prepared') return prepared;
  let result;
  try {
    result = evaluator({
      physicalCard: { id: twin.id, twinpact: true },
      selectedSide: JSON.parse(JSON.stringify(prepared.characteristics)),
      action,
      context: JSON.parse(JSON.stringify(context))
    });
  } catch (error) { return { status: 'unsupported', reason: 'action-legality evaluator failed: ' + error.message }; }
  if (!result || !['legal', 'not-legal', 'unsupported'].includes(result.status)) {
    return { status: 'unsupported', reason: 'action-legality evaluator returned an unknown result' };
  }
  return {
    status: result.status, physicalCardId: twin.id, selectedSide: prepared.selectedSide, action,
    reason: typeof result.reason === 'string' ? result.reason : null,
    evidence: result.evidence ?? null
  };
}

/** Cost-reference choice is separate from declaring a side/action to play. */
function resolveTwinpactCostReference(card, { chooserRole = null, chosenSide = null } = {}) {
  let twin;
  try { twin = normalizeTwinpact(card); }
  catch (error) { return { status: 'unsupported', reason: error.message }; }
  if (!['effect-user', 'revealing-player'].includes(chooserRole)) return {
    status: 'unsupported', reason: 'cost-reference chooser role must be explicit'
  };
  const options = twin.sides.map(side => ({ sideId: side.id, cost: parseCost(side.cost) }));
  if (options.some(option => option.cost === null)) return {
    status: 'unsupported', reason: 'one or more printed side costs are not verified numeric values'
  };
  if (chosenSide === null) return { status: 'choice-required', physicalCardId: twin.id, chooserRole, options };
  const selected = options.find(option => option.sideId === chosenSide);
  if (!selected) return { status: 'invalid-choice', reason: 'selected side does not belong to this Twinpact' };
  return { status: 'resolved', physicalCardId: twin.id, chooserRole, selectedSide: selected.sideId, cost: selected.cost };
}

const api = { parseCost, parseCivilizations, prepareTwinpactPlay, resolveTwinpactCostReference, evaluateTwinpactPlayLegality };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpactPlay = api;
