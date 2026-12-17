'use strict';
function clone(value) { return JSON.parse(JSON.stringify(value)); }
function resolveDirectAttack(input, rules) {
  if (!input || typeof input.attackId !== 'string' || !input.attackId ||
      typeof input.activePlayerId !== 'string' || !input.activePlayerId ||
      typeof input.defendingPlayerId !== 'string' || !input.defendingPlayerId ||
      input.activePlayerId === input.defendingPlayerId) {
    return { status: 'invalid', reason: 'attack id and distinct active/defending players are required' };
  }
  if (!rules || typeof rules.evaluateDirectAttack !== 'function' ||
      typeof rules.applyDirectAttackLoss !== 'function') {
    return { status: 'unsupported', reason: 'verified direct-attack and state-based loss adapters are required' };
  }
  let eligibility;
  try { eligibility = rules.evaluateDirectAttack(clone(input)); }
  catch (error) { return { status: 'unsupported', reason: 'direct-attack check failed: ' + (error && error.message || String(error)) }; }
  if (!eligibility || eligibility.status !== 'ok' ||
      typeof eligibility.attackTargetUnchanged !== 'boolean' ||
      !Number.isInteger(eligibility.defendingShieldCount) ||
      eligibility.defendingShieldCount < 0 ||
      typeof eligibility.targetIsDefendingPlayer !== 'boolean') {
    return { status: 'unsupported', reason: 'adapter must return verified target-change, target-player and shield-count facts' };
  }
  const isDirect = eligibility.attackTargetUnchanged &&
    eligibility.targetIsDefendingPlayer && eligibility.defendingShieldCount === 0;
  if (!isDirect) return {
    status: 'not-direct',
    reason: eligibility.defendingShieldCount > 0 ? 'defending-player-has-shields' : 'attack-target-was-changed-or-is-not-player',
    eligibility: clone(eligibility)
  };
  let loss;
  try {
    loss = rules.applyDirectAttackLoss({
      attackId: input.attackId, activePlayerId: input.activePlayerId,
      defendingPlayerId: input.defendingPlayerId, rule: '509.1',
      lossIsStateBasedAction: true, gameState: clone(input.gameState)
    });
  } catch (error) {
    return { status: 'unsupported', reason: 'direct-attack loss processing failed: ' + (error && error.message || String(error)) };
  }
  if (!loss || loss.status !== 'ok' || !loss.gameState ||
      loss.defendingPlayerLost !== true || loss.lossProcessedAsStateBasedAction !== true) {
    return { status: 'unsupported', reason: 'loss adapter must confirm defeat through a state-based action' };
  }
  return { status: 'direct-attack', gameState: clone(loss.gameState), defendingPlayerId: input.defendingPlayerId };
}
const api = { resolveDirectAttack };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIDirectAttack = api;
