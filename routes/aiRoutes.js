const express = require('express');
const { validateBody } = require('../middleware/validate');
const { generateStudyResponse } = require('../services/aiService');
const {
  createDocumentService,
  DocumentServiceError,
} = require('../services/documentService');

function createAiRouter({
  database = require('../db/database'),
  documentService = createDocumentService({ database }),
  generateResponse = generateStudyResponse,
} = {}) {
  const router = express.Router();
  const upload = documentService.createUploadMiddleware('notesFile');

  function ensureOwnedChat(sessionId, userId) {
    const existing = database.prepare(
      'SELECT user_id FROM chats WHERE id = ?'
    ).get(sessionId);
    if (existing && existing.user_id !== userId) {
      const error = new Error('This chat is not available to the current user.');
      error.status = 403;
      throw error;
    }
    if (!existing) {
      database.prepare(`
        INSERT INTO chats (id, user_id, title, messages_json, created_at, updated_at)
        VALUES (?, ?, ?, '[]', strftime('%Y-%m-%d %H:%M:%f', 'now'),
          strftime('%Y-%m-%d %H:%M:%f', 'now'))
      `).run(sessionId, userId, 'New Chat');
    }
  }

  function validateSessionId(sessionId) {
    return typeof sessionId === 'string' &&
      /^[a-zA-Z0-9_-]{1,100}$/.test(sessionId);
  }

  router.post('/upload', upload, async (req, res, next) => {
    const file = req.file;
    try {
      const sessionId = String(req.body.sessionId || req.query.sessionId || '');
      if (!validateSessionId(sessionId)) {
        return res.status(400).json({ error: 'A valid chat session is required.' });
      }
      if (!file) {
        return res.status(400).json({
          error: 'Choose a PDF, TXT, or Markdown file with a valid file type.',
        });
      }

      ensureOwnedChat(sessionId, req.user.id);
      const document = await documentService.persistUploadedFile(file, req.user.id);

      return res.json({
        success: true,
        documentId: document.id,
        fileName: document.original_name,
        charCount: document.extracted_text.length,
        pageCount: document.page_count,
      });
    } catch (error) {
      if (error.status === 403) {
        return res.status(403).json({ error: error.message });
      }
      if (error instanceof DocumentServiceError) {
        return res.status(error.status).json({ error: error.message });
      }
      return next(error);
    }
  });

  router.post('/chat', validateBody((body) => {
    if (!validateSessionId(body.sessionId)) return 'A valid chat session is required.';
    if (body.prompt !== undefined && typeof body.prompt !== 'string') {
      return 'The prompt must be text.';
    }
    if (String(body.prompt || '').length > 5000) return 'The prompt is too long.';
    if (!['chat', 'summary', 'quiz', 'revision'].includes(body.action || 'chat')) {
      return 'Choose a valid study action.';
    }
    if (body.hasNotes && !Number.isInteger(Number(body.documentId))) {
      return 'Select an uploaded document before using its notes.';
    }
    return null;
  }), async (req, res, next) => {
    const { sessionId, prompt = '', action = 'chat', hasNotes = false } = req.body;
    try {
      ensureOwnedChat(sessionId, req.user.id);
      let document = null;
      if (hasNotes) {
        document = database.prepare(`
          SELECT id, extracted_text FROM uploaded_documents
          WHERE id = ? AND user_id = ?
        `).get(Number(req.body.documentId), req.user.id);
        if (!document) {
          return res.status(404).json({ error: 'The uploaded document was not found.' });
        }
      }

      const result = await generateResponse({
        prompt,
        action,
        notesText: document?.extracted_text || '',
      });
      const userContent = prompt.trim() || (document ? `Uploaded ${document.id}` : action);
      const insertMessages = database.transaction(() => {
        const insert = database.prepare(`
          INSERT INTO chat_messages (chat_id, user_id, role, content, document_id)
          VALUES (?, ?, ?, ?, ?)
        `);
        insert.run(sessionId, req.user.id, 'user', userContent, document?.id || null);
        insert.run(
          sessionId,
          req.user.id,
          'assistant',
          JSON.stringify(result),
          document?.id || null
        );
        database.prepare(`
          UPDATE chats SET updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND user_id = ?
        `).run(sessionId, req.user.id);
      });
      insertMessages();

      return res.json(result);
    } catch (error) {
      if (error.status === 403) {
        return res.status(403).json({ error: error.message });
      }
      return next(error);
    }
  });

  return router;
}

module.exports = createAiRouter;
