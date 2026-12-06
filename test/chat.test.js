const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { after, before, test } = require('node:test');

const jwtSecret = crypto.randomBytes(48).toString('base64url');
let baseUrl;
let databaseDirectory;
let serverProcess;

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
  const body = await response.json().catch(() => ({}));
  return {
    response,
    body,
    cookie: (response.headers.get('set-cookie') || '').split(';')[0],
  };
}

async function createUser(suffix) {
  const password = 'TestPassword123!';
  const result = await request('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: `Chat Student ${suffix}`,
      email: `chat-${suffix}@example.com`,
      password,
      confirmPassword: password,
    }),
  });
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  return result.cookie;
}

function cookieHeaders(cookie) {
  return cookie ? { Cookie: cookie } : {};
}

before(async () => {
  databaseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-study-buddy-chat-'));
  const port = await findAvailablePort();
  baseUrl = `http://127.0.0.1:${port}`;
  serverProcess = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: {
      ...process.env,
      DATABASE_PATH: path.join(databaseDirectory, 'test.sqlite'),
      JWT_SECRET: jwtSecret,
      NODE_ENV: 'test',
      PORT: String(port),
    },
    stdio: 'ignore',
  });

  for (let attempt = 0; attempt < 50; attempt += 1) {
    if (serverProcess.exitCode !== null) throw new Error('Test server exited before becoming ready.');
    try {
      const response = await fetch(`${baseUrl}/api/health`);
      if (response.ok) return;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error('Test server did not become ready.');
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

test('conversation APIs require authentication and validate input', async () => {
  const unauthenticated = await request('/api/study/conversations');
  assert.equal(unauthenticated.response.status, 401);

  const cookie = await createUser(crypto.randomUUID());
  const invalidTitle = await request('/api/study/conversations/not-a-uuid', {
    method: 'PATCH',
    headers: { ...cookieHeaders(cookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Bad ID' }),
  });
  assert.equal(invalidTitle.response.status, 400);

  const invalidCreate = await request('/api/study/conversations', {
    method: 'POST',
    headers: { ...cookieHeaders(cookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'x'.repeat(81) }),
  });
  assert.equal(invalidCreate.response.status, 400);

  const created = await request('/api/study/conversations', {
    method: 'POST',
    headers: { ...cookieHeaders(cookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(created.response.status, 201);

  const conversationId = created.body.conversation.id;
  const invalidMessage = await request('/api/study/chat', {
    method: 'POST',
    headers: { ...cookieHeaders(cookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      conversationId,
      prompt: 'x'.repeat(8001),
      requestId: crypto.randomUUID(),
    }),
  });
  assert.equal(invalidMessage.response.status, 413);

  const missingMessage = await request('/api/study/chat', {
    method: 'POST',
    headers: { ...cookieHeaders(cookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversationId, prompt: '   ', requestId: crypto.randomUUID() }),
  });
  assert.equal(missingMessage.response.status, 400);
});

test('oversized chat uploads return a safe error response', async () => {
  const cookie = await createUser(crypto.randomUUID());
  const form = new FormData();
  form.append('sessionId', crypto.randomUUID());
  form.append(
    'notesFile',
    new Blob([Buffer.alloc(5 * 1024 * 1024 + 1)], { type: 'text/plain' }),
    'oversized.txt'
  );
  const result = await request('/api/study/upload', {
    method: 'POST',
    headers: cookieHeaders(cookie),
    body: form,
  });

  assert.equal(result.response.status, 413);
  assert.equal(result.body.error, 'Uploaded files must be 5 MB or smaller.');
  assert.doesNotMatch(JSON.stringify(result.body), /stack|Multer|AI-Study-Buddy/i);
});

test('users can list, title, clear, retrieve, and delete only their own conversations', async () => {
  const firstCookie = await createUser(crypto.randomUUID());
  const secondCookie = await createUser(crypto.randomUUID());

  const created = await request('/api/study/conversations', {
    method: 'POST',
    headers: { ...cookieHeaders(firstCookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(created.response.status, 201);
  const conversationId = created.body.conversation.id;

  const firstList = await request('/api/study/conversations', {
    headers: cookieHeaders(firstCookie),
  });
  assert.equal(firstList.body.conversations.length, 1);
  assert.equal(firstList.body.conversations[0].id, conversationId);

  const secondList = await request('/api/study/conversations', {
    headers: cookieHeaders(secondCookie),
  });
  assert.equal(secondList.body.conversations.length, 0);

  const forbiddenRead = await request(`/api/study/conversations/${conversationId}`, {
    headers: cookieHeaders(secondCookie),
  });
  assert.equal(forbiddenRead.response.status, 404);

  const forbiddenUpdate = await request(`/api/study/conversations/${conversationId}`, {
    method: 'PATCH',
    headers: { ...cookieHeaders(secondCookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Not yours' }),
  });
  assert.equal(forbiddenUpdate.response.status, 404);

  const titled = await request(`/api/study/conversations/${conversationId}`, {
    method: 'PATCH',
    headers: { ...cookieHeaders(firstCookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Biology review' }),
  });
  assert.equal(titled.response.status, 200);
  assert.equal(titled.body.conversation.title, 'Biology review');

  const cleared = await request(`/api/study/conversations/${conversationId}/clear`, {
    method: 'POST',
    headers: { ...cookieHeaders(firstCookie), 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(cleared.response.status, 200);
  assert.equal(cleared.body.conversation.title, 'New Chat');
  assert.deepEqual(cleared.body.conversation.messages, []);

  const forbiddenDelete = await request(`/api/study/conversations/${conversationId}`, {
    method: 'DELETE',
    headers: cookieHeaders(secondCookie),
  });
  assert.equal(forbiddenDelete.response.status, 404);

  const deleted = await request(`/api/study/conversations/${conversationId}`, {
    method: 'DELETE',
    headers: cookieHeaders(firstCookie),
  });
  assert.equal(deleted.response.status, 200);

  const afterDelete = await request('/api/study/conversations', {
    headers: cookieHeaders(firstCookie),
  });
  assert.equal(afterDelete.body.conversations.length, 0);
});
