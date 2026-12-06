const bcrypt = require('bcryptjs');

const migration = {
  id: '001_foundation',

  up(db) {
    const userColumns = new Set(
      db.prepare('PRAGMA table_info(users)').all().map((column) => column.name)
    );
    if (!userColumns.has('otp_hash')) {
      db.exec('ALTER TABLE users ADD COLUMN otp_hash TEXT');
    }

    const legacyOtps = db.prepare(
      'SELECT id, otp_code FROM users WHERE otp_code IS NOT NULL'
    ).all();
    const migrateOtp = db.prepare(
      'UPDATE users SET otp_hash = ?, otp_code = NULL WHERE id = ?'
    );
    for (const user of legacyOtps) {
      migrateOtp.run(bcrypt.hashSync(user.otp_code, 10), user.id);
    }

    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS chats_id_user_id_unique
        ON chats(id, user_id);

      CREATE TABLE IF NOT EXISTS uploaded_documents (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        original_name TEXT NOT NULL,
        stored_path TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        file_size INTEGER NOT NULL,
        extracted_text TEXT NOT NULL,
        page_count INTEGER,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        document_id INTEGER,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (chat_id, user_id)
          REFERENCES chats(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (document_id, user_id)
          REFERENCES uploaded_documents(id, user_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS ai_lab_history (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        tool_type TEXT NOT NULL,
        document_id INTEGER,
        input_summary TEXT,
        output_json TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (document_id, user_id)
          REFERENCES uploaded_documents(id, user_id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS chat_messages_user_id_idx
        ON chat_messages(user_id);
      CREATE INDEX IF NOT EXISTS chat_messages_chat_id_idx
        ON chat_messages(chat_id);
      CREATE INDEX IF NOT EXISTS chat_messages_document_id_idx
        ON chat_messages(document_id);
      CREATE INDEX IF NOT EXISTS uploaded_documents_user_id_idx
        ON uploaded_documents(user_id);
      CREATE INDEX IF NOT EXISTS ai_lab_history_user_id_idx
        ON ai_lab_history(user_id);
      CREATE INDEX IF NOT EXISTS ai_lab_history_document_id_idx
        ON ai_lab_history(document_id);
    `);

    migrateLegacyChatMessages(db);
  },
};

function migrateLegacyChatMessages(db) {
  const chats = db.prepare(
    'SELECT id, user_id, messages_json FROM chats WHERE messages_json IS NOT NULL'
  ).all();
  const insertMessage = db.prepare(`
    INSERT INTO chat_messages (chat_id, user_id, role, content)
    VALUES (?, ?, ?, ?)
  `);

  for (const chat of chats) {
    const raw = String(chat.messages_json);
    if (!raw.trim() || raw.trim() === '[]' || raw.trim() === '{}') continue;

    let messages;
    try {
      const parsed = JSON.parse(raw);
      messages = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.messages)
          ? parsed.messages
          : [{ role: 'assistant', content: raw }];
    } catch {
      messages = [{ role: 'assistant', content: raw }];
    }

    for (const message of messages) {
      const normalized = normalizeMessage(message);
      if (normalized) {
        insertMessage.run(chat.id, chat.user_id, normalized.role, normalized.content);
      }
    }
  }
}

function normalizeMessage(message) {
  if (typeof message === 'string') {
    return { role: 'assistant', content: message };
  }
  if (!message || typeof message !== 'object') {
    return { role: 'assistant', content: JSON.stringify(message) };
  }

  const candidateRole = String(
    message.role || message.sender || message.type || ''
  ).toLowerCase();
  const role = ['user', 'assistant', 'system'].includes(candidateRole)
    ? candidateRole
    : message.isUser === true
      ? 'user'
      : 'assistant';
  const value = message.content ?? message.text ?? message.message ?? message;
  const content = typeof value === 'string' ? value : JSON.stringify(value);

  return content ? { role, content } : null;
}

module.exports = migration;
