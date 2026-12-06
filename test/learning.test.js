const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { after, before, test } = require('node:test');
const Database = require('better-sqlite3');

let baseUrl;
let databaseDirectory;
let databasePath;
let testDatabase;
let serverProcess;
let owner;
let other;

async function findAvailablePort() {
  const listener = net.createServer();
  await new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', resolve);
  });
  const { port } = listener.address();
  await new Promise((resolve, reject) => listener.close((error) => error ? reject(error) : resolve()));
  return port;
}

async function request(pathname, options = {}) {
  const response = await fetch(`${baseUrl}${pathname}`, options);
  return {
    response,
    body: await response.json().catch(() => ({})),
  };
}

function headersFor(user, headers = {}) {
  return { ...headers, Cookie: user.cookie };
}

async function createUser(label) {
  const password = 'TestPassword123!';
  const result = await request('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `Learning ${label}`,
      email: `learning-${label}-${crypto.randomUUID()}@example.com`,
      password,
      confirmPassword: password,
    }),
  });
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  return {
    id: result.body.user.id,
    cookie: result.response.headers.get('set-cookie').split(';')[0],
  };
}

function makePdf(text) {
  const escaped = text.replace(/[\\()]/g, '\\$&');
  const stream = `BT /F1 12 Tf 72 720 Td (${escaped}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const [index, object] of objects.entries()) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
}

async function uploadPdf(user) {
  const form = new FormData();
  form.append('document', new Blob([makePdf('Array indices start at zero.')], { type: 'application/pdf' }), 'arrays.pdf');
  return request('/api/study/ai-lab/documents', {
    method: 'POST',
    headers: headersFor(user),
    body: form,
  });
}

function seedQuiz() {
  const id = crypto.randomUUID();
  const questions = [
    { id: crypto.randomUUID(), question: 'Which index is first?', options: ['0', '1', '2', '3'], correct_index: 1, explanation: 'Index zero is first.', concept_tag: 'Array basics' },
    { id: crypto.randomUUID(), question: 'Which method adds an item?', options: ['push', 'pop', 'shift', 'slice'], correct_index: 0, explanation: 'push adds to the end.', concept_tag: 'Array methods' },
    { id: crypto.randomUUID(), question: 'What does length return?', options: ['Capacity', 'Item count', 'Last index', 'First value'], correct_index: 1, explanation: 'length gives the item count.', concept_tag: 'Array length' },
    { id: crypto.randomUUID(), question: 'Which syntax reads the first item?', options: ['items[1]', 'items[0]', 'items.first', 'items(-1)'], correct_index: 1, explanation: 'Use index zero for the first item.', concept_tag: 'Array access' },
  ];
  testDatabase.prepare(`
    INSERT INTO generated_quizzes
      (id, user_id, title, topic, source_type, questions_json)
    VALUES (?, ?, ?, ?, 'topic', ?)
  `).run(id, owner.id, 'Arrays practice', 'Arrays', JSON.stringify(questions));
  return { id, questions };
}

function seedRoadmap() {
  const roadmapId = crypto.randomUUID();
  const firstModuleId = crypto.randomUUID();
  const secondModuleId = crypto.randomUUID();
  const topicIds = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()];
  testDatabase.prepare(`
    INSERT INTO skill_roadmaps
      (id, user_id, skill, title, current_level, goal, daily_time, duration, duration_weeks, preferred_resources)
    VALUES (?, ?, 'JavaScript', 'JavaScript fundamentals', 'Beginner', 'Build a foundation', '15–30 minutes', '2 weeks', 2, 'Reading and practice')
  `).run(roadmapId, owner.id);
  const insertModule = testDatabase.prepare(`
    INSERT INTO roadmap_modules (id, roadmap_id, user_id, module_order, week_number, title, objective)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  insertModule.run(firstModuleId, roadmapId, owner.id, 1, 1, 'Array foundations', 'Understand indexes and basic operations.');
  insertModule.run(secondModuleId, roadmapId, owner.id, 2, 2, 'Practice', 'Apply array concepts.');
  const insertTopic = testDatabase.prepare(`
    INSERT INTO roadmap_topics
      (id, roadmap_id, module_id, user_id, topic_order, title, description, estimated_minutes, resource_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, 30, '["mdn"]')
  `);
  insertTopic.run(topicIds[0], roadmapId, firstModuleId, owner.id, 1, 'Array basics', 'Review zero-based indexes.');
  insertTopic.run(topicIds[1], roadmapId, firstModuleId, owner.id, 2, 'Array methods', 'Practice common methods.');
  insertTopic.run(topicIds[2], roadmapId, secondModuleId, owner.id, 1, 'Array iteration', 'Loop through arrays.');
  return { id: roadmapId, topicIds };
}

before(async () => {
  databaseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-study-buddy-learning-'));
  databasePath = path.join(databaseDirectory, 'isolated.sqlite');
  const port = await findAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      DATABASE_PATH: databasePath,
      GEMINI_API_KEY: '',
      JWT_SECRET: crypto.randomBytes(48).toString('base64url'),
      NODE_ENV: 'test',
      PORT: String(port),
    },
    stdio: 'ignore',
  });
  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error('Learning test server exited before becoming ready.');
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        testDatabase = new Database(databasePath);
        testDatabase.pragma('foreign_keys = ON');
        owner = await createUser('owner');
        other = await createUser('other');
        return;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error('Learning test server did not become ready.');
});

