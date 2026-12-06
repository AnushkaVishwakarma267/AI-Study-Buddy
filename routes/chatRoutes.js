const crypto = require('crypto');
const express = require('express');
const { validateBody } = require('../middleware/validate');
const { generateStudyResponse } = require('../services/aiService');

const CHAT_ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const MAX_TITLE_LENGTH = 72;
const MAX_MESSAGE_LENGTH = 12000;

function createChatRouter({
  database = require('../db/database'),
  generateResponse = generateStudyResponse,
} = {}) {
  const router = express.Router();

  function getOwnedChat(chatId, userId) {
    if (!CHAT_ID_PATTERN.test(chatId)) return null;
    return database.prepare(`
      SELECT id, user_id, title, created_at, updated_at
      FROM chats WHERE id = ? AND user_id = ?
    `).get(chatId, userId) || null;
  }

  router.get('/', (req, res, next) => {
    try {
      const chats = database.prepare(`
        SELECT
          chats.id,
          chats.title,
          chats.created_at,
          chats.updated_at
        FROM chats
        WHERE chats.user_id = ?
        ORDER BY COALESCE(chats.updated_at, chats.created_at) DESC, chats.id DESC
      `).all(req.user.id);
      return res.json({ chats });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/', validateBody((body) => {
    if (body.title === undefined) return null;
    if (typeof body.title !== 'string' || !body.title.trim()) {
      return 'Chat title must be a non-empty string.';
    }
    if (body.title.trim().length > MAX_TITLE_LENGTH) {
      return `Chat title must be ${MAX_TITLE_LENGTH} characters or fewer.`;
    }
    return null;
  }), (req, res, next) => {
    try {
      const chatId = crypto.randomUUID();
      const title = req.body.title?.trim() || 'New Chat';
      database.prepare(`
        INSERT INTO chats
          (id, user_id, title, messages_json, created_at, updated_at)
        VALUES (?, ?, ?, '[]', strftime('%Y-%m-%d %H:%M:%f', 'now'),
          strftime('%Y-%m-%d %H:%M:%f', 'now'))
      `).run(chatId, req.user.id, title);
      const chat = getOwnedChat(chatId, req.user.id);
      return res.status(201).json({ chat });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/:id', (req, res, next) => {
    try {
      const chat = getOwnedChat(req.params.id, req.user.id);
      if (!chat) return res.status(404).json({ error: 'Chat not found.' });

      const messages = database.prepare(`
        SELECT id, role, content, document_id, created_at
        FROM chat_messages
        WHERE chat_id = ? AND user_id = ?
        ORDER BY id ASC
      `).all(chat.id, req.user.id);
      return res.json({ chat, messages });
    } catch (error) {
      return next(error);
    }
  });

  router.patch('/:id', validateBody((body) => {
    if (typeof body.title !== 'string' || !body.title.trim()) {
      return 'Chat title must be a non-empty string.';
    }
    if (body.title.trim().length > MAX_TITLE_LENGTH) {
      return `Chat title must be ${MAX_TITLE_LENGTH} characters or fewer.`;
    }
    return null;
  }), (req, res, next) => {
    try {
      const result = database.prepare(`
        UPDATE chats SET title = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
        WHERE id = ? AND user_id = ?
      `).run(req.body.title.trim(), req.params.id, req.user.id);
      if (!result.changes) return res.status(404).json({ error: 'Chat not found.' });
      return res.json({ chat: getOwnedChat(req.params.id, req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/:id', (req, res, next) => {
    try {
      const result = database.prepare(
        'DELETE FROM chats WHERE id = ? AND user_id = ?'
      ).run(req.params.id, req.user.id);
      if (!result.changes) return res.status(404).json({ error: 'Chat not found.' });
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  router.post('/:id/messages', validateBody((body) => {
    if (typeof body.content !== 'string' || !body.content.trim()) {
      return 'Message content is required.';
    }
    if (body.content.length > MAX_MESSAGE_LENGTH) {
      return `Messages must be ${MAX_MESSAGE_LENGTH} characters or fewer.`;
    }
    if (
      body.documentId !== undefined &&
      body.documentId !== null &&
      (!Number.isInteger(Number(body.documentId)) || Number(body.documentId) < 1)
    ) {
      return 'Document selection is invalid.';
    }
    return null;
  }), async (req, res, next) => {
    try {
      const chat = getOwnedChat(req.params.id, req.user.id);
      if (!chat) return res.status(404).json({ error: 'Chat not found.' });

      const documentId = req.body.documentId == null
        ? null
        : Number(req.body.documentId);
      let document = null;
      if (documentId !== null) {
        document = database.prepare(`
          SELECT id, extracted_text
          FROM uploaded_documents
          WHERE id = ? AND user_id = ?
        `).get(documentId, req.user.id);
        if (!document) {
          return res.status(404).json({ error: 'Selected document not found.' });
        }
      }

      const content = req.body.content.trim();
      const priorMessages = database.prepare(`
        SELECT role, content
        FROM chat_messages
        WHERE chat_id = ? AND user_id = ?
        ORDER BY id DESC
        LIMIT 20
      `).all(chat.id, req.user.id).reverse();
      const isFirstMessage =
        priorMessages.length === 0 && chat.title.toLowerCase() === 'new chat';
      const title = isFirstMessage ? conciseTitle(content) : chat.title;

      const insertUserMessage = database.transaction(() => {
        const result = database.prepare(`
          INSERT INTO chat_messages (chat_id, user_id, role, content, document_id)
          VALUES (?, ?, 'user', ?, ?)
        `).run(chat.id, req.user.id, content, documentId);
        database.prepare(`
          UPDATE chats
          SET title = ?, updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
          WHERE id = ? AND user_id = ?
        `).run(title, chat.id, req.user.id);
        return result.lastInsertRowid;
      });
      const userMessageId = insertUserMessage();

      let aiResult;
      try {
        aiResult = await generateResponse({
          action: 'chat',
          prompt: content,
          messages: priorMessages,
          notesText: document?.extracted_text || '',
        });
      } catch (error) {
        const status = [502, 503, 504].includes(error?.status) ? error.status : 502;
        const message = error?.publicMessage ||
          (status === 503
            ? 'AI responses are not configured. Add GEMINI_API_KEY to the server environment.'
            : status === 504
              ? 'The AI response took too long. Please try again.'
              : 'The AI service is temporarily unavailable. Please try again.');
        return res.status(status).json({ error: message });
      }

      if (typeof aiResult?.reply !== 'string' || !aiResult.reply.trim()) {
        return res.status(502).json({
          error: 'The AI returned an empty response. Please try again.',
        });
      }

      const assistantContent = aiResult.reply.trim();
      const insertAssistantMessage = database.transaction(() => {
        const result = database.prepare(`
          INSERT INTO chat_messages (chat_id, user_id, role, content, document_id)
          VALUES (?, ?, 'assistant', ?, ?)
        `).run(chat.id, req.user.id, assistantContent, documentId);
        database.prepare(`
          UPDATE chats
          SET updated_at = strftime('%Y-%m-%d %H:%M:%f', 'now')
          WHERE id = ? AND user_id = ?
        `).run(chat.id, req.user.id);
        return database.prepare(`
          SELECT id, role, content, document_id, created_at
          FROM chat_messages WHERE id = ?
        `).get(result.lastInsertRowid);
      });
      const assistantMessage = insertAssistantMessage();
      const userMessage = database.prepare(`
        SELECT id, role, content, document_id, created_at
        FROM chat_messages WHERE id = ?
      `).get(userMessageId);

      return res.status(201).json({
        chat: getOwnedChat(chat.id, req.user.id),
        userMessage,
        assistantMessage,
        source: aiResult.source || null,
      });
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

function conciseTitle(content) {
  const firstLine = content.replace(/\s+/g, ' ').trim();
  return firstLine.length > MAX_TITLE_LENGTH
    ? `${firstLine.slice(0, MAX_TITLE_LENGTH - 1).trimEnd()}…`
    : firstLine;
}

module.exports = createChatRouter;
