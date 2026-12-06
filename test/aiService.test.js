const assert = require('node:assert/strict');
const { test } = require('node:test');
const { generateChatResponse, PRIMARY_MODEL } = require('../services/aiService');

const originalApiKey = process.env.GEMINI_API_KEY;
const originalFetch = global.fetch;
const apiKey = 'test-gemini-secret';

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('Gemini REST requests use validated v1beta payloads and parse REST response content', async () => {
  process.env.GEMINI_API_KEY = apiKey;
  let requestUrl;
  let requestOptions;
  global.fetch = async (url, options) => {
    requestUrl = url;
    requestOptions = options;
    return jsonResponse({
      candidates: [{
        content: { parts: [{ text: 'Study ' }, { text: 'response.' }] },
        finishReason: 'STOP',
      }],
    });
  };

  try {
    const reply = await generateChatResponse([{ role: 'user', content: 'Explain photosynthesis.' }]);
    assert.equal(reply, 'Study response.');
    assert.equal(
      requestUrl,
      `https://generativelanguage.googleapis.com/v1beta/models/${PRIMARY_MODEL}:generateContent`
    );
    assert.equal(requestOptions.headers['x-goog-api-key'], apiKey);
    assert.doesNotMatch(requestUrl, new RegExp(apiKey));

    const body = JSON.parse(requestOptions.body);
    assert.deepEqual(body.contents, [{
      role: 'user',
      parts: [{ text: 'Explain photosynthesis.' }],
    }]);
    assert.equal(typeof body.systemInstruction.parts[0].text, 'string');
    assert.deepEqual(body.generationConfig, { maxOutputTokens: 4096 });
    assert.equal('temperature' in body.generationConfig, false);
  } finally {
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;
  }
});

test('Gemini HTTP errors log provider details and field violations without the API key', async () => {
  process.env.GEMINI_API_KEY = apiKey;
  const requestedUrls = [];
  const loggedErrors = [];
  const originalConsoleError = console.error;
  global.fetch = async (url) => {
    requestedUrls.push(url);
    return jsonResponse({
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: `Invalid request containing ${apiKey}`,
        details: [{
          fieldViolations: [{
            field: 'generationConfig.temperature',
            description: `Unsupported parameter ${apiKey}`,
          }],
        }],
      },
    }, 400);
  };
  console.error = (...args) => loggedErrors.push(args.join(' '));

  try {
    await assert.rejects(
      generateChatResponse([{ role: 'user', content: 'Explain photosynthesis.' }]),
      (error) => {
        assert.equal(error.status, 400);
        assert.equal(error.googleErrorCode, 400);
        assert.equal(error.googleStatus, 'INVALID_ARGUMENT');
        assert.deepEqual(error.validationErrors, [{
          field: 'generationConfig.temperature',
          description: `Unsupported parameter [REDACTED]`,
        }]);
        assert.doesNotMatch(error.message, new RegExp(apiKey));
        return true;
      }
    );

    assert.equal(requestedUrls.length, 2);
    assert.match(requestedUrls[0], /gemini-3\.5-flash-lite:generateContent$/);
    assert.match(requestedUrls[1], /gemini-3\.6-flash:generateContent$/);
    assert.equal(loggedErrors.length, 2);
    const logs = loggedErrors.join('\n');
    assert.match(logs, /"httpStatus":400/);
    assert.match(logs, /"googleErrorCode":400/);
    assert.match(logs, /"googleErrorStatus":"INVALID_ARGUMENT"/);
    assert.match(logs, /"field":"generationConfig\.temperature"/);
    assert.match(logs, /"googleErrorMessage":"Invalid request containing \[REDACTED\]"/);
    assert.doesNotMatch(logs, new RegExp(apiKey));
  } finally {
    console.error = originalConsoleError;
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;
  }
});

test('invalid Gemini request structure is rejected before making a network request', async () => {
  process.env.GEMINI_API_KEY = apiKey;
  let fetchCalls = 0;
  const originalConsoleError = console.error;
  global.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Unexpected request.');
  };
  console.error = () => {};

  try {
    await assert.rejects(
      generateChatResponse([]),
      (error) => {
        assert.equal(error.code, 'GEMINI_REQUEST_INVALID');
        assert.ok(error.validationErrors.some((item) => item.field === 'contents'));
        return true;
      }
    );
    assert.equal(fetchCalls, 0);
  } finally {
    console.error = originalConsoleError;
    global.fetch = originalFetch;
    if (originalApiKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalApiKey;
  }
});
