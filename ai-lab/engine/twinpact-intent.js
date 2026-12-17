'use strict';

/** Creates an uncommitted play intent for one physical Twinpact card. */
const { evaluateTwinpactPlayLegality, prepareTwinpactPlay } = require('./twinpact-play.js');

function createTwinpactPlayIntent(state, playerId, card, { evaluator = null, action = null, chosenSide = null, context = {} } = {}) {
  if (!state || state.status !== 'inProgress') return { status: 'unsupported', reason: 'game state is not in progress' };
  const player = Array.isArray(state.players) ? state.players.find(item => item && item.id === String(playerId)) : null;
  if (!player || !player.zones || !Array.isArray(player.zones.hand)) return { status: 'unsupported', reason: 'player hand is unavailable' };
  const inHand = player.zones.hand.some(item => item && item.id === card?.id && item.twinpact === true);
  if (!inHand) return { status: 'not-legal', reason: 'physical Twinpact card is not in the specified player hand' };

  const legality = evaluateTwinpactPlayLegality(card, { evaluator, action, chosenSide, context });
  if (legality.status !== 'legal') return legality;
  const requiredCardType = action === 'cast-spell' ? 'spell' : action === 'summon-creature' ? 'creature' : null;
  const prepared = prepareTwinpactPlay(card, { chosenSide: legality.selectedSide, requiredCardType });
  if (prepared.status !== 'prepared') return prepared;

  return {
    status: 'intent-ready', playerId: String(playerId), physicalCardId: prepared.physicalCardId,
    selectedSide: prepared.selectedSide, action, cardTypes: prepared.cardTypes,
    printedCost: prepared.cost, civilizations: prepared.civilizations,
    characteristics: prepared.characteristics, legalityEvidence: legality.evidence,
    committed: false,
    limitations: ['no mana has been paid', 'no card has moved between zones',
      'timing and permission rules must be supplied by the verified evaluator',
      'the selected side effect has not been resolved']
  };
}
const api = { createTwinpactPlayIntent };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAITwinpactIntent = api;
