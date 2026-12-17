'use strict';

// Deterministic match driver around an authoritative rules-engine adapter.
// This is orchestration only: it never implements or guesses card rules.
const { CURRENT_RULE_VERSION, authorizeDecision } = require('../ai/rule-guard');

function clone(value) { return JSON.parse(JSON.stringify(value)); }
function stopped(status, reason, details = {}) {
  return { status, reason, details, winnerId: null, decisions: [], events: [] };
}

function createMatchSimulator({
  rulesEngine,
  agents,
  maxDecisions = 1000
} = {}) {
  const required = [
    'createInitialState', 'getDecisionContext', 'enumerateLegalActions',
    'applyLegalAction', 'settlePending', 'getOutcome', 'fingerprint'
  ];
  if (!rulesEngine || required.some(name => typeof rulesEngine[name] !== 'function')) {
    throw new TypeError('complete authoritative rules-engine adapter is required');
  }
  if (!agents || typeof agents !== 'object' || Array.isArray(agents)) {
    throw new TypeError('agent map is required');
  }
  if (!Number.isInteger(maxDecisions) || maxDecisions < 1 || maxDecisions > 100000) {
    throw new RangeError('maxDecisions must be an integer from 1 to 100000');
  }

  return async function simulateMatch(config) {
    if (!config || config.ruleVersion !== CURRENT_RULE_VERSION ||
        typeof config.matchId !== 'string' || !config.matchId ||
        typeof config.rulesEngineVersion !== 'string' || !config.rulesEngineVersion ||
        !Array.isArray(config.players) || config.players.length !== 2 ||
        new Set(config.players.map(player => player && player.id)).size !== 2) {
      return stopped('invalid', 'match configuration is incomplete or uses a stale rule version');
    }
    if (config.players.some(player => !player || typeof player.id !== 'string' ||
        typeof player.agentId !== 'string' || typeof agents[player.agentId] !== 'function')) {
      return stopped('invalid', 'each player must reference an available agent');
    }

    let state;
    try {
      state = await rulesEngine.createInitialState(clone(config));
    } catch (error) {
      return stopped('unsupported', 'initial state construction failed', { message: error.message || String(error) });
    }
    if (!state || state.rulesVersion !== CURRENT_RULE_VERSION) {
      return stopped('unsupported', 'rules engine did not create a state for the current official rule version');
    }

    const decisions = [];
    const events = [];
    const seenFingerprints = new Map();

    for (let index = 0; index < maxDecisions; index++) {
      let outcome;
      try { outcome = await rulesEngine.getOutcome(clone(state)); }
      catch (error) {
        return { ...stopped('unsupported', 'outcome evaluation failed', { message: error.message || String(error) }), decisions, events };
      }
      if (!outcome || !['inProgress', 'win', 'draw', 'unsupported'].includes(outcome.status)) {
        return { ...stopped('unsupported', 'rules engine returned an unknown outcome status'), decisions, events };
      }
      if (outcome.status === 'unsupported') {
        return { ...stopped('unsupported', outcome.reason || 'rules engine cannot resolve this state'), decisions, events };
      }
      if (outcome.status === 'win' || outcome.status === 'draw') {
        return {
          status: 'completed',
          result: outcome.status,
          winnerId: outcome.status === 'win' ? outcome.winnerId || null : null,
          decisions, events,
          finalFingerprint: await rulesEngine.fingerprint(clone(state)),
          ruleVersion: CURRENT_RULE_VERSION,
          rulesEngineVersion: config.rulesEngineVersion
        };
      }

      let context;
      try { context = await rulesEngine.getDecisionContext(clone(state)); }
      catch (error) {
        return { ...stopped('unsupported', 'decision context resolution failed', { message: error.message || String(error) }), decisions, events };
      }
      if (!context || typeof context.playerId !== 'string' ||
          !config.players.some(player => player.id === context.playerId)) {
        return { ...stopped('unsupported', 'rules engine did not identify a valid acting player'), decisions, events };
      }

      const player = config.players.find(item => item.id === context.playerId);
      const agent = agents[player.agentId];
      let evaluation;
      try {
        evaluation = await rulesEngine.enumerateLegalActions(clone(state), context.playerId);
      } catch (error) {
        return { ...stopped('unsupported', 'legal action enumeration failed', { message: error.message || String(error) }), decisions, events };
      }
      if (!evaluation || evaluation.status !== 'verified' ||
          evaluation.ruleVersion !== CURRENT_RULE_VERSION ||
          typeof evaluation.rulesEngineVersion !== 'string' ||
          evaluation.rulesEngineVersion !== config.rulesEngineVersion ||
          !Array.isArray(evaluation.actions) || !evaluation.actions.length) {
        return { ...stopped('unsupported', 'complete verified legal actions are unavailable'), decisions, events };
      }

      const fingerprint = await rulesEngine.fingerprint(clone(state));
      if (typeof fingerprint !== 'string' || !fingerprint) {
        return { ...stopped('unsupported', 'rules engine fingerprint is missing'), decisions, events };
      }
      const previous = seenFingerprints.get(fingerprint) || 0;
      seenFingerprints.set(fingerprint, previous + 1);
      if (previous >= 3) {
        return { ...stopped('stalled', 'same game state repeated without a terminal result', { fingerprint }), decisions, events };
      }

      const authorized = [];
      const ids = new Set();
      for (const candidate of evaluation.actions) {
        if (!candidate || typeof candidate.id !== 'string' || !candidate.id ||
            ids.has(candidate.id) || candidate.legality !== 'legal' ||
            !candidate.action || typeof candidate.action !== 'object' ||
            !candidate.ruleEvidence || candidate.ruleEvidence.actionId !== candidate.id) {
          return { ...stopped('unsupported', 'rules engine returned malformed or ambiguous legal actions'), decisions, events };
        }
        const gate = authorizeDecision({ evidence: candidate.ruleEvidence, actionId: candidate.id });
        if (!gate.allowed) {
          return { ...stopped('unsupported', 'a legal action failed official evidence validation', { actionId: candidate.id, gate }), decisions, events };
        }
        ids.add(candidate.id);
        authorized.push({ id: candidate.id, action: clone(candidate.action), ruleEvidence: clone(candidate.ruleEvidence) });
      }

      let choice;
      try {
        choice = await agent({
          state: clone(state),
          playerId: context.playerId,
          legalActions: authorized.map(item => ({ id: item.id, action: clone(item.action) })),
          context: clone(context),
          decisionIndex: index
        });
      } catch (error) {
        return { ...stopped('unsupported', 'agent decision failed', { message: error.message || String(error) }), decisions, events };
      }
      const chosenId = typeof choice === 'string' ? choice : choice && choice.actionId;
      const selected = authorized.find(item => item.id === chosenId);
      if (!selected) {
        return { ...stopped('unsupported', 'agent selected an action outside the verified legal-action set', { chosenId: chosenId || null }), decisions, events };
      }

      let applied;
      try {
        applied = await rulesEngine.applyLegalAction(clone(state), clone(selected), {
          playerId: context.playerId,
          ruleVersion: CURRENT_RULE_VERSION
        });
      } catch (error) {
        return { ...stopped('unsupported', 'legal action application failed', { message: error.message || String(error) }), decisions, events };
      }
      if (!applied || applied.status !== 'applied' || !applied.state ||
          applied.state.rulesVersion !== CURRENT_RULE_VERSION) {
        return { ...stopped('unsupported', applied && applied.reason || 'rules engine could not apply the verified action'), decisions, events };
      }

      decisions.push({
        index, playerId: context.playerId, actionId: selected.id,
        beforeFingerprint: fingerprint,
        ruleEvidence: clone(selected.ruleEvidence)
      });
      events.push(...(Array.isArray(applied.events) ? clone(applied.events) : []));
      state = applied.state;

      let settled;
      try { settled = await rulesEngine.settlePending(clone(state)); }
      catch (error) {
        return { ...stopped('unsupported', 'pending effects or state-based checks could not be settled', { message: error.message || String(error) }), decisions, events };
      }
      if (!settled || settled.status !== 'settled' || !settled.state ||
          settled.state.rulesVersion !== CURRENT_RULE_VERSION) {
        return { ...stopped('unsupported', settled && settled.reason || 'pending effects remain unresolved'), decisions, events };
      }
      state = settled.state;
      events.push(...(Array.isArray(settled.events) ? clone(settled.events) : []));
    }

    return { ...stopped('limit', 'decision limit reached before a terminal result', { maxDecisions }), decisions, events };
  };
}

const api = { createMatchSimulator };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIMatchSimulator = api;