after(async () => {
  if (testDatabase?.open) testDatabase.close();
  if (serverProcess && serverProcess.exitCode === null) {
    await new Promise((resolve) => {
      serverProcess.once('exit', resolve);
      serverProcess.kill('SIGTERM');
    });
  }
  if (databaseDirectory) fs.rmSync(databaseDirectory, { recursive: true, force: true });
});

test('learning APIs enforce authentication, validation, and controlled Gemini errors', async () => {
  for (const route of ['/api/academic/overview', '/api/quizzes', '/api/roadmaps']) {
    const result = await request(route);
    assert.equal(result.response.status, 401, route);
  }

  const invalidQuiz = await request('/api/quizzes/generate', {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sourceType: 'topic' }),
  });
  assert.equal(invalidQuiz.response.status, 400);

  const missingGeminiQuiz = await request('/api/quizzes/generate', {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sourceType: 'topic', topic: 'Arrays' }),
  });
  assert.equal(missingGeminiQuiz.response.status, 503);
  assert.equal(missingGeminiQuiz.body.error.code, 'AI_NOT_CONFIGURED');
  assert.equal(testDatabase.prepare('SELECT COUNT(*) AS count FROM generated_quizzes WHERE user_id = ?')
    .get(owner.id).count, 0);

  const missingGeminiRoadmap = await request('/api/roadmaps/generate', {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      skill: 'Python',
      currentLevel: 'beginner',
      goal: 'foundation',
      dailyTime: '15-30',
      duration: '2-weeks',
      preferredResources: 'reading-practice',
    }),
  });
  assert.equal(missingGeminiRoadmap.response.status, 503);
  assert.equal(missingGeminiRoadmap.body.error.code, 'AI_NOT_CONFIGURED');
  assert.equal(testDatabase.prepare('SELECT COUNT(*) AS count FROM skill_roadmaps WHERE user_id = ?')
    .get(owner.id).count, 0);

  const invalidRoadmap = await request('/api/roadmaps/generate', {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ skill: 'Python' }),
  });
  assert.equal(invalidRoadmap.response.status, 400);
});

