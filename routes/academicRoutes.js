const express = require('express');
const academicService = require('../services/academicService');
const { requireAuth } = require('../middleware/authMiddleware');
const { respondWithRouteError } = require('./routeErrors');

const router = express.Router();
router.use(requireAuth);

router.get('/overview', (req, res) => {
  try {
    return res.json({ overview: academicService.getOverview(req.user.id) });
  } catch (error) {
    return respondWithRouteError(res, error, 'academic');
  }
});

module.exports = router;
