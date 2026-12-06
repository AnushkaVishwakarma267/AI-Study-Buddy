const Database = require('better-sqlite3');
const path = require('path');

const databasePath = process.env.DATABASE_PATH?.trim()
  ? path.resolve(process.env.DATABASE_PATH)
  : path.join(__dirname, '..', 'studybuddy.db');
const db = new Database(databasePath);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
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

  CREATE TABLE IF NOT EXISTS chats (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    messages_json TEXT NOT NULL,
    updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS ai_lab_history (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    tool_id TEXT NOT NULL CHECK (tool_id IN (
      'text-summarizer',
      'pdf-understanding',
      'ai-notes',
      'question-answering',
      'text-explainer',
      'important-points'
    )),
    title TEXT NOT NULL,
    input_text TEXT NOT NULL DEFAULT '',
    output_text TEXT NOT NULL,
    document_name TEXT,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_ai_lab_history_user_created
    ON ai_lab_history(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS generated_quizzes (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    topic TEXT NOT NULL,
    source_type TEXT NOT NULL CHECK (source_type IN ('topic', 'document', 'notes', 'weak-concepts')),
    source_ref TEXT,
    duration_minutes INTEGER NOT NULL DEFAULT 0 CHECK (duration_minutes >= 0),
    questions_json TEXT NOT NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, user_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_generated_quizzes_user_created
    ON generated_quizzes(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS quiz_attempts (
    id TEXT PRIMARY KEY,
    quiz_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    score INTEGER NOT NULL CHECK (score >= 0),
    total INTEGER NOT NULL CHECK (total > 0),
    percentage REAL NOT NULL CHECK (percentage >= 0 AND percentage <= 100),
    submitted_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, user_id),
    FOREIGN KEY (quiz_id, user_id) REFERENCES generated_quizzes(id, user_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_quiz_attempts_user_submitted
    ON quiz_attempts(user_id, submitted_at DESC);
  CREATE INDEX IF NOT EXISTS idx_quiz_attempts_quiz_submitted
    ON quiz_attempts(quiz_id, submitted_at DESC);

  CREATE TABLE IF NOT EXISTS quiz_answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    attempt_id TEXT NOT NULL,
    question_id TEXT NOT NULL,
    question_order INTEGER NOT NULL CHECK (question_order >= 0),
    selected_index INTEGER CHECK (selected_index BETWEEN 0 AND 3),
    is_correct INTEGER NOT NULL CHECK (is_correct IN (0, 1)),
    explanation TEXT NOT NULL,
    concept_tag TEXT NOT NULL,
    UNIQUE (attempt_id, question_id),
    FOREIGN KEY (attempt_id) REFERENCES quiz_attempts(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS concept_mastery (
    user_id INTEGER NOT NULL,
    concept_key TEXT NOT NULL,
    concept_tag TEXT NOT NULL,
    topic TEXT NOT NULL,
    correct_count INTEGER NOT NULL DEFAULT 0 CHECK (correct_count >= 0),
    wrong_count INTEGER NOT NULL DEFAULT 0 CHECK (wrong_count >= 0),
    consecutive_correct INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_correct >= 0),
    status TEXT NOT NULL DEFAULT 'weak' CHECK (status IN ('weak', 'improving', 'mastered')),
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (user_id, concept_key),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_concept_mastery_user_status
    ON concept_mastery(user_id, status, updated_at DESC);

  CREATE TABLE IF NOT EXISTS skill_roadmaps (
    id TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    skill TEXT NOT NULL,
    title TEXT NOT NULL,
    current_level TEXT NOT NULL,
    goal TEXT NOT NULL,
    daily_time TEXT NOT NULL,
    duration TEXT NOT NULL,
    duration_weeks INTEGER NOT NULL CHECK (duration_weeks BETWEEN 1 AND 52),
    preferred_resources TEXT NOT NULL,
    progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (id, user_id),
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_skill_roadmaps_user_updated
    ON skill_roadmaps(user_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS roadmap_modules (
    id TEXT PRIMARY KEY,
    roadmap_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    module_order INTEGER NOT NULL CHECK (module_order >= 1),
    week_number INTEGER NOT NULL CHECK (week_number >= 1),
    title TEXT NOT NULL,
    objective TEXT NOT NULL,
    progress_percent INTEGER NOT NULL DEFAULT 0 CHECK (progress_percent BETWEEN 0 AND 100),
    UNIQUE (id, roadmap_id, user_id),
    UNIQUE (roadmap_id, module_order),
    FOREIGN KEY (roadmap_id, user_id) REFERENCES skill_roadmaps(id, user_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_roadmap_modules_owner_order
    ON roadmap_modules(roadmap_id, user_id, module_order);

  CREATE TABLE IF NOT EXISTS roadmap_topics (
    id TEXT PRIMARY KEY,
    roadmap_id TEXT NOT NULL,
    module_id TEXT NOT NULL,
    user_id INTEGER NOT NULL,
    topic_order INTEGER NOT NULL CHECK (topic_order >= 1),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    estimated_minutes INTEGER NOT NULL CHECK (estimated_minutes > 0),
    resource_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'not_started' CHECK (status IN ('not_started', 'in_progress', 'completed')),
    UNIQUE (id, roadmap_id, user_id),
    UNIQUE (module_id, topic_order),
    FOREIGN KEY (roadmap_id, user_id) REFERENCES skill_roadmaps(id, user_id) ON DELETE CASCADE,
    FOREIGN KEY (module_id, roadmap_id, user_id)
      REFERENCES roadmap_modules(id, roadmap_id, user_id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_roadmap_topics_owner_module
    ON roadmap_topics(roadmap_id, user_id, module_id, topic_order);
`);

module.exports = db;