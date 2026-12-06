const {
  generateAILabResponse,
  validateAILabOutput,
} = require('./aiService');

const EXPERIENCE_LEVELS = ['beginner', 'intermediate', 'advanced'];
const MAX_WEEKS = 52;
const MAX_HOURS_PER_WEEK = 60;
const MAX_INPUT_TEXT = 2000;

const RESOURCE_LINKS = [
  'https://developer.mozilla.org/',
  'https://react.dev/',
  'https://kotlinlang.org/',
  'https://docs.python.org/',
  'https://www.freecodecamp.org/',
  'https://github.com/',
  'https://www.w3schools.com/',
];

class RoadmapServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validateRoadmapRequest(body) {
  const allowed = new Set([
    'goal',
    'subject',
    'experienceLevel',
    'durationWeeks',
    'hoursPerWeek',
    'experience',
  ]);
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    return 'Roadmap request contains unsupported fields.';
  }
  if (!isBoundedText(body.goal, 1, 500)) return 'Enter a goal of up to 500 characters.';
  if (!isBoundedText(body.subject, 1, 250)) return 'Enter a skill or subject of up to 250 characters.';
  if (!EXPERIENCE_LEVELS.includes(body.experienceLevel)) {
    return 'Choose beginner, intermediate, or advanced experience level.';
  }
  if (!Number.isInteger(body.durationWeeks) ||
      body.durationWeeks < 1 || body.durationWeeks > MAX_WEEKS) {
    return `Choose a duration between 1 and ${MAX_WEEKS} weeks.`;
  }
  if (!Number.isInteger(body.hoursPerWeek) ||
      body.hoursPerWeek < 1 || body.hoursPerWeek > MAX_HOURS_PER_WEEK) {
    return `Choose between 1 and ${MAX_HOURS_PER_WEEK} hours per week.`;
  }
  if (
    body.experience !== undefined &&
    (typeof body.experience !== 'string' || body.experience.length > MAX_INPUT_TEXT)
  ) {
    return `Experience notes must be ${MAX_INPUT_TEXT} characters or fewer.`;
  }
  return null;
}

function validateTopicStatus(body) {
  const allowed = new Set(['status']);
  if (
    Object.keys(body).some((key) => !allowed.has(key)) ||
    !['not_started', 'in_progress', 'completed'].includes(body.status)
  ) {
    return 'Choose not_started, in_progress, or completed as the topic status.';
  }
  return null;
}

