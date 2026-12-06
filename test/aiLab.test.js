process.env.JWT_SECRET = 'phase-three-ai-lab-test-secret';
process.env.GEMINI_API_KEY = '';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const test = require('node:test');
const express = require('express');
const Database = require('better-sqlite3');
const jwt = require('jsonwebtoken');
const { runMigrations } = require('../db/migrate');
const authenticate = require('../middleware/authenticate');
const { errorHandler } = require('../middleware/validate');
const createAiLabRouter = require('../routes/aiLabRoutes');
const createDocumentRouter = require('../routes/documentRoutes');
const createAiRouter = require('../routes/aiRoutes');
const {
  createDocumentService,
} = require('../services/documentService');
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

async function createApi({ database, documentService, generateResponse } = {}) {
  const app = express();
  app.use(express.json());
  app.use('/api', authenticate);
  app.use('/api/documents', createDocumentRouter({ documentService }));
  app.use(
    '/api/ai-lab',
    createAiLabRouter({ database, documentService, generateResponse })
  );
  app.use('/api/study', createAiRouter({
    database,
    documentService,
    generateResponse: async () => ({ reply: 'Saved chat response.' }),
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
      const isFormData = body instanceof FormData;
      const response = await fetch(`${baseUrl}${route}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(!isFormData && body ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body ? { body: isFormData ? body : JSON.stringify(body) } : {}),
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

function textSummary(overrides = {}) {
  return {
    short_summary: 'A short overview.',
    detailed_summary: 'A detailed overview of the supplied text.',
    key_points: ['First key point'],
    important_definitions: [{ term: 'Study', definition: 'The process of learning.' }],
    main_conclusions: ['Review the key concepts.'],
    ...overrides,
  };
}

function createUpload(name, content, mimeType) {
  const formData = new FormData();
  formData.append('file', new Blob([content], { type: mimeType }), name);
  return formData;
}

test('document library persists uploads, isolates owners, safely deletes files, and preserves chat uploads', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-documents-'));
  const uploadDirectory = path.join(directory, 'uploads');
  const documentService = createDocumentService({ database, uploadDirectory });
  const api = await createApi({ database, documentService });

  try {
    const upload = await api.request(
      1,
      'POST',
      '/api/documents/upload',
      createUpload('lecture-notes.txt', 'Photosynthesis converts light into chemical energy.', 'text/plain')
    );
    assert.equal(upload.status, 201);
    assert.equal(upload.body.document.original_name, 'lecture-notes.txt');
    const stored = database.prepare(
      'SELECT * FROM uploaded_documents WHERE id = ?'
    ).get(upload.body.document.id);
    assert.equal(stored.user_id, 1);
    assert.equal(stored.extracted_text, 'Photosynthesis converts light into chemical energy.');
    assert.equal(path.basename(stored.stored_path), stored.stored_path);
    assert.throws(() => documentService.resolveStoredPath('../outside.txt'));
    const storedFilePath = path.join(uploadDirectory, stored.stored_path);
    assert.equal(fs.existsSync(storedFilePath), true);

    assert.equal((await api.request(1, 'GET', '/api/documents')).body.documents.length, 1);
    assert.equal((await api.request(2, 'GET', '/api/documents')).body.documents.length, 0);
    assert.equal((await api.request(2, 'DELETE', `/api/documents/${stored.id}`)).status, 404);
    assert.equal(fs.existsSync(storedFilePath), true);
    assert.equal((await api.request(1, 'DELETE', `/api/documents/${stored.id}`)).status, 204);
    assert.equal(fs.existsSync(storedFilePath), false);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM uploaded_documents').get().count,
      0
    );

    const chatId = 'legacy-chat-session';
    database.prepare(`
      INSERT INTO chats (id, user_id, title, messages_json)
      VALUES (?, 1, 'Legacy upload chat', '[]')
    `).run(chatId);
    const chatUpload = new FormData();
    chatUpload.append('sessionId', chatId);
    chatUpload.append(
      'notesFile',
      new Blob(['Existing chat upload remains available.'], { type: 'text/plain' }),
      'chat-notes.txt'
    );
    const compatible = await api.request(1, 'POST', '/api/study/upload', chatUpload);
    assert.equal(compatible.status, 200);
    assert.equal(compatible.body.fileName, 'chat-notes.txt');
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM uploaded_documents').get().count,
      1
    );
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('document uploads validate file type and preserve PDF page markers when available', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-pdf-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
    parsePdf: async () => ({
      text: 'Page one. Page two.',
      pageCount: 2,
      pages: [
        { number: 1, text: 'Page one.' },
        { number: 2, text: 'Page two.' },
      ],
    }),
  });
  const api = await createApi({ database, documentService });

  try {
    const invalid = await api.request(
      1,
      'POST',
      '/api/documents/upload',
      createUpload('notes.exe', 'not allowed', 'application/octet-stream')
    );
    assert.equal(invalid.status, 400);

    const pdf = await api.request(
      1,
      'POST',
      '/api/documents/upload',
      createUpload('chapters.pdf', '%PDF-1.4 sample bytes', 'application/pdf')
    );
    assert.equal(pdf.status, 201);
    const stored = database.prepare(
      'SELECT extracted_text, page_count FROM uploaded_documents WHERE id = ?'
    ).get(pdf.body.document.id);
    assert.equal(stored.page_count, 2);
    assert.match(stored.extracted_text, /\[Page 1\]\nPage one\./);
    assert.match(stored.extracted_text, /\[Page 2\]\nPage two\./);
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('AI Lab validates requests and output, retries malformed model JSON, and persists scoped history', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-ai-lab-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  const calls = [];
  const api = await createApi({
    database,
    documentService,
    generateResponse: async (input) => {
      calls.push(input);
      if (input.sourceText === 'Return invalid output.') {
        return { ...textSummary(), extra_field: 'must not be persisted' };
      }
      return textSummary();
    },
  });

  try {
    const invalidRequest = await api.request(1, 'POST', '/api/ai-lab/summarize-text', {
      text: ' ',
    });
    assert.equal(invalidRequest.status, 400);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      0
    );

    const summary = await api.request(1, 'POST', '/api/ai-lab/summarize-text', {
      text: 'Photosynthesis uses light to make chemical energy.',
    });
    assert.equal(summary.status, 201);
    assert.deepEqual(Object.keys(summary.body.output).sort(), [
      'detailed_summary',
      'important_definitions',
      'key_points',
      'main_conclusions',
      'short_summary',
    ]);
    assert.equal(calls[0].toolType, 'summarize-text');
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history WHERE user_id = 1').get().count,
      1
    );
    const list = await api.request(1, 'GET', '/api/ai-lab/history');
    assert.equal(list.status, 200);
    assert.equal(list.body.history[0].id, summary.body.historyId);
    assert.equal((await api.request(2, 'GET', '/api/ai-lab/history')).body.history.length, 0);
    assert.equal(
      (await api.request(2, 'GET', `/api/ai-lab/history/${summary.body.historyId}`)).status,
      404
    );
    const detail = await api.request(1, 'GET', `/api/ai-lab/history/${summary.body.historyId}`);
    assert.deepEqual(detail.body.history.output, summary.body.output);

    database.prepare(`
      INSERT INTO uploaded_documents
        (id, user_id, original_name, stored_path, mime_type, file_size, extracted_text)
      VALUES (1, 2, 'private.pdf', 'private.pdf', 'application/pdf', 12, '[Page 1]\\nPrivate')
    `).run();
    const foreignDocument = await api.request(1, 'POST', '/api/ai-lab/summarize-pdf', {
      documentId: 1,
    });
    assert.equal(foreignDocument.status, 404);
    assert.equal(calls.length, 1);

    const invalidOutput = await api.request(1, 'POST', '/api/ai-lab/summarize-text', {
      text: 'Return invalid output.',
    });
    assert.equal(invalidOutput.status, 502);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      1
    );
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('AI Lab retries malformed structured output, enforces page citations, and rejects invalid schemas', async () => {
  let attempts = 0;
  const valid = textSummary();
  const result = await generateAILabResponse(
    { toolType: 'summarize-text', sourceText: 'Learning content.' },
    async () => {
      attempts++;
      return attempts === 1 ? '{not json' : JSON.stringify(valid);
    }
  );
  assert.equal(attempts, 2);
  assert.deepEqual(result, valid);

  let pageAttempts = 0;
  const pdfChat = {
    document_grounded_answer: 'The document states that cells divide. [Page 2]',
    general_knowledge_note: 'No outside information was added.',
  };
  await generateAILabResponse(
    { toolType: 'pdf-chat', sourceText: '[Page 2]\nCells divide.' , question: 'What happens?' },
    async () => {
      pageAttempts++;
      return JSON.stringify(pageAttempts === 1
        ? { ...pdfChat, document_grounded_answer: 'The document states that cells divide.' }
        : pdfChat);
    }
  );
  assert.equal(pageAttempts, 2);
  assert.throws(() => validateAILabOutput('summarize-text', {
    ...valid,
    unexpected: 'extra key',
  }));
});

test('PDF summary, PDF chat, and notes use only the selected owner document and persist exact schemas', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-ai-pdf-tools-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  const sourceText = '[Page 1]\nCell division produces two daughter cells.';
  database.prepare(`
    INSERT INTO uploaded_documents
      (id, user_id, original_name, stored_path, mime_type, file_size, extracted_text, page_count)
    VALUES (1, 1, 'biology.pdf', 'biology.pdf', 'application/pdf', 40, ?, 1)
  `).run(sourceText);
  const generated = [];
  const outputs = {
    'summarize-pdf': {
      chapter_wise_summary: [{ chapter: 'Cell Division', summary: 'Cells divide.' }],
      topic_wise_summary: [{ topic: 'Mitosis', summary: 'One cell forms two.' }],
      important_concepts: ['Daughter cells'],
      key_definitions: [{ term: 'Mitosis', definition: 'A type of cell division.' }],
      important_points: ['The process creates two daughter cells.'],
      conclusion: 'Cell division supports growth.',
    },
    'pdf-chat': {
      document_grounded_answer: 'The page says cells create two daughter cells. [Page 1]',
      general_knowledge_note: 'No outside information was added.',
    },
    'generate-notes': {
      title: 'Cell Division Notes',
      sections: [{
        heading: 'Mitosis',
        subheadings: ['Daughter cells'],
        definitions: [{ term: 'Mitosis', definition: 'A type of cell division.' }],
        explanation: 'One cell divides into two.',
        examples: ['Growth and repair'],
      }],
      important_points: ['The daughter cells inherit genetic material.'],
      exam_oriented_notes: ['Compare mitosis with meiosis.'],
    },
  };
  const api = await createApi({
    database,
    documentService,
    generateResponse: async (input) => {
      generated.push(input);
      return outputs[input.toolType];
    },
  });

  try {
    const textId = '1';
    const invalidId = await api.request(1, 'POST', '/api/ai-lab/summarize-pdf', {
      documentId: textId,
    });
    assert.equal(invalidId.status, 400);

    const summary = await api.request(1, 'POST', '/api/ai-lab/summarize-pdf', {
      documentId: 1,
    });
    const chat = await api.request(1, 'POST', '/api/ai-lab/pdf-chat', {
      documentId: 1,
      question: 'What does cell division produce?',
    });
    const notes = await api.request(1, 'POST', '/api/ai-lab/generate-notes', {
      documentId: 1,
    });
    assert.deepEqual([summary.status, chat.status, notes.status], [201, 201, 201]);
    assert.equal(chat.body.output.document_grounded_answer.endsWith('[Page 1]'), true);
    assert.equal(chat.body.source.fileName, 'biology.pdf');
    assert.equal(chat.body.source.pageCount, 1);
    assert.equal(generated.every((input) => input.sourceText === sourceText), true);
    assert.equal(generated[1].question, 'What does cell division produce?');

    const forbidden = await api.request(2, 'POST', '/api/ai-lab/pdf-chat', {
      documentId: 1,
      question: 'Read another user document.',
    });
    assert.equal(forbidden.status, 404);
    assert.equal(generated.length, 3);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      3
    );
    const historyDetail = await api.request(
      1,
      'GET',
      `/api/ai-lab/history/${summary.body.historyId}`
    );
    assert.equal(historyDetail.body.history.source.pageCount, 1);
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('AI Lab returns 503 without Gemini and never persists invalid model output', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-ai-missing-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  const api = await createApi({ database, documentService });

  try {
    const response = await api.request(1, 'POST', '/api/ai-lab/summarize-text', {
      text: 'There are no Gemini credentials in this test.',
    });
    assert.equal(response.status, 503);
    assert.match(response.body.error, /GEMINI_API_KEY/);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      0
    );
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Phase 4 flashcards persist decks and statuses while enforcing owner isolation', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-flashcards-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  let generationCalls = 0;
  const api = await createApi({
    database,
    documentService,
    generateResponse: async (input) => {
      generationCalls++;
      assert.equal(input.toolType, 'generate-flashcards');
      return {
        title: 'Cell Biology Review',
        cards: [
          { card_type: 'concept', front: 'What is mitosis?', back: 'A process of cell division.' },
          { card_type: 'definition', front: 'Define a chromosome.', back: 'A DNA-containing structure.' },
        ],
      };
    },
  });

  try {
    database.prepare(`
      INSERT INTO uploaded_documents
        (id, user_id, original_name, stored_path, mime_type, file_size, extracted_text)
      VALUES (1, 2, 'other-user.txt', 'other-user.txt', 'text/plain', 10, 'Private notes')
    `).run();
    const foreignDocument = await api.request(1, 'POST', '/api/ai-lab/generate-flashcards', {
      documentId: 1,
      cardType: 'mixed',
      count: 2,
    });
    assert.equal(foreignDocument.status, 404);
    assert.equal(generationCalls, 0);

    const invalid = await api.request(1, 'POST', '/api/ai-lab/generate-flashcards', {
      sourceText: 'Cell division notes',
      cardType: 'mixed',
      count: 51,
    });
    assert.equal(invalid.status, 400);
    assert.equal(generationCalls, 0);

    const generated = await api.request(1, 'POST', '/api/ai-lab/generate-flashcards', {
      sourceText: 'Cell division notes',
      cardType: 'mixed',
      count: 2,
    });
    assert.equal(generated.status, 201);
    assert.equal(generated.body.output.cards.length, 2);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM flashcard_decks WHERE user_id = 1').get().count,
      1
    );
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM flashcards WHERE user_id = 1').get().count,
      2
    );
    assert.equal(
      database.prepare("SELECT count(*) AS count FROM ai_lab_history WHERE tool_type = 'generate-flashcards'").get().count,
      1
    );

    const decks = await api.request(1, 'GET', '/api/ai-lab/flashcards');
    assert.equal(decks.status, 200);
    assert.equal(decks.body.decks[0].card_count, 2);
    assert.equal((await api.request(2, 'GET', '/api/ai-lab/flashcards')).body.decks.length, 0);
    assert.equal(
      (await api.request(2, 'GET', `/api/ai-lab/flashcards/${generated.body.deckId}`)).status,
      404
    );

    const details = await api.request(
      1,
      'GET',
      `/api/ai-lab/flashcards/${generated.body.deckId}`
    );
    const cardId = details.body.cards[0].id;
    const crossUserUpdate = await api.request(2, 'PATCH', `/api/ai-lab/flashcards/cards/${cardId}`, {
      status: 'known',
    });
    assert.equal(crossUserUpdate.status, 404);
    const updated = await api.request(1, 'PATCH', `/api/ai-lab/flashcards/cards/${cardId}`, {
      status: 'known',
    });
    assert.equal(updated.status, 200);
    assert.equal(updated.body.card.status, 'known');
    assert.ok(updated.body.card.last_reviewed_at);

    database.prepare('DELETE FROM users WHERE id = 1').run();
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM flashcard_decks').get().count,
      0
    );
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM flashcards').get().count,
      0
    );
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('question papers and PYQ analysis validate, persist, and separate observed data from study priorities', async () => {
  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-exam-tools-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  const generatedTypes = [];
  const api = await createApi({
    database,
    documentService,
    generateResponse: async (input) => {
      generatedTypes.push(input.toolType);
      if (input.toolType === 'generate-question-paper') {
        const output = {
          paper_title: 'Cell Biology Practice',
          subject: 'Biology',
          duration_minutes: 30,
          total_marks: 20,
          general_instructions: ['Answer both questions.'],
          sections: [{
            name: 'Section A',
            marks: 20,
            questions: [
              { question_number: 1, prompt: 'Explain mitosis.', marks: 10, difficulty: 'medium' },
              { question_number: 2, prompt: 'Define a chromosome.', marks: 10, difficulty: 'easy' },
            ],
          }],
          answer_key: [
            { question_number: 1, answer: 'A cell division process.' },
            { question_number: 2, answer: 'A DNA-containing structure.' },
          ],
          disclaimer: 'Generated practice questions are not verified official past-exam questions.',
        };
        if (!input.validationOptions.includeAnswerKey) output.answer_key = [];
        return output;
      }
      return {
        observed_patterns: {
          repeated_topic_frequency: [{
            topic: 'Cell division',
            frequency: 2,
            evidence: ['Questions 1 and 4 address cell division.'],
          }],
          concept_frequency: [{ concept: 'Mitosis', frequency: 1 }],
          topic_distribution: [{ topic: 'Cell division', question_count: 2, percentage: 100 }],
          difficulty_distribution: [
            { difficulty: 'easy', question_count: 0, percentage: 0 },
            { difficulty: 'medium', question_count: 2, percentage: 100 },
            { difficulty: 'hard', question_count: 0, percentage: 0 },
          ],
        },
        projected_focus_areas: [{
          topic: 'Cell division',
          priority: 'high',
          rationale: 'It appeared repeatedly in the supplied papers.',
          supporting_observations: ['Observed twice in the supplied material.'],
        }],
        disclaimer: 'Projected focus areas are study priorities, not guaranteed predictions.',
      };
    },
  });

  try {
    const paper = await api.request(1, 'POST', '/api/ai-lab/generate-question-paper', {
      sourceText: 'Past unit notes on cell division.',
      subject: 'Biology',
      topic: 'Cell division',
      totalMarks: 20,
      durationMinutes: 30,
      questionCount: 2,
      sectionCount: 1,
      includeAnswerKey: true,
    });
    assert.equal(paper.status, 201);
    assert.equal(paper.body.output.total_marks, 20);
    assert.match(paper.body.output.disclaimer, /not verified official past-exam questions/i);

    const paperWithoutKey = await api.request(
      1,
      'POST',
      '/api/ai-lab/generate-question-paper',
      {
        sourceText: 'Past unit notes on cell division.',
        subject: 'Biology',
        totalMarks: 20,
        durationMinutes: 30,
        questionCount: 2,
        sectionCount: 1,
        includeAnswerKey: false,
      }
    );
    assert.equal(paperWithoutKey.status, 201);
    assert.deepEqual(paperWithoutKey.body.output.answer_key, []);

    const pyq = await api.request(1, 'POST', '/api/ai-lab/analyze-pyq', {
      sourceText: 'Past question 1: Explain cell division. Past question 4: Describe mitosis.',
    });
    assert.equal(pyq.status, 201);
    assert.equal(pyq.body.output.observed_patterns.repeated_topic_frequency[0].frequency, 2);
    assert.match(pyq.body.output.disclaimer, /not guaranteed predictions/i);
    assert.deepEqual(generatedTypes, [
      'generate-question-paper',
      'generate-question-paper',
      'analyze-pyq',
    ]);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      3
    );

    const invalidPaper = await api.request(1, 'POST', '/api/ai-lab/generate-question-paper', {
      sourceText: 'Source material',
      subject: 'Biology',
      totalMarks: 30,
      durationMinutes: 30,
      questionCount: 2,
      sectionCount: 1,
      includeAnswerKey: false,
    });
    assert.equal(invalidPaper.status, 502);
    assert.equal(generatedTypes.length, 4);
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      3
    );

    const invalidPyq = await api.request(1, 'POST', '/api/ai-lab/analyze-pyq', {
      topic: 'Cell division',
    });
    assert.equal(invalidPyq.status, 400);

    const history = await api.request(1, 'GET', '/api/ai-lab/history');
    assert.deepEqual(
      history.body.history.slice(0, 2).map((entry) => entry.toolType),
      ['analyze-pyq', 'generate-question-paper']
    );
    const pyqHistory = await api.request(
      1,
      'GET',
      `/api/ai-lab/history/${pyq.body.historyId}`
    );
    assert.deepEqual(pyqHistory.body.history.output, pyq.body.output);
    assert.equal(
      (await api.request(2, 'GET', `/api/ai-lab/history/${pyq.body.historyId}`)).status,
      404
    );
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Phase 4 structured schemas retry invalid model output and return a controlled missing-key 503', async () => {
  const validCards = {
    title: 'Deck',
    cards: [{ card_type: 'concept', front: 'Question', back: 'Answer' }],
  };
  let attempts = 0;
  const generated = await generateAILabResponse(
    {
      toolType: 'generate-flashcards',
      sourceText: 'Study notes.',
      validationOptions: { expectedCardCount: 1, cardType: 'concept' },
    },
    async () => {
      attempts++;
      return JSON.stringify(attempts === 1
        ? { ...validCards, cards: [] }
        : validCards);
    }
  );
  assert.equal(attempts, 2);
  assert.deepEqual(generated, validCards);

  const database = createTestDatabase();
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'study-buddy-phase4-missing-'));
  const documentService = createDocumentService({
    database,
    uploadDirectory: path.join(directory, 'uploads'),
  });
  const api = await createApi({ database, documentService });
  try {
    const responses = await Promise.all([
      api.request(1, 'POST', '/api/ai-lab/generate-flashcards', {
        sourceText: 'No credentials in the test environment.',
        cardType: 'concept',
        count: 1,
      }),
      api.request(1, 'POST', '/api/ai-lab/generate-question-paper', {
        sourceText: 'No credentials in the test environment.',
        subject: 'Biology',
        totalMarks: 20,
        durationMinutes: 30,
        questionCount: 2,
        sectionCount: 1,
        includeAnswerKey: false,
      }),
      api.request(1, 'POST', '/api/ai-lab/analyze-pyq', {
        sourceText: 'No credentials in the test environment.',
      }),
    ]);
    assert.deepEqual(responses.map((response) => response.status), [503, 503, 503]);
    responses.forEach((response) => assert.match(response.body.error, /GEMINI_API_KEY/));
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM flashcard_decks').get().count,
      0
    );
    assert.equal(
      database.prepare('SELECT count(*) AS count FROM ai_lab_history').get().count,
      0
    );
  } finally {
    await api.close();
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
