process.env.JWT_SECRET = 'phase-a-learning-test-secret';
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
const createAcademicRouter = require('../routes/academicRoutes');
const createQuizRouter = require('../routes/quizRoutes');
const createRoadmapRouter = require('../routes/roadmapRoutes');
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

function quizOutput() {
  return {
    title: 'Closures practice',
    topic: 'Closures',
    questions: [{
      id: 'q1',
      question: 'What does a closure retain?',
      options: [
        'Its lexical environment',
        'Only its return value',
        'The entire runtime',
        'No surrounding state',
      ],
      correct_index: 0,
      explanation: 'A closure retains access to its lexical environment.',
      concept_tag: 'Closures',
    }],
  };
}

function roadmapOutput() {
  return {
    title: 'Closures learning plan',
    goal: 'Understand closures',
    weeks: [{
      week_number: 1,
      theme: 'Core understanding',
      weekly_goal: 'Explain lexical scope and closures.',
      modules: [{
        title: 'Closures',
        description: 'Study how closures retain lexical state.',
        estimated_hours: 2,
        topics: [{
          title: 'Closures',
          description: 'Understand lexical environments and closure behavior.',
          estimated_hours: 2,
          resource_url: 'https://developer.mozilla.org/',
          resource_label: 'Official Documentation',
        }],
      }],
    }],
  };
}

async function createApi(database, {
  generateResponse = async ({ toolType }) => (
    toolType === 'generate-quiz' ? quizOutput() : roadmapOutput()
  ),
  documentService = { getOwnedDocument: () => null },
  realQuizProvider = false,
} = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api/quizzes', authenticate, createQuizRouter({
    database,
    documentService,
    ...(realQuizProvider ? {} : { generateResponse }),
  }));
  app.use('/api/academic', authenticate, createAcademicRouter({ database }));
  app.use('/api/roadmaps', authenticate, createRoadmapRouter({
    database,
    generateResponse,
  }));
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
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: JSON.stringify(body) } : {}),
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

function quizRequest() {
  return {
    sourceType: 'topic',
    topic: 'Closures',
    questionCount: 1,
    mode: 'practice',
  };
}

function quizSubmission(selectedIndex) {
  return { answers: [{ question_id: 'q1', selected_index: selectedIndex }], durationSeconds: 30 };
}

