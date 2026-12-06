const {
  generateAILabResponse,
  validateAILabOutput,
} = require('./aiService');

const MAX_SOURCE_CHARS = 100000;
const MAX_TOPIC_CHARS = 500;
const MAX_DOCUMENTS = 10;

const CARD_TYPES = ['concept', 'definition', 'qa', 'formula', 'mixed'];

function validateSource(body, { allowDocuments = true, multipleDocuments = false } = {}) {
  if (body.documentId !== undefined &&
      (!Number.isSafeInteger(body.documentId) || body.documentId < 1)) {
    return 'Select a valid document.';
  }
  if (body.documentIds !== undefined &&
      (!Array.isArray(body.documentIds) || body.documentIds.length === 0)) {
    return 'Select at least one valid document.';
  }
  const hasText = typeof body.sourceText === 'string' && body.sourceText.trim().length > 0;
  const hasTopic = typeof body.topic === 'string' && body.topic.trim().length > 0;
  const hasDocument = allowDocuments && Number.isSafeInteger(body.documentId) &&
    body.documentId > 0;
  const hasDocuments = allowDocuments && Array.isArray(body.documentIds) &&
    body.documentIds.length > 0;

  if (!hasText && !hasTopic && !hasDocument && !hasDocuments) {
    return 'Select a document or provide source text or a topic.';
  }
  if (body.sourceText !== undefined &&
      (typeof body.sourceText !== 'string' || body.sourceText.length > MAX_SOURCE_CHARS)) {
    return `Source text must be ${MAX_SOURCE_CHARS} characters or fewer.`;
  }
  if (body.topic !== undefined &&
      (typeof body.topic !== 'string' || body.topic.trim().length > MAX_TOPIC_CHARS)) {
    return `Topic must be ${MAX_TOPIC_CHARS} characters or fewer.`;
  }
  if (hasDocument && hasDocuments) {
    return 'Choose either one document or a document list, not both.';
  }
  if (hasDocuments && !multipleDocuments) {
    return 'This tool accepts one document at a time.';
  }
  if (hasDocuments) {
    if (
      body.documentIds.length > MAX_DOCUMENTS ||
      body.documentIds.some((id) => !Number.isSafeInteger(id) || id < 1) ||
      new Set(body.documentIds).size !== body.documentIds.length
    ) {
      return `Select between 1 and ${MAX_DOCUMENTS} unique valid documents.`;
    }
  }
  return null;
}

function validateFlashcardRequest(body) {
  const sourceError = validateSource(body);
  if (sourceError) return sourceError;
  if (!CARD_TYPES.includes(body.cardType)) {
    return 'Choose a valid flashcard type.';
  }
  if (!Number.isInteger(body.count) || body.count < 1 || body.count > 50) {
    return 'Choose between 1 and 50 flashcards.';
  }
  return null;
}

function validateQuestionPaperRequest(body) {
  const sourceError = validateSource(body);
  if (sourceError) return sourceError;
  if (typeof body.subject !== 'string' || !body.subject.trim() ||
      body.subject.trim().length > MAX_TOPIC_CHARS) {
    return 'Enter a subject (up to 500 characters).';
  }
  if (!Number.isInteger(body.totalMarks) || body.totalMarks < 10 || body.totalMarks > 300) {
    return 'Choose a paper total between 10 and 300 marks.';
  }
  if (!Number.isInteger(body.durationMinutes) ||
      body.durationMinutes < 10 || body.durationMinutes > 240) {
    return 'Choose a duration between 10 and 240 minutes.';
  }
  if (!Number.isInteger(body.questionCount) || body.questionCount < 1 ||
      body.questionCount > 60) {
    return 'Choose between 1 and 60 questions.';
  }
  if (!Number.isInteger(body.sectionCount) || body.sectionCount < 1 ||
      body.sectionCount > 6 || body.sectionCount > body.questionCount) {
    return 'Choose between 1 and 6 sections, no more than the question count.';
  }
  if (typeof body.includeAnswerKey !== 'boolean') {
    return 'Choose whether to include an answer key.';
  }
  return null;
}

function validatePyqRequest(body) {
  if (body.topic !== undefined) {
    return 'Provide past-paper source text or select one or more documents.';
  }
  const sourceError = validateSource(body, {
    multipleDocuments: true,
  });
  if (sourceError) return sourceError;
  if (body.documentIds && body.documentIds.some((id) =>
    !Number.isSafeInteger(id) || id < 1)) {
    return 'Select valid documents.';
  }
  return null;
}

function buildFlashcardRequirements({ count, cardType, topic }) {
  return [
    `Generate exactly ${count} cards.`,
    `Requested card type: ${cardType}.`,
    topic?.trim() ? `Study topic: ${topic.trim()}.` : '',
    'Each card must have a concise front and a clear, accurate back.',
  ].filter(Boolean).join(' ');
}

function buildQuestionPaperRequirements({
  subject,
  topic,
  totalMarks,
  durationMinutes,
  questionCount,
  sectionCount,
  includeAnswerKey,
}) {
  return [
    `Subject: ${subject.trim()}.`,
    topic?.trim() ? `Requested topics: ${topic.trim()}.` : '',
    `Paper total: exactly ${totalMarks} marks.`,
    `Duration: exactly ${durationMinutes} minutes.`,
    `Create exactly ${questionCount} questions across exactly ${sectionCount} sections.`,
    'Question marks must be positive whole numbers; question marks must sum to their section marks, and section marks must sum to the paper total.',
    `Answer key requested: ${includeAnswerKey ? 'yes' : 'no'}.`,
    'Use a sensible mix of easy, medium, and hard questions.',
  ].filter(Boolean).join('\n');
}

function buildPyqRequirements() {
  return 'Report historical frequencies only when supported by the supplied papers. Include evidence in repeated-topic entries. Include easy, medium, and hard rows in the difficulty distribution, using zero counts when absent. Non-empty distributions must sum to 100 percent. Projected focus areas are study priorities, not predictions; explain which observed patterns support each priority.';
}

function generateFlashcards(
  { sourceText, count, cardType, topic },
  generateResponse = generateAILabResponse
) {
  return generateResponse({
    toolType: 'generate-flashcards',
    sourceText,
    question: buildFlashcardRequirements({ count, cardType, topic }),
    validationOptions: { expectedCardCount: count, cardType },
  });
}

function generateQuestionPaper(input, generateResponse = generateAILabResponse) {
  return generateResponse({
    toolType: 'generate-question-paper',
    sourceText: input.sourceText,
    question: buildQuestionPaperRequirements(input),
    validationOptions: {
      totalMarks: input.totalMarks,
      includeAnswerKey: input.includeAnswerKey,
      expectedQuestionCount: input.questionCount,
      expectedSectionCount: input.sectionCount,
      durationMinutes: input.durationMinutes,
      subject: input.subject.trim(),
    },
  });
}

function analyzePyq({ sourceText }, generateResponse = generateAILabResponse) {
  return generateResponse({
    toolType: 'analyze-pyq',
    sourceText,
    question: buildPyqRequirements(),
  });
}

module.exports = {
  CARD_TYPES,
  MAX_DOCUMENTS,
  MAX_SOURCE_CHARS,
  analyzePyq,
  buildFlashcardRequirements,
  buildQuestionPaperRequirements,
  generateFlashcards,
  generateQuestionPaper,
  validateAILabOutput,
  validateFlashcardRequest,
  validatePyqRequest,
  validateQuestionPaperRequest,
};
