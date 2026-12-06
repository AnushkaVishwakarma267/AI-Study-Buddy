const express = require('express');
const { validateBody } = require('../middleware/validate');
const {
  RevisionServiceError,
  createRevisionService,
  validateTaskUpdate,
} = require('../services/revisionService');

function createRevisionRouter({ database = require('../db/database') } = {}) {
  const service = createRevisionService({ database });
  const router = express.Router();

  router.post('/generate', validateBody((body) =>
    Object.keys(body).length ? 'Revision plan generation does not accept request fields.' : null
  ), (req, res, next) => {
    try {
      return res.status(201).json(service.generate(req.user.id));
    } catch (error) {
      return next(error);
    }
  });

  router.get('/', (req, res, next) => {
    try {
      return res.json(service.list(req.user.id));
    } catch (error) {
      return next(error);
    }
  });

  router.patch(
    '/:taskId',
    validateBody(validateTaskUpdate),
    (req, res, next) => {
      const taskId = Number(req.params.taskId);
      if (!Number.isSafeInteger(taskId) || taskId < 1) {
        return res.status(400).json({ error: 'Revision task ID is invalid.' });
      }
      try {
        const update = 'status' in req.body
          ? { complete: true }
          : { scheduledDate: req.body.scheduledDate };
        return res.json({
          task: service.updateTask(req.user.id, taskId, update),
        });
      } catch (error) {
        if (error instanceof RevisionServiceError) {
          return res.status(error.status).json({ error: error.message });
        }
        return next(error);
      }
    }
  );

  return router;
}

module.exports = createRevisionRouter;
