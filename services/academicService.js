const db = require('../db/database');

function getOverview(userId) {
  const summary = db.prepare(`
    SELECT COUNT(*) AS total_tests, AVG(percentage) AS average_score
    FROM quiz_attempts WHERE user_id = ?
  `).get(userId);
  const scoreTrend = db.prepare(`
    SELECT a.id, q.title, q.topic, a.score, a.total, a.percentage, a.submitted_at
    FROM quiz_attempts a
    JOIN generated_quizzes q ON q.id = a.quiz_id AND q.user_id = a.user_id
    WHERE a.user_id = ?
    ORDER BY a.submitted_at DESC, a.rowid DESC
    LIMIT 12
  `).all(userId).reverse().map((row) => ({
    attemptId: row.id,
    title: row.title,
    topic: row.topic,
    score: row.score,
    total: row.total,
    percentage: Number(row.percentage),
    submittedAt: row.submitted_at,
  }));
  const concepts = db.prepare(`
    SELECT concept_tag, topic, correct_count, wrong_count, consecutive_correct, status, updated_at
    FROM concept_mastery
    WHERE user_id = ?
    ORDER BY CASE status WHEN 'weak' THEN 0 WHEN 'improving' THEN 1 ELSE 2 END, updated_at DESC
  `).all(userId).map((row) => {
    const total = row.correct_count + row.wrong_count;
    return {
      concept: row.concept_tag,
      topic: row.topic,
      correctCount: row.correct_count,
      wrongCount: row.wrong_count,
      consecutiveCorrect: row.consecutive_correct,
      accuracy: total ? Math.round((row.correct_count / total) * 100) : 0,
      status: row.status,
      updatedAt: row.updated_at,
    };
  });
  const topicPerformance = db.prepare(`
    SELECT q.topic, COUNT(a.id) AS attempts,
      AVG(a.percentage) AS average_score,
      MAX(a.submitted_at) AS latest_attempt
    FROM quiz_attempts a
    JOIN generated_quizzes q ON q.id = a.quiz_id AND q.user_id = a.user_id
    WHERE a.user_id = ?
    GROUP BY lower(q.topic)
    ORDER BY latest_attempt DESC
  `).all(userId).map((row) => ({
    topic: row.topic,
    attempts: row.attempts,
    averageScore: Math.round(Number(row.average_score) * 10) / 10,
    latestAttempt: row.latest_attempt,
  }));
  const recentTests = db.prepare(`
    SELECT a.id AS attempt_id, q.id AS quiz_id, q.title, q.topic, a.score, a.total,
      a.percentage, a.submitted_at
    FROM quiz_attempts a
    JOIN generated_quizzes q ON q.id = a.quiz_id AND q.user_id = a.user_id
    WHERE a.user_id = ?
    ORDER BY a.submitted_at DESC, a.rowid DESC
    LIMIT 20
  `).all(userId).map((row) => ({
    attemptId: row.attempt_id,
    quizId: row.quiz_id,
    title: row.title,
    subject: row.topic,
    score: row.score,
    total: row.total,
    percentage: Number(row.percentage),
    submittedAt: row.submitted_at,
  }));

  return {
    hasData: summary.total_tests > 0,
    totalTests: summary.total_tests,
    averageScore: summary.average_score === null
      ? null
      : Math.round(Number(summary.average_score) * 10) / 10,
    scoreTrend,
    concepts: {
      weak: concepts.filter((concept) => concept.status === 'weak'),
      improving: concepts.filter((concept) => concept.status === 'improving'),
      mastered: concepts.filter((concept) => concept.status === 'mastered'),
    },
    topicPerformance,
    recentTests,
  };
}

module.exports = { getOverview };
