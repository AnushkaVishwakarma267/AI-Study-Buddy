const express = require('express');
const roadmapService = require('../services/roadmapService');
const { generateRoadmapPlan } = require('../services/aiService');
const { requireAuth } = require('../middleware/authMiddleware');
const {
  invalidRequest,
  respondWithAiError,
  respondWithRouteError,
} = require('./routeErrors');

const router = express.Router();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const levels = new Map([
  ['beginner', 'Beginner'],
  ['some_experience', 'Some experience'],
  ['comfortable', 'Comfortable'],
]);
const goals = new Map([
  ['foundation', 'Build a foundation'],
  ['project', 'Prepare for a project'],
  ['career', 'Explore a career path'],
]);
const dailyTimes = new Map([
  ['15-30', { label: '15–30 minutes', minutes: 15 }],
  ['30-60', { label: '30–60 minutes', minutes: 30 }],
  ['60-120', { label: '1–2 hours', minutes: 60 }],
]);
const durations = new Map([
  ['2-weeks', { label: '2 weeks', weeks: 2 }],
  ['1-month', { label: '1 month', weeks: 4 }],
  ['3-months', { label: '3 months', weeks: 12 }],
  ['flexible', { label: 'Flexible (up to 12 weeks)', weeks: 12 }],
]);
const resourcePreferences = new Map([
  ['reading-practice', 'Reading and practice'],
  ['video-projects', 'Video and projects'],
  ['exercises-docs', 'Exercises and documentation'],
  ['no-preference', 'No preference'],
]);

router.use(requireAuth);

function requestBody(req) {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : null;
}

function requestText(value, label, maxLength) {
  if (typeof value !== 'string') {
    throw invalidRequest(400, 'INPUT_INVALID', `${label} is required.`);
  }
  const trimmed = value.trim();
  if (!trimmed || Array.from(trimmed).length > maxLength) {
    throw invalidRequest(400, 'INPUT_INVALID', `${label} must be between 1 and ${maxLength} characters.`);
  }
  return trimmed;
}

function validRoadmapId(value) {
  return typeof value === 'string' && uuidPattern.test(value);
}

router.post('/generate', async (req, res) => {
  const body = requestBody(req);
  if (!body) {
    return res.status(400).json({ error: { code: 'INPUT_INVALID', message: 'A JSON object is required.' } });
  }

  let preferences;
  let durationWeeks;
  let dailyMinutes;
  try {
    const expectedKeys = ['skill', 'currentLevel', 'goal', 'dailyTime', 'duration', 'preferredResources'];
    if (Object.keys(body).length !== expectedKeys.length || Object.keys(body).some((key) => !expectedKeys.includes(key))) {
      throw invalidRequest(400, 'INPUT_INVALID', 'Provide all roadmap preferences and no unsupported fields.');
    }
    const skill = requestText(body.skill, 'Skill or topic', 80);
    if (skill.length < 2) throw invalidRequest(400, 'INPUT_INVALID', 'Skill or topic must be at least 2 characters.');
    const currentLevel = levels.get(body.currentLevel);
    const goal = goals.get(body.goal);
    const time = dailyTimes.get(body.dailyTime);
    const duration = durations.get(body.duration);
    const preferredResources = resourcePreferences.get(body.preferredResources);
    if (!currentLevel || !goal || !time || !duration || !preferredResources) {
      throw invalidRequest(400, 'INPUT_INVALID', 'Choose valid roadmap preferences.');
    }
    preferences = {
      skill,
      currentLevel,
      goal,
      dailyTime: time.label,
      duration: duration.label,
      preferredResources,
    };
    durationWeeks = duration.weeks;
    dailyMinutes = time.minutes;
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }

  let plan;
  try {
    plan = await generateRoadmapPlan({
      ...preferences,
      durationWeeks,
      dailyMinutes,
    });
  } catch (error) {
    return respondWithAiError(res, error, 'roadmap');
  }

  try {
    const roadmap = roadmapService.createRoadmap({
      userId: req.user.id,
      preferences,
      durationWeeks,
      plan,
    });
    return res.status(201).json({ roadmap });
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }
});

router.get('/', (req, res) => {
  try {
    return res.json({ roadmaps: roadmapService.listRoadmaps(req.user.id) });
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }
});

router.get('/:id/adaptive-suggestions', (req, res) => {
  if (!validRoadmapId(req.params.id)) {
    return res.status(400).json({ error: { code: 'ROADMAP_ID_INVALID', message: 'A valid roadmap ID is required.' } });
  }
  try {
    const suggestions = roadmapService.getAdaptiveSuggestions(req.params.id, req.user.id);
    if (!suggestions) {
      return res.status(404).json({ error: { code: 'ROADMAP_NOT_FOUND', message: 'Roadmap not found.' } });
    }
    return res.json({ suggestions });
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }
});

router.patch('/:id/topics/:topicId', (req, res) => {
  if (!validRoadmapId(req.params.id) || !validRoadmapId(req.params.topicId)) {
    return res.status(400).json({ error: { code: 'ROADMAP_ID_INVALID', message: 'Valid roadmap and topic IDs are required.' } });
  }
  const body = requestBody(req);
  if (!body || Object.keys(body).length !== 1 || !['not_started', 'in_progress', 'completed'].includes(body.status)) {
    return res.status(400).json({ error: { code: 'TOPIC_STATUS_INVALID', message: 'Choose a valid topic status.' } });
  }
  try {
    const roadmap = roadmapService.updateTopicProgress(req.params.id, req.params.topicId, req.user.id, body.status);
    if (!roadmap) {
      return res.status(404).json({ error: { code: 'ROADMAP_TOPIC_NOT_FOUND', message: 'Roadmap topic not found.' } });
    }
    return res.json({ roadmap });
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }
});

router.delete('/:id', (req, res) => {
  if (!validRoadmapId(req.params.id)) {
    return res.status(400).json({ error: { code: 'ROADMAP_ID_INVALID', message: 'A valid roadmap ID is required.' } });
  }
  try {
    if (!roadmapService.deleteRoadmap(req.params.id, req.user.id)) {
      return res.status(404).json({ error: { code: 'ROADMAP_NOT_FOUND', message: 'Roadmap not found.' } });
    }
    return res.json({ success: true });
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }
});

router.get('/:id', (req, res) => {
  if (!validRoadmapId(req.params.id)) {
    return res.status(400).json({ error: { code: 'ROADMAP_ID_INVALID', message: 'A valid roadmap ID is required.' } });
  }
  try {
    const roadmap = roadmapService.getRoadmap(req.params.id, req.user.id);
    if (!roadmap) {
      return res.status(404).json({ error: { code: 'ROADMAP_NOT_FOUND', message: 'Roadmap not found.' } });
    }
    return res.json({ roadmap });
  } catch (error) {
    return respondWithRouteError(res, error, 'roadmap');
  }
});

module.exports = router;
