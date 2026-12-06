const crypto = require('crypto');
const db = require('../db/database');

const resourceCatalog = {
  mdn: { label: 'Official Documentation', url: 'https://developer.mozilla.org/' },
  react: { label: 'Official Documentation', url: 'https://react.dev/' },
  android: { label: 'Official Documentation', url: 'https://developer.android.com/' },
  python: { label: 'Official Documentation', url: 'https://docs.python.org/' },
  freecodecamp: { label: 'Interactive Platform', url: 'https://www.freecodecamp.org/' },
  github: { label: 'Search / Reference Portal', url: 'https://github.com/' },
  w3schools: { label: 'Interactive Platform', url: 'https://www.w3schools.com/' },
};

function mapTopic(row) {
  let resourceKeys;
  try {
    resourceKeys = JSON.parse(row.resource_json);
  } catch {
    throw new Error('Stored roadmap resources are invalid.');
  }
  if (!Array.isArray(resourceKeys) || resourceKeys.some((key) => !resourceCatalog[key])) {
    throw new Error('Stored roadmap resources are invalid.');
  }
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    estimatedMinutes: row.estimated_minutes,
    status: row.status,
    resources: resourceKeys.map((key) => ({ ...resourceCatalog[key] })),
  };
}

function getRoadmap(roadmapId, userId) {
  const roadmap = db.prepare(`
    SELECT id, skill, title, current_level, goal, daily_time, duration, duration_weeks,
      preferred_resources, progress_percent, created_at, updated_at
    FROM skill_roadmaps WHERE id = ? AND user_id = ?
  `).get(roadmapId, userId);
  if (!roadmap) return null;
  const modules = db.prepare(`
    SELECT id, module_order, week_number, title, objective, progress_percent
    FROM roadmap_modules
    WHERE roadmap_id = ? AND user_id = ?
    ORDER BY module_order
  `).all(roadmapId, userId);
  const topics = db.prepare(`
    SELECT id, module_id, topic_order, title, description, estimated_minutes, resource_json, status
    FROM roadmap_topics
    WHERE roadmap_id = ? AND user_id = ?
    ORDER BY module_id, topic_order
  `).all(roadmapId, userId);
  const topicsByModule = new Map();
  for (const row of topics) {
    const list = topicsByModule.get(row.module_id) || [];
    list.push(mapTopic(row));
    topicsByModule.set(row.module_id, list);
  }
  return {
    id: roadmap.id,
    skill: roadmap.skill,
    title: roadmap.title,
    currentLevel: roadmap.current_level,
    goal: roadmap.goal,
    dailyTime: roadmap.daily_time,
    duration: roadmap.duration,
    durationWeeks: roadmap.duration_weeks,
    preferredResources: roadmap.preferred_resources,
    progressPercent: roadmap.progress_percent,
    createdAt: roadmap.created_at,
    updatedAt: roadmap.updated_at,
    modules: modules.map((module) => ({
      id: module.id,
      order: module.module_order,
      week: module.week_number,
      title: module.title,
      objective: module.objective,
      progressPercent: module.progress_percent,
      topics: topicsByModule.get(module.id) || [],
    })),
  };
}

