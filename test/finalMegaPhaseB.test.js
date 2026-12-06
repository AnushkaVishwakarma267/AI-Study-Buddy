process.env.JWT_SECRET = 'final-mega-phase-b-test-secret';
process.env.GEMINI_API_KEY = '';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const test = require('node:test');
const Database = require('better-sqlite3');
const express = require('express');
const jwt = require('jsonwebtoken');
const { runMigrations } = require('../db/migrate');
const { errorHandler } = require('../middleware/validate');
const authenticate = require('../middleware/authenticate');
const createCareerRouter = require('../routes/careerRoutes');
const createDashboardRouter = require('../routes/dashboardRoutes');
const createRevisionRouter = require('../routes/revisionRoutes');
const createWellnessRouter = require('../routes/wellnessRoutes');
const { createDocumentService } = require('../services/documentService');
const {
  generateAILabResponse,
  validateAILabOutput,
} = require('../services/aiService');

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
  return database;
}

function validCareerOutput() {
  return {
    ats_compatibility_estimate: 72,
    formatting_issues: ['Dates use inconsistent formats.'],
    missing_keywords: ['Accessible design'],
    skill_gaps: ['No evidence of automated testing.'],
    improvement_suggestions: ['Add measurable outcomes only when supported by your experience.'],
    rewritten_bullets: [{
      original_bullet: 'Built safe systems.',
      rewritten_bullet: 'Built reliable systems with attention to safety.',
      source_evidence: 'Built safe systems.',
    }],
    tailored_cover_letter: 'I am interested in applying my experience building safe systems to this role: Built safe systems.',
    cover_letter_evidence: ['Built safe systems.'],
    mock_viva: [{
      question: 'How did you approach reliability?',
      intent: 'Explore the candidate’s problem-solving process.',
      sample_talking_points: ['Built safe systems.'],
    }],
    disclaimer: 'AI Compatibility Estimate only; it does not guarantee an interview or hiring outcome.',
  };
}

function wellnessOutput() {
  return {
    supportive_response: 'Thank you for sharing that. It makes sense to pause and notice how you feel.',
    suggested_next_step: 'If it feels comfortable, take a short screen break or reach out to someone you trust.',
  };
}

function createDocumentFixture(database) {
  database.prepare(`
    INSERT INTO uploaded_documents
      (id, user_id, original_name, stored_path, mime_type, file_size, extracted_text, page_count)
    VALUES (10, 1, 'resume.pdf', 'resume.pdf', 'application/pdf', 100, 'Built safe systems.', 1),
      (20, 2, 'other-resume.pdf', 'other-resume.pdf', 'application/pdf', 100, 'Other resume.', 1)
  `).run();
}

async function createApi(database, {
  generateResponse = async ({ toolType }) => (
    toolType === 'career-analyze' ? validCareerOutput() : wellnessOutput()
  ),
  documentService,
  missingGemini = false,
} = {}) {
  const app = express();
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));
  app.use('/api/wellness', authenticate, createWellnessRouter({
    database,
    ...(missingGemini ? {} : { generateResponse }),
  }));
  app.use('/api/career', authenticate, createCareerRouter({
    database,
    documentService,
    generateResponse,
  }));
  app.use('/api/revision', authenticate, createRevisionRouter({ database }));
  app.use('/api/dashboard', authenticate, createDashboardRouter({ database }));
  app.use(errorHandler);
  const server = app.listen(0);
  await once(server, 'listening');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  return {
    async request(userId, method, route, body, headers = {}) {
      const token = jwt.sign(
        { id: userId, name: `Student ${userId}`, email: `student${userId}@example.test` },
        process.env.JWT_SECRET,
        { expiresIn: '5m' }
      );
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body && !(body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
          ...headers,
        },
        ...(body ? {
          body: body instanceof FormData ? body : JSON.stringify(body),
        } : {}),
      });
      return {
        status: response.status,
        body: response.status === 204 ? null : await response.json(),
      };
    },
    close() {
      return new Promise((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      });
    },
  };
}

