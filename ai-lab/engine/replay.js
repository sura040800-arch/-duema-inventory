'use strict';

/**
 * Deterministic replay harness around an injected, independently tested rules engine.
 * This is not itself a Duel Masters rules engine.
 */

async function replayMatch(log, engine, options = {}) {
  if (!engine || typeof engine.createInitialState !== 'function' ||
      typeof engine.applyRecordedEvent !== 'function' ||
      typeof engine.fingerprint !== 'function') {
    throw new TypeError('engine must implement createInitialState, applyRecordedEvent, and fingerprint');
  }
  if (!log || !log.header || !Array.isArray(log.events)) {
    return { status: 'invalid', appliedEvents: 0, error: 'invalid match log' };
  }

  let state = await engine.createInitialState(log.header);
  const checkpoints = Array.isArray(options.checkpoints) ? options.checkpoints : [];
  let appliedEvents = 0;

  try {
    for (const event of log.events) {
      if (event.visibility === 'private' && options.viewerId &&
          event.actor !== options.viewerId && options.allowPrivate !== true) {
        // The authoritative replay adapter may still need private data; an observer-facing
        // replay must not expose it. Skip only in a redacted-view replay.
        if (options.redactedView === true) continue;
      }
      const result = await engine.applyRecordedEvent(state, event, log.header);
      if (!result || result.status !== 'applied') {
        return {
          status: result && result.status === 'unsupported' ? 'unsupported' : 'diverged',
          appliedEvents,
          failedEventSeq: event.seq,
          error: result && result.reason || 'event was not applied'
        };
      }
      state = result.state;
      appliedEvents++;
      const expected = checkpoints.find(item => item.seq === event.seq);
      if (expected) {
        const actual = await engine.fingerprint(state);
        if (actual !== expected.fingerprint) {
          return { status: 'diverged', appliedEvents, failedEventSeq: event.seq, error: 'checkpoint fingerprint mismatch' };
        }
      }
    }
    return { status: 'valid', appliedEvents, finalFingerprint: await engine.fingerprint(state), state };
  } catch (error) {
    return { status: 'diverged', appliedEvents, error: error && error.message || String(error) };
  }
}

const api = { replayMatch };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIReplay = api;
