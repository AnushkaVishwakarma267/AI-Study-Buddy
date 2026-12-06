const express = require('express');
const db = require('../db/database');
const aiLabDocumentStore = require('../services/aiLabDocumentStore');
const { generateQuizQuestions } = require('../services/aiService');
const quizService = require('../services/quizService');
const { requireAuth } = require('../middleware/authMiddleware');
const {
  invalidRequest,
  respondWithAiError,
  respondWithRouteError,
} = require('./routeErrors');

const router = express.Router();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const sourceTypes = new Set(['topic', 'document', 'notes', 'weak-concepts']);
const questionCounts = new Set([4, 8, 12, 16, 20]);

router.use(requireAuth);

function requestBody(req) {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : null;
}

function text(value, label, maxLength) {
  if (typeof value !== 'string') throw invalidRequest(400, 'INPUT_INVALID', `${label} is required.`);
  const result = value.trim();
  if (!result || Array.from(result).length > maxLength) {
    throw invalidRequest(400, 'INPUT_INVALID', `${label} must be between 1 and ${maxLength} characters.`);
  }
  return result;
}

function requireKeys(body, allowedKeys) {
  if (Object.keys(body).some((key) => !allowedKeys.includes(key))) {
    throw invalidRequest(400, 'INPUT_INVALID', 'The request contains unsupported fields.');
  }
}

router.get('/', (req, res) => {
  try {
    return res.json({ quizzes: quizService.listQuizzes(req.user.id) });
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }
});

router.get('/notes', (req, res) => {
  try {
    const notes = db.prepare(`
      SELECT id, title, tool_id, created_at
      FROM ai_lab_history
      WHERE user_id = ? AND tool_id IN ('ai-notes', 'text-summarizer')
      ORDER BY created_at DESC
      LIMIT 50
    `).all(req.user.id).map((row) => ({
      id: row.id,
      title: row.title,
      toolId: row.tool_id,
      createdAt: row.created_at,
    }));
    return res.json({ notes });
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }
});

router.post('/generate', async (req, res) => {
  const body = requestBody(req);
  if (!body) {
    return res.status(400).json({ error: { code: 'INPUT_INVALID', message: 'A JSON object is required.' } });
  }

  let sourceType;
  let topic;
  let sourceText;
  let sourceRef = null;
  let questionCount;
  let durationMinutes;
  try {
    sourceType = body.sourceType === undefined ? 'topic' : body.sourceType;
    if (!sourceTypes.has(sourceType)) {
      throw invalidRequest(400, 'SOURCE_TYPE_INVALID', 'Choose a valid quiz source.');
    }
    questionCount = body.questionCount === undefined ? 4 : body.questionCount;
    if (!questionCounts.has(questionCount)) {
      throw invalidRequest(400, 'QUESTION_COUNT_INVALID', 'Choose between 4 and 20 questions.');
    }
    durationMinutes = body.durationMinutes === undefined ? 0 : body.durationMinutes;
    if (!Number.isInteger(durationMinutes) || durationMinutes < 0 || durationMinutes > 120) {
      throw invalidRequest(400, 'DURATION_INVALID', 'Timer duration must be between 0 and 120 minutes.');
    }

    if (sourceType === 'topic') {
      requireKeys(body, ['sourceType', 'topic', 'questionCount', 'durationMinutes']);
      topic = text(body.topic, 'Topic', 120);
      sourceText = topic;
    } else if (sourceType === 'document') {
      requireKeys(body, ['sourceType', 'documentId', 'topic', 'questionCount', 'durationMinutes']);
      if (typeof body.documentId !== 'string' || !uuidPattern.test(body.documentId)) {
        throw invalidRequest(400, 'DOCUMENT_REQUIRED', 'Upload a PDF document before generating this quiz.');
      }
      const document = aiLabDocumentStore.getOwned(body.documentId, req.user.id);
      if (!document) throw invalidRequest(404, 'DOCUMENT_NOT_FOUND', 'The uploaded document was not found.');
      topic = body.topic === undefined
        ? document.fileName.replace(/\.pdf$/i, '').slice(0, 120)
        : text(body.topic, 'Topic', 120);
      sourceText = document.text;
      sourceRef = body.documentId;
    } else if (sourceType === 'notes') {
      requireKeys(body, ['sourceType', 'noteHistoryId', 'topic', 'questionCount', 'durationMinutes']);
      if (typeof body.noteHistoryId !== 'string' || !uuidPattern.test(body.noteHistoryId)) {
        throw invalidRequest(400, 'NOTES_REQUIRED', 'Choose saved AI Lab notes first.');
      }
      const note = db.prepare(`
        SELECT id, title, output_text
        FROM ai_lab_history
        WHERE id = ? AND user_id = ? AND tool_id IN ('ai-notes', 'text-summarizer')
      `).get(body.noteHistoryId, req.user.id);
      if (!note) throw invalidRequest(404, 'NOTES_NOT_FOUND', 'The saved notes were not found.');
      topic = body.topic === undefined ? note.title.slice(0, 120) : text(body.topic, 'Topic', 120);
      sourceText = note.output_text;
      sourceRef = note.id;
    } else {
      requireKeys(body, ['sourceType', 'topic', 'questionCount', 'durationMinutes']);
      const requestedTopic = body.topic === undefined ? '' : text(body.topic, 'Topic', 120);
      const concepts = db.prepare(`
        SELECT concept_tag, topic
        FROM concept_mastery
        WHERE user_id = ? AND status = 'weak'
          AND (? = '' OR lower(topic) LIKE '%' || lower(?) || '%' OR lower(concept_tag) LIKE '%' || lower(?) || '%')
        ORDER BY updated_at DESC
        LIMIT 20
      `).all(req.user.id, requestedTopic, requestedTopic, requestedTopic);
      if (!concepts.length) {
        throw invalidRequest(400, 'WEAK_CONCEPTS_EMPTY', 'There are no matching weak concepts to practice yet.');
      }
      topic = requestedTopic || [...new Set(concepts.map((item) => item.topic))].slice(0, 3).join(', ');
      sourceText = concepts.map((item) => `${item.topic}: ${item.concept_tag}`).join('\n');
    }
    if (!sourceText.trim()) throw invalidRequest(400, 'SOURCE_EMPTY', 'The selected quiz source does not contain usable text.');
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }

  let questions;
  try {
    questions = await generateQuizQuestions({ sourceText, sourceType, topic, questionCount });
  } catch (error) {
    return respondWithAiError(res, error, 'quiz');
  }

  try {
    const quiz = quizService.createQuiz({
      userId: req.user.id,
      title: `${topic} practice`,
      topic,
      sourceType,
      sourceRef,
      durationMinutes,
      questions,
    });
    return res.status(201).json({ quiz });
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }
});