test('wellness profile, reminders, weekly mood, companion privacy, and scoped wipe', async () => {
  const database = createTestDatabase();
  createDocumentFixture(database);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-phase-b-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  const companionCalls = [];
  const api = await createApi(database, {
    documentService,
    generateResponse: async (input) => {
      companionCalls.push(input);
      return input.toolType === 'career-analyze' ? validCareerOutput() : wellnessOutput();
    },
  });

  try {
    const invalidMood = await api.request(1, 'POST', '/api/wellness/logs', {
      mood: 'Angry',
      journalText: '',
    });
    assert.equal(invalidMood.status, 400);

    const profile = await api.request(1, 'PUT', '/api/wellness/profile', {
      wellnessGoal: 'Take occasional screen breaks.',
      preferredCategory: 'both',
    });
    assert.equal(profile.status, 200);
    assert.equal(profile.body.profile.wellness_goal, 'Take occasional screen breaks.');

    const reminders = await api.request(1, 'PUT', '/api/wellness/reminders', {
      enabled: true,
      category: 'physical',
      intervalMinutes: 30,
      quietStart: '22:00',
      quietEnd: '08:00',
    });
    assert.equal(reminders.status, 200);
    assert.equal(reminders.body.reminders.interval_minutes, 30);

    const logged = await api.request(1, 'POST', '/api/wellness/logs', {
      mood: 'Relaxed',
      journalText: 'A private note.',
    });
    assert.equal(logged.status, 201);
    assert.equal(logged.body.log.journal_text, 'A private note.');
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM wellness_logs WHERE user_id = 2').get().count, 0);
    await api.request(2, 'POST', '/api/wellness/logs', {
      mood: 'Happy',
      journalText: 'Second user private entry.',
    });

    const weekly = await api.request(1, 'GET', '/api/wellness/weekly-mood');
    assert.equal(weekly.body.days.length, 1);
    assert.equal(weekly.body.days[0].mood, 'Relaxed');

    const companion = await api.request(1, 'POST', '/api/wellness/companion', {
      message: 'I want a small break.',
    });
    assert.equal(companion.status, 200);
    assert.match(companionCalls[0].sourceText, /I want a small break\./);
    assert.doesNotMatch(companionCalls[0].sourceText, /A private note\./);
    assert.deepEqual(Object.keys(companion.body.response).sort(), [
      'suggested_next_step',
      'supportive_response',
    ]);

    const draft = {
      title: 'Private resume',
      fields: {
        fullName: 'First Student',
        email: 'first@example.test',
        phone: '',
        location: '',
        headline: '',
        summary: '',
        experience: [],
        education: [],
        skills: [],
        projects: [],
      },
    };
    const savedDraft = await api.request(1, 'POST', '/api/career/drafts', draft);
    assert.equal(savedDraft.status, 201);

    const wipe = await api.request(1, 'DELETE', '/api/wellness/data');
    assert.equal(wipe.status, 200);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM wellness_profiles WHERE user_id = 1').get().count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM wellness_reminders WHERE user_id = 1').get().count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM wellness_logs WHERE user_id = 1').get().count, 0);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM wellness_logs WHERE user_id = 2').get().count, 1);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM resume_drafts WHERE user_id = 1').get().count, 1);
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('career analysis accepts a fresh PDF, persists analysis, validates evidence, and isolates drafts', async () => {
  const database = createTestDatabase();
  createDocumentFixture(database);
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-career-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
    parsePdf: async () => ({ text: 'Built safe systems.', total: 1 }),
  });
  const api = await createApi(database, { documentService });

  try {
    const invalidEvidence = validCareerOutput();
    invalidEvidence.rewritten_bullets[0].source_evidence = 'Invented experience';
    assert.throws(() => validateAILabOutput('career-analyze', invalidEvidence, {
      resumeText: 'Built safe systems.',
    }));

    const form = new FormData();
    form.append('jobDescription', 'Build reliable software, document results, and apply accessible design and automated testing.');
    form.append('resume', new Blob(['%PDF-1.4\nminimal fixture'], { type: 'application/pdf' }), 'fresh-resume.pdf');
    const fresh = await api.request(1, 'POST', '/api/career/analyze', form);
    assert.equal(fresh.status, 201);
    assert.equal(fresh.body.analysis.output.ats_compatibility_estimate, 72);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM uploaded_documents WHERE user_id = 1').get().count, 2);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM resume_analyses WHERE user_id = 1').get().count, 1);

    const foreign = await api.request(2, 'POST', '/api/career/analyze', {
      documentId: 10,
      jobDescription: 'A role description.',
    });
    assert.equal(foreign.status, 404);

    const draftBody = {
      title: 'My draft',
      fields: {
        fullName: 'First Student',
        email: 'first@example.test',
        phone: '',
        location: '',
        headline: '',
        summary: '',
        experience: [],
        education: [],
        skills: ['JavaScript'],
        projects: [],
      },
    };
    const draft = await api.request(1, 'POST', '/api/career/drafts', draftBody);
    assert.equal(draft.status, 201);
    const loaded = await api.request(1, 'GET', `/api/career/drafts/${draft.body.draft.id}`);
    assert.deepEqual(loaded.body.draft.fields.skills, ['JavaScript']);
    const updated = await api.request(1, 'PUT', `/api/career/drafts/${draft.body.draft.id}`, {
      ...draftBody,
      title: 'Updated draft',
      fields: { ...draftBody.fields, skills: ['JavaScript', 'SQLite'] },
    });
    assert.equal(updated.body.draft.title, 'Updated draft');
    assert.deepEqual(updated.body.draft.fields.skills, ['JavaScript', 'SQLite']);
    const otherOwner = await api.request(2, 'GET', `/api/career/drafts/${draft.body.draft.id}`);
    assert.equal(otherOwner.status, 404);
    const analyses = await api.request(1, 'GET', '/api/career/analyses');
    assert.equal(analyses.body.analyses.length, 1);
    const otherAnalyses = await api.request(2, 'GET', '/api/career/analyses');
    assert.deepEqual(otherAnalyses.body.analyses, []);
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('revision tasks use real owner-scoped sources, advance bounded intervals, and dashboard aggregates saved data', async () => {
  const database = createTestDatabase();
  database.prepare(`
    INSERT INTO generated_quizzes
      (id, user_id, title, topic, source_type, question_count, quiz_json)
    VALUES (30, 1, 'Closures quiz', 'Closures', 'topic', 1, '{}')
  `).run();
  database.prepare(`
    INSERT INTO quiz_attempts
      (id, quiz_id, user_id, score, correct_count, wrong_count, total_questions, duration_seconds)
    VALUES (40, 30, 1, 0, 0, 1, 1, 30)
  `).run();
  database.prepare(`
    INSERT INTO concept_mastery
      (id, user_id, concept_key, concept_tag, topic, wrong_count, mastery_level)
    VALUES (50, 1, 'closures', 'Closures', 'Programming', 2, 'weak')
  `).run();
  database.prepare(`
    INSERT INTO skill_roadmaps
      (id, user_id, title, goal, subject, experience_level, duration_weeks, hours_per_week)
    VALUES (60, 1, 'JS basics', 'Learn JavaScript', 'JavaScript', 'beginner', 2, 4)
  `).run();
  database.prepare(`
    INSERT INTO roadmap_modules
      (id, roadmap_id, user_id, title, description, week_number, week_theme, weekly_goal, module_order, estimated_hours)
    VALUES (70, 60, 1, 'Functions', 'Learn functions', 1, 'Core', 'Write functions', 1, 2)
  `).run();
  database.prepare(`
    INSERT INTO roadmap_topics
      (id, roadmap_id, module_id, user_id, title, description, estimated_hours, topic_order)
    VALUES (80, 60, 70, 1, 'Closures', 'Understand lexical scope', 1, 1)
  `).run();
  database.prepare(`
    INSERT INTO ai_lab_history (id, user_id, tool_type, input_summary, output_json)
    VALUES (90, 1, 'generate-notes', 'Saved note', '{"title":"Closure notes"}')
  `).run();
  const api = await createApi(database, {
    documentService: { createUploadMiddleware: () => (req, res, next) => next() },
  });

  try {
    const empty = await api.request(2, 'GET', '/api/dashboard/summary');
    assert.equal(empty.body.summary.chats, 0);
    assert.equal(empty.body.summary.averageQuizScore, null);
    assert.equal(empty.body.summary.activeRoadmap, null);
    assert.equal(empty.body.summary.latestWellnessCheckIn, null);

    const generated = await api.request(1, 'POST', '/api/revision/generate');
    assert.equal(generated.status, 201);
    assert.equal(generated.body.added, 4);
    assert.equal(generated.body.plan.taskCount, 4);
    const lists = await api.request(1, 'GET', '/api/revision');
    assert.equal(lists.body.upcoming.length, 4);

    const task = lists.body.upcoming.find((entry) => entry.source_type === 'weak_concept');
    const otherOwner = await api.request(2, 'PATCH', `/api/revision/${task.id}`, {
      status: 'completed',
    });
    assert.equal(otherOwner.status, 404);
    database.prepare("UPDATE revision_tasks SET scheduled_date = date('now') WHERE user_id = 1").run();
    const completed = await api.request(1, 'PATCH', `/api/revision/${task.id}`, {
      status: 'completed',
    });
    assert.equal(completed.status, 200);
    assert.equal(completed.body.task.status, 'completed');
    const next = database.prepare(`
      SELECT interval_days FROM revision_tasks
      WHERE user_id = 1 AND source_type = 'weak_concept' AND source_id = 50 AND status = 'pending'
    `).get();
    assert.equal(next.interval_days, 3);
    for (const expected of [7, 14]) {
      const current = database.prepare(`
        SELECT id FROM revision_tasks
        WHERE user_id = 1 AND source_type = 'weak_concept' AND source_id = 50 AND status = 'pending'
      `).get();
      database.prepare("UPDATE revision_tasks SET scheduled_date = date('now') WHERE id = ?").run(current.id);
      const advanced = await api.request(1, 'PATCH', `/api/revision/${current.id}`, {
        status: 'completed',
      });
      assert.equal(advanced.status, 200);
      const pending = database.prepare(`
        SELECT interval_days FROM revision_tasks
        WHERE user_id = 1 AND source_type = 'weak_concept' AND source_id = 50 AND status = 'pending'
      `).get();
      assert.equal(pending.interval_days, expected);
    }

    const finalReview = database.prepare(`
      SELECT id FROM revision_tasks
      WHERE user_id = 1 AND source_type = 'weak_concept' AND source_id = 50 AND status = 'pending'
    `).get();
    database.prepare("UPDATE revision_tasks SET scheduled_date = date('now') WHERE id = ?").run(finalReview.id);
    await api.request(1, 'PATCH', `/api/revision/${finalReview.id}`, { status: 'completed' });
    assert.equal(database.prepare(`
      SELECT COUNT(*) AS count FROM revision_tasks
      WHERE user_id = 1 AND source_type = 'weak_concept' AND source_id = 50 AND status = 'pending'
    `).get().count, 0);

    const invalidDate = await api.request(1, 'PATCH', `/api/revision/${task.id}`, {
      scheduledDate: '2025-02-31',
    });
    assert.equal(invalidDate.status, 400);

    database.prepare(`
      INSERT INTO wellness_logs (user_id, mood) VALUES (1, 'Motivated')
    `).run();
    const summary = await api.request(1, 'GET', '/api/dashboard/summary');
    assert.equal(summary.body.summary.weakConcepts, 1);
    assert.equal(summary.body.summary.dueRevisions, 3);
    assert.equal(summary.body.summary.latestWellnessCheckIn.mood, 'Motivated');
  } finally {
    await api.close();
    database.close();
  }
});

