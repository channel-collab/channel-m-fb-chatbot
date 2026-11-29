const MAX_HISTORY_MESSAGES = 12;
const MEMORY_TTL_MS = 60 * 60 * 1000;
const MAX_MEMORY_SESSIONS = 500;

class ConversationMemory {
  constructor({
    maxHistoryMessages = MAX_HISTORY_MESSAGES,
    ttlMs = MEMORY_TTL_MS,
    maxSessions = MAX_MEMORY_SESSIONS,
    now = Date.now,
  } = {}) {
    this.maxHistoryMessages = Math.max(2, Math.floor(maxHistoryMessages / 2) * 2);
    this.ttlMs = ttlMs;
    this.maxSessions = maxSessions;
    this.now = now;
    this.sessions = new Map();
  }

  getHistory(senderPsid) {
    const now = this.now();
    this.removeExpired(now);
    const session = this.sessions.get(senderPsid);
    if (!session) return [];

    session.expiresAt = now + this.ttlMs;
    this.sessions.delete(senderPsid);
    this.sessions.set(senderPsid, session);
    return session.messages.map((message) => ({
      role: message.role,
      parts: message.parts.map((part) => ({ ...part })),
    }));
  }

  addTurn(senderPsid, userText, modelText) {
    const now = this.now();
    this.removeExpired(now);

    const previousMessages = this.sessions.get(senderPsid)?.messages || [];
    const messages = [
      ...previousMessages,
      { role: 'user', parts: [{ text: userText }] },
      { role: 'model', parts: [{ text: modelText }] },
    ].slice(-this.maxHistoryMessages);

    this.sessions.delete(senderPsid);
    this.sessions.set(senderPsid, {
      messages,
      expiresAt: now + this.ttlMs,
    });

    while (this.sessions.size > this.maxSessions) {
      const oldestSender = this.sessions.keys().next().value;
      this.sessions.delete(oldestSender);
    }
  }

  clear(senderPsid) {
    return this.sessions.delete(senderPsid);
  }

  removeExpired(now = this.now()) {
    for (const [senderPsid, session] of this.sessions) {
      if (session.expiresAt <= now) this.sessions.delete(senderPsid);
    }
  }

  get size() {
    this.removeExpired();
    return this.sessions.size;
  }
}

module.exports = {
  ConversationMemory,
  MAX_HISTORY_MESSAGES,
  MEMORY_TTL_MS,
  MAX_MEMORY_SESSIONS,
};
