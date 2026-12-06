function getDashboardSummary(database, userId) {
  const chats = database.prepare(
    'SELECT COUNT(*) AS count FROM chats WHERE user_id = ?'
  ).get(userId).count;
  const documents = database.prepare(
    'SELECT COUNT(*) AS count FROM uploaded_documents WHERE user_id = ?'
  ).get(userId).count;
  const quizzes = database.prepare(
    'SELECT COUNT(*) AS count FROM generated_quizzes WHERE user_id = ?'
  ).get(userId).count;
  const attempts = database.prepare(`
    SELECT COUNT(*) AS count, AVG(score) AS average
    FROM quiz_attempts WHERE user_id = ?
  `).get(userId);
  const weakConcepts = database.prepare(`
    SELECT COUNT(*) AS count FROM concept_mastery
    WHERE user_id = ? AND mastery_level = 'weak'
  `).get(userId).count;
  const roadmap = database.prepare(`
    SELECT id, title, overall_progress, updated_at
    FROM skill_roadmaps WHERE user_id = ? AND overall_progress < 100
    ORDER BY updated_at DESC, id DESC LIMIT 1
  `).get(userId) || null;
  const dueRevisions = database.prepare(`
    SELECT COUNT(*) AS count FROM revision_tasks
    WHERE user_id = ? AND status = 'pending' AND scheduled_date <= date('now')
  `).get(userId).count;
  const latestCheckIn = database.prepare(`
    SELECT mood, created_at FROM wellness_logs
    WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT 1
  `).get(userId) || null;

  return {
    chats,
    documents,
    quizzes,
    quizAttempts: attempts.count,
    averageQuizScore: attempts.average === null
      ? null
      : Math.round(attempts.average * 100) / 100,
    weakConcepts,
    activeRoadmap: roadmap ? {
      id: roadmap.id,
      title: roadmap.title,
      progress: roadmap.overall_progress,
      updatedAt: roadmap.updated_at,
    } : null,
    dueRevisions,
    latestWellnessCheckIn: latestCheckIn,
  };
}

module.exports = { getDashboardSummary };
