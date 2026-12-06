const {
  generateAILabResponse,
  validateAILabOutput,
} = require('./aiService');

const MAX_SOURCE_CHARS = 100000;
const MAX_TOPIC_CHARS = 500;
const MAX_QUESTIONS = 30;
const ALLOWED_REQUEST_KEYS = new Set([
  'sourceType',
  'topic',
  'documentId',
  'historyId',
  'questionCount',
  'mode',
  'durationMinutes',
]);

class QuizServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function validateQuizRequest(body) {
  if (Object.keys(body).some((key) => !ALLOWED_REQUEST_KEYS.has(key))) {
    return 'Quiz request contains unsupported fields.';
  }
  if (!['topic', 'document', 'notes', 'weak_concepts'].includes(body.sourceType)) {
    return 'Choose a supported quiz source.';
  }
  if (!Number.isInteger(body.questionCount) ||
      body.questionCount < 1 || body.questionCount > MAX_QUESTIONS) {
    return `Choose between 1 and ${MAX_QUESTIONS} questions.`;
  }
  if (!['practice', 'exam'].includes(body.mode)) {
    return 'Choose practice or exam mode.';
  }
  if (
    body.mode === 'exam' &&
    (!Number.isInteger(body.durationMinutes) ||
      body.durationMinutes < 1 || body.durationMinutes > 240)
  ) {
    return 'Exam mode needs a timer between 1 and 240 minutes.';
  }
  if (
    body.mode === 'practice' &&
    body.durationMinutes !== undefined &&
    (!Number.isInteger(body.durationMinutes) ||
      body.durationMinutes < 1 || body.durationMinutes > 240)
  ) {
    return 'Timer duration must be between 1 and 240 minutes.';
  }
  if (body.sourceType === 'topic') {
    if (typeof body.topic !== 'string' ||
        !body.topic.trim() || body.topic.trim().length > MAX_TOPIC_CHARS) {
      return 'Enter a topic of up to 500 characters.';
    }
    if (body.documentId !== undefined || body.historyId !== undefined) {
      return 'Topic quizzes cannot include a document or notes identifier.';
    }
  } else if (body.sourceType === 'document') {
    if (!isPositiveId(body.documentId) || body.historyId !== undefined || body.topic !== undefined) {
      return 'Select one valid document for this quiz.';
    }
  } else if (body.sourceType === 'notes') {
    if (!isPositiveId(body.historyId) || body.documentId !== undefined || body.topic !== undefined) {
      return 'Select one saved AI Lab notes result.';
    }
  } else if (
    body.documentId !== undefined ||
    body.historyId !== undefined ||
    (body.topic !== undefined &&
      (typeof body.topic !== 'string' || body.topic.trim().length > MAX_TOPIC_CHARS))
  ) {
    return 'Weak-concept quizzes accept only an optional topic filter.';
  }
  return null;
}

function validateSubmitRequest(body) {
  const allowed = new Set(['answers', 'durationSeconds']);
  if (Object.keys(body).some((key) => !allowed.has(key))) {
    return 'Quiz submission contains unsupported fields.';
  }
  if (!Array.isArray(body.answers) || body.answers.length < 1 ||
      body.answers.length > MAX_QUESTIONS) {
    return `Submit between 1 and ${MAX_QUESTIONS} answers.`;
  }
  if (!Number.isInteger(body.durationSeconds) ||
      body.durationSeconds < 0 || body.durationSeconds > 86400) {
    return 'Quiz duration must be between 0 and 86,400 seconds.';
  }
  const ids = new Set();
  for (const answer of body.answers) {
    if (
      !answer ||
      typeof answer !== 'object' ||
      Array.isArray(answer) ||
      Object.keys(answer).some((key) => !['question_id', 'selected_index'].includes(key)) ||
      typeof answer.question_id !== 'string' ||
      !answer.question_id.trim() ||
      ids.has(answer.question_id) ||
      (answer.selected_index !== null &&
        (!Number.isInteger(answer.selected_index) ||
          answer.selected_index < 0 || answer.selected_index > 3))
    ) {
      return 'Each answer needs a unique question ID and a valid selected option or null.';
    }
    ids.add(answer.question_id);
  }
  return null;
}

