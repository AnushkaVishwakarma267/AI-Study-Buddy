const crypto = require('crypto');
const db = require('../db/database');

function readQuestions(value) {
  let questions;
  try {
    questions = JSON.parse(value);
  } catch {
    throw new Error('Stored quiz data is invalid.');
  }
  if (!Array.isArray(questions)) throw new Error('Stored quiz data is invalid.');
  return questions;
}

function quizSummary(row) {
  return {
    id: row.id,
    title: row.title,
    topic: row.topic,
    sourceType: row.source_type,
    durationMinutes: row.duration_minutes,
    createdAt: row.created_at,
    attemptCount: Number(row.attempt_count || 0),
    latestPercentage: row.latest_percentage === null ? null : Number(row.latest_percentage),
  };
}

function publicQuestions(questions) {
  return questions.map(({ id, question, options }) => ({ id, question, options }));
}

function createQuiz({ userId, title, topic, sourceType, sourceRef, durationMinutes, questions }) {
  const id = crypto.randomUUID();
  const savedQuestions = questions.map((question) => ({ id: crypto.randomUUID(), ...question }));
  db.prepare(`
    INSERT INTO generated_quizzes
      (id, user_id, title, topic, source_type, source_ref, duration_minutes, questions_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, userId, title, topic, sourceType, sourceRef, durationMinutes, JSON.stringify(savedQuestions));
  const row = db.prepare('SELECT created_at FROM generated_quizzes WHERE id = ? AND user_id = ?')
    .get(id, userId);
  return {
    id,
    title,
    topic,
    sourceType,
    durationMinutes,
    createdAt: row.created_at,
    questions: publicQuestions(savedQuestions),
  };
}

function listQuizzes(userId) {
  const rows = db.prepare(`
    SELECT q.id, q.title, q.topic, q.source_type, q.duration_minutes, q.created_at,
      COUNT(a.id) AS attempt_count,
      (SELECT percentage FROM quiz_attempts latest
        WHERE latest.quiz_id = q.id AND latest.user_id = q.user_id
        ORDER BY latest.submitted_at DESC LIMIT 1) AS latest_percentage
    FROM generated_quizzes q
    LEFT JOIN quiz_attempts a ON a.quiz_id = q.id AND a.user_id = q.user_id
    WHERE q.user_id = ?
    GROUP BY q.id
    ORDER BY q.created_at DESC
    LIMIT 100
  `).all(userId);
  return rows.map(quizSummary);
}

function getQuiz(quizId, userId) {
  const row = db.prepare(`
    SELECT id, title, topic, source_type, duration_minutes, created_at, questions_json
    FROM generated_quizzes WHERE id = ? AND user_id = ?
  `).get(quizId, userId);
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    topic: row.topic,
    sourceType: row.source_type,
    durationMinutes: row.duration_minutes,
    createdAt: row.created_at,
    questions: publicQuestions(readQuestions(row.questions_json)),
  };
}

function normalizeConcept(concept) {
  return concept.trim().toLocaleLowerCase().replace(/\s+/g, ' ');
}

function submitQuiz(quizId, userId, submittedAnswers) {
  const quiz = db.prepare(`
    SELECT id, title, topic, questions_json
    FROM generated_quizzes WHERE id = ? AND user_id = ?
  `).get(quizId, userId);
  if (!quiz) return null;
  const questions = readQuestions(quiz.questions_json);
  const answerByQuestion = new Map(submittedAnswers.map((answer) => [answer.questionId, answer.selectedIndex]));
  const attemptId = crypto.randomUUID();
  const gradedAnswers = questions.map((question, questionOrder) => {
    const selectedIndex = answerByQuestion.has(question.id)
      ? answerByQuestion.get(question.id)
      : null;
    return {
      question,
      questionOrder,
      selectedIndex,
      isCorrect: selectedIndex === question.correct_index,
    };
  });
  const score = gradedAnswers.filter((answer) => answer.isCorrect).length;
  const percentage = Math.round((score / questions.length) * 1000) / 10;

  const saveAttempt = db.transaction(() => {
    db.prepare(`
      INSERT INTO quiz_attempts (id, quiz_id, user_id, score, total, percentage)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(attemptId, quizId, userId, score, questions.length, percentage);

    const saveAnswer = db.prepare(`
      INSERT INTO quiz_answers
        (attempt_id, question_id, question_order, selected_index, is_correct, explanation, concept_tag)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `);
    const updateMastery = db.prepare(`
      INSERT INTO concept_mastery
        (user_id, concept_key, concept_tag, topic, correct_count, wrong_count, consecutive_correct, status, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
      ON CONFLICT(user_id, concept_key) DO UPDATE SET
        concept_tag = excluded.concept_tag,
        topic = excluded.topic,
        correct_count = excluded.correct_count,
        wrong_count = excluded.wrong_count,
        consecutive_correct = excluded.consecutive_correct,
        status = excluded.status,
        updated_at = CURRENT_TIMESTAMP
    `);

    for (const answer of gradedAnswers) {
      const { question, questionOrder, selectedIndex, isCorrect } = answer;
      saveAnswer.run(
        attemptId,
        question.id,
        questionOrder,
        selectedIndex,
        Number(isCorrect),
        question.explanation,
        question.concept_tag
      );

      const conceptKey = normalizeConcept(question.concept_tag);
      const current = db.prepare(`
        SELECT correct_count, wrong_count, consecutive_correct
        FROM concept_mastery WHERE user_id = ? AND concept_key = ?
      `).get(userId, conceptKey) || { correct_count: 0, wrong_count: 0, consecutive_correct: 0 };
      const correctCount = current.correct_count + Number(isCorrect);
      const wrongCount = current.wrong_count + Number(!isCorrect);
      const consecutiveCorrect = isCorrect ? current.consecutive_correct + 1 : 0;
      const accuracy = correctCount / (correctCount + wrongCount);
      const status = correctCount >= 3 && accuracy >= 0.8 && consecutiveCorrect >= 2
        ? 'mastered'
        : isCorrect ? 'improving' : 'weak';
      updateMastery.run(
        userId,
        conceptKey,
        question.concept_tag,
        quiz.topic,
        correctCount,
        wrongCount,
        consecutiveCorrect,
        status
      );
    }

    const saved = db.prepare('SELECT submitted_at FROM quiz_attempts WHERE id = ?').get(attemptId);
    return saved.submitted_at;
  });
  const submittedAt = saveAttempt();

  return {
    id: attemptId,
    quizId,
    score,
    total: questions.length,
    percentage,
    submittedAt,
    answers: gradedAnswers.map(({ question, questionOrder, selectedIndex, isCorrect }) => ({
      questionId: question.id,
      questionOrder,
      question: question.question,
      selectedIndex,
      correctIndex: question.correct_index,
      isCorrect,
      explanation: question.explanation,
      conceptTag: question.concept_tag,
    })),
  };
}

