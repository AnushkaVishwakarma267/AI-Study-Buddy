const express = require('express');
const { validateBody } = require('../middleware/validate');
const aiLabService = require('../services/aiLabService');
const {
  generateAILabResponse,
  validateAILabOutput,
} = require('../services/aiService');

const MAX_SOURCE_CHARS = 100000;
const MAX_QUESTION_CHARS = 6000;
const TOOL_TYPES = [
  'summarize-text',
  'summarize-pdf',
  'pdf-chat',
  'generate-notes',
  'generate-flashcards',
  'generate-question-paper',
  'analyze-pyq',
];

function createAiLabRouter({
  database = require('../db/database'),
  documentService,
  generateResponse = generateAILabResponse,
} = {}) {
  if (!documentService) throw new Error('A document service is required.');

  const router = express.Router();

  router.post(
    '/summarize-text',
    validateBody((body) => {
      if (typeof body.text !== 'string' || !body.text.trim()) {
        return 'Enter text to summarize.';
      }
      if (body.text.length > MAX_SOURCE_CHARS) {
        return `Text must be ${MAX_SOURCE_CHARS} characters or fewer.`;
      }
      return null;
    }),
    createToolHandler({
      toolType: 'summarize-text',
      database,
      documentService,
      generateResponse,
      getInput: (body) => ({ sourceText: body.text.trim() }),
    })
  );

  router.post(
    '/summarize-pdf',
    validateBody((body) => validateDocumentId(body.documentId)),
    createToolHandler({
      toolType: 'summarize-pdf',
      database,
      documentService,
      generateResponse,
      requiresPdf: true,
    })
  );

  router.post(
    '/pdf-chat',
    validateBody((body) => {
      const documentError = validateDocumentId(body.documentId);
      if (documentError) return documentError;
      if (typeof body.question !== 'string' || !body.question.trim()) {
        return 'Enter a question about the selected document.';
      }
      if (body.question.length > MAX_QUESTION_CHARS) {
        return `Questions must be ${MAX_QUESTION_CHARS} characters or fewer.`;
      }
      return null;
    }),
    createToolHandler({
      toolType: 'pdf-chat',
      database,
      documentService,
      generateResponse,
      requiresPdf: true,
      getInput: (body, document) => ({
        question: body.question.trim(),
        sourceText: document.extracted_text,
      }),
    })
  );

  router.post(
    '/generate-notes',
    validateBody((body) => validateDocumentId(body.documentId)),
    createToolHandler({
      toolType: 'generate-notes',
      database,
      documentService,
      generateResponse,
    })
  );

  router.post(
    '/generate-flashcards',
    validateBody(aiLabService.validateFlashcardRequest),
    createPhase4ToolHandler({
      toolType: 'generate-flashcards',
      database,
      documentService,
      generateResponse,
      generate: aiLabService.generateFlashcards,
      getValidationOptions: (body) => ({
        expectedCardCount: body.count,
        cardType: body.cardType,
      }),
      persist: persistFlashcardDeck,
    })
  );

  router.get('/flashcards', (req, res, next) => {
    try {
      const decks = database.prepare(`
        SELECT d.id, d.document_id, d.title, d.source_type, d.card_type,
          d.created_at, d.updated_at, COUNT(c.id) AS card_count,
          SUM(CASE WHEN c.status = 'known' THEN 1 ELSE 0 END) AS known_count,
          SUM(CASE WHEN c.status = 'needs_revision' THEN 1 ELSE 0 END) AS needs_revision_count
        FROM flashcard_decks d
        LEFT JOIN flashcards c
          ON c.deck_id = d.id AND c.user_id = d.user_id
        WHERE d.user_id = ?
        GROUP BY d.id
        ORDER BY d.updated_at DESC, d.id DESC
      `).all(req.user.id);
      return res.json({ decks });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/flashcards/:deckId', (req, res, next) => {
    const deckId = Number(req.params.deckId);
    if (!Number.isSafeInteger(deckId) || deckId < 1) {
      return res.status(400).json({ error: 'Deck ID is invalid.' });
    }
    try {
      const deck = database.prepare(`
        SELECT id, document_id, title, source_type, card_type, created_at, updated_at
        FROM flashcard_decks WHERE id = ? AND user_id = ?
      `).get(deckId, req.user.id);
      if (!deck) return res.status(404).json({ error: 'Flashcard deck not found.' });
      const cards = database.prepare(`
        SELECT id, card_type, front, back, status, created_at, last_reviewed_at
        FROM flashcards WHERE deck_id = ? AND user_id = ?
        ORDER BY id ASC
      `).all(deckId, req.user.id);
      return res.json({ deck, cards });
    } catch (error) {
      return next(error);
    }
  });

  router.patch(
    '/flashcards/cards/:cardId',
    validateBody((body) => ['known', 'needs_revision'].includes(body.status)
      ? null
      : 'Choose known or needs_revision as the card status.'),
    (req, res, next) => {
      const cardId = Number(req.params.cardId);
      if (!Number.isSafeInteger(cardId) || cardId < 1) {
        return res.status(400).json({ error: 'Flashcard ID is invalid.' });
      }
      try {
        const updated = database.prepare(`
          UPDATE flashcards
          SET status = ?, last_reviewed_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ?
        `).run(req.body.status, cardId, req.user.id);
        if (!updated.changes) {
          return res.status(404).json({ error: 'Flashcard not found.' });
        }
        const card = database.prepare(`
          SELECT id, deck_id, card_type, front, back, status, created_at, last_reviewed_at
          FROM flashcards WHERE id = ? AND user_id = ?
        `).get(cardId, req.user.id);
        database.prepare(`
          UPDATE flashcard_decks SET updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ?
        `).run(card.deck_id, req.user.id);
        return res.json({ card });
      } catch (error) {
        return next(error);
      }
    }
  );

  router.post(
    '/generate-question-paper',
    validateBody(aiLabService.validateQuestionPaperRequest),
    createPhase4ToolHandler({
      toolType: 'generate-question-paper',
      database,
      documentService,
      generateResponse,
      generate: aiLabService.generateQuestionPaper,
      getValidationOptions: (body) => ({
        totalMarks: body.totalMarks,
        includeAnswerKey: body.includeAnswerKey,
        expectedQuestionCount: body.questionCount,
        expectedSectionCount: body.sectionCount,
        durationMinutes: body.durationMinutes,
        subject: body.subject.trim(),
      }),
      persist: persistAIHistory,
    })
  );

  router.post(
    '/analyze-pyq',
    validateBody(aiLabService.validatePyqRequest),
    createPhase4ToolHandler({
      toolType: 'analyze-pyq',
      database,
      documentService,
      generateResponse,
      generate: aiLabService.analyzePyq,
      getValidationOptions: () => ({}),
      persist: persistAIHistory,
    })
  );

  router.get('/history', (req, res, next) => {
    try {
      const rows = database.prepare(`
        SELECT h.id, h.tool_type, h.document_id, h.input_summary,
          h.created_at, d.original_name AS document_name, d.page_count
        FROM ai_lab_history h
        LEFT JOIN uploaded_documents d
          ON d.id = h.document_id AND d.user_id = h.user_id
        WHERE h.user_id = ?
        ORDER BY h.created_at DESC, h.id DESC
        LIMIT 50
      `).all(req.user.id);
      return res.json({ history: rows.map(toHistorySummary) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/history/:id', (req, res, next) => {
    const historyId = Number(req.params.id);
    if (!Number.isSafeInteger(historyId) || historyId < 1) {
      return res.status(400).json({ error: 'History ID is invalid.' });
    }
    try {
      const row = database.prepare(`
        SELECT h.id, h.tool_type, h.document_id, h.input_summary,
          h.output_json, h.created_at, d.original_name AS document_name,
          d.page_count
        FROM ai_lab_history h
        LEFT JOIN uploaded_documents d
          ON d.id = h.document_id AND d.user_id = h.user_id
        WHERE h.id = ? AND h.user_id = ?
      `).get(historyId, req.user.id);
      if (!row) return res.status(404).json({ error: 'AI Lab history item not found.' });
      return res.json({ history: toHistoryItem(row) });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

function createToolHandler({
  toolType,
  database,
  documentService,
  generateResponse,
  requiresPdf = false,
  getInput,
}) {
  return async (req, res, next) => {
    try {
      let document = null;
      if (toolType !== 'summarize-text') {
        document = documentService.getOwnedDocument(
          req.body.documentId,
          req.user.id
        );
        if (!document) {
          return res.status(404).json({ error: 'Selected document not found.' });
        }
        if (requiresPdf && document.mime_type !== 'application/pdf') {
          return res.status(400).json({ error: 'Select a PDF document for this tool.' });
        }
        if (document.extracted_text.length > MAX_SOURCE_CHARS) {
          return res.status(413).json({
            error: `This document contains too much text to process. The limit is ${MAX_SOURCE_CHARS} characters.`,
          });
        }
      }

      const input = getInput
        ? getInput(req.body, document)
        : { sourceText: document.extracted_text };
      const output = await generateResponse({ toolType, ...input });
      try {
        validateAILabOutput(toolType, output, {
          pageMarkers: document?.mime_type === 'application/pdf'
            ? extractPageMarkers(document.extracted_text)
            : [],
        });
      } catch {
        return res.status(502).json({
          error: 'The AI returned an invalid structured result. Please try again.',
        });
      }

      const inputSummary = createInputSummary(toolType, input, document);
      const historyId = database.prepare(`
        INSERT INTO ai_lab_history
          (user_id, tool_type, document_id, input_summary, output_json)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        req.user.id,
        toolType,
        document?.id || null,
        inputSummary,
        JSON.stringify(output)
      ).lastInsertRowid;

      return res.status(201).json({
        historyId,
        toolType,
        output,
        source: document ? {
          documentId: document.id,
          fileName: document.original_name,
          mimeType: document.mime_type,
          pageCount: document.page_count,
        } : null,
      });
    } catch (error) {
      if (error?.code === 'AI_INVALID_RESPONSE') {
        return res.status(502).json({ error: error.publicMessage });
      }
      if ([502, 503, 504].includes(error?.status)) {
        return res.status(error.status).json({
          error: error.publicMessage || 'The AI service is temporarily unavailable.',
        });
      }
      return next(error);
    }
  };
}

function createPhase4ToolHandler({
  toolType,
  database,
  documentService,
  generateResponse,
  generate,
  getValidationOptions,
  persist,
}) {
  return async (req, res, next) => {
    try {
      const documentIds = req.body.documentIds ||
        (req.body.documentId ? [req.body.documentId] : []);
      const documents = [];
      for (const documentId of documentIds) {
        const document = documentService.getOwnedDocument(documentId, req.user.id);
        if (!document) {
          return res.status(404).json({ error: 'Selected document not found.' });
        }
        documents.push(document);
      }

      const textParts = documents.map((document) =>
        `[Selected document: ${document.original_name}]\n${document.extracted_text}`);
      if (typeof req.body.sourceText === 'string' && req.body.sourceText.trim()) {
        textParts.push(`[Pasted source text]\n${req.body.sourceText.trim()}`);
      }
      if (!textParts.length && typeof req.body.topic === 'string' && req.body.topic.trim()) {
        textParts.push(`Study topic: ${req.body.topic.trim()}`);
      }
      const sourceText = textParts.join('\n\n');
      if (!sourceText.trim()) {
        return res.status(400).json({
          error: 'Select a document or provide source text or a topic.',
        });
      }
      if (sourceText.length > MAX_SOURCE_CHARS) {
        return res.status(413).json({
          error: `Combined source text must be ${MAX_SOURCE_CHARS} characters or fewer.`,
        });
      }

      const input = {
        ...req.body,
        sourceText,
        topic: req.body.topic,
      };
      const output = await generate(input, generateResponse);
      try {
        validateAILabOutput(toolType, output, getValidationOptions(req.body));
      } catch {
        return res.status(502).json({
          error: 'The AI returned an invalid structured result. Please try again.',
        });
      }

      const documentId = documents.length === 1 ? documents[0].id : null;
      const inputSummary = createPhase4InputSummary(toolType, req.body, documents);
      const saved = persist({
        database,
        userId: req.user.id,
        toolType,
        documentId,
        documents,
        inputSummary,
        input: req.body,
        output,
      });
      const source = documents.length
        ? documents.map((document) => ({
          documentId: document.id,
          fileName: document.original_name,
          mimeType: document.mime_type,
          pageCount: document.page_count,
        }))
        : null;

      return res.status(201).json({
        historyId: saved.historyId,
        toolType,
        output,
        source,
        ...(saved.deckId ? { deckId: saved.deckId } : {}),
      });
    } catch (error) {
      if (error?.code === 'AI_INVALID_RESPONSE') {
        return res.status(502).json({ error: error.publicMessage });
      }
      if ([502, 503, 504].includes(error?.status)) {
        return res.status(error.status).json({
          error: error.publicMessage || 'The AI service is temporarily unavailable.',
        });
      }
      return next(error);
    }
  };
}

function persistAIHistory({
  database,
  userId,
  toolType,
  documentId,
  inputSummary,
  output,
}) {
  return database.transaction(() => ({
    historyId: database.prepare(`
      INSERT INTO ai_lab_history
        (user_id, tool_type, document_id, input_summary, output_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      userId,
      toolType,
      documentId,
      inputSummary,
      JSON.stringify(output)
    ).lastInsertRowid,
  }))();
}

function persistFlashcardDeck(context) {
  const { database, userId, documentId, input, inputSummary, output } = context;
  return database.transaction(() => {
    const sourceType = documentId
      ? 'document'
      : input.sourceText?.trim()
        ? 'text'
        : 'topic';
    const deckId = database.prepare(`
      INSERT INTO flashcard_decks
        (user_id, document_id, title, source_type, card_type)
      VALUES (?, ?, ?, ?, ?)
    `).run(userId, documentId, output.title, sourceType, input.cardType).lastInsertRowid;
    const insertCard = database.prepare(`
      INSERT INTO flashcards (deck_id, user_id, card_type, front, back)
      VALUES (?, ?, ?, ?, ?)
    `);
    output.cards.forEach((card) => {
      insertCard.run(deckId, userId, card.card_type, card.front, card.back);
    });
    const historyId = database.prepare(`
      INSERT INTO ai_lab_history
        (user_id, tool_type, document_id, input_summary, output_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      userId,
      'generate-flashcards',
      documentId,
      inputSummary,
      JSON.stringify(output)
    ).lastInsertRowid;
    return { deckId, historyId };
  })();
}

function createPhase4InputSummary(toolType, input, documents) {
  const sourceNames = documents.map((document) => document.original_name).join(', ');
  if (toolType === 'generate-flashcards') {
    return `Flashcards: ${input.count} ${input.cardType} cards${sourceNames ? ` from ${sourceNames}` : ''}${input.topic ? ` about ${input.topic.trim()}` : ''}`;
  }
  if (toolType === 'generate-question-paper') {
    return `Practice paper: ${input.subject.trim()}, ${input.totalMarks} marks${sourceNames ? ` from ${sourceNames}` : ''}`;
  }
  return `PYQ analysis${sourceNames ? ` of ${sourceNames}` : ' from pasted source text'}`;
}

function validateDocumentId(documentId) {
  return Number.isSafeInteger(documentId) && documentId > 0
    ? null
    : 'Select a valid document.';
}

function extractPageMarkers(text) {
  return [...new Set(
    [...String(text).matchAll(/\[Page\s+\d+\]/gi)].map((match) => match[0])
  )];
}

function createInputSummary(toolType, input, document) {
  if (toolType === 'summarize-text') {
    return `Text summary: ${input.sourceText.slice(0, 300)}`;
  }
  if (toolType === 'pdf-chat') {
    return `Question about ${document.original_name}: ${input.question.slice(0, 240)}`;
  }
  return `${toolType} for ${document.original_name}`;
}

function toHistoryItem(row) {
  let output;
  try {
    output = JSON.parse(row.output_json);
  } catch {
    throw new Error('Stored AI Lab history contains invalid structured data.');
  }
  if (!TOOL_TYPES.includes(row.tool_type)) {
    throw new Error('Stored AI Lab history has an unsupported tool type.');
  }
  validateAILabOutput(row.tool_type, output);
  return {
    id: row.id,
    toolType: row.tool_type,
    source: row.document_id ? {
      documentId: row.document_id,
      fileName: row.document_name,
      pageCount: row.page_count,
    } : null,
    inputSummary: row.input_summary,
    output,
    createdAt: row.created_at,
  };
}

function toHistorySummary(row) {
  if (!TOOL_TYPES.includes(row.tool_type)) {
    throw new Error('Stored AI Lab history has an unsupported tool type.');
  }
  return {
    id: row.id,
    toolType: row.tool_type,
    documentId: row.document_id,
    documentName: row.document_name,
    pageCount: row.page_count,
    inputSummary: row.input_summary,
    createdAt: row.created_at,
  };
}

module.exports = createAiLabRouter;