router.post('/:id/submit', (req, res) => {
  if (!uuidPattern.test(req.params.id)) {
    return res.status(400).json({ error: { code: 'QUIZ_ID_INVALID', message: 'A valid quiz ID is required.' } });
  }
  const body = requestBody(req);
  if (!body || Object.keys(body).length !== 1 || !Array.isArray(body.answers) || body.answers.length > 20) {
    return res.status(400).json({ error: { code: 'ANSWERS_INVALID', message: 'Submit a valid answer list.' } });
  }
  const answers = [];
  const seen = new Set();
  for (const answer of body.answers) {
    if (
      !answer || typeof answer !== 'object' || Array.isArray(answer)
      || Object.keys(answer).sort().join(',') !== 'questionId,selectedIndex'
      || typeof answer.questionId !== 'string'
      || !uuidPattern.test(answer.questionId)
      || (answer.selectedIndex !== null && (!Number.isInteger(answer.selectedIndex) || answer.selectedIndex < 0 || answer.selectedIndex > 3))
      || seen.has(answer.questionId)
    ) {
      return res.status(400).json({ error: { code: 'ANSWERS_INVALID', message: 'Each answer must contain a unique question ID and a valid selected option.' } });
    }
    seen.add(answer.questionId);
    answers.push(answer);
  }

  try {
    const quiz = quizService.getQuiz(req.params.id, req.user.id);
    if (!quiz) {
      return res.status(404).json({ error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } });
    }
    const questionIds = new Set(quiz.questions.map((question) => question.id));
    if (answers.some((answer) => !questionIds.has(answer.questionId))) {
      return res.status(400).json({ error: { code: 'ANSWERS_INVALID', message: 'Answers must reference questions in this quiz.' } });
    }
    const result = quizService.submitQuiz(req.params.id, req.user.id, answers);
    if (!result) return res.status(404).json({ error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } });
    return res.json({ attempt: result });
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }
});

router.get('/:id/attempts', (req, res) => {
  if (!uuidPattern.test(req.params.id)) {
    return res.status(400).json({ error: { code: 'QUIZ_ID_INVALID', message: 'A valid quiz ID is required.' } });
  }
  try {
    const attempts = quizService.getAttempts(req.params.id, req.user.id);
    if (!attempts) {
      return res.status(404).json({ error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } });
    }
    return res.json({ attempts });
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }
});

router.get('/:id', (req, res) => {
  if (!uuidPattern.test(req.params.id)) {
    return res.status(400).json({ error: { code: 'QUIZ_ID_INVALID', message: 'A valid quiz ID is required.' } });
  }
  try {
    const quiz = quizService.getQuiz(req.params.id, req.user.id);
    if (!quiz) return res.status(404).json({ error: { code: 'QUIZ_NOT_FOUND', message: 'Quiz not found.' } });
    return res.json({ quiz });
  } catch (error) {
    return respondWithRouteError(res, error, 'quiz');
  }
});

module.exports = router;
