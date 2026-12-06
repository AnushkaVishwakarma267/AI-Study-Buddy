const documents = new Map();
const DOCUMENT_TTL_MS = 30 * 60 * 1000;
const MAX_DOCUMENTS_PER_USER = 5;
const MAX_DOCUMENTS_TOTAL = 100;

function cleanupExpired() {
  const now = Date.now();
  for (const [id, document] of documents) {
    if (document.expiresAt <= now) documents.delete(id);
  }
}

function add({ id, userId, fileName, text, truncated }) {
  cleanupExpired();
  const owned = [...documents.entries()]
    .filter(([, document]) => document.userId === userId)
    .sort((left, right) => left[1].expiresAt - right[1].expiresAt);
  while (owned.length >= MAX_DOCUMENTS_PER_USER) {
    const [oldestId] = owned.shift();
    documents.delete(oldestId);
  }
  if (documents.size >= MAX_DOCUMENTS_TOTAL) {
    const [oldestId] = [...documents.entries()]
      .sort((left, right) => left[1].expiresAt - right[1].expiresAt)[0] || [];
    if (oldestId) documents.delete(oldestId);
  }

  const document = {
    userId,
    fileName,
    text,
    truncated,
    expiresAt: Date.now() + DOCUMENT_TTL_MS,
  };
  documents.set(id, document);
  return document;
}

function getOwned(id, userId) {
  cleanupExpired();
  const document = documents.get(id);
  return document?.userId === userId ? document : null;
}

function removeOwned(id, userId) {
  const document = getOwned(id, userId);
  if (!document) return false;
  documents.delete(id);
  return true;
}

module.exports = {
  DOCUMENT_TTL_MS,
  add,
  cleanupExpired,
  getOwned,
  removeOwned,
};
