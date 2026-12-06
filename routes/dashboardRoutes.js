const express = require('express');
const { getDashboardSummary } = require('../services/dashboardService');

function createDashboardRouter({ database = require('../db/database') } = {}) {
  const router = express.Router();
  router.get('/summary', (req, res, next) => {
    try {
      return res.json({ summary: getDashboardSummary(database, req.user.id) });
    } catch (error) {
      return next(error);
    }
  });
  return router;
}

module.exports = createDashboardRouter;