function createQuizService({
  database = require('../db/database'),
  documentService,
  generateResponse = generateAILabResponse,
} = {}) {
  if (!documentService) throw new Error('A document service is required.');

  async function generateQuiz(userId, body) {
    const source = getQuizSource(userId, body);
    if (source.text.length > MAX_SOURCE_CHARS) {
      throw new QuizServiceError(413, 'The selected quiz source is too large to process.');
    }
    const question = [
      `Generate exactly ${body.questionCount} questions.`,
      `Quiz mode: ${body.mode}.`,
      body.mode === 'exam'
        ? `The student has ${body.durationMinutes} minutes.`
        : 'Practice mode; explanations may be shown after submission.',
      'Every question must have four distinct options and exactly one correct answer.',
      'Use one concise concept_tag per question and write an accurate explanation.',
      'Do not reveal the correct answer in the question text or options.',
    ].join('\n');

    const output = await generateResponse({
      toolType: 'generate-quiz',
      sourceText: source.text,
      question,
      validationOptions: { expectedQuestionCount: body.questionCount },
    });
    try {
      validateAILabOutput('generate-quiz', output, {
        expectedQuestionCount: body.questionCount,
      });
    } catch {
      throw new QuizServiceError(502, 'The AI returned an invalid quiz. Please try again.');
    }

    const topic = source.topic || output.topic;
    const result = database.prepare(`
      INSERT INTO generated_quizzes (
        user_id, title, topic, source_type, source_document_id,
        source_history_id, mode, duration_minutes, question_count, quiz_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      userId,
      output.title,
      topic,
      body.sourceType,
      source.documentId,
      source.historyId,
      body.mode,
      body.mode === 'exam' ? body.durationMinutes : null,
      output.questions.length,
      JSON.stringify(output)
    );

    return getQuiz(userId, result.lastInsertRowid);
  }

  function getQuizSource(userId, body) {
    if (body.sourceType === 'topic') {
      const topic = body.topic.trim();
      return { topic, text: `Study topic: ${topic}`, documentId: null, historyId: null };
    }
    if (body.sourceType === 'document') {
      const document = documentService.getOwnedDocument(body.documentId, userId);
      if (!document) throw new QuizServiceError(404, 'Selected document not found.');
      return {
        topic: document.original_name,
        text: `[Selected document: ${document.original_name}]\n${document.extracted_text}`,
        documentId: document.id,
        historyId: null,
      };
    }
    if (body.sourceType === 'notes') {
      const row = database.prepare(`
        SELECT output_json FROM ai_lab_history
        WHERE id = ? AND user_id = ? AND tool_type = 'generate-notes'
      `).get(body.historyId, userId);
      if (!row) throw new QuizServiceError(404, 'Saved study notes not found.');
      let output;
      try {
        output = JSON.parse(row.output_json);
        validateAILabOutput('generate-notes', output);
      } catch {
        throw new QuizServiceError(409, 'Saved study notes are not valid structured data.');
      }
      const text = serializeNotes(output);
      return {
        topic: output.title,
        text,
        documentId: null,
        historyId: body.historyId,
      };
    }

    const weakConcepts = database.prepare(`
      SELECT concept_tag, topic, correct_count, wrong_count
      FROM concept_mastery
      WHERE user_id = ? AND mastery_level = 'weak'
        AND (? = '' OR lower(topic) LIKE lower(?) OR lower(concept_tag) LIKE lower(?))
      ORDER BY updated_at DESC
      LIMIT 50
    `).all(
      userId,
      body.topic?.trim() || '',
      `%${body.topic?.trim() || ''}%`,
      `%${body.topic?.trim() || ''}%`
    );
    if (!weakConcepts.length) {
      throw new QuizServiceError(400, 'No current weak concepts are available for this account.');
    }
    return {
      topic: body.topic?.trim() || 'Weak concepts practice',
      text: `Current weak concepts for this student:\n${weakConcepts.map((concept) =>
        `- ${concept.concept_tag} (${concept.topic}; ${concept.correct_count} correct, ${concept.wrong_count} incorrect)`
      ).join('\n')}`,
      documentId: null,
      historyId: null,
    };
  }

  function listQuizzes(userId) {
    return database.prepare(`
      SELECT q.id, q.title, q.topic, q.source_type, q.mode, q.duration_minutes,
        q.question_count, q.created_at, COUNT(a.id) AS attempt_count
      FROM generated_quizzes q
      LEFT JOIN quiz_attempts a ON a.quiz_id = q.id AND a.user_id = q.user_id
      WHERE q.user_id = ?
      GROUP BY q.id
      ORDER BY q.created_at DESC, q.id DESC
      LIMIT 100
    `).all(userId);
  }

  function getQuiz(userId, quizId) {
    const row = database.prepare(`
      SELECT id, user_id, title, topic, source_type, source_document_id,
        source_history_id, mode, duration_minutes, question_count, quiz_json, created_at
      FROM generated_quizzes WHERE id = ? AND user_id = ?
    `).get(quizId, userId);
    if (!row) throw new QuizServiceError(404, 'Quiz not found.');
    let output;
    try {
      output = JSON.parse(row.quiz_json);
      validateAILabOutput('generate-quiz', output, {
        expectedQuestionCount: row.question_count,
      });
    } catch {
      throw new QuizServiceError(500, 'Stored quiz data is invalid.');
    }
    return toPublicQuiz(row, output, row.mode !== 'exam');
  }

  function submitQuiz(userId, quizId, body) {
    const row = database.prepare(`
      SELECT id, user_id, title, topic, source_type, mode, duration_minutes,
        question_count, quiz_json
      FROM generated_quizzes WHERE id = ? AND user_id = ?
    `).get(quizId, userId);
    if (!row) throw new QuizServiceError(404, 'Quiz not found.');
    if (row.mode === 'exam' && body.durationSeconds > row.duration_minutes * 60) {
      throw new QuizServiceError(400, 'Submission duration exceeds the exam time limit.');
    }

    let output;
    try {
      output = JSON.parse(row.quiz_json);
      validateAILabOutput('generate-quiz', output, {
        expectedQuestionCount: row.question_count,
      });
    } catch {
      throw new QuizServiceError(500, 'Stored quiz data is invalid.');
    }

    if (body.answers.length !== output.questions.length) {
      throw new QuizServiceError(400, 'Submit one answer for every quiz question.');
    }
    const byId = new Map(output.questions.map((question) => [question.id, question]));
    if (body.answers.some((answer) => !byId.has(answer.question_id))) {
      throw new QuizServiceError(400, 'Submission includes a question that is not in this quiz.');
    }

    const graded = body.answers.map((answer) => {
      const question = byId.get(answer.question_id);
      return {
        question,
        selectedIndex: answer.selected_index,
        isCorrect: answer.selected_index === question.correct_index,
      };
    });
    const correctCount = graded.filter((answer) => answer.isCorrect).length;
    const wrongCount = graded.length - correctCount;
    const score = Math.round((correctCount / graded.length) * 10000) / 100;

    const result = database.transaction(() => {
      const attemptId = database.prepare(`
        INSERT INTO quiz_attempts (
          quiz_id, user_id, score, correct_count, wrong_count,
          total_questions, duration_seconds
        ) VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        quizId,
        userId,
        score,
        correctCount,
        wrongCount,
        graded.length,
        body.durationSeconds
      ).lastInsertRowid;
      const insertAnswer = database.prepare(`
        INSERT INTO quiz_answers (
          attempt_id, quiz_id, user_id, question_id, selected_index, is_correct
        ) VALUES (?, ?, ?, ?, ?, ?)
      `);
      const masteryResults = [];
      for (const answer of graded) {
        insertAnswer.run(
          attemptId,
          quizId,
          userId,
          answer.question.id,
          answer.selectedIndex,
          answer.isCorrect ? 1 : 0
        );
        masteryResults.push(updateConceptMastery(
          database,
          userId,
          answer.question.concept_tag,
          row.topic,
          answer.isCorrect
        ));
      }
      return { attemptId, masteryResults };
    })();

    return {
      id: result.attemptId,
      quizId,
      score,
      correctCount,
      wrongCount,
      totalQuestions: graded.length,
      durationSeconds: body.durationSeconds,
      answers: graded.map((answer) => ({
        questionId: answer.question.id,
        question: answer.question.question,
        selectedIndex: answer.selectedIndex,
        isCorrect: answer.isCorrect,
        correctIndex: answer.question.correct_index,
        explanation: answer.question.explanation,
        conceptTag: answer.question.concept_tag,
      })),
      mastery: result.masteryResults,
    };
  }

  function getAttempts(userId, quizId) {
    const quiz = database.prepare(`
      SELECT id, quiz_json FROM generated_quizzes WHERE id = ? AND user_id = ?
    `).get(quizId, userId);
    if (!quiz) throw new QuizServiceError(404, 'Quiz not found.');
    let output;
    try {
      output = JSON.parse(quiz.quiz_json);
      validateAILabOutput('generate-quiz', output);
    } catch {
      throw new QuizServiceError(500, 'Stored quiz data is invalid.');
    }

    const attempts = database.prepare(`
      SELECT id, score, correct_count, wrong_count, total_questions,
        duration_seconds, created_at
      FROM quiz_attempts
      WHERE quiz_id = ? AND user_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT 100
    `).all(quizId, userId);
    const answersForAttempt = database.prepare(`
      SELECT question_id, selected_index, is_correct
      FROM quiz_answers
      WHERE attempt_id = ? AND quiz_id = ? AND user_id = ?
      ORDER BY id ASC
    `);
    const questions = new Map(output.questions.map((question) => [question.id, question]));
    return attempts.map((attempt) => ({
      id: attempt.id,
      score: attempt.score,
      correctCount: attempt.correct_count,
      wrongCount: attempt.wrong_count,
      totalQuestions: attempt.total_questions,
      durationSeconds: attempt.duration_seconds,
      createdAt: attempt.created_at,
      answers: answersForAttempt.all(attempt.id, quizId, userId).map((answer) => {
        const question = questions.get(answer.question_id);
        return {
          questionId: answer.question_id,
          question: question.question,
          selectedIndex: answer.selected_index,
          isCorrect: Boolean(answer.is_correct),
          correctIndex: question.correct_index,
          explanation: question.explanation,
          conceptTag: question.concept_tag,
        };
      }),
    }));
  }

  return { generateQuiz, getAttempts, getQuiz, listQuizzes, submitQuiz };
}