test('quiz grading, academic aggregates, roadmap persistence, progress, and ownership work', async () => {
  const quiz = seedQuiz();
  const quizDetail = await request(`/api/quizzes/${quiz.id}`, { headers: headersFor(owner) });
  assert.equal(quizDetail.response.status, 200);
  assert.equal(quizDetail.body.quiz.questions.length, 4);
  assert.equal('correct_index' in quizDetail.body.quiz.questions[0], false);
  assert.equal('explanation' in quizDetail.body.quiz.questions[0], false);

  const hiddenQuiz = await request(`/api/quizzes/${quiz.id}`, { headers: headersFor(other) });
  assert.equal(hiddenQuiz.response.status, 404);
  const wrongOwnerAttempt = await request(`/api/quizzes/${quiz.id}/attempts`, { headers: headersFor(other) });
  assert.equal(wrongOwnerAttempt.response.status, 404);

  const oneCorrect = await request(`/api/quizzes/${quiz.id}/submit`, {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ answers: [{ questionId: quiz.questions[0].id, selectedIndex: 1 }] }),
  });
  assert.equal(oneCorrect.response.status, 200);
  assert.equal(oneCorrect.body.attempt.score, 1);
  assert.equal(oneCorrect.body.attempt.total, 4);
  assert.equal(oneCorrect.body.attempt.answers[0].isCorrect, true);
  assert.equal(testDatabase.prepare("SELECT status FROM concept_mastery WHERE user_id = ? AND concept_key = 'array basics'").get(owner.id).status, 'improving');

  const allCorrect = () => quiz.questions.map((question) => ({
    questionId: question.id,
    selectedIndex: question.correct_index,
  }));
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const result = await request(`/api/quizzes/${quiz.id}/submit`, {
      method: 'POST',
      headers: headersFor(owner, { 'Content-Type': 'application/json' }),
      body: JSON.stringify({ answers: allCorrect() }),
    });
    assert.equal(result.response.status, 200);
  }
  assert.equal(testDatabase.prepare("SELECT status FROM concept_mastery WHERE user_id = ? AND concept_key = 'array basics'").get(owner.id).status, 'mastered');

  const wrongAgain = await request(`/api/quizzes/${quiz.id}/submit`, {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ answers: [{ questionId: quiz.questions[0].id, selectedIndex: 0 }] }),
  });
  assert.equal(wrongAgain.response.status, 200);
  const mastery = testDatabase.prepare(`
    SELECT correct_count, wrong_count, consecutive_correct, status
    FROM concept_mastery WHERE user_id = ? AND concept_key = 'array basics'
  `).get(owner.id);
  assert.deepEqual(mastery, {
    correct_count: 3,
    wrong_count: 1,
    consecutive_correct: 0,
    status: 'weak',
  });

  const attempts = await request(`/api/quizzes/${quiz.id}/attempts`, { headers: headersFor(owner) });
  assert.equal(attempts.response.status, 200);
  assert.equal(attempts.body.attempts.length, 4);
  assert.ok(attempts.body.attempts[0].answers[0].explanation);
  const academic = await request('/api/academic/overview', { headers: headersFor(owner) });
  assert.equal(academic.response.status, 200);
  assert.equal(academic.body.overview.hasData, true);
  assert.equal(academic.body.overview.totalTests, 4);
  assert.equal(academic.body.overview.concepts.weak.some((item) => item.concept === 'Array basics'), true);

  const roadmap = seedRoadmap();
  const roadmapDetail = await request(`/api/roadmaps/${roadmap.id}`, { headers: headersFor(owner) });
  assert.equal(roadmapDetail.response.status, 200);
  assert.equal(roadmapDetail.body.roadmap.modules.length, 2);
  assert.equal(roadmapDetail.body.roadmap.modules[0].topics[0].resources[0].url, 'https://developer.mozilla.org/');

  const suggestions = await request(`/api/roadmaps/${roadmap.id}/adaptive-suggestions`, { headers: headersFor(owner) });
  assert.equal(suggestions.response.status, 200);
  assert.equal(suggestions.body.suggestions[0].concept, 'Array basics');
  assert.equal(suggestions.body.suggestions[0].quizAction.sourceType, 'weak-concepts');

  const privateRoadmap = await request(`/api/roadmaps/${roadmap.id}`, { headers: headersFor(other) });
  assert.equal(privateRoadmap.response.status, 404);
  const otherRoadmaps = await request('/api/roadmaps', { headers: headersFor(other) });
  assert.deepEqual(otherRoadmaps.body.roadmaps, []);
  const privateProgress = await request(`/api/roadmaps/${roadmap.id}/topics/${roadmap.topicIds[0]}`, {
    method: 'PATCH',
    headers: headersFor(other, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status: 'completed' }),
  });
  assert.equal(privateProgress.response.status, 404);

  const updateFirstTopic = await request(`/api/roadmaps/${roadmap.id}/topics/${roadmap.topicIds[0]}`, {
    method: 'PATCH',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status: 'completed' }),
  });
  assert.equal(updateFirstTopic.response.status, 200);
  assert.equal(updateFirstTopic.body.roadmap.progressPercent, 33);
  assert.equal(updateFirstTopic.body.roadmap.modules[0].progressPercent, 50);

  const updateSecondTopic = await request(`/api/roadmaps/${roadmap.id}/topics/${roadmap.topicIds[1]}`, {
    method: 'PATCH',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status: 'completed' }),
  });
  assert.equal(updateSecondTopic.body.roadmap.modules[0].progressPercent, 100);
  const invalidStatus = await request(`/api/roadmaps/${roadmap.id}/topics/${roadmap.topicIds[2]}`, {
    method: 'PATCH',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ status: 'skipped' }),
  });
  assert.equal(invalidStatus.response.status, 400);

  const otherDelete = await request(`/api/roadmaps/${roadmap.id}`, {
    method: 'DELETE',
    headers: headersFor(other),
  });
  assert.equal(otherDelete.response.status, 404);
  const ownerDelete = await request(`/api/roadmaps/${roadmap.id}`, {
    method: 'DELETE',
    headers: headersFor(owner),
  });
  assert.equal(ownerDelete.response.status, 200);
  assert.equal(testDatabase.prepare('SELECT COUNT(*) AS count FROM roadmap_modules WHERE roadmap_id = ?').get(roadmap.id).count, 0);
});

test('quiz generation only accepts documents and notes owned by the signed-in user', async () => {
  const upload = await uploadPdf(owner);
  assert.equal(upload.response.status, 201);
  const documentId = upload.body.document.id;

  const otherDocument = await request('/api/quizzes/generate', {
    method: 'POST',
    headers: headersFor(other, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sourceType: 'document', documentId }),
  });
  assert.equal(otherDocument.response.status, 404);
  const ownerDocument = await request('/api/quizzes/generate', {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sourceType: 'document', documentId }),
  });
  assert.equal(ownerDocument.response.status, 503);

  const noteId = crypto.randomUUID();
  testDatabase.prepare(`
    INSERT INTO ai_lab_history (id, user_id, tool_id, title, input_text, output_text)
    VALUES (?, ?, 'ai-notes', 'Array notes', 'Source', 'Array indexing uses zero-based positions.')
  `).run(noteId, owner.id);
  const otherNotes = await request('/api/quizzes/generate', {
    method: 'POST',
    headers: headersFor(other, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sourceType: 'notes', noteHistoryId: noteId }),
  });
  assert.equal(otherNotes.response.status, 404);
  const ownerNotes = await request('/api/quizzes/generate', {
    method: 'POST',
    headers: headersFor(owner, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ sourceType: 'notes', noteHistoryId: noteId }),
  });
  assert.equal(ownerNotes.response.status, 503);
});
