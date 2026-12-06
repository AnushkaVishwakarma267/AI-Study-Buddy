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
let serverProcess;
let owner;
let otherUser;
let uploadedDocumentId;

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

function authHeaders(cookie, headers = {}) {
  return { ...headers, Cookie: cookie };
}

async function createUser(label) {
  const password = 'TestPassword123!';
  const result = await request('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `AI Lab ${label}`,
      email: `ai-lab-${label}-${crypto.randomUUID()}@example.com`,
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

function makePdf(text = '') {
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
  for (let index = 0; index < objects.length; index += 1) {
    offsets.push(Buffer.byteLength(pdf));
    pdf += `${index + 1} 0 obj\n${objects[index]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets.slice(1)) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.from(pdf, 'binary');
}

async function uploadPdf(cookie, fileName, mimeType, bytes) {
  const form = new FormData();
  form.append('document', new Blob([bytes], { type: mimeType }), fileName);
  return request('/api/study/ai-lab/documents', {
    method: 'POST',
    headers: authHeaders(cookie),
    body: form,
  });
}

before(async () => {
  databaseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-study-buddy-ai-lab-'));
  const port = await findAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      DATABASE_PATH: path.join(databaseDirectory, 'test.sqlite'),
      JWT_SECRET: crypto.randomBytes(48).toString('base64url'),
      NODE_ENV: 'test',
      PORT: String(port),
    },
    stdio: 'ignore',
  });

  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error('AI Lab test server exited before becoming ready.');
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) {
        owner = await createUser('owner');
        otherUser = await createUser('other');
        return;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error('AI Lab test server did not become ready.');
});

after(async () => {
  if (serverProcess && serverProcess.exitCode === null) {
    await new Promise((resolve) => {
      serverProcess.once('exit', resolve);
      serverProcess.kill('SIGTERM');
    });
  }
  if (databaseDirectory) fs.rmSync(databaseDirectory, { recursive: true, force: true });
});

test('AI Lab endpoints enforce auth, validate tool inputs, and isolate uploaded PDFs', async () => {
  const unauthenticated = await request('/api/study/ai-lab/history');
  assert.equal(unauthenticated.response.status, 401);
  const unauthenticatedUpload = await uploadPdf('', 'study.pdf', 'application/pdf', makePdf('Sample text.'));
  assert.equal(unauthenticatedUpload.response.status, 401);

  const emptyInput = await request('/api/study/ai-lab/tools/text-summarizer', {
    method: 'POST',
    headers: authHeaders(owner.cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text: '   ' }),
  });
  assert.equal(emptyInput.response.status, 400);

  const missingQuestion = await request('/api/study/ai-lab/tools/question-answering', {
    method: 'POST',
    headers: authHeaders(owner.cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text: 'A source paragraph.' }),
  });
  assert.equal(missingQuestion.response.status, 400);

  const unknownTool = await request('/api/study/ai-lab/tools/not-a-tool', {
    method: 'POST',
    headers: authHeaders(owner.cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ text: 'Some text.' }),
  });
  assert.equal(unknownTool.response.status, 404);

  const invalidType = await uploadPdf(owner.cookie, 'notes.txt', 'text/plain', makePdf('Sample text.'));
  assert.equal(invalidType.response.status, 415);

  const invalidPdf = await uploadPdf(owner.cookie, 'notes.pdf', 'application/pdf', Buffer.from('not a PDF'));
  assert.equal(invalidPdf.response.status, 415);

  const validPdf = await uploadPdf(
    owner.cookie,
    '../research/sample.pdf',
    'application/pdf',
    makePdf('Silverpine station was founded in 2084.')
  );
  assert.equal(validPdf.response.status, 201, JSON.stringify(validPdf.body));
  assert.equal(validPdf.body.document.fileName, 'sample.pdf');
  assert.ok(validPdf.body.document.characterCount > 0);
  uploadedDocumentId = validPdf.body.document.id;

  const scannedPdf = await uploadPdf(owner.cookie, 'scanned.pdf', 'application/pdf', makePdf());
  assert.equal(scannedPdf.response.status, 422);
  assert.match(scannedPdf.body.error.message, /OCR is not available/i);

  const oversizedPdf = await uploadPdf(
    owner.cookie,
    'large.pdf',
    'application/pdf',
    Buffer.concat([makePdf('Large document.'), Buffer.alloc(5 * 1024 * 1024)])
  );
  assert.equal(oversizedPdf.response.status, 413);

  const otherUserDocument = await request('/api/study/ai-lab/tools/pdf-understanding', {
    method: 'POST',
    headers: authHeaders(otherUser.cookie, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({ documentId: uploadedDocumentId, task: 'summary' }),
  });
  assert.equal(otherUserDocument.response.status, 404);

  const ownerCanDeleteDocument = await request(`/api/study/ai-lab/documents/${uploadedDocumentId}`, {
    method: 'DELETE',
    headers: authHeaders(owner.cookie),
  });
  assert.equal(ownerCanDeleteDocument.response.status, 200);
});

test('AI Lab history is returned and deleted only for its owning user', async () => {
  const historyId = crypto.randomUUID();
  const createdAt = new Date().toISOString();
  const db = new Database(path.join(databaseDirectory, 'test.sqlite'));
  db.prepare(`
    INSERT INTO ai_lab_history (id, user_id, tool_id, title, input_text, output_text, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(historyId, owner.id, 'text-summarizer', 'A private summary', 'Source material', 'Saved result', createdAt);
  db.close();

  const ownerHistory = await request('/api/study/ai-lab/history', {
    headers: authHeaders(owner.cookie),
  });
  assert.equal(ownerHistory.response.status, 200);
  assert.equal(ownerHistory.body.history.length, 1);
  assert.equal(ownerHistory.body.history[0].id, historyId);

  const otherHistory = await request('/api/study/ai-lab/history', {
    headers: authHeaders(otherUser.cookie),
  });
  assert.equal(otherHistory.body.history.length, 0);

  const otherRead = await request(`/api/study/ai-lab/history/${historyId}`, {
    headers: authHeaders(otherUser.cookie),
  });
  assert.equal(otherRead.response.status, 404);

  const otherDelete = await request(`/api/study/ai-lab/history/${historyId}`, {
    method: 'DELETE',
    headers: authHeaders(otherUser.cookie),
  });
  assert.equal(otherDelete.response.status, 404);

  const ownerRead = await request(`/api/study/ai-lab/history/${historyId}`, {
    headers: authHeaders(owner.cookie),
  });
  assert.equal(ownerRead.body.history.output_text, 'Saved result');

  const ownerDelete = await request(`/api/study/ai-lab/history/${historyId}`, {
    method: 'DELETE',
    headers: authHeaders(owner.cookie),
  });
  assert.equal(ownerDelete.response.status, 200);
});
