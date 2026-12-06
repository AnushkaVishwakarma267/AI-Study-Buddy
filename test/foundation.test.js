process.env.JWT_SECRET = 'phase-one-test-secret';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const bcrypt = require('bcryptjs');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');
const { runMigrations } = require('../db/migrate');
const authenticate = require('../middleware/authenticate');

test('foundation migration preserves legacy rows and safely migrates their messages once', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-migration-'));
  const databasePath = path.join(directory, 'legacy.db');
  const db = new Database(databasePath);
  db.pragma('foreign_keys = ON');
  db.exec(`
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

  const otp = '639204';
  const messageJson = JSON.stringify([
    { role: 'user', content: 'Keep my old note.' },
    { role: 'assistant', content: 'Legacy answer.' },
  ]);
  db.prepare(`
    INSERT INTO users (id, name, email, is_verified, otp_code, otp_expires_at)
    VALUES (1, 'Legacy User', 'legacy@example.com', 0, ?, ?)
  `).run(otp, Date.now() + 600000);
  db.prepare(`
    INSERT INTO chats (id, user_id, title, messages_json)
    VALUES ('legacy-chat', 1, 'Legacy chat', ?)
  `).run(messageJson);

  try {
    runMigrations(db);
    const migratedChat = db.prepare(
      'SELECT created_at, updated_at FROM chats WHERE id = ?'
    ).get('legacy-chat');
    assert.equal(migratedChat.created_at, migratedChat.updated_at);
    const firstMigrationMessages = db.prepare(`
      SELECT role, content FROM chat_messages WHERE chat_id = ? ORDER BY id
    `).all('legacy-chat');
    assert.deepEqual(firstMigrationMessages, [
      { role: 'user', content: 'Keep my old note.' },
      { role: 'assistant', content: 'Legacy answer.' },
    ]);
    assert.equal(
      db.prepare('SELECT messages_json FROM chats WHERE id = ?').get('legacy-chat').messages_json,
      messageJson
    );
    const migratedUser = db.prepare(
      'SELECT otp_code, otp_hash FROM users WHERE id = 1'
    ).get();
    assert.equal(migratedUser.otp_code, null);
    assert.equal(await bcrypt.compare(otp, migratedUser.otp_hash), true);

    runMigrations(db);
    assert.equal(
      db.prepare('SELECT count(*) AS count FROM schema_migrations').get().count,
      5
    );
    assert.equal(
      db.prepare('SELECT count(*) AS count FROM chat_messages').get().count,
      2
    );

    db.prepare(`
      INSERT INTO uploaded_documents
        (user_id, original_name, stored_path, mime_type, file_size, extracted_text)
      VALUES (1, 'notes.txt', 'uploads/notes.txt', 'text/plain', 5, 'notes')
    `).run();
    db.prepare(`
      INSERT INTO chat_messages (chat_id, user_id, role, content, document_id)
      VALUES ('legacy-chat', 1, 'user', 'Document message', 1)
    `).run();
    db.prepare('DELETE FROM users WHERE id = 1').run();
    assert.equal(db.prepare('SELECT count(*) AS count FROM chats').get().count, 0);
    assert.equal(db.prepare('SELECT count(*) AS count FROM chat_messages').get().count, 0);
    assert.equal(db.prepare('SELECT count(*) AS count FROM uploaded_documents').get().count, 0);
  } finally {
    db.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('authenticate accepts bearer and cookie JWTs and attaches only public user fields', () => {
  const token = jwt.sign(
    { id: 7, name: 'Student', email: 'student@example.com', isAdmin: true },
    process.env.JWT_SECRET,
    { expiresIn: '1m' }
  );

  function invoke(headers) {
    const req = { get: (name) => headers[name.toLowerCase()] || '' };
    const res = {
      statusCode: null,
      body: null,
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(body) {
        this.body = body;
        return this;
      },
    };
    let nextCalled = false;
    authenticate(req, res, () => {
      nextCalled = true;
    });
    return { req, res, nextCalled };
  }

  const bearer = invoke({ authorization: `Bearer ${token}` });
  assert.equal(bearer.nextCalled, true);
  assert.deepEqual(bearer.req.user, {
    id: 7,
    name: 'Student',
    email: 'student@example.com',
  });

  const cookie = invoke({ cookie: `theme=dark; studybuddy_token=${encodeURIComponent(token)}` });
  assert.equal(cookie.nextCalled, true);
  assert.deepEqual(cookie.req.user, bearer.req.user);

  const anonymous = invoke({});
  assert.equal(anonymous.res.statusCode, 401);
  assert.equal(anonymous.nextCalled, false);
});
