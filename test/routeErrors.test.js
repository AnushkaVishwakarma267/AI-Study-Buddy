const assert = require('node:assert/strict');
const { test } = require('node:test');
const { respondWithAiError } = require('../routes/routeErrors');

function responseRecorder() {
  return {
    statusCode: null,
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test('raw Gemini SDK errors are mapped to controlled responses without internal details', () => {
  const rateLimit = responseRecorder();
  respondWithAiError(rateLimit, Object.assign(new Error('private provider response'), {
    name: 'ApiError',
    status: 429,
    stack: 'private stack',
  }), 'roadmap');
  assert.equal(rateLimit.statusCode, 503);
  assert.deepEqual(rateLimit.body, {
    error: {
      code: 'AI_RATE_LIMITED',
      message: 'AI generation is temporarily unavailable. Please try again later.',
    },
  });
  assert.doesNotMatch(JSON.stringify(rateLimit.body), /private provider|private stack|ApiError/);

  const invalidRequest = responseRecorder();
  respondWithAiError(invalidRequest, Object.assign(new Error('private provider response'), {
    name: 'ApiError',
    status: 400,
    stack: 'private stack',
  }), 'quiz');
  assert.equal(invalidRequest.statusCode, 502);
  assert.equal(invalidRequest.body.error.code, 'AI_REQUEST_FAILED');
  assert.equal(invalidRequest.body.error.message, 'AI generation failed. Please try again.');
});
