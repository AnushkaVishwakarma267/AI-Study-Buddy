const STRUCTURED_RESPONSE_ATTEMPTS = 3;
const MAX_OUTPUT_TOKENS = 8192;
const ROADMAP_RESOURCE_KEYS = Object.freeze([
  'mdn',
  'react',
  'android',
  'python',
  'freecodecamp',
  'github',
  'w3schools',
]);
const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNABORTED',
  'ECONNRESET',
  'EAI_AGAIN',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_SOCKET',
]);

function aiError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

function invalidStructuredResponse() {
  return aiError('GEMINI_INVALID_RESPONSE', 'Gemini returned an invalid structured response.');
}

function isTransientGeminiError(error) {
  const status = Number(error?.status);
  if ([408, 500, 502, 503, 504].includes(status)) return true;

  const code = String(error?.code || error?.cause?.code || '');
  const message = String(error?.message || '');
  return TRANSIENT_NETWORK_CODES.has(code)
    || /\b(?:UNAVAILABLE|high demand|timed? ?out|socket hang up|connection reset)\b/i.test(message);
}

function extractGeminiText(response) {
  if (response?.candidates?.some((candidate) => candidate.finishReason === 'MAX_TOKENS')) {
    throw aiError('GEMINI_RESPONSE_TRUNCATED', 'Gemini reached the output token limit.');
  }

  const restText = response?.candidates?.[0]?.content?.parts
    ?.map((part) => typeof part?.text === 'string' ? part.text : '')
    .join('');
  const text = typeof response?.text === 'string' ? response.text.trim() : restText?.trim() || '';
  if (!text) throw aiError('GEMINI_EMPTY_RESPONSE', 'Gemini returned an empty response.');
  return text;
}

function parseStructuredJson(text) {
  if (typeof text !== 'string') throw invalidStructuredResponse();
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  try {
    return JSON.parse(fenced ? fenced[1].trim() : trimmed);
  } catch {
    throw invalidStructuredResponse();
  }
}

function exactKeys(value, keys) {
  return value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).sort().join(',') === [...keys].sort().join(',');
}

function validQuizQuestions(value, questionCount) {
  return Array.isArray(value)
    && value.length === questionCount
    && value.every((question) =>
      exactKeys(question, ['question', 'options', 'correct_index', 'explanation', 'concept_tag'])
      && typeof question.question === 'string'
      && Array.from(question.question.trim()).length > 0
      && Array.from(question.question).length <= 500
      && Array.isArray(question.options)
      && question.options.length === 4
      && question.options.every((option) =>
        typeof option === 'string'
        && Array.from(option.trim()).length > 0
        && Array.from(option).length <= 300
      )
      && new Set(question.options.map((option) => option.trim().toLowerCase())).size === 4
      && Number.isInteger(question.correct_index)
      && question.correct_index >= 0
      && question.correct_index < 4
      && typeof question.explanation === 'string'
      && Array.from(question.explanation.trim()).length > 0
      && Array.from(question.explanation).length <= 1200
      && typeof question.concept_tag === 'string'
      && Array.from(question.concept_tag.trim()).length > 0
      && Array.from(question.concept_tag).length <= 80
    );
}

function validRoadmapPlan(value, { durationWeeks, weeklyMinutes }) {
  if (!exactKeys(value, ['title', 'modules'])
    || typeof value.title !== 'string'
    || Array.from(value.title.trim()).length < 1
    || Array.from(value.title).length > 120
    || !Array.isArray(value.modules)
    || value.modules.length !== durationWeeks) return false;

  for (let index = 0; index < value.modules.length; index += 1) {
    const module = value.modules[index];
    if (!exactKeys(module, ['week_number', 'title', 'objective', 'topics'])
      || module.week_number !== index + 1
      || typeof module.title !== 'string'
      || Array.from(module.title.trim()).length < 1
      || Array.from(module.title).length > 120
      || typeof module.objective !== 'string'
      || Array.from(module.objective.trim()).length < 1
      || Array.from(module.objective).length > 500
      || !Array.isArray(module.topics)
      || module.topics.length < 1
      || module.topics.length > 8) return false;

    let moduleMinutes = 0;
    for (const topic of module.topics) {
      if (!exactKeys(topic, ['title', 'description', 'estimated_minutes', 'resource_keys'])
        || typeof topic.title !== 'string'
        || Array.from(topic.title.trim()).length < 1
        || Array.from(topic.title).length > 120
        || typeof topic.description !== 'string'
        || Array.from(topic.description.trim()).length < 1
        || Array.from(topic.description).length > 500
        || !Number.isInteger(topic.estimated_minutes)
        || topic.estimated_minutes < 5
        || !Array.isArray(topic.resource_keys)
        || topic.resource_keys.length > 3
        || topic.resource_keys.some((key) => !ROADMAP_RESOURCE_KEYS.includes(key))) return false;
      moduleMinutes += topic.estimated_minutes;
    }
    if (moduleMinutes > weeklyMinutes) return false;
  }
  return true;
}

