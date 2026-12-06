const { isTransientGeminiError } = require('../services/aiStructuredOutput');

function invalidRequest(status, code, message) {
  const error = new Error(message);
  error.status = status;
  error.code = code;
  error.isRouteError = true;
  return error;
}

function respondWithRouteError(res, error, feature) {
  if (error?.isRouteError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message },
    });
  }
  console.error(`${feature} request failed:`, error?.code || error?.name || 'unknown');
  return res.status(500).json({
    error: { code: `${feature.toUpperCase()}_FAILED`, message: 'The request could not be completed.' },
  });
}

function respondWithAiError(res, error, feature) {
  const code = error?.code;
  if (code === 'GEMINI_API_KEY_MISSING') {
    return res.status(503).json({
      error: { code: 'AI_NOT_CONFIGURED', message: 'AI generation is not configured on this server.' },
    });
  }
  if (code === 'GEMINI_RESPONSE_TRUNCATED') {
    return res.status(502).json({
      error: { code: 'AI_RESPONSE_INCOMPLETE', message: 'The AI response was incomplete. Please try again.' },
    });
  }
  if (code === 'GEMINI_INVALID_RESPONSE' || code === 'GEMINI_EMPTY_RESPONSE') {
    return res.status(502).json({
      error: { code: code === 'GEMINI_EMPTY_RESPONSE' ? 'AI_EMPTY_RESPONSE' : 'AI_INVALID_RESPONSE',
        message: 'The AI returned an unusable response. Please try again.' },
    });
  }
  if (error?.status === 429 || /RESOURCE_EXHAUSTED|quota/i.test(String(error?.message || ''))) {
    return res.status(503).json({
      error: { code: 'AI_RATE_LIMITED', message: 'AI generation is temporarily unavailable. Please try again later.' },
    });
  }
  if (isTransientGeminiError(error)) {
    return res.status(503).json({
      error: { code: 'AI_TEMPORARILY_UNAVAILABLE', message: 'AI generation is temporarily unavailable. Please try again.' },
    });
  }
  if (
    error?.status === 401 ||
    /API_KEY_INVALID|API key not valid|invalid API key/i.test(String(error?.message || ''))
  ) {
    return res.status(503).json({
      error: { code: 'AI_CREDENTIALS_INVALID', message: 'AI generation is unavailable because server credentials are invalid.' },
    });
  }
  console.error(`${feature} AI request failed:`, code || error?.name || 'unknown');
  return res.status(502).json({
    error: { code: 'AI_REQUEST_FAILED', message: 'AI generation failed. Please try again.' },
  });
}

module.exports = {
  invalidRequest,
  respondWithAiError,
  respondWithRouteError,
};

