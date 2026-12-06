const express = require('express');
const { getAcademicOverview } = require('../services/academicService');

function createAcademicRouter({ database = require('../db/database') } = {}) {
  const router = express.Router();
  router.get('/overview', (req, res, next) => {
    try {
      return res.json({ overview: getAcademicOverview(database, req.user.id) });
    } catch (error) {
      return next(error);
    }
  });
  return router;
}

module.exports = createAcademicRouter;
