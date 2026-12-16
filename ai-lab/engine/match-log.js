'use strict';

/**
 * Versioned, append-only match log primitives.
 * Persistence backends (IndexedDB/remote storage) are intentionally injected;
 * this module has no browser or network dependency.
 */

function stableStringify(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']';
  const keys = Object.keys(value).sort();
  return '{' + keys.map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}';
}

function createMatchHeader(input) {
  if (!input || !input.matchId || !input.rulesEngineVersion || !input.cardDataVersion) {
    throw new Error('matchId, rulesEngineVersion, and cardDataVersion are required');
  }
  if (!Array.isArray(input.decks) || input.decks.length !== 2) {
    throw new Error('exactly two deck snapshots are required');
  }
  return Object.freeze({
    schemaVersion: 1,
    matchId: String(input.matchId),
    createdAt: input.createdAt || null,
    rulesEngineVersion: String(input.rulesEngineVersion),
    cardDataVersion: String(input.cardDataVersion),
    decks: input.decks.map(deck => deck.map(String)),
    randomSeed: input.randomSeed === undefined ? null : String(input.randomSeed)
  });
}

function createEventAppender(header, hash = async value => stableStringify(value)) {
  let events = [];
  let tail = 'GENESIS';
  let closed = false;

  return {
    async append(event) {
      if (closed) throw new Error('match log is closed');
      if (!event || typeof event.type !== 'string' || !event.type) {
        throw new Error('event.type is required');
      }
      const record = {
        seq: events.length,
        type: event.type,
        actor: event.actor || null,
        visibility: event.visibility || 'public',
        payload: event.payload === undefined ? null : event.payload,
        previousHash: tail
      };
      const digest = await hash(stableStringify({ header, record }));
      record.hash = String(digest);
      tail = record.hash;
      events.push(Object.freeze(record));
      return record;
    },
    close() {
      closed = true;
      return Object.freeze({
        header,
        events: events.slice(),
        finalHash: tail,
        status: 'recorded'
      });
    },
    snapshot() {
      return { header, events: events.slice(), finalHash: tail, status: closed ? 'closed' : 'recording' };
    }
  };
}

function validateMatchLog(log) {
  const errors = [];
  if (!log || !log.header || log.header.schemaVersion !== 1) errors.push('unsupported or missing log schema');
  if (!log || !Array.isArray(log.events)) errors.push('events must be an array');
  if (errors.length) return { valid: false, errors };

  let previousHash = 'GENESIS';
  for (let i = 0; i < log.events.length; i++) {
    const event = log.events[i];
    if (!event || event.seq !== i) errors.push('event sequence mismatch at index ' + i);
    if (!event || event.previousHash !== previousHash) errors.push('hash chain link mismatch at index ' + i);
    if (!event || typeof event.hash !== 'string' || !event.hash) errors.push('missing event hash at index ' + i);
    previousHash = event && event.hash || '';
  }
  if (log.finalHash !== previousHash) errors.push('final hash mismatch');
  return { valid: errors.length === 0, errors };
}

async function verifyMatchLog(log, hash = async value => stableStringify(value)) {
  const structural = validateMatchLog(log);
  if (!structural.valid) return structural;
  let previousHash = 'GENESIS';
  for (let i = 0; i < log.events.length; i++) {
    const event = log.events[i];
    const { hash: storedHash, ...record } = event;
    const expected = String(await hash(stableStringify({ header: log.header, record: { ...record, previousHash } })));
    if (expected !== storedHash) {
      return { valid: false, errors: ['event content hash mismatch at index ' + i] };
    }
    previousHash = storedHash;
  }
  return { valid: true, errors: [] };
}

const api = { stableStringify, createMatchHeader, createEventAppender, validateMatchLog, verifyMatchLog };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof globalThis !== 'undefined') globalThis.DuemaAIMatchLog = api;
