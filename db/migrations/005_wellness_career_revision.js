const migration = {
  id: '005_wellness_career_revision',

  up(db) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS wellness_profiles (
        user_id INTEGER PRIMARY KEY,
        wellness_goal TEXT NOT NULL DEFAULT '',
        preferred_category TEXT NOT NULL DEFAULT 'both'
          CHECK (preferred_category IN ('physical', 'mental', 'both')),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS wellness_reminders (
        user_id INTEGER PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
        category TEXT NOT NULL DEFAULT 'physical'
          CHECK (category IN ('physical', 'mental', 'both')),
        interval_minutes INTEGER NOT NULL DEFAULT 60
          CHECK (interval_minutes IN (15, 30, 60, 90, 120)),
        quiet_start TEXT NOT NULL DEFAULT '22:00'
          CHECK (
            length(quiet_start) = 5 AND quiet_start GLOB '[0-2][0-9]:[0-5][0-9]'
            AND substr(quiet_start, 1, 2) BETWEEN '00' AND '23'
          ),
        quiet_end TEXT NOT NULL DEFAULT '08:00'
          CHECK (
            length(quiet_end) = 5 AND quiet_end GLOB '[0-2][0-9]:[0-5][0-9]'
            AND substr(quiet_end, 1, 2) BETWEEN '00' AND '23'
          ),
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS wellness_logs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        mood TEXT NOT NULL
          CHECK (mood IN ('Happy', 'Motivated', 'Relaxed', 'Tired', 'Stressed', 'Overwhelmed')),
        journal_text TEXT NOT NULL DEFAULT '',
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS resume_analyses (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        document_id INTEGER NOT NULL,
        job_description TEXT NOT NULL,
        analysis_json TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (document_id, user_id)
          REFERENCES uploaded_documents(id, user_id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS resume_drafts (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        draft_json TEXT NOT NULL,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS revision_plans (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        status TEXT NOT NULL DEFAULT 'active'
          CHECK (status IN ('active', 'completed')),
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        UNIQUE (id, user_id),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE TABLE IF NOT EXISTS revision_tasks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        plan_id INTEGER NOT NULL,
        user_id INTEGER NOT NULL,
        source_type TEXT NOT NULL
          CHECK (source_type IN ('weak_concept', 'quiz_attempt', 'roadmap_topic', 'ai_lab_notes')),
        source_id INTEGER NOT NULL,
        concept_mastery_id INTEGER,
        quiz_id INTEGER,
        quiz_attempt_id INTEGER,
        roadmap_topic_id INTEGER,
        history_id INTEGER,
        title TEXT NOT NULL,
        detail TEXT NOT NULL DEFAULT '',
        scheduled_date TEXT NOT NULL
          CHECK (date(scheduled_date) IS NOT NULL),
        interval_days INTEGER NOT NULL CHECK (interval_days IN (1, 3, 7, 14)),
        status TEXT NOT NULL DEFAULT 'pending'
          CHECK (status IN ('pending', 'completed')),
        completed_at DATETIME,
        created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
        CHECK (
          (source_type = 'weak_concept' AND concept_mastery_id = source_id
            AND quiz_id IS NULL AND quiz_attempt_id IS NULL
            AND roadmap_topic_id IS NULL AND history_id IS NULL)
          OR (source_type = 'quiz_attempt' AND quiz_attempt_id = source_id
            AND quiz_id IS NOT NULL AND concept_mastery_id IS NULL
            AND roadmap_topic_id IS NULL AND history_id IS NULL)
          OR (source_type = 'roadmap_topic' AND roadmap_topic_id = source_id
            AND concept_mastery_id IS NULL AND quiz_id IS NULL
            AND quiz_attempt_id IS NULL AND history_id IS NULL)
          OR (source_type = 'ai_lab_notes' AND history_id = source_id
            AND concept_mastery_id IS NULL AND quiz_id IS NULL
            AND quiz_attempt_id IS NULL AND roadmap_topic_id IS NULL)
        ),
        CHECK (
          (status = 'pending' AND completed_at IS NULL)
          OR (status = 'completed' AND completed_at IS NOT NULL)
        ),
        UNIQUE (id, user_id),
        FOREIGN KEY (plan_id, user_id)
          REFERENCES revision_plans(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (concept_mastery_id, user_id)
          REFERENCES concept_mastery(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (quiz_attempt_id, quiz_id, user_id)
          REFERENCES quiz_attempts(id, quiz_id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (roadmap_topic_id, user_id)
          REFERENCES roadmap_topics(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (history_id, user_id)
          REFERENCES ai_lab_history(id, user_id) ON DELETE CASCADE,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE UNIQUE INDEX IF NOT EXISTS revision_plans_one_active_per_user
        ON revision_plans(user_id) WHERE status = 'active';
      CREATE UNIQUE INDEX IF NOT EXISTS revision_tasks_one_pending_per_source
        ON revision_tasks(user_id, source_type, source_id) WHERE status = 'pending';
      CREATE INDEX IF NOT EXISTS wellness_logs_user_created_idx
        ON wellness_logs(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS resume_analyses_user_created_idx
        ON resume_analyses(user_id, created_at DESC);
      CREATE INDEX IF NOT EXISTS resume_analyses_document_user_idx
        ON resume_analyses(document_id, user_id);
      CREATE INDEX IF NOT EXISTS resume_drafts_user_updated_idx
        ON resume_drafts(user_id, updated_at DESC);
      CREATE INDEX IF NOT EXISTS revision_tasks_user_schedule_idx
        ON revision_tasks(user_id, status, scheduled_date);
      CREATE INDEX IF NOT EXISTS revision_tasks_plan_user_idx
        ON revision_tasks(plan_id, user_id, scheduled_date);
    `);
  },
};

module.exports = migration;