function createRoadmapService({
  database = require('../db/database'),
  generateResponse = generateAILabResponse,
} = {}) {
  async function generate(userId, body) {
    const request = {
      goal: body.goal.trim(),
      subject: body.subject.trim(),
      experienceLevel: body.experienceLevel,
      durationWeeks: body.durationWeeks,
      hoursPerWeek: body.hoursPerWeek,
      experience: body.experience?.trim() || '',
    };
    const output = await generateResponse({
      toolType: 'generate-roadmap',
      sourceText: [
        `Goal: ${request.goal}`,
        `Subject: ${request.subject}`,
        `Experience level: ${request.experienceLevel}`,
        `Current experience: ${request.experience || 'Not specified'}`,
      ].join('\n'),
      question: [
        `Create exactly ${request.durationWeeks} sequential weeks.`,
        `The student can study at most ${request.hoursPerWeek} hours in any week.`,
        'Use 1–5 modules per week and 1–12 topics per module.',
        'Each module total must fit the weekly time budget; topic hours must fit inside the module hours.',
        'Keep all titles and descriptions practical and appropriate for the stated experience level.',
        `Resources, if useful, must be one of these exact canonical home URLs: ${RESOURCE_LINKS.join(', ')}.`,
        'Use Official Documentation for MDN, React, Kotlin, and Python; Interactive Platform for freeCodeCamp; Search / Reference Portal for GitHub or W3Schools. Otherwise set both resource fields to null.',
        'Resource links are not remotely verified. Do not invent deep paths, extra domains, or link verification claims.',
      ].join('\n'),
      validationOptions: {
        expectedWeeks: request.durationWeeks,
        hoursPerWeek: request.hoursPerWeek,
      },
    });

    try {
      validateAILabOutput('generate-roadmap', output, {
        expectedWeeks: request.durationWeeks,
        hoursPerWeek: request.hoursPerWeek,
      });
    } catch {
      throw new RoadmapServiceError(502, 'The AI returned an invalid roadmap. Please try again.');
    }

    return database.transaction(() => {
      const roadmapId = database.prepare(`
        INSERT INTO skill_roadmaps (
          user_id, title, goal, subject, experience_level,
          duration_weeks, hours_per_week, experience
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        output.title,
        request.goal,
        request.subject,
        request.experienceLevel,
        request.durationWeeks,
        request.hoursPerWeek,
        request.experience
      ).lastInsertRowid;

      const insertModule = database.prepare(`
        INSERT INTO roadmap_modules (
          roadmap_id, user_id, title, description, week_number,
          week_theme, weekly_goal, module_order, estimated_hours
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      const insertTopic = database.prepare(`
        INSERT INTO roadmap_topics (
          roadmap_id, module_id, user_id, title, description, estimated_hours,
          topic_order, resource_url, resource_label
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      output.weeks.forEach((week) => {
        week.modules.forEach((module, moduleIndex) => {
          const moduleId = insertModule.run(
            roadmapId,
            userId,
            module.title,
            module.description,
            week.week_number,
            week.theme,
            week.weekly_goal,
            moduleIndex + 1,
            module.estimated_hours
          ).lastInsertRowid;
          module.topics.forEach((topic, topicIndex) => {
            insertTopic.run(
              roadmapId,
              moduleId,
              userId,
              topic.title,
              topic.description,
              topic.estimated_hours,
              topicIndex + 1,
              topic.resource_url,
              topic.resource_label
            );
          });
        });
      });
      return getRoadmap(userId, roadmapId);
    })();
  }

  function list(userId) {
    return database.prepare(`
      SELECT r.id, r.title, r.goal, r.subject, r.experience_level,
        r.duration_weeks, r.hours_per_week, r.overall_progress,
        r.created_at, r.updated_at,
        COUNT(t.id) AS topic_count,
        SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed_topic_count
      FROM skill_roadmaps r
      LEFT JOIN roadmap_topics t
        ON t.roadmap_id = r.id AND t.user_id = r.user_id
      WHERE r.user_id = ?
      GROUP BY r.id
      ORDER BY r.updated_at DESC, r.id DESC
      LIMIT 100
    `).all(userId);
  }

  function getRoadmap(userId, roadmapId) {
    const roadmap = database.prepare(`
      SELECT id, title, goal, subject, experience_level, duration_weeks,
        hours_per_week, experience, overall_progress, created_at, updated_at
      FROM skill_roadmaps WHERE id = ? AND user_id = ?
    `).get(roadmapId, userId);
    if (!roadmap) throw new RoadmapServiceError(404, 'Roadmap not found.');

    const modules = database.prepare(`
      SELECT id, week_number, week_theme, weekly_goal, title, description,
        estimated_hours, progress_percent, module_order, created_at, updated_at
      FROM roadmap_modules
      WHERE roadmap_id = ? AND user_id = ?
      ORDER BY week_number, module_order
    `).all(roadmapId, userId);
    const topics = database.prepare(`
      SELECT id, module_id, title, description, estimated_hours, status,
        topic_order, resource_url, resource_label, created_at, updated_at
      FROM roadmap_topics
      WHERE roadmap_id = ? AND user_id = ?
      ORDER BY module_id, topic_order
    `).all(roadmapId, userId);
    const topicsByModule = new Map();
    topics.forEach((topic) => {
      if (!topicsByModule.has(topic.module_id)) topicsByModule.set(topic.module_id, []);
      topicsByModule.get(topic.module_id).push(topic);
    });
    const weeksByNumber = new Map();
    modules.forEach((module) => {
      if (!weeksByNumber.has(module.week_number)) {
        weeksByNumber.set(module.week_number, {
          weekNumber: module.week_number,
          theme: module.week_theme,
          weeklyGoal: module.weekly_goal,
          modules: [],
        });
      }
      weeksByNumber.get(module.week_number).modules.push({
        ...module,
        topics: topicsByModule.get(module.id) || [],
      });
    });
    return { ...roadmap, weeks: [...weeksByNumber.values()] };
  }

  function remove(userId, roadmapId) {
    return database.prepare(
      'DELETE FROM skill_roadmaps WHERE id = ? AND user_id = ?'
    ).run(roadmapId, userId).changes === 1;
  }

  function updateTopic(userId, topicId, status) {
    return database.transaction(() => {
      const topic = database.prepare(`
        SELECT id, roadmap_id, module_id
        FROM roadmap_topics WHERE id = ? AND user_id = ?
      `).get(topicId, userId);
      if (!topic) throw new RoadmapServiceError(404, 'Roadmap topic not found.');

      database.prepare(`
        UPDATE roadmap_topics SET status = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?
      `).run(status, topicId, userId);

      database.prepare(`
        UPDATE roadmap_modules
        SET progress_percent = (
          SELECT CASE WHEN COUNT(*) = 0 THEN 0
            ELSE ROUND(100.0 * SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) / COUNT(*), 2)
            END
          FROM roadmap_topics WHERE module_id = roadmap_modules.id AND user_id = ?
        ), updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?
      `).run(userId, topic.module_id, userId);

      database.prepare(`
        UPDATE skill_roadmaps
        SET overall_progress = (
          SELECT CASE WHEN COUNT(*) = 0 THEN 0
            ELSE ROUND(100.0 * SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) / COUNT(*), 2)
            END
          FROM roadmap_topics WHERE roadmap_id = skill_roadmaps.id AND user_id = ?
        ), updated_at = CURRENT_TIMESTAMP
        WHERE id = ? AND user_id = ?
      `).run(userId, topic.roadmap_id, userId);

      return getRoadmap(userId, topic.roadmap_id);
    })();
  }

  function getAdaptiveSuggestions(userId, roadmapId) {
    const roadmap = database.prepare(`
      SELECT id FROM skill_roadmaps WHERE id = ? AND user_id = ?
    `).get(roadmapId, userId);
    if (!roadmap) throw new RoadmapServiceError(404, 'Roadmap not found.');

    const weakConcepts = database.prepare(`
      SELECT concept_tag, topic, mastery_score, correct_count, wrong_count
      FROM concept_mastery
      WHERE user_id = ? AND mastery_level = 'weak'
      ORDER BY updated_at DESC
    `).all(userId);
    const topics = database.prepare(`
      SELECT id, title, description, module_id, status
      FROM roadmap_topics WHERE roadmap_id = ? AND user_id = ?
      ORDER BY module_id, topic_order
    `).all(roadmapId, userId);
    const suggestions = [];

    weakConcepts.forEach((concept) => {
      const normalizedConcept = normalizeText(`${concept.concept_tag} ${concept.topic}`);
      const matches = topics.filter((topic) =>
        isRelatedTopic(
          normalizeText(concept.concept_tag),
          normalizeText(`${topic.title} ${topic.description}`)
        ) ||
        isRelatedTopic(normalizedConcept, normalizeText(`${topic.title} ${topic.description}`))
      );
      matches.forEach((topic) => {
        suggestions.push({
          concept: concept.concept_tag,
          topic: topic.title,
          topicId: topic.id,
          topicStatus: topic.status,
          masteryScore: concept.mastery_score,
          recommendation: `Review "${topic.title}" and take a targeted quiz on ${concept.concept_tag}.`,
          action: {
            type: 'generate_quiz',
            sourceType: 'weak_concepts',
            topic: concept.concept_tag,
          },
        });
      });
    });
    return suggestions;
  }

  return {
    generate,
    getAdaptiveSuggestions,
    getRoadmap,
    list,
    remove,
    updateTopic,
  };
}

function normalizeText(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function isRelatedTopic(concept, topic) {
  if (!concept || !topic) return false;
  if (concept === topic || concept.includes(topic) || topic.includes(concept)) return true;
  const conceptTokens = new Set(concept.split(' ').filter((token) => token.length > 2));
  const topicTokens = new Set(topic.split(' ').filter((token) => token.length > 2));
  let shared = 0;
  conceptTokens.forEach((token) => {
    if (topicTokens.has(token)) shared++;
  });
  return shared >= 2 && shared / Math.max(conceptTokens.size, topicTokens.size) >= 0.5;
}

function isBoundedText(value, minimum, maximum) {
  return typeof value === 'string' &&
    value.trim().length >= minimum &&
    value.trim().length <= maximum;
}

module.exports = {
  EXPERIENCE_LEVELS,
  MAX_HOURS_PER_WEEK,
  MAX_WEEKS,
  RESOURCE_LINKS,
  RoadmapServiceError,
  createRoadmapService,
  isRelatedTopic,
  validateRoadmapRequest,
  validateTopicStatus,
};
