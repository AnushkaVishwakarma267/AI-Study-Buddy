const express = require('express');
const { validateBody } = require('../middleware/validate');
const {
  RoadmapServiceError,
  createRoadmapService,
  validateRoadmapRequest,
  validateTopicStatus,
} = require('../services/roadmapService');

function createRoadmapRouter({
  database = require('../db/database'),
  generateResponse,
} = {}) {
  const service = createRoadmapService({ database, generateResponse });
  const router = express.Router();

  router.post(
    '/generate',
    validateBody(validateRoadmapRequest),
    async (req, res) => {
      try {
        return res.status(201).json({
          roadmap: await service.generate(req.user.id, req.body),
        });
      } catch (error) {
        return sendServiceError(res, error);
      }
    }
  );

  router.get('/', (req, res) => {
    try {
      return res.json({ roadmaps: service.list(req.user.id) });
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.get('/:roadmapId/adaptive-suggestions', (req, res) => {
    const roadmapId = parseId(req.params.roadmapId);
    if (!roadmapId) return res.status(400).json({ error: 'Roadmap ID is invalid.' });
    try {
      return res.json({
        suggestions: service.getAdaptiveSuggestions(req.user.id, roadmapId),
      });
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.get('/:roadmapId', (req, res) => {
    const roadmapId = parseId(req.params.roadmapId);
    if (!roadmapId) return res.status(400).json({ error: 'Roadmap ID is invalid.' });
    try {
      return res.json({ roadmap: service.getRoadmap(req.user.id, roadmapId) });
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.delete('/:roadmapId', (req, res) => {
    const roadmapId = parseId(req.params.roadmapId);
    if (!roadmapId) return res.status(400).json({ error: 'Roadmap ID is invalid.' });
    try {
      if (!service.remove(req.user.id, roadmapId)) {
        return res.status(404).json({ error: 'Roadmap not found.' });
      }
      return res.status(204).end();
    } catch (error) {
      return sendServiceError(res, error);
    }
  });

  router.patch(
    '/topics/:topicId',
    validateBody(validateTopicStatus),
    (req, res) => {
      const topicId = parseId(req.params.topicId);
      if (!topicId) return res.status(400).json({ error: 'Roadmap topic ID is invalid.' });
      try {
        return res.json({
          roadmap: service.updateTopic(req.user.id, topicId, req.body.status),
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
  if (error instanceof RoadmapServiceError || [400, 404].includes(error?.status)) {
    return res.status(error.status).json({ error: error.message });
  }
  if ([502, 503, 504].includes(error?.status)) {
    return res.status(error.status).json({
      error: error.publicMessage || error.message || 'The AI service is temporarily unavailable.',
    });
  }
  console.error('Roadmap request failed.');
  return res.status(500).json({ error: 'An unexpected roadmap error occurred.' });
}

module.exports = createRoadmapRouter;
