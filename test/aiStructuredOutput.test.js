const assert = require('node:assert/strict');
const { test } = require('node:test');
const {
  extractGeminiText,
  isTransientGeminiError,
  parseStructuredJson,
  quizResponseJsonSchema,
  requestValidatedJson,
  roadmapResponseJsonSchema,
  validQuizQuestions,
  validRoadmapPlan,
  withGeminiRetry,
} = require('../services/aiStructuredOutput');

function validQuiz() {
  return Array.from({ length: 4 }, (_, index) => ({
    question: `Question ${index + 1}?`,
    options: ['A', 'B', 'C', 'D'],
    correct_index: 0,
    explanation: 'Option A is correct.',
    concept_tag: `Concept ${index + 1}`,
  }));
}

function validRoadmap() {
  return {
    title: 'Web Development Basics',
    modules: [1, 2].map((week_number) => ({
      week_number,
      title: `Week ${week_number}`,
      objective: 'Build and practice a core skill.',
      topics: [{
        title: `Topic ${week_number}`,
        description: 'Study and apply the concept.',
        estimated_minutes: 30,
        resource_keys: ['mdn'],
      }],
    })),
  };
}

test('quiz validation accepts only complete, unambiguous answer structures', () => {
  const questions = validQuiz();
  assert.equal(validQuizQuestions(questions, 4), true);

  const missingAnswer = structuredClone(questions);
  delete missingAnswer[0].correct_index;
  assert.equal(validQuizQuestions(missingAnswer, 4), false);

  const invalidAnswerIndex = structuredClone(questions);
  invalidAnswerIndex[0].correct_index = 4;
  assert.equal(validQuizQuestions(invalidAnswerIndex, 4), false);

  const duplicateOptions = structuredClone(questions);
  duplicateOptions[0].options[1] = ' a ';
  assert.equal(validQuizQuestions(duplicateOptions, 4), false);

  const extraField = structuredClone(questions);
  extraField[0].difficulty = 'easy';
  assert.equal(validQuizQuestions(extraField, 4), false);
});

test('roadmap validation enforces sequence, required topic data, resource keys, and time budgets', () => {
  const roadmap = validRoadmap();
  assert.equal(validRoadmapPlan(roadmap, { durationWeeks: 2, weeklyMinutes: 105 }), true);

  const unordered = structuredClone(roadmap);
  unordered.modules[1].week_number = 1;
  assert.equal(validRoadmapPlan(unordered, { durationWeeks: 2, weeklyMinutes: 105 }), false);

  const missingDescription = structuredClone(roadmap);
  missingDescription.modules[0].topics[0].description = ' ';
  assert.equal(validRoadmapPlan(missingDescription, { durationWeeks: 2, weeklyMinutes: 105 }), false);

  const unknownResource = structuredClone(roadmap);
  unknownResource.modules[0].topics[0].resource_keys = ['example.com'];
  assert.equal(validRoadmapPlan(unknownResource, { durationWeeks: 2, weeklyMinutes: 105 }), false);

  const overBudget = structuredClone(roadmap);
  overBudget.modules[0].topics[0].estimated_minutes = 110;
  assert.equal(validRoadmapPlan(overBudget, { durationWeeks: 2, weeklyMinutes: 105 }), false);
});

test('Gemini schemas require exact quiz and roadmap structures', () => {
  const quizSchema = quizResponseJsonSchema(8);
  assert.equal(quizSchema.minItems, 8);
  assert.equal(quizSchema.maxItems, 8);
  assert.equal(quizSchema.items.additionalProperties, false);
  assert.deepEqual(quizSchema.items.required, [
    'question', 'options', 'correct_index', 'explanation', 'concept_tag',
  ]);
  assert.equal(quizSchema.items.properties.options.minItems, 4);
  assert.equal(quizSchema.items.properties.correct_index.maximum, 3);

  const roadmapSchema = roadmapResponseJsonSchema();
  const moduleSchema = roadmapSchema.properties.modules.items;
  assert.equal(moduleSchema.additionalProperties, false);
  assert.equal('maxItems' in roadmapSchema.properties.modules, false);
  assert.equal('minimum' in moduleSchema.properties.week_number, false);
  assert.equal('maxItems' in moduleSchema.properties.topics, false);
  assert.equal('minimum' in moduleSchema.properties.topics.items.properties.estimated_minutes, false);
  assert.equal('enum' in moduleSchema.properties.topics.items.properties.resource_keys.items, false);
});

