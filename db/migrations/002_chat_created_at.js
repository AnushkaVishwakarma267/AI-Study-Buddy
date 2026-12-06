const migration = {
  id: '002_chat_created_at',

  up(db) {
    const columns = new Set(
      db.prepare('PRAGMA table_info(chats)').all().map((column) => column.name)
    );
    if (!columns.has('created_at')) {
      db.exec('ALTER TABLE chats ADD COLUMN created_at DATETIME');
    }

    db.exec(`
      UPDATE chats
      SET created_at = COALESCE(created_at, updated_at, CURRENT_TIMESTAMP)
      WHERE created_at IS NULL;
      CREATE INDEX IF NOT EXISTS chats_user_updated_idx
        ON chats(user_id, updated_at);
    `);
  },
};

module.exports = migration;