function getAttempts(quizId, userId) {
  const owned = db.prepare('SELECT id, questions_json FROM generated_quizzes WHERE id = ? AND user_id = ?')
    .get(quizId, userId);
  if (!owned) return null;
  const questionById = new Map(readQuestions(owned.questions_json).map((question) => [question.id, question]));
  const attempts = db.prepare(`
    SELECT id, score, total, percentage, submitted_at
    FROM quiz_attempts
    WHERE quiz_id = ? AND user_id = ?
    ORDER BY submitted_at DESC
  `).all(quizId, userId);
  const answers = db.prepare(`
    SELECT attempt_id, question_id, question_order, selected_index, is_correct, explanation, concept_tag
    FROM quiz_answers
    WHERE attempt_id IN (SELECT id FROM quiz_attempts WHERE quiz_id = ? AND user_id = ?)
    ORDER BY question_order
  `).all(quizId, userId);
  const answersByAttempt = new Map();
  for (const answer of answers) {
    const list = answersByAttempt.get(answer.attempt_id) || [];
    list.push({
      questionId: answer.question_id,
      questionOrder: answer.question_order,
      question: questionById.get(answer.question_id)?.question || '',
      selectedIndex: answer.selected_index,
      isCorrect: Boolean(answer.is_correct),
      correctIndex: questionById.get(answer.question_id)?.correct_index ?? null,
      explanation: answer.explanation,
      conceptTag: answer.concept_tag,
    });
    answersByAttempt.set(answer.attempt_id, list);
  }
  return attempts.map((attempt) => ({
    id: attempt.id,
    score: attempt.score,
    total: attempt.total,
    percentage: Number(attempt.percentage),
    submittedAt: attempt.submitted_at,
    answers: answersByAttempt.get(attempt.id) || [],
  }));
}

module.exports = {
  createQuiz,
  getAttempts,
  getQuiz,
  listQuizzes,
  submitQuiz,
};