test('structured JSON accepts a JSON fence but rejects commentary and truncated JSON', () => {
  assert.deepEqual(parseStructuredJson('```json\n{"ok":true}\n```'), { ok: true });
  assert.throws(() => parseStructuredJson('Here is the result: {"ok":true}'), {
    code: 'GEMINI_INVALID_RESPONSE',
  });
  assert.throws(() => parseStructuredJson('{"ok":'), {
    code: 'GEMINI_INVALID_RESPONSE',
  });
});

test('structured generation retries invalid output once with a corrective instruction', async () => {
  const prompts = [];
  const result = await requestValidatedJson(
    'Generate a JSON object.',
    (value) => value.valid === true,
    { maxOutputTokens: 512 },
    async (prompt) => {
      prompts.push(prompt);
      return prompts.length === 1 ? '{"valid":false}' : '{"valid":true}';
    },
    async () => {}
  );

  assert.deepEqual(result, { valid: true });
  assert.equal(prompts.length, 2);
  assert.match(prompts[1], /did not satisfy the required schema/i);
});

test('structured generation gets one final bounded attempt after repeated invalid output', async () => {
  const prompts = [];
  const result = await requestValidatedJson(
    'Generate a JSON object.',
    (value) => value.valid === true,
    {},
    async (prompt) => {
      prompts.push(prompt);
      return prompts.length < 3 ? '{"valid":false}' : '{"valid":true}';
    },
    async () => {}
  );

  assert.deepEqual(result, { valid: true });
  assert.equal(prompts.length, 3);
  assert.match(prompts[2], /did not satisfy the required schema/i);
});

test('structured generation fails closed after three invalid responses', async () => {
  let calls = 0;
  await assert.rejects(
    requestValidatedJson(
      'Generate a JSON object.',
      (value) => value.valid === true,
      {},
      async () => {
        calls += 1;
        return '{"valid":false}';
      },
      async () => {}
    ),
    { code: 'GEMINI_INVALID_RESPONSE' }
  );
  assert.equal(calls, 3);
});

test('truncated structured output retries once with a bounded larger token limit', async () => {
  const configs = [];
  const result = await requestValidatedJson(
    'Generate a JSON object.',
    (value) => value.valid === true,
    { maxOutputTokens: 1024 },
    async (prompt, config) => {
      configs.push(config);
      if (configs.length === 1) {
        const error = new Error('truncated');
        error.code = 'GEMINI_RESPONSE_TRUNCATED';
        throw error;
      }
      return '{"valid":true}';
    },
    async () => {}
  );

  assert.deepEqual(result, { valid: true });
  assert.equal(configs.length, 2);
  assert.equal(configs[1].maxOutputTokens, 8192);
});

test('transient provider failures retry once, while quota failures do not retry', async () => {
  let calls = 0;
  const result = await withGeminiRetry(async () => {
    calls += 1;
    if (calls === 1) {
      const error = new Error('temporary provider outage');
      error.status = 503;
      throw error;
    }
    return 'ok';
  }, 2, async () => {});

  assert.equal(result, 'ok');
  assert.equal(calls, 2);
  assert.equal(isTransientGeminiError({ status: 429 }), false);

  calls = 0;
  const quotaError = Object.assign(new Error('quota exceeded'), { status: 429 });
  await assert.rejects(
    withGeminiRetry(async () => {
      calls += 1;
      throw quotaError;
    }, 2, async () => {}),
    { status: 429 }
  );
  assert.equal(calls, 1);
});

test('Gemini token exhaustion is reported separately from empty output', () => {
  assert.throws(() => extractGeminiText({
    candidates: [{ finishReason: 'MAX_TOKENS' }],
    text: '{"partial":',
  }), { code: 'GEMINI_RESPONSE_TRUNCATED' });
  assert.throws(() => extractGeminiText({ text: '' }), {
    code: 'GEMINI_EMPTY_RESPONSE',
  });
  assert.equal(extractGeminiText({ text: ' result ' }), 'result');
});