test('wellness companion safely validates output, bounds retries, and returns 503 without Gemini credentials', async () => {
  const unsafe = wellnessOutput();
  unsafe.suggested_next_step = 'You should take medication for this condition.';
  assert.throws(() => validateAILabOutput('wellness-companion', unsafe));

  const validRaw = JSON.stringify(validCareerOutput());
  let attempts = 0;
  const retried = await generateAILabResponse({
    toolType: 'career-analyze',
    sourceText: 'Built safe systems.',
    validationOptions: { resumeText: 'Built safe systems.' },
  }, async () => {
    attempts++;
    return attempts === 1 ? 'not-json' : validRaw;
  });
  assert.equal(attempts, 2);
  assert.equal(retried.ats_compatibility_estimate, 72);

  const database = createTestDatabase();
  const api = await createApi(database, {
    documentService: { createUploadMiddleware: () => (req, res, next) => next() },
    missingGemini: true,
  });
  try {
    const response = await api.request(1, 'POST', '/api/wellness/companion', {
      message: 'Can you help me plan a study break?',
    });
    assert.equal(response.status, 503);
    assert.match(response.body.error, /GEMINI_API_KEY/);
    assert.equal(database.prepare('SELECT COUNT(*) AS count FROM wellness_logs').get().count, 0);
  } finally {
    await api.close();
    database.close();
  }
});
