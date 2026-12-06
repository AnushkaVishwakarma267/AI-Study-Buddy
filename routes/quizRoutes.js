const express = require('express');
const { validateBody } = require('../middleware/validate');
const {
  QuizServiceError,
  createQuizService,
  validateQuizRequest,
  validateSubmitRequest,
} = require('../services/quizService');

function createQuizRouter({
  database = require('../db/database'),
  documentService,
  generateResponse,
} = {}) {
  const service = createQuizService({ database, documentService, generateResponse });
  const router = express.Router();

  router.post(
    '/generate',
    validateBody(validateQuizRequest),
    async (req, res) => {
      try {
        const quiz = await service.generateQuiz(req.user.id, req.body);
        return res.status(201).json({ quiz });
      } catch (error) {
        return sendServiceError(res, error);
      }
    }
  );

  router.get('/', (req, res) => {
    try {
      return res.json({ quizzes: service.listQuizzes(req.user.id) });
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.get('/:quizId/attempts', (req, res) => {
    const quizId = parseId(req.params.quizId);
    if (!quizId) return res.status(400).json({ error: 'Quiz ID is invalid.' });
    try {
      return res.json({ attempts: service.getAttempts(req.user.id, quizId) });
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.get('/:quizId', (req, res) => {
    const quizId = parseId(req.params.quizId);
    if (!quizId) return res.status(400).json({ error: 'Quiz ID is invalid.' });
    try {
      return res.json({ quiz: service.getQuiz(req.user.id, quizId) });
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.post(
    '/:quizId/submit',
    validateBody(validateSubmitRequest),
    (req, res) => {
      const quizId = parseId(req.params.quizId);
      if (!quizId) return res.status(400).json({ error: 'Quiz ID is invalid.' });
      try {
        return res.status(201).json({
          attempt: service.submitQuiz(req.user.id, quizId, req.body),
        });
      } catch (error) {
        return sendServiceError(res, error);
      }
    }
  );

  return router;
}

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function sendServiceError(res, error) {
  if (error instanceof QuizServiceError || [400, 404, 409, 413].includes(error?.status)) {
    return res.status(error.status).json({ error: error.message });
  }
  if ([502, 503, 504].includes(error?.status)) {
    return res.status(error.status).json({
      error: error.publicMessage || 'The AI service is temporarily unavailable.',
    });
  }
  console.error('Quiz request failed.');
  return res.status(500).json({ error: 'An unexpected quiz error occurred.' });
}

module.exports = createQuizRouter;
