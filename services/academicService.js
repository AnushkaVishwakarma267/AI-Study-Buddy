function getAcademicOverview(database, userId) {
  const summary = database.prepare(`
    SELECT COUNT(*) AS attempt_count, AVG(score) AS average_score
    FROM quiz_attempts
    WHERE user_id = ?
  `).get(userId);
  const trend = database.prepare(`
    SELECT id, score, correct_count, wrong_count, total_questions, created_at
    FROM quiz_attempts
    WHERE user_id = ?
    ORDER BY created_at DESC, id DESC
    LIMIT 20
  `).all(userId).reverse();
  const concepts = database.prepare(`
    SELECT concept_tag, topic, correct_count, wrong_count, consecutive_correct,
      mastery_score, mastery_level, last_seen_at, updated_at
    FROM concept_mastery
    WHERE user_id = ?
    ORDER BY updated_at DESC, concept_tag COLLATE NOCASE
  `).all(userId);
  const topicPerformance = database.prepare(`
    SELECT q.topic, COUNT(a.id) AS answered_count,
      SUM(a.is_correct) AS correct_count,
      ROUND(100.0 * SUM(a.is_correct) / COUNT(a.id), 2) AS accuracy
    FROM quiz_answers a
    JOIN generated_quizzes q
      ON q.id = a.quiz_id AND q.user_id = a.user_id
    WHERE a.user_id = ?
    GROUP BY q.topic
    ORDER BY answered_count DESC, q.topic COLLATE NOCASE
  `).all(userId);

  return {
    summary: {
      attemptCount: summary.attempt_count,
      averageScore: summary.average_score === null
        ? null
        : Math.round(summary.average_score * 100) / 100,
    },
    scoreTrend: trend.map((attempt) => ({
      attemptId: attempt.id,
      score: attempt.score,
      correctCount: attempt.correct_count,
      wrongCount: attempt.wrong_count,
      totalQuestions: attempt.total_questions,
      createdAt: attempt.created_at,
    })),
    concepts: {
      weak: concepts.filter((concept) => concept.mastery_level === 'weak'),
      improving: concepts.filter((concept) => concept.mastery_level === 'improving'),
      mastered: concepts.filter((concept) => concept.mastery_level === 'mastered'),
    },
    topicPerformance,
  };
}

module.exports = { getAcademicOverview };
