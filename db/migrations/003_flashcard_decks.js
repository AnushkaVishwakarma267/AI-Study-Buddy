const migration = {
  id: '003_flashcard_decks',

  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS flashcard_decks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        document_id INTEGER,
        title TEXT NOT NULL,
        source_type TEXT NOT NULL
          CHECK (source_type IN ('document', 'text', 'topic')),
        card_type TEXT NOT NULL
          CHECK (card_type IN ('concept', 'definition', 'qa', 'formula', 'mixed')),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (document_id, user_id)
          REFERENCES uploaded_documents(id, user_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS flashcards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        deck_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        card_type TEXT NOT NULL
          CHECK (card_type IN ('concept', 'definition', 'qa', 'formula')),
        front TEXT NOT NULL,
        back TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'needs_revision'
          CHECK (status IN ('known', 'needs_revision')),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        last_reviewed_at DATETIME,
        FOREIGN KEY (deck_id, user_id)
          REFERENCES flashcard_decks(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS flashcard_decks_user_created_idx
        ON flashcard_decks(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS flashcard_decks_document_id_idx
        ON flashcard_decks(document_id);
      CREATE INDEX IF NOT EXISTS flashcards_user_id_idx
        ON flashcards(user_id);
      CREATE INDEX IF NOT EXISTS flashcards_deck_id_idx
        ON flashcards(deck_id);
      CREATE INDEX IF NOT EXISTS flashcards_deck_status_idx
        ON flashcards(deck_id, status);
    `);
  },
};

module.exports = migration;
