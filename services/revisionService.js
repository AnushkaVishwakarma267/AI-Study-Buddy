const INTERVALS = [1, 3, 7, 14];
const MAX_SCHEDULE_DAYS = 365;
const MAX_NEW_TASKS_PER_GENERATION = 30;

class RevisionServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createRevisionService({ database = require('../db/database') } = {}) {
  function generate(userId) {
    return database.transaction(() => {
      const activePlan = database.prepare(`
        SELECT id, status, created_at, updated_at
        FROM revision_plans WHERE user_id = ? AND status = 'active'
      `).get(userId);
      const sources = getEligibleSources(userId)
        .filter((source) =>
          !hasPendingSource(userId, source.source_type, source.source_id) &&
          !hasCompletedFinalReview(userId, source.source_type, source.source_id)
        )
        .slice(0, MAX_NEW_TASKS_PER_GENERATION);
      if (!sources.length) {
        if (activePlan && !hasPendingPlanTasks(userId, activePlan.id)) {
          database.prepare(`
            UPDATE revision_plans SET status = 'completed', updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND user_id = ?
          `).run(activePlan.id, userId);
          return { plan: null, added: 0 };
        }
        return { plan: activePlan ? getPlan(userId, activePlan.id) : null, added: 0 };
      }

      let plan = activePlan;
      if (!plan) {
        const planId = database.prepare(`
          INSERT INTO revision_plans (user_id) VALUES (?)
        `).run(userId).lastInsertRowid;
        plan = database.prepare(`
          SELECT id, status, created_at, updated_at
          FROM revision_plans WHERE id = ? AND user_id = ?
        `).get(planId, userId);
      }

      const insert = database.prepare(`
        INSERT INTO revision_tasks (
          plan_id, user_id, source_type, source_id, concept_mastery_id,
          quiz_id, quiz_attempt_id, roadmap_topic_id, history_id,
          title, detail, scheduled_date, interval_days
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
      let added = 0;
      const scheduleDate = addDays(utcToday(), INTERVALS[0]);
      for (const source of sources) {
        insert.run(
          plan.id,
          userId,
          source.source_type,
          source.source_id,
          source.concept_mastery_id,
          source.quiz_id,
          source.quiz_attempt_id,
          source.roadmap_topic_id,
          source.history_id,
          source.title.slice(0, 250),
          source.detail.slice(0, 2000),
          scheduleDate,
          INTERVALS[0]
        );
        added++;
      }
      if (!added && !hasPendingPlanTasks(userId, plan.id)) {
        database.prepare(`
          UPDATE revision_plans SET status = 'completed', updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ?
        `).run(plan.id, userId);
        return { plan: null, added: 0 };
      }
      return { plan: getPlan(userId, plan.id), added };
    })();
  }

  function list(userId) {
    const today = utcToday();
    const tasks = database.prepare(`
      SELECT id, plan_id, source_type, source_id, concept_mastery_id, quiz_id,
        quiz_attempt_id, roadmap_topic_id, history_id, title, detail,
        scheduled_date, interval_days, status, completed_at, created_at, updated_at
      FROM revision_tasks
      WHERE user_id = ?
      ORDER BY
        CASE WHEN status = 'pending' AND scheduled_date <= ? THEN 0
             WHEN status = 'pending' THEN 1 ELSE 2 END,
        scheduled_date, id
      LIMIT 500
    `).all(userId, today).map((task) => ({
      ...task,
      practiceAction: task.source_type === 'weak_concept'
        ? { type: 'generate_quiz', sourceType: 'weak_concepts', conceptId: task.concept_mastery_id }
        : task.source_type === 'roadmap_topic'
          ? { type: 'open_roadmap_topic', topicId: task.roadmap_topic_id }
          : task.source_type === 'ai_lab_notes'
            ? { type: 'generate_quiz', sourceType: 'notes', historyId: task.history_id }
            : { type: 'open_quiz_attempt', attemptId: task.quiz_attempt_id, quizId: task.quiz_id },
    }));
    return {
      due: tasks.filter((task) => task.status === 'pending' && task.scheduled_date <= today),
      upcoming: tasks.filter((task) => task.status === 'pending' && task.scheduled_date > today),
      completed: tasks.filter((task) => task.status === 'completed'),
    };
  }

  function updateTask(userId, taskId, input) {
    return database.transaction(() => {
      const task = database.prepare(`
        SELECT * FROM revision_tasks WHERE id = ? AND user_id = ?
      `).get(taskId, userId);
      if (!task) throw new RevisionServiceError(404, 'Revision task not found.');
      if (task.status !== 'pending') {
        throw new RevisionServiceError(409, 'Only pending revision tasks can be updated.');
      }

      if (input.scheduledDate) {
        const today = utcToday();
        const maximum = addDays(today, MAX_SCHEDULE_DAYS);
        if (input.scheduledDate < today || input.scheduledDate > maximum) {
          throw new RevisionServiceError(
            400,
            `Choose a date from today through ${maximum}.`
          );
        }
        database.prepare(`
          UPDATE revision_tasks
          SET scheduled_date = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ? AND status = 'pending'
        `).run(input.scheduledDate, taskId, userId);
        touchPlan(userId, task.plan_id);
      } else {
        database.prepare(`
          UPDATE revision_tasks
          SET status = 'completed', completed_at = CURRENT_TIMESTAMP,
            updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ? AND status = 'pending'
        `).run(taskId, userId);

        const nextInterval = nextIntervalDays(task.interval_days);
        if (nextInterval) {
          const nextDate = addDays(utcToday(), nextInterval);
          insertNextReview(task, nextInterval, nextDate);
        }
        if (!hasPendingPlanTasks(userId, task.plan_id)) {
          database.prepare(`
            UPDATE revision_plans SET status = 'completed', updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND user_id = ?
          `).run(task.plan_id, userId);
        } else {
          touchPlan(userId, task.plan_id);
        }
      }
      return getTask(userId, taskId);
    })();
  }

  function getEligibleSources(userId) {
    const weakConcepts = database.prepare(`
      SELECT id, concept_tag, topic, correct_count, wrong_count
      FROM concept_mastery
      WHERE user_id = ? AND mastery_level = 'weak'
      ORDER BY updated_at DESC
      LIMIT 100
    `).all(userId).map((row) => ({
      source_type: 'weak_concept',
      source_id: row.id,
      concept_mastery_id: row.id,
      quiz_id: null,
      quiz_attempt_id: null,
      roadmap_topic_id: null,
      history_id: null,
      title: `Review ${row.concept_tag}`,
      detail: `${row.topic}; ${row.correct_count} correct and ${row.wrong_count} incorrect answers recorded.`,
    }));
    const quizAttempts = database.prepare(`
      SELECT a.id, a.quiz_id, a.wrong_count, a.created_at, q.topic
      FROM quiz_attempts a
      JOIN generated_quizzes q ON q.id = a.quiz_id AND q.user_id = a.user_id
      WHERE a.user_id = ? AND a.wrong_count > 0
        AND a.created_at >= datetime('now', '-30 days')
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 30
    `).all(userId).map((row) => ({
      source_type: 'quiz_attempt',
      source_id: row.id,
      concept_mastery_id: null,
      quiz_id: row.quiz_id,
      quiz_attempt_id: row.id,
      roadmap_topic_id: null,
      history_id: null,
      title: `Review quiz: ${row.topic}`,
      detail: `${row.wrong_count} incorrect answer${row.wrong_count === 1 ? '' : 's'} in a recent attempt.`,
    }));
    const roadmapTopics = database.prepare(`
      SELECT t.id, t.title, t.description, r.subject
      FROM roadmap_topics t
      JOIN skill_roadmaps r ON r.id = t.roadmap_id AND r.user_id = t.user_id
      WHERE t.user_id = ? AND t.status IN ('not_started', 'in_progress')
      ORDER BY t.updated_at DESC, t.id DESC
      LIMIT 100
    `).all(userId).map((row) => ({
      source_type: 'roadmap_topic',
      source_id: row.id,
      concept_mastery_id: null,
      quiz_id: null,
      quiz_attempt_id: null,
      roadmap_topic_id: row.id,
      history_id: null,
      title: `Study ${row.title}`,
      detail: `${row.subject}: ${row.description}`,
    }));
    const notes = database.prepare(`
      SELECT id, input_summary, output_json
      FROM ai_lab_history
      WHERE user_id = ? AND tool_type = 'generate-notes'
      ORDER BY created_at DESC, id DESC
      LIMIT 50
    `).all(userId).map((row) => {
      let title = row.input_summary || 'Saved study notes';
      try {
        const parsed = JSON.parse(row.output_json);
        if (typeof parsed.title === 'string' && parsed.title.trim()) title = parsed.title;
      } catch {
        // Keep the stored input summary as a safe fallback label.
      }
      return {
        source_type: 'ai_lab_notes',
        source_id: row.id,
        concept_mastery_id: null,
        quiz_id: null,
        quiz_attempt_id: null,
        roadmap_topic_id: null,
        history_id: row.id,
        title: `Review notes: ${title}`,
        detail: 'Revisit your saved AI Lab notes and recall the main ideas before checking them.',
      };
    });
    return [...weakConcepts, ...quizAttempts, ...roadmapTopics, ...notes];
  }

  function insertNextReview(task, intervalDays, scheduledDate) {
    database.prepare(`
      INSERT INTO revision_tasks (
        plan_id, user_id, source_type, source_id, concept_mastery_id,
        quiz_id, quiz_attempt_id, roadmap_topic_id, history_id,
        title, detail, scheduled_date, interval_days
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      task.plan_id,
      task.user_id,
      task.source_type,
      task.source_id,
      task.concept_mastery_id,
      task.quiz_id,
      task.quiz_attempt_id,
      task.roadmap_topic_id,
      task.history_id,
      task.title,
      task.detail,
      scheduledDate,
      intervalDays
    );
  }

  function getTask(userId, taskId) {
    return database.prepare(`
      SELECT id, plan_id, source_type, source_id, title, detail,
        scheduled_date, interval_days, status, completed_at, created_at, updated_at
      FROM revision_tasks WHERE id = ? AND user_id = ?
    `).get(taskId, userId);
  }

  function getPlan(userId, planId) {
    const plan = database.prepare(`
      SELECT id, status, created_at, updated_at
      FROM revision_plans WHERE id = ? AND user_id = ?
    `).get(planId, userId);
    return plan ? {
      ...plan,
      taskCount: database.prepare(`
        SELECT COUNT(*) AS count FROM revision_tasks
        WHERE plan_id = ? AND user_id = ?
      `).get(planId, userId).count,
    } : null;
  }

  function hasPendingSource(userId, sourceType, sourceId) {
    return Boolean(database.prepare(`
      SELECT 1 FROM revision_tasks
      WHERE user_id = ? AND source_type = ? AND source_id = ? AND status = 'pending'
    `).get(userId, sourceType, sourceId));
  }

  function hasCompletedFinalReview(userId, sourceType, sourceId) {
    return Boolean(database.prepare(`
      SELECT 1 FROM revision_tasks
      WHERE user_id = ? AND source_type = ? AND source_id = ?
        AND status = 'completed' AND interval_days = 14
    `).get(userId, sourceType, sourceId));
  }

  function hasPendingPlanTasks(userId, planId) {
    return Boolean(database.prepare(`
      SELECT 1 FROM revision_tasks
      WHERE user_id = ? AND plan_id = ? AND status = 'pending'
    `).get(userId, planId));
  }

  function touchPlan(userId, planId) {
    database.prepare(`
      UPDATE revision_plans SET updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ?
    `).run(planId, userId);
  }

  return { generate, list, updateTask };
}

function validateTaskUpdate(body) {
  if (!isPlainObject(body)) return 'Revision task update must be an object.';
  const keys = Object.keys(body);
  if (keys.length !== 1 || !['status', 'scheduledDate'].includes(keys[0])) {
    return 'Choose either completion or a new scheduled date.';
  }
  if ('status' in body && body.status !== 'completed') {
    return 'Revision task status can only be set to completed.';
  }
  if ('scheduledDate' in body &&
      (typeof body.scheduledDate !== 'string' || !isValidDate(body.scheduledDate))) {
    return 'Enter a valid scheduled date in YYYY-MM-DD format.';
  }
  return null;
}

function nextIntervalDays(current) {
  const index = INTERVALS.indexOf(current);
  return index >= 0 && index < INTERVALS.length - 1 ? INTERVALS[index + 1] : null;
}

function utcToday() {
  return new Date().toISOString().slice(0, 10);
}

function addDays(date, days) {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

module.exports = {
  INTERVALS,
  MAX_SCHEDULE_DAYS,
  RevisionServiceError,
  addDays,
  createRevisionService,
  nextIntervalDays,
  validateTaskUpdate,
};
