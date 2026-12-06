const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { after, before, test } = require('node:test');
const jwt = require('jsonwebtoken');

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
  let body = {};
  try {
    body = await response.json();
  } catch {
    body = {};
  }
  return { response, body, setCookie: response.headers.get('set-cookie') || '' };
}

async function createAccount(name, email, password = 'TestPassword123!') {
  const result = await request('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, email, password, confirmPassword: password }),
  });
  assert.equal(result.response.status, 201, JSON.stringify(result.body));
  return {
    user: result.body.user,
    cookie: result.setCookie.split(';')[0],
    setCookie: result.setCookie,
    tokenPresent: Object.prototype.hasOwnProperty.call(result.body, 'token'),
  };
}

before(async () => {
  databaseDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-study-buddy-auth-'));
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

test('registration validates passwords, normalizes unique emails, and creates a protected profile session', async () => {
  const mismatch = await request('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Test Student',
      email: 'student@example.com',
      password: 'TestPassword123!',
      confirmPassword: 'DifferentPassword123!',
    }),
  });
  assert.equal(mismatch.response.status, 400);

  const email = `student-${crypto.randomUUID()}@example.com`;
  const account = await createAccount('Test Student', email.toUpperCase());
  assert.equal(account.user.email, email);
  assert.equal(account.tokenPresent, false);
  assert.match(account.setCookie, /HttpOnly/i);

  const duplicate = await request('/api/auth/signup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Duplicate Student',
      email: email.toUpperCase(),
      password: 'TestPassword123!',
      confirmPassword: 'TestPassword123!',
    }),
  });
  assert.equal(duplicate.response.status, 409);

  const unauthenticated = await request('/api/auth/me');
  assert.equal(unauthenticated.response.status, 401);

  const profile = await request('/api/auth/me', { headers: { Cookie: account.cookie } });
  assert.equal(profile.response.status, 200);
  assert.equal(profile.body.user.id, account.user.id);
  assert.equal(profile.body.user.email, email);
  assert.ok(profile.body.user.createdAt);
});

test('login, profile updates, and logout remain scoped to the authenticated user', async () => {
  const suffix = crypto.randomUUID();
  const first = await createAccount('First Student', `first-${suffix}@example.com`);
  const second = await createAccount('Second Student', `second-${suffix}@example.com`);

  const unauthenticatedAi = await request('/api/study/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ prompt: 'This must not call the AI service.' }),
  });
  assert.equal(unauthenticatedAi.response.status, 401);

  const wrongPassword = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `first-${suffix}@example.com`, password: 'IncorrectPassword123!' }),
  });
  assert.equal(wrongPassword.response.status, 401);

  const secondUpdate = await request('/api/auth/me', {
    method: 'PATCH',
    headers: { Cookie: second.cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Second Student Updated' }),
  });
  assert.equal(secondUpdate.response.status, 200);
  assert.equal(secondUpdate.body.user.id, second.user.id);

  const firstProfile = await request('/api/auth/me', { headers: { Cookie: first.cookie } });
  assert.equal(firstProfile.body.user.name, 'First Student');

  const login = await request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: `FIRST-${suffix}@example.com`, password: 'TestPassword123!' }),
  });
  assert.equal(login.response.status, 200);
  assert.equal(login.body.user.id, first.user.id);

  const logout = await request('/api/auth/logout', {
    method: 'POST',
    headers: { Cookie: login.setCookie.split(';')[0] },
  });
  assert.equal(logout.response.status, 200);
  assert.match(logout.setCookie, /Expires=Thu, 01 Jan 1970/i);

  const migratedToken = jwt.sign({ sub: String(first.user.id) }, jwtSecret, {
    algorithm: 'HS256',
    audience: 'ai-study-buddy-web',
    expiresIn: '7d',
    issuer: 'ai-study-buddy',
  });
  const migratedSession = await request('/api/auth/me', {
    headers: { Authorization: `Bearer ${migratedToken}` },
  });
  assert.equal(migratedSession.response.status, 200);
  assert.match(migratedSession.setCookie, /HttpOnly/i);
});