function createRoadmap({ userId, preferences, plan, durationWeeks }) {
  const roadmapId = crypto.randomUUID();
  const save = db.transaction(() => {
    db.prepare(`
      INSERT INTO skill_roadmaps
        (id, user_id, skill, title, current_level, goal, daily_time, duration, duration_weeks, preferred_resources)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      roadmapId,
      userId,
      preferences.skill,
      plan.title,
      preferences.currentLevel,
      preferences.goal,
      preferences.dailyTime,
      preferences.duration,
      durationWeeks,
      preferences.preferredResources
    );
    const saveModule = db.prepare(`
      INSERT INTO roadmap_modules (id, roadmap_id, user_id, module_order, week_number, title, objective)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const saveTopic = db.prepare(`
      INSERT INTO roadmap_topics
        (id, roadmap_id, module_id, user_id, topic_order, title, description, estimated_minutes, resource_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    plan.modules.forEach((module, moduleIndex) => {
      const moduleId = crypto.randomUUID();
      saveModule.run(
        moduleId,
        roadmapId,
        userId,
        moduleIndex + 1,
        module.week_number,
        module.title,
        module.objective
      );
      module.topics.forEach((topic, topicIndex) => {
        saveTopic.run(
          crypto.randomUUID(),
          roadmapId,
          moduleId,
          userId,
          topicIndex + 1,
          topic.title,
          topic.description,
          topic.estimated_minutes,
          JSON.stringify(topic.resource_keys)
        );
      });
    });
  });
  save();
  return getRoadmap(roadmapId, userId);
}

function listRoadmaps(userId) {
  const rows = db.prepare(`
    SELECT r.id, r.skill, r.title, r.current_level, r.goal, r.duration, r.progress_percent,
      r.created_at, r.updated_at, COUNT(t.id) AS topic_count,
      SUM(CASE WHEN t.status = 'completed' THEN 1 ELSE 0 END) AS completed_topics
    FROM skill_roadmaps r
    LEFT JOIN roadmap_topics t ON t.roadmap_id = r.id AND t.user_id = r.user_id
    WHERE r.user_id = ?
    GROUP BY r.id
    ORDER BY r.updated_at DESC, r.created_at DESC
    LIMIT 100
  `).all(userId);
  return rows.map((row) => ({
    id: row.id,
    skill: row.skill,
    title: row.title,
    currentLevel: row.current_level,
    goal: row.goal,
    duration: row.duration,
    progressPercent: row.progress_percent,
    topicCount: row.topic_count,
    completedTopics: row.completed_topics || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

function updateTopicProgress(roadmapId, topicId, userId, status) {
  const topic = db.prepare(`
    SELECT id FROM roadmap_topics
    WHERE id = ? AND roadmap_id = ? AND user_id = ?
  `).get(topicId, roadmapId, userId);
  if (!topic) return null;

  const update = db.transaction(() => {
    db.prepare(`
      UPDATE roadmap_topics SET status = ?
      WHERE id = ? AND roadmap_id = ? AND user_id = ?
    `).run(status, topicId, roadmapId, userId);
    db.prepare(`
      UPDATE roadmap_modules
      SET progress_percent = (
        SELECT COALESCE(ROUND(100.0 * SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) / COUNT(*)), 0)
        FROM roadmap_topics WHERE module_id = roadmap_modules.id AND roadmap_id = ? AND user_id = ?
      )
      WHERE roadmap_id = ? AND user_id = ?
    `).run(roadmapId, userId, roadmapId, userId);
    db.prepare(`
      UPDATE skill_roadmaps
      SET progress_percent = (
        SELECT COALESCE(ROUND(100.0 * SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) / COUNT(*)), 0)
        FROM roadmap_topics WHERE roadmap_id = ? AND user_id = ?
      ), updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ?
    `).run(roadmapId, userId, roadmapId, userId);
  });
  update();
  return getRoadmap(roadmapId, userId);
}

function deleteRoadmap(roadmapId, userId) {
  return db.prepare('DELETE FROM skill_roadmaps WHERE id = ? AND user_id = ?')
    .run(roadmapId, userId).changes > 0;
}

function getAdaptiveSuggestions(roadmapId, userId) {
  const roadmap = db.prepare('SELECT id FROM skill_roadmaps WHERE id = ? AND user_id = ?')
    .get(roadmapId, userId);
  if (!roadmap) return null;
  const rows = db.prepare(`
    SELECT c.concept_tag, c.topic AS weak_topic, t.id AS topic_id, t.title AS roadmap_topic,
      m.id AS module_id, m.title AS module_title
    FROM concept_mastery c
    JOIN roadmap_topics t ON t.roadmap_id = ? AND t.user_id = c.user_id
    JOIN roadmap_modules m ON m.id = t.module_id AND m.roadmap_id = t.roadmap_id AND m.user_id = t.user_id
    WHERE c.user_id = ? AND c.status = 'weak'
      AND (
        lower(t.title) LIKE '%' || lower(c.concept_tag) || '%'
        OR lower(c.concept_tag) LIKE '%' || lower(t.title) || '%'
        OR lower(t.description) LIKE '%' || lower(c.concept_tag) || '%'
      )
    ORDER BY c.updated_at DESC, m.module_order, t.topic_order
  `).all(roadmapId, userId);
  return rows.map((row) => ({
    concept: row.concept_tag,
    relatedTopic: row.weak_topic,
    topicId: row.topic_id,
    roadmapTopic: row.roadmap_topic,
    moduleId: row.module_id,
    moduleTitle: row.module_title,
    reason: `Your recent quiz results marked ${row.concept_tag} as a topic to revisit.`,
    quizAction: { sourceType: 'weak-concepts', concept: row.concept_tag },
  }));
}

module.exports = {
  createRoadmap,
  deleteRoadmap,
  getAdaptiveSuggestions,
  getRoadmap,
  listRoadmaps,
  updateTopicProgress,
};
