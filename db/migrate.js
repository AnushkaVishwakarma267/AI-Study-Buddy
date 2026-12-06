const migrations = [
  require('./migrations/001_foundation'),
  require('./migrations/002_chat_created_at'),
  require('./migrations/003_flashcard_decks'),
  require('./migrations/004_quiz_learning_roadmaps'),
  require('./migrations/005_wellness_career_revision'),
];

function runMigrations(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_id TEXT PRIMARY KEY,
      applied_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  const isApplied = db.prepare(
    'SELECT 1 FROM schema_migrations WHERE migration_id = ?'
  );
  const markApplied = db.prepare(
    'INSERT INTO schema_migrations (migration_id) VALUES (?)'
  );

  for (const migration of migrations) {
    if (isApplied.get(migration.id)) continue;

    db.transaction(() => {
      migration.up(db);
      markApplied.run(migration.id);
    })();
  }
}

module.exports = { runMigrations };
