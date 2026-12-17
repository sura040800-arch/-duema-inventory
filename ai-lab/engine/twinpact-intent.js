'use strict';

/**
 * Bridges a Twinpact in a player's hand to a rules-checked play intent.
 * This is a declaration-intent boundary only: it does not pay mana, move the
 * card, open a resolution stack, or execute the selected face's abilities.
 */

const { evaluateTwinpactFaceLegality, prepareTwinpactPlay } = require('./twinpact-play.js');

function createTwinpactPlayIntent(state, playerId, card, {
  evaluator = null,
  chosenSide = null,
  requiredCardType = null,
  context = {}
} = {}) {
  if (!state || state.status !== 'inProgress') {
    return { status: 'unsupported', reason: 'game state is not in progress' };
  }
  const player = Array.isArray(state.players)
    ? state.players.find(item => item && item.id === String(playerId))
    : null;
  if (!player || !player.zones || !Array.isArray(player.zones.hand)) {
    return { status: 'unsupported', reason: 'player hand is unavailable' };
  }
  const inHand = player.zones.hand.some(item =>
    item && item.id === card?.id && item.twinpact === true
  );
  if (!inHand) {
    return { status: 'not-legal', reason: 'physical Twinpact card is not in the specified player hand' };
  }

  const legality = evaluateTwinpactFaceLegality(card, { evaluator, chosenSide, context });
  if (legality.status !== 'legal') return legality;

  const selectedSide = legality.chosenSide;
  const prepared = prepareTwinpactPlay(card, {
    chosenSide: selectedSide,
    requiredCardType
  });
  if (prepared.status !== 'prepared') return prepared;

  return {
    status: 'intent-ready',
    playerId: String(playerId),
    physicalCardId: prepared.physicalCardId,
    selectedSide: prepared.selectedSide,
    cardTypes: prepared.cardTypes,
    printedCost: prepared.cost,
    civilizations: prepared.civilizations,
    characteristics: prepared.characteristics,
    legalityEvidence: legality.evaluations,
    committed: false,
    limitations: [
      'no mana has been paid',
      'no card has moved between zones',
      'timing and permission rules must be supplied by the verified evaluator',
      'the selected face effect has not been resolved'
    ]
  };
}

const api = { createTwinpactPlayIntent };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpactIntent = api;