test('quiz generation validates AI output, hides exam answers, grades attempts, and requires cumulative mastery', async () => {
  const database = createTestDatabase();
  const api = await createApi(database);

  try {
    const invalid = await api.request(1, 'POST', '/api/quizzes/generate', {
      ...quizRequest(),
      questionCount: 31,
    });
    assert.equal(invalid.status, 400);

    const created = await api.request(1, 'POST', '/api/quizzes/generate', {
      ...quizRequest(),
      mode: 'exam',
      durationMinutes: 10,
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.quiz.questions[0].correct_index, undefined);
    assert.equal(created.body.quiz.questions[0].explanation, undefined);

    const overTime = await api.request(
      1,
      'POST',
      `/api/quizzes/${created.body.quiz.id}/submit`,
      { ...quizSubmission(0), durationSeconds: 601 }
    );
    assert.equal(overTime.status, 400);

    const first = await api.request(
      1,
      'POST',
      `/api/quizzes/${created.body.quiz.id}/submit`,
      quizSubmission(0)
    );
    assert.equal(first.status, 201);
    assert.equal(first.body.attempt.score, 100);
    assert.equal(first.body.attempt.mastery[0].masteryLevel, 'improving');

    for (let attempt = 0; attempt < 2; attempt++) {
      const next = await api.request(
        1,
        'POST',
        `/api/quizzes/${created.body.quiz.id}/submit`,
        quizSubmission(0)
      );
      assert.equal(next.body.attempt.mastery[0].masteryLevel, attempt === 0 ? 'improving' : 'mastered');
    }

    const attempts = await api.request(
      1,
      'GET',
      `/api/quizzes/${created.body.quiz.id}/attempts`
    );
    assert.equal(attempts.status, 200);
    assert.equal(attempts.body.attempts.length, 3);
    assert.equal(attempts.body.attempts[0].answers[0].explanation, quizOutput().questions[0].explanation);

    const overview = await api.request(1, 'GET', '/api/academic/overview');
    assert.equal(overview.status, 200);
    assert.equal(overview.body.overview.summary.attemptCount, 3);
    assert.equal(overview.body.overview.summary.averageScore, 100);
    assert.equal(overview.body.overview.concepts.mastered.length, 1);
    assert.equal(overview.body.overview.scoreTrend.length, 3);
    assert.equal(overview.body.overview.topicPerformance[0].accuracy, 100);
  } finally {
    await api.close();
    database.close();
  }
});

test('quiz and academic APIs isolate another student’s data and persist weak concepts', async () => {
  const database = createTestDatabase();
  const api = await createApi(database);

  try {
    const created = await api.request(1, 'POST', '/api/quizzes/generate', quizRequest());
    const quizId = created.body.quiz.id;
    assert.equal((await api.request(2, 'GET', `/api/quizzes/${quizId}`)).status, 404);
    assert.equal((await api.request(2, 'POST', `/api/quizzes/${quizId}/submit`, quizSubmission(0))).status, 404);
    assert.deepEqual((await api.request(2, 'GET', '/api/quizzes/')).body.quizzes, []);
    assert.equal((await api.request(2, 'GET', '/api/academic/overview'))
      .body.overview.summary.attemptCount, 0);

    const initiallyCorrect = await api.request(
      1,
      'POST',
      `/api/quizzes/${quizId}/submit`,
      quizSubmission(0)
    );
    assert.equal(initiallyCorrect.body.attempt.mastery[0].masteryLevel, 'improving');
    const wrong = await api.request(1, 'POST', `/api/quizzes/${quizId}/submit`, quizSubmission(1));
    assert.equal(wrong.body.attempt.mastery[0].masteryLevel, 'weak');
    assert.equal(wrong.body.attempt.mastery[0].correctCount, 1);
    assert.equal(wrong.body.attempt.mastery[0].wrongCount, 1);
    assert.equal(wrong.body.attempt.mastery[0].consecutiveCorrect, 0);
    assert.equal(wrong.body.attempt.mastery[0].masteryScore, 45);
    assert.equal(database.prepare('SELECT count(*) AS count FROM quiz_answers WHERE user_id = 1').get().count, 2);
    assert.equal(database.prepare('SELECT count(*) AS count FROM quiz_answers WHERE user_id = 2').get().count, 0);
  } finally {
    await api.close();
    database.close();
  }
});

test('quiz sources accept only owned documents and saved notes', async () => {
  const database = createTestDatabase();
  database.prepare(`
    INSERT INTO uploaded_documents
      (id, user_id, original_name, stored_path, mime_type, file_size, extracted_text)
    VALUES
      (1, 1, 'closures.txt', 'closures.txt', 'text/plain', 10, 'A closure retains lexical state.'),
      (2, 2, 'private.txt', 'private.txt', 'text/plain', 10, 'Another student document.')
  `).run();
  const notes = {
    title: 'Closure notes',
    sections: [{
      heading: 'Lexical scope',
      subheadings: ['Closures'],
      definitions: [{ term: 'Closure', definition: 'A function with lexical state.' }],
      explanation: 'A closure accesses variables from its surrounding scope.',
      examples: ['A function factory.'],
    }],
    important_points: ['Lexical state remains available.'],
    exam_oriented_notes: ['Explain the retained environment.'],
  };
  database.prepare(`
    INSERT INTO ai_lab_history (id, user_id, tool_type, input_summary, output_json)
    VALUES (1, 1, 'generate-notes', 'Closure notes', ?)
  `).run(JSON.stringify(notes));
  const sources = new Map([
    [1, { id: 1, user_id: 1, original_name: 'closures.txt', extracted_text: 'A closure retains lexical state.' }],
    [2, { id: 2, user_id: 2, original_name: 'private.txt', extracted_text: 'Another student document.' }],
  ]);
  const sourceTexts = [];
  const api = await createApi(database, {
    documentService: {
      getOwnedDocument: (documentId, userId) => {
        const documentItem = sources.get(documentId);
        return documentItem?.user_id === userId ? documentItem : null;
      },
    },
    generateResponse: async ({ sourceText }) => {
      sourceTexts.push(sourceText);
      return quizOutput();
    },
  });

  try {
    const documentQuiz = await api.request(1, 'POST', '/api/quizzes/generate', {
      sourceType: 'document',
      documentId: 1,
      questionCount: 1,
      mode: 'practice',
    });
    assert.equal(documentQuiz.status, 201);
    assert.match(sourceTexts[0], /closure retains lexical state/i);
    assert.equal(database.prepare('SELECT source_document_id FROM generated_quizzes WHERE id = ?')
      .get(documentQuiz.body.quiz.id).source_document_id, 1);

    const foreignDocument = await api.request(1, 'POST', '/api/quizzes/generate', {
      sourceType: 'document',
      documentId: 2,
      questionCount: 1,
      mode: 'practice',
    });
    assert.equal(foreignDocument.status, 404);

    const foreignNotes = await api.request(2, 'POST', '/api/quizzes/generate', {
      sourceType: 'notes',
      historyId: 1,
      questionCount: 1,
      mode: 'practice',
    });
    assert.equal(foreignNotes.status, 404);

    const notesQuiz = await api.request(1, 'POST', '/api/quizzes/generate', {
      sourceType: 'notes',
      historyId: 1,
      questionCount: 1,
      mode: 'practice',
    });
    assert.equal(notesQuiz.status, 201);
    assert.match(sourceTexts[1], /lexical state remains available/i);
    assert.equal(database.prepare('SELECT source_history_id FROM generated_quizzes WHERE id = ?')
      .get(notesQuiz.body.quiz.id).source_history_id, 1);
    assert.equal(database.prepare('SELECT count(*) AS count FROM generated_quizzes').get().count, 2);
  } finally {
    await api.close();
    database.close();
  }
});

test('roadmap creation, owner isolation, topic progress, and weak-concept suggestions use persisted data', async () => {
  const database = createTestDatabase();
  const api = await createApi(database);

  try {
    const quiz = await api.request(1, 'POST', '/api/quizzes/generate', quizRequest());
    await api.request(1, 'POST', `/api/quizzes/${quiz.body.quiz.id}/submit`, quizSubmission(1));

    const invalid = await api.request(1, 'POST', '/api/roadmaps/generate', {
      goal: 'Learn closures',
      subject: 'JavaScript',
      experienceLevel: 'beginner',
      durationWeeks: 1,
      hoursPerWeek: 2,
      unrecognized: true,
    });
    assert.equal(invalid.status, 400);

    const generated = await api.request(1, 'POST', '/api/roadmaps/generate', {
      goal: 'Learn closures',
      subject: 'JavaScript',
      experienceLevel: 'beginner',
      durationWeeks: 1,
      hoursPerWeek: 2,
    });
    assert.equal(generated.status, 201);
    const roadmapId = generated.body.roadmap.id;
    const topicId = generated.body.roadmap.weeks[0].modules[0].topics[0].id;

    const suggestions = await api.request(
      1,
      'GET',
      `/api/roadmaps/${roadmapId}/adaptive-suggestions`
    );
    assert.equal(suggestions.status, 200);
    assert.equal(suggestions.body.suggestions.length, 1);
    assert.equal(suggestions.body.suggestions[0].action.sourceType, 'weak_concepts');

    const updated = await api.request(1, 'PATCH', `/api/roadmaps/topics/${topicId}`, {
      status: 'completed',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.roadmap.overall_progress, 100);
    assert.equal(updated.body.roadmap.weeks[0].modules[0].progress_percent, 100);

    assert.equal((await api.request(2, 'GET', `/api/roadmaps/${roadmapId}`)).status, 404);
    assert.equal((await api.request(2, 'DELETE', `/api/roadmaps/${roadmapId}`)).status, 404);
    assert.equal((await api.request(2, 'PATCH', `/api/roadmaps/topics/${topicId}`, {
      status: 'completed',
    })).status, 404);
    assert.equal((await api.request(1, 'DELETE', `/api/roadmaps/${roadmapId}`)).status, 204);
    assert.equal((await api.request(1, 'GET', `/api/roadmaps/${roadmapId}`)).status, 404);
  } finally {
    await api.close();
    database.close();
  }
});

test('quiz AI schema rejects invalid choices and retries malformed JSON before returning valid data', async () => {
  const invalidOutput = quizOutput();
  invalidOutput.questions[0].options.pop();
  assert.throws(() => validateAILabOutput('generate-quiz', invalidOutput), /four options/);

  const validOutput = quizOutput();
  let calls = 0;
  const result = await generateAILabResponse(
    {
      toolType: 'generate-quiz',
      sourceText: 'Study topic: closures',
      validationOptions: { expectedQuestionCount: 1 },
    },
    async () => {
      calls++;
      return calls === 1 ? '{malformed' : JSON.stringify(validOutput);
    }
  );
  assert.equal(calls, 2);
  assert.deepEqual(result, validOutput);
});

test('invalid quiz and unapproved roadmap model output is rejected before persistence', async () => {
  const database = createTestDatabase();
  const invalidQuiz = quizOutput();
  invalidQuiz.questions[0].correct_index = 4;
  const invalidRoadmap = roadmapOutput();
  invalidRoadmap.weeks[0].modules[0].topics[0].resource_url = 'https://example.com/learn';
  const api = await createApi(database, {
    generateResponse: async ({ toolType }) => (
      toolType === 'generate-quiz' ? invalidQuiz : invalidRoadmap
    ),
  });

  try {
    const quiz = await api.request(1, 'POST', '/api/quizzes/generate', quizRequest());
    const roadmap = await api.request(1, 'POST', '/api/roadmaps/generate', {
      goal: 'Learn closures',
      subject: 'JavaScript',
      experienceLevel: 'beginner',
      durationWeeks: 1,
      hoursPerWeek: 2,
    });
    assert.equal(quiz.status, 502);
    assert.equal(roadmap.status, 502);
    assert.equal(database.prepare('SELECT count(*) AS count FROM generated_quizzes').get().count, 0);
    assert.equal(database.prepare('SELECT count(*) AS count FROM skill_roadmaps').get().count, 0);
  } finally {
    await api.close();
    database.close();
  }
});

test('missing Gemini credentials produce a controlled quiz API 503', async () => {
  const previousKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = '';
  const database = createTestDatabase();
  const api = await createApi(database, { realQuizProvider: true });

  try {
    const response = await api.request(1, 'POST', '/api/quizzes/generate', quizRequest());
    assert.equal(response.status, 503);
    assert.match(response.body.error, /GEMINI_API_KEY/);
    assert.equal(database.prepare('SELECT count(*) AS count FROM generated_quizzes').get().count, 0);
  } finally {
    process.env.GEMINI_API_KEY = previousKey;
    await api.close();
    database.close();
  }
});
