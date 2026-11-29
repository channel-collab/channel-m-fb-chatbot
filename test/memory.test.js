const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  ConversationMemory,
  MAX_HISTORY_MESSAGES,
  MEMORY_TTL_MS,
  MAX_MEMORY_SESSIONS,
} = require('../memory');

test('stores history independently for each sender', () => {
  const memory = new ConversationMemory();
  memory.addTurn('sender-a', 'question a', 'answer a');
  memory.addTurn('sender-b', 'question b', 'answer b');

  assert.equal(memory.getHistory('sender-a')[0].parts[0].text, 'question a');
  assert.equal(memory.getHistory('sender-b')[0].parts[0].text, 'question b');
});

test('keeps the newest complete turns within the message limit', () => {
  const memory = new ConversationMemory({ maxHistoryMessages: 4 });
  memory.addTurn('sender', 'question 1', 'answer 1');
  memory.addTurn('sender', 'question 2', 'answer 2');
  memory.addTurn('sender', 'question 3', 'answer 3');

  assert.deepEqual(
    memory.getHistory('sender').map((message) => message.parts[0].text),
    ['question 2', 'answer 2', 'question 3', 'answer 3'],
  );
  assert.equal(MAX_HISTORY_MESSAGES, 12);
});

test('expires idle history and removes expired sessions', () => {
  let now = 100;
  const memory = new ConversationMemory({
    ttlMs: 1000,
    now: () => now,
  });
  memory.addTurn('sender', 'question', 'answer');

  now += 999;
  assert.equal(memory.getHistory('sender').length, 2);

  now += 1001;
  assert.deepEqual(memory.getHistory('sender'), []);
  assert.equal(memory.size, 0);
  assert.equal(MEMORY_TTL_MS, 60 * 60 * 1000);
});

test('bounds session count and evicts the least recently used sender', () => {
  const memory = new ConversationMemory({ maxSessions: 2 });
  memory.addTurn('sender-a', 'question a', 'answer a');
  memory.addTurn('sender-b', 'question b', 'answer b');
  memory.getHistory('sender-a');
  memory.addTurn('sender-c', 'question c', 'answer c');

  assert.equal(memory.size, 2);
  assert.deepEqual(memory.getHistory('sender-b'), []);
  assert.equal(memory.getHistory('sender-a').length, 2);
  assert.equal(memory.getHistory('sender-c').length, 2);
  assert.equal(MAX_MEMORY_SESSIONS, 500);
});

test('clears a sender history without affecting another sender', () => {
  const memory = new ConversationMemory();
  memory.addTurn('sender-a', 'question a', 'answer a');
  memory.addTurn('sender-b', 'question b', 'answer b');

  assert.equal(memory.clear('sender-a'), true);
  assert.deepEqual(memory.getHistory('sender-a'), []);
  assert.equal(memory.getHistory('sender-b').length, 2);
});
