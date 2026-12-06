const express = require('express');
const { validateBody } = require('../middleware/validate');
const {
  ACTIVITIES,
  WellnessServiceError,
  createWellnessService,
  validateCompanion,
  validateLog,
  validateProfile,
  validateReminders,
} = require('../services/wellnessService');

function createWellnessRouter({
  database = require('../db/database'),
  generateResponse,
} = {}) {
  const service = createWellnessService({ database, generateResponse });
  const router = express.Router();

  router.get('/activities', (req, res) => res.json({ activities: ACTIVITIES }));

  router.get('/profile', (req, res, next) => {
    try {
      return res.json({ profile: service.getProfile(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/profile', validateBody(validateProfile), (req, res, next) => {
    try {
      return res.json({ profile: service.saveProfile(req.user.id, req.body) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/reminders', (req, res, next) => {
    try {
      return res.json({ reminders: service.getReminders(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.put('/reminders', validateBody(validateReminders), (req, res, next) => {
    try {
      return res.json({ reminders: service.saveReminders(req.user.id, req.body) });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/logs', validateBody(validateLog), (req, res, next) => {
    try {
      return res.status(201).json({ log: service.addLog(req.user.id, req.body) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/weekly-mood', (req, res, next) => {
    try {
      return res.json({ days: service.getWeeklyMood(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/data', (req, res, next) => {
    try {
      return res.json({ deleted: service.wipeWellnessData(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.post(
    '/companion',
    validateBody(validateCompanion),
    async (req, res, next) => {
      try {
        return res.json({
          response: await service.companion(req.user.id, req.body.message.trim()),
        });
      } catch (error) {
        if (error instanceof WellnessServiceError || [502, 503, 504].includes(error?.status)) {
          return res.status(error.status).json({
            error: error.publicMessage || error.message,
          });
        }
        return next(error);
      }
    }
  );

  return router;
}

module.exports = createWellnessRouter;
