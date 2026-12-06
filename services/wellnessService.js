const {
  generateAILabResponse,
  validateAILabOutput,
} = require('./aiService');

const MOODS = ['Happy', 'Motivated', 'Relaxed', 'Tired', 'Stressed', 'Overwhelmed'];
const CATEGORIES = ['physical', 'mental', 'both'];
const REMINDER_INTERVALS = [15, 30, 60, 90, 120];

const ACTIVITIES = [
  {
    id: 'desk-stretch',
    category: 'physical',
    title: 'Gentle desk stretch',
    durationMinutes: 3,
    instructions: [
      'Sit or stand comfortably and let your shoulders rest.',
      'Slowly roll your shoulders forward three times, then backward three times.',
      'Gently turn your head to look left and right without forcing the movement.',
    ],
    safety: 'Stop if anything feels painful or uncomfortable.',
    accessibility: 'All movements are optional; you can do only the shoulder rolls or simply rest.',
  },
  {
    id: 'eye-rest',
    category: 'physical',
    title: 'Screen break',
    durationMinutes: 2,
    instructions: [
      'Look away from your screen at a comfortable point in the distance.',
      'Blink naturally and relax your jaw and shoulders.',
      'Return to your task when you feel ready.',
    ],
    safety: 'Keep your eyes open if closing them feels uncomfortable.',
    accessibility: 'This activity can be done seated and does not require changing position.',
  },
  {
    id: 'grounding-pause',
    category: 'mental',
    title: 'Notice your surroundings',
    durationMinutes: 2,
    instructions: [
      'Pause and notice one thing you can see, one thing you can hear, and one thing you can feel.',
      'Name each observation silently or aloud, without judging it.',
      'Take a comfortable moment before returning to your day.',
    ],
    safety: 'Skip any prompt that does not feel comfortable.',
    accessibility: 'You can name fewer observations, keep your eyes open, or simply pause quietly.',
  },
  {
    id: 'comfortable-breath',
    category: 'mental',
    title: 'Comfortable breathing pause',
    durationMinutes: 1,
    instructions: [
      'Settle into a comfortable position and breathe in your usual way.',
      'Notice one or two breaths without trying to change them.',
      'Stop whenever you wish and continue with your day.',
    ],
    safety: 'Do not hold or force your breath. Stop if you feel dizzy or uncomfortable.',
    accessibility: 'You may keep your eyes open, skip breath focus, and use a quiet pause instead.',
  },
];

class WellnessServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function createWellnessService({
  database = require('../db/database'),
  generateResponse = generateAILabResponse,
} = {}) {
  function getProfile(userId) {
    return database.prepare(`
      SELECT user_id, wellness_goal, preferred_category, created_at, updated_at
      FROM wellness_profiles WHERE user_id = ?
    `).get(userId) || null;
  }

  function saveProfile(userId, input) {
    database.prepare(`
      INSERT INTO wellness_profiles (user_id, wellness_goal, preferred_category)
      VALUES (?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        wellness_goal = excluded.wellness_goal,
        preferred_category = excluded.preferred_category,
        updated_at = CURRENT_TIMESTAMP
    `).run(userId, input.wellnessGoal.trim(), input.preferredCategory);
    return getProfile(userId);
  }

  function getReminders(userId) {
    return database.prepare(`
      SELECT user_id, enabled, category, interval_minutes, quiet_start, quiet_end, updated_at
      FROM wellness_reminders WHERE user_id = ?
    `).get(userId) || {
      user_id: userId,
      enabled: 0,
      category: 'physical',
      interval_minutes: 60,
      quiet_start: '22:00',
      quiet_end: '08:00',
      updated_at: null,
    };
  }

  function saveReminders(userId, input) {
    database.prepare(`
      INSERT INTO wellness_reminders
        (user_id, enabled, category, interval_minutes, quiet_start, quiet_end)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        enabled = excluded.enabled,
        category = excluded.category,
        interval_minutes = excluded.interval_minutes,
        quiet_start = excluded.quiet_start,
        quiet_end = excluded.quiet_end,
        updated_at = CURRENT_TIMESTAMP
    `).run(
      userId,
      input.enabled ? 1 : 0,
      input.category,
      input.intervalMinutes,
      input.quietStart,
      input.quietEnd
    );
    return getReminders(userId);
  }

  function addLog(userId, input) {
    const result = database.prepare(`
      INSERT INTO wellness_logs (user_id, mood, journal_text)
      VALUES (?, ?, ?)
    `).run(userId, input.mood, input.journalText.trim());
    return database.prepare(`
      SELECT id, mood, journal_text, created_at
      FROM wellness_logs WHERE id = ? AND user_id = ?
    `).get(result.lastInsertRowid, userId);
  }

  function getWeeklyMood(userId) {
    return database.prepare(`
      SELECT date(created_at) AS date, mood, COUNT(*) AS count
      FROM wellness_logs
      WHERE user_id = ? AND created_at >= datetime('now', '-6 days', 'start of day')
      GROUP BY date(created_at), mood
      ORDER BY date(created_at), mood
    `).all(userId);
  }

  function wipeWellnessData(userId) {
    return database.transaction(() => {
      const logs = database.prepare(
        'DELETE FROM wellness_logs WHERE user_id = ?'
      ).run(userId).changes;
      const profiles = database.prepare(
        'DELETE FROM wellness_profiles WHERE user_id = ?'
      ).run(userId).changes;
      const reminders = database.prepare(
        'DELETE FROM wellness_reminders WHERE user_id = ?'
      ).run(userId).changes;
      return { logs, profiles, reminders };
    })();
  }

  async function companion(userId, message) {
    void userId;
    if (/\b(overwhelmed|can't cope|cannot cope|too much|hopeless|hurt myself|self[- ]harm|suicid|want to die)\b/i.test(message)) {
      return {
        supportive_response: 'I am sorry you are facing something this difficult. You deserve support, and you do not have to handle this alone.',
        suggested_next_step: 'Please reach out to someone you trust or a qualified professional. If you might be in immediate danger, contact local emergency services.',
      };
    }

    const output = await generateResponse({
      toolType: 'wellness-companion',
      sourceText: `Student message (the only personal context for this response):\n${message}`,
      question: 'Acknowledge the message warmly, avoid assumptions, and offer one gentle optional everyday next step.',
    });
    try {
      return validateAILabOutput('wellness-companion', output);
    } catch {
      throw new WellnessServiceError(
        502,
        'The wellbeing companion could not create a safe response. Please try again.'
      );
    }
  }

  return {
    addLog,
    companion,
    getProfile,
    getReminders,
    getWeeklyMood,
    saveProfile,
    saveReminders,
    wipeWellnessData,
  };
}

function validateProfile(body) {
  if (!isPlainObject(body) ||
      Object.keys(body).some((key) => !['wellnessGoal', 'preferredCategory'].includes(key))) {
    return 'Profile contains unsupported fields.';
  }
  if (typeof body.wellnessGoal !== 'string' || body.wellnessGoal.length > 500) {
    return 'Wellbeing goal must be 500 characters or fewer.';
  }
  if (!CATEGORIES.includes(body.preferredCategory)) {
    return 'Choose physical, mental, or both as the preferred category.';
  }
  return null;
}

function validateReminders(body) {
  if (!isPlainObject(body) ||
      Object.keys(body).some((key) => ![
        'enabled', 'category', 'intervalMinutes', 'quietStart', 'quietEnd',
      ].includes(key))) {
    return 'Reminder settings contain unsupported fields.';
  }
  if (typeof body.enabled !== 'boolean') return 'Reminder enabled must be true or false.';
  if (!CATEGORIES.includes(body.category)) return 'Choose a valid reminder category.';
  if (!REMINDER_INTERVALS.includes(body.intervalMinutes)) {
    return 'Choose a reminder interval between 15 and 120 minutes.';
  }
  if (!isValidTime(body.quietStart) || !isValidTime(body.quietEnd)) {
    return 'Quiet hours must use a valid 24-hour time such as 22:00.';
  }
  return null;
}

function validateLog(body) {
  if (!isPlainObject(body) ||
      Object.keys(body).some((key) => !['mood', 'journalText'].includes(key))) {
    return 'Check-in contains unsupported fields.';
  }
  if (!MOODS.includes(body.mood)) return 'Choose one of the available mood options.';
  if (body.journalText !== undefined &&
      (typeof body.journalText !== 'string' || body.journalText.length > 2000)) {
    return 'Journal text must be 2,000 characters or fewer.';
  }
  return null;
}

function validateCompanion(body) {
  if (!isPlainObject(body) || Object.keys(body).some((key) => key !== 'message')) {
    return 'Companion request contains unsupported fields.';
  }
  if (typeof body.message !== 'string' || !body.message.trim() ||
      body.message.length > 2000) {
    return 'Enter a message of up to 2,000 characters.';
  }
  return null;
}

function isValidTime(value) {
  return typeof value === 'string' &&
    /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

module.exports = {
  ACTIVITIES,
  CATEGORIES,
  MOODS,
  REMINDER_INTERVALS,
  WellnessServiceError,
  createWellnessService,
  validateCompanion,
  validateLog,
  validateProfile,
  validateReminders,
};
