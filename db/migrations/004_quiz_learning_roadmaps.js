const migration = {
  id: '004_quiz_learning_roadmaps',

  up(db) {
    db.exec(`
      CREATE UNIQUE INDEX IF NOT EXISTS ai_lab_history_id_user_id_unique
        ON ai_lab_history(id, user_id);

      CREATE TABLE IF NOT EXISTS generated_quizzes (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        topic TEXT NOT NULL,
        source_type TEXT NOT NULL
          CHECK (source_type IN ('topic', 'document', 'notes', 'weak_concepts')),
        source_document_id INTEGER,
        source_history_id INTEGER,
        mode TEXT NOT NULL DEFAULT 'practice'
          CHECK (mode IN ('practice', 'exam')),
        duration_minutes INTEGER
          CHECK (duration_minutes IS NULL OR duration_minutes BETWEEN 1 AND 240),
        question_count INTEGER NOT NULL
          CHECK (question_count BETWEEN 1 AND 30),
        quiz_json TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        CHECK (
          (source_type = 'document' AND source_document_id IS NOT NULL AND source_history_id IS NULL)
          OR (source_type = 'notes' AND source_history_id IS NOT NULL AND source_document_id IS NULL)
          OR (source_type IN ('topic', 'weak_concepts')
            AND source_document_id IS NULL AND source_history_id IS NULL)
        ),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (source_document_id, user_id)
          REFERENCES uploaded_documents(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (source_history_id, user_id)
          REFERENCES ai_lab_history(id, user_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS quiz_attempts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        quiz_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        score REAL NOT NULL CHECK (score BETWEEN 0 AND 100),
        correct_count INTEGER NOT NULL CHECK (correct_count >= 0),
        wrong_count INTEGER NOT NULL CHECK (wrong_count >= 0),
        total_questions INTEGER NOT NULL CHECK (total_questions > 0),
        duration_seconds INTEGER NOT NULL CHECK (duration_seconds BETWEEN 0 AND 86400),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, quiz_id, user_id),
        FOREIGN KEY (quiz_id, user_id)
          REFERENCES generated_quizzes(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS quiz_answers (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        attempt_id INTEGER NOT NULL,
        quiz_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        question_id TEXT NOT NULL,
        selected_index INTEGER
          CHECK (selected_index IS NULL OR selected_index BETWEEN 0 AND 3),
        is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (attempt_id, question_id),
        FOREIGN KEY (attempt_id, quiz_id, user_id)
          REFERENCES quiz_attempts(id, quiz_id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (quiz_id, user_id)
          REFERENCES generated_quizzes(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS concept_mastery (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        concept_key TEXT NOT NULL,
        concept_tag TEXT NOT NULL,
        topic TEXT NOT NULL,
        correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
        wrong_count INTEGER NOT NULL DEFAULT 0 CHECK (wrong_count >= 0),
        consecutive_correct INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_correct >= 0),
        mastery_score INTEGER NOT NULL DEFAULT 0 CHECK (mastery_score BETWEEN 0 AND 100),
        mastery_level TEXT NOT NULL DEFAULT 'weak'
          CHECK (mastery_level IN ('weak', 'improving', 'mastered')),
        last_seen_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (user_id, concept_key),
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS skill_roadmaps (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        goal TEXT NOT NULL,
        subject TEXT NOT NULL,
        experience_level TEXT NOT NULL
          CHECK (experience_level IN ('beginner', 'intermediate', 'advanced')),
        duration_weeks INTEGER NOT NULL CHECK (duration_weeks BETWEEN 1 AND 52),
        hours_per_week INTEGER NOT NULL CHECK (hours_per_week BETWEEN 1 AND 60),
        experience TEXT NOT NULL DEFAULT '',
        overall_progress REAL NOT NULL DEFAULT 0 CHECK (overall_progress BETWEEN 0 AND 100),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS roadmap_modules (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        roadmap_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        week_number INTEGER NOT NULL CHECK (week_number BETWEEN 1 AND 52),
        week_theme TEXT NOT NULL,
        weekly_goal TEXT NOT NULL,
        module_order INTEGER NOT NULL CHECK (module_order > 0),
        estimated_hours REAL NOT NULL CHECK (estimated_hours > 0),
        progress_percent REAL NOT NULL DEFAULT 0
          CHECK (progress_percent BETWEEN 0 AND 100),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, roadmap_id, user_id),
        UNIQUE (roadmap_id, user_id, week_number, module_order),
        FOREIGN KEY (roadmap_id, user_id)
          REFERENCES skill_roadmaps(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS roadmap_topics (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        roadmap_id INTEGER NOT NULL,
        module_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        description TEXT NOT NULL,
        estimated_hours REAL NOT NULL CHECK (estimated_hours > 0),
        status TEXT NOT NULL DEFAULT 'not_started'
          CHECK (status IN ('not_started', 'in_progress', 'completed')),
        topic_order INTEGER NOT NULL CHECK (topic_order > 0),
        resource_url TEXT,
        resource_label TEXT
          CHECK (resource_label IS NULL OR resource_label IN (
            'Official Documentation', 'Interactive Platform', 'Search / Reference Portal'
          )),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (
          (resource_url IS NULL AND resource_label IS NULL)
          OR (resource_url IS NOT NULL AND resource_label IS NOT NULL)
        ),
        UNIQUE (id, user_id),
        UNIQUE (module_id, topic_order),
        FOREIGN KEY (module_id, roadmap_id, user_id)
          REFERENCES roadmap_modules(id, roadmap_id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (roadmap_id, user_id)
          REFERENCES skill_roadmaps(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS generated_quizzes_user_created_idx
        ON generated_quizzes(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS generated_quizzes_source_document_idx
        ON generated_quizzes(source_document_id, user_id);
      CREATE INDEX IF NOT EXISTS generated_quizzes_source_history_idx
        ON generated_quizzes(source_history_id, user_id);
      CREATE INDEX IF NOT EXISTS quiz_attempts_user_created_idx
        ON quiz_attempts(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS quiz_attempts_quiz_user_idx
        ON quiz_attempts(quiz_id, user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS quiz_answers_user_concept_idx
        ON quiz_answers(user_id, quiz_id, attempt_id);
      CREATE INDEX IF NOT EXISTS concept_mastery_user_level_idx
        ON concept_mastery(user_id, mastery_level, updated_at DESC);
      CREATE INDEX IF NOT EXISTS skill_roadmaps_user_created_idx
        ON skill_roadmaps(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS roadmap_modules_roadmap_week_idx
        ON roadmap_modules(roadmap_id, user_id, week_number, module_order);
      CREATE INDEX IF NOT EXISTS roadmap_topics_roadmap_status_idx
        ON roadmap_topics(roadmap_id, user_id, status);
      CREATE INDEX IF NOT EXISTS roadmap_topics_module_order_idx
        ON roadmap_topics(module_id, topic_order);
    `);
  },
};

module.exports = migration;
