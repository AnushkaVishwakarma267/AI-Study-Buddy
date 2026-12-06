process.env.JWT_SECRET = 'phase-two-chat-test-secret';
process.env.GEMINI_API_KEY = '';

const assert = require('node:assert/strict');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');
const { runMigrations } = require('../db/migrate');
const { errorHandler } = require('../middleware/validate');
const authenticate = require('../middleware/authenticate');
const createChatRouter = require('../routes/chatRoutes');
const { generateStudyResponse } = require('../services/aiService');

function createTestDatabase() {
  const database = new Database(':memory:');
  database.pragma('foreign_keys = ON');
  database.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      password_hash TEXT,
      google_id TEXT,
      is_verified INTEGER DEFAULT 0,
      otp_code TEXT,
      otp_expires_at INTEGER,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
    CREATE TABLE chats (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      messages_json TEXT NOT NULL,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);
  runMigrations(database);
  database.prepare(`
    INSERT INTO users (id, name, email) VALUES
      (1, 'First Student', 'first@example.test'),
      (2, 'Second Student', 'second@example.test')
  `).run();
  database.prepare(`
    INSERT INTO uploaded_documents
      (id, user_id, original_name, stored_path, mime_type, file_size, extracted_text)
    VALUES
      (1, 1, 'first.txt', 'first.txt', 'text/plain', 10, 'First student notes.'),
      (2, 2, 'second.txt', 'second.txt', 'text/plain', 11, 'Second student notes.')
  `).run();
  return database;
}

async function createApi(database, generateResponse = async () => ({ reply: 'A helpful answer.' })) {
  const app = express();
  app.use(express.json());
  app.use(
    '/api/chats',
    authenticate,
    createChatRouter({ database, generateResponse })
  );
  app.use(errorHandler);

  const server = app.listen(0);
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    async request(userId, method, route, body) {
      const token = jwt.sign(
        { id: userId, name: `Student ${userId}`, email: `student${userId}@example.test` },
        process.env.JWT_SECRET,
        { expiresIn: '5m' }
      );
      const response = await fetch(`${baseUrl}/api/chats${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      const result = response.status === 204 ? null : await response.json();
      return { status: response.status, body: result };
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

test('chat API persists messages, builds prior and selected-document context, renames, and deletes', async () => {
  const database = createTestDatabase();
  const contextCalls = [];
  const api = await createApi(database, async (input) => {
    contextCalls.push(input);
    return { reply: `Answer ${contextCalls.length}` };
  });

  try {
    const created = await api.request(1, 'POST', '/', {});
    assert.equal(created.status, 201);
    assert.equal(created.body.chat.title, 'New Chat');
    assert.ok(created.body.chat.created_at);

    const first = await api.request(1, 'POST', `/${created.body.chat.id}/messages`, {
      content: 'Explain photosynthesis in one sentence.',
    });
    assert.equal(first.status, 201);
    assert.equal(first.body.chat.title, 'Explain photosynthesis in one sentence.');
    assert.equal(first.body.userMessage.role, 'user');
    assert.equal(first.body.assistantMessage.content, 'Answer 1');
    assert.deepEqual(contextCalls[0].messages, []);

    const second = await api.request(1, 'POST', `/${created.body.chat.id}/messages`, {
      content: 'Give one example.',
      documentId: 1,
    });
    assert.equal(second.status, 201);
    assert.deepEqual(contextCalls[1].messages.map((message) => message.role), [
      'user',
      'assistant',
    ]);
    assert.equal(contextCalls[1].notesText, 'First student notes.');

    const history = await api.request(1, 'GET', `/${created.body.chat.id}`);
    assert.equal(history.status, 200);
    assert.deepEqual(history.body.messages.map((message) => message.role), [
      'user',
      'assistant',
      'user',
      'assistant',
    ]);
    assert.equal(history.body.messages[2].document_id, 1);

    const renamed = await api.request(1, 'PATCH', `/${created.body.chat.id}`, {
      title: 'Biology review',
    });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.chat.title, 'Biology review');

    const list = await api.request(1, 'GET', '/');
    assert.equal(list.status, 200);
    assert.equal(list.body.chats.length, 1);
    assert.equal(list.body.chats[0].title, 'Biology review');

    const deleted = await api.request(1, 'DELETE', `/${created.body.chat.id}`);
    assert.equal(deleted.status, 204);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM chat_messages').get().count,
      0
    );
    assert.equal(
      (await api.request(1, 'GET', `/${created.body.chat.id}`)).status,
      404
    );
  } finally {
    await api.close();
    database.close();
  }
});

test('chat routes do not expose another user’s chat or selected document', async () => {
  const database = createTestDatabase();
  const api = await createApi(database);

  try {
    const created = await api.request(1, 'POST', '/', {});
    const chatId = created.body.chat.id;

    assert.equal((await api.request(2, 'GET', `/${chatId}`)).status, 404);
    assert.equal((await api.request(2, 'PATCH', `/${chatId}`, {
      title: 'Unauthorized rename',
    })).status, 404);
    assert.equal((await api.request(2, 'DELETE', `/${chatId}`)).status, 404);
    assert.equal((await api.request(2, 'POST', `/${chatId}/messages`, {
      content: 'Attempt to read another user’s chat',
    })).status, 404);
    assert.equal((await api.request(1, 'POST', `/${chatId}/messages`, {
      content: 'Use a foreign document',
      documentId: 2,
    })).status, 404);
    assert.equal(database.prepare('SELECT count(*) AS count FROM chat_messages').get().count, 0);
  } finally {
    await api.close();
    database.close();
  }
});

test('missing Gemini credentials return a controlled response and preserve only the user message', async () => {
  const database = createTestDatabase();
  const api = await createApi(database, generateStudyResponse);

  try {
    const created = await api.request(1, 'POST', '/', {});
    const response = await api.request(1, 'POST', `/${created.body.chat.id}/messages`, {
      content: 'A message that should remain available.',
    });

    assert.equal(response.status, 503);
    assert.match(response.body.error, /GEMINI_API_KEY/);
    assert.deepEqual(
      database.prepare(`
        SELECT role, content FROM chat_messages WHERE chat_id = ? ORDER BY id
      `).all(created.body.chat.id),
      [{ role: 'user', content: 'A message that should remain available.' }]
    );
  } finally {
    await api.close();
    database.close();
  }
});