function updateConceptMastery(database, userId, conceptTag, topic, isCorrect) {
  const conceptKey = normalizeConcept(conceptTag);
  const current = database.prepare(`
    SELECT correct_count, wrong_count, consecutive_correct, mastery_score
    FROM concept_mastery WHERE user_id = ? AND concept_key = ?
  `).get(userId, conceptKey);
  const correctCount = (current?.correct_count || 0) + (isCorrect ? 1 : 0);
  const wrongCount = (current?.wrong_count || 0) + (isCorrect ? 0 : 1);
  const consecutiveCorrect = isCorrect ? (current?.consecutive_correct || 0) + 1 : 0;
  const previousScore = current ? current.mastery_score : 50;
  const masteryScore = isCorrect
    ? Math.min(100, previousScore + 10)
    : Math.max(0, previousScore - 15);
  const accuracy = (correctCount / (correctCount + wrongCount)) * 100;
  const masteryLevel = !isCorrect
    ? 'weak'
    : correctCount >= 3 && accuracy >= 80 && consecutiveCorrect >= 2
      ? 'mastered'
      : 'improving';

  database.prepare(`
    INSERT INTO concept_mastery (
      user_id, concept_key, concept_tag, topic, correct_count, wrong_count,
      consecutive_correct, mastery_score, mastery_level, last_seen_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, concept_key) DO UPDATE SET
      concept_tag = excluded.concept_tag,
      topic = excluded.topic,
      correct_count = excluded.correct_count,
      wrong_count = excluded.wrong_count,
      consecutive_correct = excluded.consecutive_correct,
      mastery_score = excluded.mastery_score,
      mastery_level = excluded.mastery_level,
      last_seen_at = CURRENT_TIMESTAMP,
      updated_at = CURRENT_TIMESTAMP
  `).run(
    userId,
    conceptKey,
    conceptTag,
    topic,
    correctCount,
    wrongCount,
    consecutiveCorrect,
    masteryScore,
    masteryLevel
  );
  return {
    conceptTag,
    topic,
    correctCount,
    wrongCount,
    consecutiveCorrect,
    masteryScore,
    masteryLevel,
    accuracy: Math.round(accuracy * 100) / 100,
  };
}

function toPublicQuiz(row, output, revealAnswers) {
  return {
    id: row.id,
    title: row.title,
    topic: row.topic,
    sourceType: row.source_type,
    mode: row.mode,
    durationMinutes: row.duration_minutes,
    questionCount: row.question_count,
    createdAt: row.created_at,
    questions: output.questions.map((question) => revealAnswers
      ? { ...question }
      : {
        id: question.id,
        question: question.question,
        options: question.options,
        concept_tag: question.concept_tag,
      }),
  };
}

function serializeNotes(output) {
  const lines = [output.title];
  output.sections.forEach((section) => {
    lines.push(section.heading, section.explanation);
    lines.push(...section.subheadings, ...section.examples);
    section.definitions.forEach(({ term, definition }) => lines.push(`${term}: ${definition}`));
  });
  lines.push(...output.important_points, ...output.exam_oriented_notes);
  return lines.filter(Boolean).join('\n\n');
}

function normalizeConcept(value) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

function isPositiveId(value) {
  return Number.isSafeInteger(value) && value > 0;
}

module.exports = {
  MAX_QUESTIONS,
  QuizServiceError,
  createQuizService,
  normalizeConcept,
  validateQuizRequest,
  validateSubmitRequest,
};