function quizResponseJsonSchema(questionCount) {
  return {
    type: 'array',
    minItems: questionCount,
    maxItems: questionCount,
    items: {
      type: 'object',
      additionalProperties: false,
      required: ['question', 'options', 'correct_index', 'explanation', 'concept_tag'],
      properties: {
        question: { type: 'string' },
        options: {
          type: 'array',
          minItems: 4,
          maxItems: 4,
          items: { type: 'string' },
        },
        correct_index: { type: 'integer', minimum: 0, maximum: 3 },
        explanation: { type: 'string' },
        concept_tag: { type: 'string' },
      },
    },
  };
}

function roadmapResponseJsonSchema() {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['title', 'modules'],
    properties: {
      title: { type: 'string' },
      modules: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['week_number', 'title', 'objective', 'topics'],
          properties: {
            week_number: { type: 'integer' },
            title: { type: 'string' },
            objective: { type: 'string' },
            topics: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['title', 'description', 'estimated_minutes', 'resource_keys'],
                properties: {
                  title: { type: 'string' },
                  description: { type: 'string' },
                  estimated_minutes: { type: 'integer' },
                  resource_keys: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
  };
}

async function wait(milliseconds) {
  await new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function withGeminiRetry(operation, maxAttempts = 2, pause = wait) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt + 1 >= maxAttempts || !isTransientGeminiError(error)) throw error;
      await pause(200 * (attempt + 1));
    }
  }
  throw new Error('Gemini retry attempts were exhausted.');
}

async function requestValidatedJson(prompt, validate, config, generate, pause = wait) {
  let attemptConfig = config;
  let retryInstruction = '';

  for (let attempt = 0; attempt < STRUCTURED_RESPONSE_ATTEMPTS; attempt += 1) {
    const attemptPrompt = retryInstruction ? `${prompt}\n\n${retryInstruction}` : prompt;
    let text;
    try {
      text = await generate(attemptPrompt, attemptConfig);
    } catch (error) {
      if (attempt === 0 && error?.code === 'GEMINI_RESPONSE_TRUNCATED') {
        const currentLimit = Number(attemptConfig.maxOutputTokens) || 0;
        if (currentLimit > 0 && currentLimit < MAX_OUTPUT_TOKENS) {
          attemptConfig = { ...attemptConfig, maxOutputTokens: MAX_OUTPUT_TOKENS };
          retryInstruction = 'The previous response was truncated. Regenerate the complete response, matching the supplied JSON schema.';
          continue;
        }
      }
      if (attempt < STRUCTURED_RESPONSE_ATTEMPTS - 1 && isTransientGeminiError(error)) {
        await pause(200 * (attempt + 1));
        retryInstruction = 'Regenerate the complete response, matching the supplied JSON schema. Do not include commentary.';
        continue;
      }
      throw error;
    }

    let value;
    try {
      value = parseStructuredJson(text);
    } catch (error) {
      if (error.code !== 'GEMINI_INVALID_RESPONSE') throw error;
    }
    if (value !== undefined && validate(value)) return value;
    if (attempt === STRUCTURED_RESPONSE_ATTEMPTS - 1) throw invalidStructuredResponse();
    retryInstruction = 'The previous response did not satisfy the required schema. Regenerate it as one complete JSON value with every required field and no additional fields or commentary.';
  }

  throw invalidStructuredResponse();
}

module.exports = {
  extractGeminiText,
  isTransientGeminiError,
  parseStructuredJson,
  quizResponseJsonSchema,
  requestValidatedJson,
  roadmapResponseJsonSchema,
  validQuizQuestions,
  validRoadmapPlan,
  withGeminiRetry,
};
