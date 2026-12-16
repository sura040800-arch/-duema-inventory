'use strict';

/**
 * Loop research is a specialist research policy, not a second rules engine.
 * A candidate is only a hypothesis until an authoritative simulator verifies
 * every step and the loop's resource/termination conditions.
 */
const LOOP_MODES = Object.freeze({
  DISCOVER: 'discover',
  OPTIMIZE: 'optimize',
  BREAK: 'break',
  VERIFY: 'verify'
});

function createLoopResearchConfig({
  mode = LOOP_MODES.DISCOVER,
  maxPieces = 8,
  requireDeterministicReplay = true
} = {}) {
  if (!Object.values(LOOP_MODES).includes(mode)) throw new Error('Unknown loop research mode: ' + mode);
  if (!Number.isInteger(maxPieces) || maxPieces < 2 || maxPieces > 40) {
    throw new RangeError('maxPieces must be an integer from 2 to 40');
  }
  return Object.freeze({
    specialist: 'loop-research',
    mode,
    maxPieces,
    requireDeterministicReplay: Boolean(requireDeterministicReplay),
    rulesEngineRequired: true,
    unsupportedPolicy: 'reject'
  });
}

function normalizeLoopCandidate(candidate) {
  if (!candidate || typeof candidate !== 'object') throw new TypeError('candidate is required');
  const cards = Array.isArray(candidate.cards) ? [...new Set(candidate.cards)] : [];
  const steps = Array.isArray(candidate.steps) ? candidate.steps.map(step => ({ ...step })) : [];
  if (cards.length < 2) throw new Error('A loop candidate needs at least two distinct card IDs');
  if (steps.length < 2) throw new Error('A loop candidate needs at least two explicit steps');
  if (steps.some(step => !step.action || !Array.isArray(step.requires))) {
    throw new Error('Every step needs an action and explicit requires array');
  }
  return {
    id: String(candidate.id || 'unassigned'),
    cards,
    steps,
    claimedRepeatPoint: candidate.claimedRepeatPoint || null,
    claimedNetResources: candidate.claimedNetResources || null
  };
}

/**
 * Never infers legality from text or a claimed combo. The injected official
 * rules simulator must return a structured verdict; missing/unsupported
 * coverage is a rejection, not a loss or a successful test.
 */
async function verifyLoopCandidate(candidate, { simulate } = {}) {
  const normalized = normalizeLoopCandidate(candidate);
  if (typeof simulate !== 'function') {
    return { status: 'unsupported', accepted: false, reason: 'authoritative-simulator-required', candidate: normalized };
  }
  const result = await simulate(normalized);
  if (!result || result.status === 'unsupported' || result.status === 'unknown') {
    return { status: 'unsupported', accepted: false, reason: result?.reason || 'rules-coverage-incomplete', candidate: normalized };
  }
  if (result.status !== 'verified') {
    return { status: 'rejected', accepted: false, reason: result.reason || 'loop-not-proven', candidate: normalized };
  }
  if (result.repeatStateConfirmed !== true || result.resourceAccountingConfirmed !== true) {
    return { status: 'rejected', accepted: false, reason: 'repeat-state-or-resource-accounting-not-proven', candidate: normalized };
  }
  return {
    status: 'verified',
    accepted: true,
    candidate: normalized,
    repetitions: Number.isInteger(result.repetitions) ? result.repetitions : null,
    deterministic: result.deterministic === true,
    evidence: Array.isArray(result.evidence) ? result.evidence : []
  };
}

function rankLoopFindings(findings) {
  return [...(findings || [])].sort((a, b) => {
    const verified = Number(b.status === 'verified') - Number(a.status === 'verified');
    if (verified) return verified;
    return String(a.candidate?.id || '').localeCompare(String(b.candidate?.id || ''));
  });
}

const api = { LOOP_MODES, createLoopResearchConfig, normalizeLoopCandidate, verifyLoopCandidate, rankLoopFindings };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaLoopResearch = api;
