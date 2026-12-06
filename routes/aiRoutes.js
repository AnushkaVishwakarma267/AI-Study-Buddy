const express = require('express');
const multer = require('multer');
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const db = require('../db/database');
const {
  generateAiLabResponse,
  generateChatResponse,
  generateStudyResponse,
} = require('../services/aiService');
const { extractPdfText } = require('../services/pdfService');
const aiLabDocumentStore = require('../services/aiLabDocumentStore');
const { isTransientGeminiError } = require('../services/aiStructuredOutput');
const { requireAuth } = require('../middleware/authMiddleware');

const router = express.Router();
const upload = multer({ dest: 'uploads/', limits: { fileSize: 5 * 1024 * 1024 } });
const aiLabPdfUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, callback) {
    if (path.extname(file.originalname).toLowerCase() !== '.pdf' || file.mimetype !== 'application/pdf') {
      const error = new Error('Only PDF documents are supported.');
      error.code = 'AI_LAB_FILE_TYPE';
      callback(error);
      return;
    }
    callback(null, true);
  },
});

function handleChatUpload(req, res, next) {
  upload.single('notesFile')(req, res, (error) => {
    if (!error) return next();

    console.error('Upload middleware error:', error.code || error.name);
    if (error.code === 'LIMIT_FILE_SIZE') {
      return res.status(413).json({ error: 'Uploaded files must be 5 MB or smaller.' });
    }

    return res
      .status(error instanceof multer.MulterError ? 400 : 500)
      .json({ error: 'Failed to process the uploaded file.' });
  });
}

router.use(requireAuth);

const sessionNotesStore = new Map();
const conversationLocks = new Map();
const MAX_PROMPT_LENGTH = 8000;
const MAX_CONTEXT_CHARACTERS = 40000;
const MAX_AI_LAB_TEXT_BYTES = 65000;
const MAX_AI_LAB_QUESTION_BYTES = 12000;
const MAX_AI_LAB_PDF_TEXT = 75000;
const conversationIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const aiLabTools = new Map([
  ['text-summarizer', 'Text summarizer'],
  ['pdf-understanding', 'PDF understanding'],
  ['ai-notes', 'AI notes generator'],
  ['question-answering', 'Question answering'],
  ['text-explainer', 'Text explainer'],
  ['important-points', 'Important points extractor'],
]);

function requestBody(req) {
  return req.body && typeof req.body === 'object' && !Array.isArray(req.body)
    ? req.body
    : {};
}

function readMessages(value) {
  let messages;
  try {
    messages = JSON.parse(value);
  } catch {
    const error = new Error('Stored conversation data is invalid.');
    error.code = 'CHAT_DATA_INVALID';
    throw error;
  }
  if (!Array.isArray(messages)) {
    const error = new Error('Stored conversation data is invalid.');
    error.code = 'CHAT_DATA_INVALID';
    throw error;
  }
  return messages.map((message) => {
    if (
      !message ||
      !['user', 'assistant'].includes(message.role) ||
      typeof message.content !== 'string'
    ) {
      const error = new Error('Stored conversation data is invalid.');
      error.code = 'CHAT_DATA_INVALID';
      throw error;
    }
    return {
      id: typeof message.id === 'string' ? message.id : crypto.randomUUID(),
      role: message.role,
      content: message.content,
      createdAt: typeof message.createdAt === 'string' ? message.createdAt : null,
      requestId: typeof message.requestId === 'string' ? message.requestId : null,
    };
  });
}

function conversationResponse(row, messages = []) {
  return {
    id: row.id,
    title: row.title,
    updatedAt: row.updated_at,
    preview: messages.at(-1)?.content.slice(0, 180) || '',
    messages,
  };
}

function deriveTitle(prompt) {
  const title = prompt.replace(/\s+/g, ' ').trim();
  return Array.from(title).slice(0, 60).join('') || 'New Chat';
}

function makeRouteError(status, code, message) {
  const error = new Error(message);
  error.isChatRouteError = true;
  error.status = status;
  error.code = code;
  return error;
}

function boundedContext(messages) {
  const context = messages.slice(-20);
  let characters = context.reduce((total, message) => total + message.content.length, 0);
  while (context.length > 1 && characters > MAX_CONTEXT_CHARACTERS) {
    characters -= context.shift().content.length;
  }
  return context;
}

async function withConversationLock(key, operation) {
  const previous = conversationLocks.get(key) || Promise.resolve();
  const current = previous.catch(() => {}).then(operation);
  conversationLocks.set(key, current);
  try {
    return await current;
  } finally {
    if (conversationLocks.get(key) === current) conversationLocks.delete(key);
  }
}

function respondWithChatError(res, error) {
  if (error.isChatRouteError) {
    return res.status(error.status).json({
      error: { code: error.code, message: error.message },
    });
  }

  const message = String(error?.message || '');
  const status = Number(error?.status || error?.code);
  let response = {
    status: 502,
    code: 'AI_REQUEST_FAILED',
    message: 'The AI response could not be generated. Please try again.',
  };

  if (error?.code === 'GEMINI_API_KEY_MISSING') {
    response = {
      status: 503,
      code: 'AI_NOT_CONFIGURED',
      message: 'AI chat is not configured on this server.',
    };
  } else if (error?.code === 'GEMINI_EMPTY_RESPONSE') {
    response = {
      status: 502,
      code: 'AI_EMPTY_RESPONSE',
      message: 'The AI returned an empty response. Please try again.',
    };
  } else if (error?.code === 'GEMINI_INVALID_RESPONSE') {
    response = {
      status: 502,
      code: 'AI_INVALID_RESPONSE',
      message: 'The AI returned a response in an unexpected format. Please try again.',
    };
  } else if (error?.code === 'GEMINI_RESPONSE_TRUNCATED') {
    response = {
      status: 502,
      code: 'AI_RESPONSE_INCOMPLETE',
      message: 'The AI response was incomplete. Please try again.',
    };
  } else if (
    status === 401 ||
    /API_KEY_INVALID|API key not valid|invalid API key/i.test(message)
  ) {
    response = {
      status: 503,
      code: 'AI_CREDENTIALS_INVALID',
      message: 'AI chat is temporarily unavailable because the server credentials are invalid.',
    };
  } else if (
    status === 429 ||
    /RESOURCE_EXHAUSTED|quota/i.test(message)
  ) {
    response = {
      status: 429,
      code: 'AI_QUOTA_EXHAUSTED',
      message: 'AI usage is temporarily unavailable. Please try again later.',
    };
  } else if (
    status === 404 ||
    /NOT_FOUND|model.*not found|unsupported model/i.test(message)
  ) {
    response = {
      status: 503,
      code: 'AI_MODEL_UNAVAILABLE',
      message: 'The configured Gemini model is unavailable. Please contact the administrator.',
    };
  } else if (
    error?.name === 'TimeoutError' ||
    error?.name === 'AbortError' ||
    /timed out|timeout/i.test(message)
  ) {
    response = {
      status: 504,
      code: 'AI_TIMEOUT',
      message: 'The AI request timed out. Please try again.',
    };
  } else if (
    /fetch failed|ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|network/i.test(message)
  ) {
    response = {
      status: 503,
      code: 'AI_NETWORK_ERROR',
      message: 'The AI service could not be reached. Check your connection and try again.',
    };
  } else if (isTransientGeminiError(error)) {
    response = {
      status: 503,
      code: 'AI_TEMPORARILY_UNAVAILABLE',
      message: 'AI chat is temporarily unavailable. Please try again.',
    };
  }

  console.error('Gemini request failed:', error?.status || error?.code || error?.name || 'unknown');
  return res.status(response.status).json({
    error: { code: response.code, message: response.message },
  });
}

async function processConversationMessage(req) {
  const body = requestBody(req);
  const conversationId = typeof body.conversationId === 'string' ? body.conversationId : '';
  if (!conversationIdPattern.test(conversationId)) {
    throw makeRouteError(400, 'INVALID_CONVERSATION_ID', 'A valid conversation ID is required.');
  }

  const row = db.prepare(
    'SELECT id, user_id, title, messages_json, updated_at FROM chats WHERE id = ? AND user_id = ?'
  ).get(conversationId, req.user.id);
  if (!row) {
    throw makeRouteError(404, 'CONVERSATION_NOT_FOUND', 'Conversation not found.');
  }

  if (body.hasNotes !== undefined && typeof body.hasNotes !== 'boolean') {
    throw makeRouteError(400, 'INVALID_NOTES_SETTING', 'The notes setting must be true or false.');
  }
  let notesText = '';
  if (body.hasNotes === true) {
    const sessionId = typeof body.sessionId === 'string' ? body.sessionId : '';
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) {
      throw makeRouteError(400, 'INVALID_SESSION_ID', 'A valid notes session is required.');
    }
    notesText = sessionNotesStore.get(getNotesKey(req.user.id, sessionId)) || '';
    if (!notesText) {
      throw makeRouteError(400, 'NOTES_NOT_AVAILABLE', 'Uploaded notes could not be found. Please upload them again.');
    }
  }

  const messages = readMessages(row.messages_json);
  if (body.regenerate === true) {
    const userMessageId = typeof body.userMessageId === 'string' ? body.userMessageId : '';
    const messageIndex = messages.findIndex(
      (message) => message.id === userMessageId && message.role === 'user'
    );
    if (messageIndex < 0 || messages[messageIndex + 1]?.role !== 'assistant') {
      throw makeRouteError(400, 'INVALID_REGENERATION', 'The response cannot be regenerated.');
    }
    const context = boundedContext(messages.slice(0, messageIndex + 1));
    const content = await generateChatResponse(context, notesText);
    messages[messageIndex + 1] = {
      ...messages[messageIndex + 1],
      content,
      createdAt: new Date().toISOString(),
    };
    const updatedAt = new Date().toISOString();
    db.prepare('UPDATE chats SET messages_json = ?, updated_at = ? WHERE id = ? AND user_id = ?')
      .run(JSON.stringify(messages), updatedAt, conversationId, req.user.id);
    const updatedRow = { ...row, updated_at: updatedAt };
    return {
      conversation: conversationResponse(updatedRow, messages),
      assistantMessage: messages[messageIndex + 1],
    };
  }

  const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';
  if (!prompt) {
    throw makeRouteError(400, 'PROMPT_REQUIRED', 'Enter a message before sending.');
  }
  if (Buffer.byteLength(prompt, 'utf8') > MAX_PROMPT_LENGTH) {
    throw makeRouteError(413, 'PROMPT_TOO_LARGE', 'Messages must be 8,000 characters or fewer.');
  }

  const requestId = typeof body.requestId === 'string' ? body.requestId : '';
  if (!conversationIdPattern.test(requestId)) {
    throw makeRouteError(400, 'INVALID_REQUEST_ID', 'A valid request ID is required.');
  }
  const previousRequestIndex = messages.findIndex(
    (message) => message.role === 'user' && message.requestId === requestId
  );
  if (previousRequestIndex >= 0) {
    const assistantMessage = messages[previousRequestIndex + 1];
    if (assistantMessage?.role === 'assistant') {
      return {
        conversation: conversationResponse(row, messages),
        assistantMessage,
      };
    }
  }

  const userMessage = {
    id: crypto.randomUUID(),
    requestId,
    role: 'user',
    content: prompt,
    createdAt: new Date().toISOString(),
  };
  const content = await generateChatResponse(
    boundedContext([...messages, userMessage]),
    notesText
  );
  const assistantMessage = {
    id: crypto.randomUUID(),
    role: 'assistant',
    content,
    createdAt: new Date().toISOString(),
  };
  const nextMessages = [...messages, userMessage, assistantMessage];
  const title = row.title === 'New Chat' && !messages.some((message) => message.role === 'user')
    ? deriveTitle(prompt)
    : row.title;
  const updatedAt = new Date().toISOString();

  db.prepare(`
    UPDATE chats
    SET title = ?, messages_json = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(title, JSON.stringify(nextMessages), updatedAt, conversationId, req.user.id);

  return {
    conversation: conversationResponse({ ...row, title, updated_at: updatedAt }, nextMessages),
    assistantMessage,
  };
}

function getSessionId(req, res) {
  const sessionId = req.body?.sessionId ?? req.query.sessionId;
  if (typeof sessionId !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId)) {
    res.status(400).json({ error: 'A valid session identifier is required.' });
    return null;
  }
  return sessionId;
}

function getNotesKey(userId, sessionId) {
  return `${userId}:${sessionId}`;
}

const aiLabDocumentCleanupTimer = setInterval(aiLabDocumentStore.cleanupExpired, 60_000);
aiLabDocumentCleanupTimer.unref();

function getAiLabInput(body, field, label = 'Text', maxBytes = MAX_AI_LAB_TEXT_BYTES) {
  const value = typeof body[field] === 'string' ? body[field].trim() : '';
  if (!value) {
    throw makeRouteError(400, 'AI_LAB_INPUT_REQUIRED', `${label} is required.`);
  }
  if (Buffer.byteLength(value, 'utf8') > maxBytes) {
    throw makeRouteError(413, 'AI_LAB_INPUT_TOO_LARGE', `${label} exceeds the allowed size.`);
  }
  return value;
}

function safeDocumentFileName(fileName) {
  const normalizedPath = String(fileName || '').replace(/\\/g, '/');
  const baseName = path.basename(normalizedPath)
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim()
    .slice(0, 120);
  return baseName || 'document.pdf';
}

function respondWithAiLabUploadError(res, error) {
  if (error?.code === 'LIMIT_FILE_SIZE') {
    return res.status(413).json({
      error: { code: 'AI_LAB_FILE_TOO_LARGE', message: 'PDF documents must be 5 MB or smaller.' },
    });
  }
  if (error?.code === 'AI_LAB_FILE_TYPE') {
    return res.status(415).json({
      error: { code: 'AI_LAB_FILE_TYPE', message: 'Choose a PDF file with a valid PDF content type.' },
    });
  }
  console.error('AI Lab PDF upload failed:', error?.code || error?.name || 'unknown');
  return res.status(500).json({
    error: { code: 'AI_LAB_UPLOAD_FAILED', message: 'The PDF could not be processed.' },
  });
}

router.post('/ai-lab/documents', (req, res) => {
  aiLabPdfUpload.single('document')(req, res, async (uploadError) => {
    if (uploadError) {
      respondWithAiLabUploadError(res, uploadError);
      return;
    }
    if (!req.file) {
      res.status(400).json({
        error: { code: 'AI_LAB_FILE_REQUIRED', message: 'Choose a PDF document to upload.' },
      });
      return;
    }

    const header = req.file.buffer.subarray(0, 1024);
    if (!header.includes(Buffer.from('%PDF-'))) {
      res.status(415).json({
        error: { code: 'AI_LAB_FILE_INVALID', message: 'The uploaded file is not a valid PDF document.' },
      });
      return;
    }

    try {
      const extractedText = (await extractPdfText(req.file.buffer)).replace(/\0/g, '').trim();
      if (!extractedText) {
        res.status(422).json({
          error: {
            code: 'AI_LAB_PDF_NO_TEXT',
            message: 'No selectable text was found. Scanned or image-only PDFs are not supported because OCR is not available.',
          },
        });
        return;
      }

      const documentId = crypto.randomUUID();
      const documentName = safeDocumentFileName(req.file.originalname);
      const text = extractedText.slice(0, MAX_AI_LAB_PDF_TEXT);
      const document = aiLabDocumentStore.add({
        id: documentId,
        userId: req.user.id,
        fileName: documentName,
        text,
        truncated: extractedText.length > text.length,
      });

      return res.status(201).json({
        document: {
          id: documentId,
          fileName: document.fileName,
          characterCount: text.length,
          truncated: document.truncated,
          expiresInSeconds: Math.floor(aiLabDocumentStore.DOCUMENT_TTL_MS / 1000),
        },
      });
    } catch (error) {
      console.error('AI Lab PDF parsing failed:', error?.code || error?.name || 'unknown');
      return res.status(422).json({
        error: { code: 'AI_LAB_PDF_UNREADABLE', message: 'The PDF could not be read. Try a text-based PDF.' },
      });
    }
  });
});

router.delete('/ai-lab/documents/:id', (req, res) => {
  if (!aiLabDocumentStore.removeOwned(req.params.id, req.user.id)) {
    return res.status(404).json({
      error: { code: 'AI_LAB_DOCUMENT_NOT_FOUND', message: 'The uploaded document was not found.' },
    });
  }
  return res.json({ success: true });
});

router.post('/ai-lab/tools/:toolId', async (req, res) => {
  const toolId = req.params.toolId;
  if (!aiLabTools.has(toolId)) {
    return res.status(404).json({
      error: { code: 'AI_LAB_TOOL_NOT_FOUND', message: 'This AI Lab tool is not available.' },
    });
  }

  const body = requestBody(req);
  let generationInput;
  let historyInput = '';
  let documentName = null;
  let titleInput = '';
  try {
    if (toolId === 'text-summarizer') {
      const text = getAiLabInput(body, 'text', 'Text');
      const style = body.style === undefined ? 'concise' : body.style;
      if (!['concise', 'detailed', 'key-points', 'bullets'].includes(style)) {
        throw makeRouteError(400, 'AI_LAB_STYLE_INVALID', 'Choose a valid summary style.');
      }
      generationInput = { toolId, text, style };
      historyInput = text;
      titleInput = text;
    } else if (toolId === 'pdf-understanding') {
      const documentId = typeof body.documentId === 'string' ? body.documentId : '';
      const task = body.task === undefined ? 'summary' : body.task;
      if (!conversationIdPattern.test(documentId)) {
        throw makeRouteError(400, 'AI_LAB_DOCUMENT_REQUIRED', 'Upload a PDF before using this tool.');
      }
      if (!['summary', 'topics', 'question'].includes(task)) {
        throw makeRouteError(400, 'AI_LAB_TASK_INVALID', 'Choose a valid PDF task.');
      }
      const document = aiLabDocumentStore.getOwned(documentId, req.user.id);
      if (!document) {
        throw makeRouteError(404, 'AI_LAB_DOCUMENT_NOT_FOUND', 'The uploaded document was not found.');
      }
      const question = task === 'question'
        ? getAiLabInput(body, 'question', 'Question', MAX_AI_LAB_QUESTION_BYTES)
        : '';
      generationInput = { toolId, text: document.text, task, question };
      documentName = document.fileName;
      historyInput = `PDF task: ${task}${question ? `\nQuestion: ${question}` : ''}`;
      titleInput = question || task;
    } else if (toolId === 'question-answering') {
      const text = getAiLabInput(body, 'text', 'Study material');
      const question = getAiLabInput(body, 'question', 'Question', MAX_AI_LAB_QUESTION_BYTES);
      const style = body.style === undefined ? 'detailed' : body.style;
      if (!['short', 'detailed', 'explain'].includes(style)) {
        throw makeRouteError(400, 'AI_LAB_STYLE_INVALID', 'Choose a valid answer style.');
      }
      generationInput = { toolId, text, question, style };
      historyInput = `Question: ${question}\n\nStudy material:\n${text}`;
      titleInput = question;
    } else {
      const text = getAiLabInput(body, 'text');
      generationInput = { toolId, text };
      historyInput = text;
      titleInput = text;
    }

    const output = await generateAiLabResponse(generationInput);
    const historyId = crypto.randomUUID();
    const title = `${aiLabTools.get(toolId)}: ${Array.from(titleInput).slice(0, 100).join('')}`;
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO ai_lab_history (id, user_id, tool_id, title, input_text, output_text, document_name, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `).run(historyId, req.user.id, toolId, title, historyInput, output, documentName, createdAt);
    return res.json({
      historyId,
      toolId,
      title,
      output,
      documentName,
      createdAt,
    });
  } catch (error) {
    if (error.isChatRouteError) {
      return res.status(error.status).json({
        error: { code: error.code, message: error.message },
      });
    }
    return respondWithChatError(res, error);
  }
});

router.get('/ai-lab/history', (req, res) => {
  const parsedLimit = Number.parseInt(req.query.limit, 10);
  const limit = Number.isInteger(parsedLimit) && parsedLimit > 0
    ? Math.min(parsedLimit, 50)
    : 20;
  try {
    const history = db.prepare(`
      SELECT id, tool_id, title, document_name, created_at
      FROM ai_lab_history
      WHERE user_id = ?
      ORDER BY created_at DESC, id DESC
      LIMIT ?
    `).all(req.user.id, limit);
    return res.json({ history });
  } catch (error) {
    console.error('AI Lab history retrieval failed:', error.code || error.name);
    return res.status(500).json({
      error: { code: 'AI_LAB_HISTORY_FAILED', message: 'Unable to load AI Lab history.' },
    });
  }
});

router.get('/ai-lab/history/:id', (req, res) => {
  if (!conversationIdPattern.test(req.params.id)) {
    return res.status(400).json({
      error: { code: 'AI_LAB_HISTORY_ID_INVALID', message: 'A valid history ID is required.' },
    });
  }
  try {
    const entry = db.prepare(`
      SELECT id, tool_id, title, input_text, output_text, document_name, created_at
      FROM ai_lab_history
      WHERE id = ? AND user_id = ?
    `).get(req.params.id, req.user.id);
    if (!entry) {
      return res.status(404).json({
        error: { code: 'AI_LAB_HISTORY_NOT_FOUND', message: 'This history item was not found.' },
      });
    }
    return res.json({ history: entry });
  } catch (error) {
    console.error('AI Lab history item retrieval failed:', error.code || error.name);
    return res.status(500).json({
      error: { code: 'AI_LAB_HISTORY_FAILED', message: 'Unable to load this history item.' },
    });
  }
});

router.delete('/ai-lab/history/:id', (req, res) => {
  if (!conversationIdPattern.test(req.params.id)) {
    return res.status(400).json({
      error: { code: 'AI_LAB_HISTORY_ID_INVALID', message: 'A valid history ID is required.' },
    });
  }
  try {
    const result = db.prepare('DELETE FROM ai_lab_history WHERE id = ? AND user_id = ?')
      .run(req.params.id, req.user.id);
    if (!result.changes) {
      return res.status(404).json({
        error: { code: 'AI_LAB_HISTORY_NOT_FOUND', message: 'This history item was not found.' },
      });
    }
    return res.json({ success: true });
  } catch (error) {
    console.error('AI Lab history deletion failed:', error.code || error.name);
    return res.status(500).json({
      error: { code: 'AI_LAB_HISTORY_FAILED', message: 'Unable to delete this history item.' },
    });
  }
});

router.get('/conversations', (req, res) => {
  try {
    const rows = db.prepare(`
      SELECT id, title, messages_json, updated_at
      FROM chats
      WHERE user_id = ?
      ORDER BY updated_at DESC, id DESC
    `).all(req.user.id);
    const conversations = rows.map((row) => {
      const messages = readMessages(row.messages_json);
      return {
        id: row.id,
        title: row.title,
        updatedAt: row.updated_at,
        preview: messages.at(-1)?.content.slice(0, 180) || '',
      };
    });
    return res.json({ conversations });
  } catch (error) {
    console.error('Conversation list failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to load conversations right now.' });
  }
});

router.post('/conversations', (req, res) => {
  const requestedTitle = requestBody(req).title;
  const title = requestedTitle === undefined ? 'New Chat' : requestedTitle;
  if (typeof title !== 'string' || !title.trim() || Array.from(title.trim()).length > 80) {
    return res.status(400).json({ error: 'Conversation titles must contain 1 to 80 characters.' });
  }
  try {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO chats (id, user_id, title, messages_json, updated_at)
      VALUES (?, ?, ?, '[]', ?)
    `).run(id, req.user.id, title.trim(), createdAt);
    return res.status(201).json({
      conversation: { id, title: title.trim(), updatedAt: createdAt, preview: '', messages: [] },
    });
  } catch (error) {
    console.error('Conversation creation failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to create a conversation right now.' });
  }
});

router.get('/conversations/:id', (req, res) => {
  if (!conversationIdPattern.test(req.params.id)) {
    return res.status(400).json({ error: 'A valid conversation ID is required.' });
  }
  try {
    const row = db.prepare(`
      SELECT id, title, messages_json, updated_at
      FROM chats
      WHERE id = ? AND user_id = ?
    `).get(req.params.id, req.user.id);
    if (!row) return res.status(404).json({ error: 'Conversation not found.' });
    const messages = readMessages(row.messages_json);
    return res.json({ conversation: conversationResponse(row, messages) });
  } catch (error) {
    console.error('Conversation retrieval failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to load this conversation right now.' });
  }
});

router.patch('/conversations/:id', (req, res) => {
  if (!conversationIdPattern.test(req.params.id)) {
    return res.status(400).json({ error: 'A valid conversation ID is required.' });
  }
  const title = requestBody(req).title;
  if (typeof title !== 'string' || !title.trim() || Array.from(title.trim()).length > 80) {
    return res.status(400).json({ error: 'Conversation titles must contain 1 to 80 characters.' });
  }
  try {
    const result = db.prepare(`
      UPDATE chats
      SET title = ?, updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(title.trim(), new Date().toISOString(), req.params.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'Conversation not found.' });
    const row = db.prepare(`
      SELECT id, title, messages_json, updated_at
      FROM chats
      WHERE id = ? AND user_id = ?
    `).get(req.params.id, req.user.id);
    return res.json({ conversation: conversationResponse(row, readMessages(row.messages_json)) });
  } catch (error) {
    console.error('Conversation update failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to update this conversation right now.' });
  }
});

router.post('/conversations/:id/clear', (req, res) => {
  if (!conversationIdPattern.test(req.params.id)) {
    return res.status(400).json({ error: 'A valid conversation ID is required.' });
  }
  try {
    const updatedAt = new Date().toISOString();
    const result = db.prepare(`
      UPDATE chats
      SET title = 'New Chat', messages_json = '[]', updated_at = ?
      WHERE id = ? AND user_id = ?
    `).run(updatedAt, req.params.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'Conversation not found.' });
    return res.json({
      conversation: {
        id: req.params.id,
        title: 'New Chat',
        updatedAt,
        preview: '',
        messages: [],
      },
    });
  } catch (error) {
    console.error('Conversation clear failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to clear this conversation right now.' });
  }
});

router.delete('/conversations/:id', (req, res) => {
  if (!conversationIdPattern.test(req.params.id)) {
    return res.status(400).json({ error: 'A valid conversation ID is required.' });
  }
  try {
    const result = db.prepare('DELETE FROM chats WHERE id = ? AND user_id = ?')
      .run(req.params.id, req.user.id);
    if (!result.changes) return res.status(404).json({ error: 'Conversation not found.' });
    return res.json({ success: true });
  } catch (error) {
    console.error('Conversation deletion failed:', error.code || error.name);
    return res.status(500).json({ error: 'Unable to delete this conversation right now.' });
  }
});

router.post('/chat', async (req, res) => {
  const body = requestBody(req);
  if (body.conversationId !== undefined) {
    const conversationId = typeof body.conversationId === 'string' ? body.conversationId : '';
    if (!conversationIdPattern.test(conversationId)) {
      return res.status(400).json({
        error: { code: 'INVALID_CONVERSATION_ID', message: 'A valid conversation ID is required.' },
      });
    }
    try {
      const result = await withConversationLock(
        `${req.user.id}:${conversationId}`,
        () => processConversationMessage(req)
      );
      return res.json(result);
    } catch (error) {
      return respondWithChatError(res, error);
    }
  }

  const { prompt, action = 'chat', hasNotes = false } = body;
  if (typeof action !== 'string' || !['chat', 'summary', 'quiz', 'revision'].includes(action)) {
    return res.status(400).json({ error: 'Choose a valid study action.' });
  }
  if (typeof hasNotes !== 'boolean') {
    return res.status(400).json({ error: 'The notes setting must be true or false.' });
  }
  if (prompt !== undefined && typeof prompt !== 'string') {
    return res.status(400).json({ error: 'Enter a valid message.' });
  }
  if (typeof prompt === 'string' && Buffer.byteLength(prompt, 'utf8') > MAX_PROMPT_LENGTH) {
    return res.status(413).json({ error: 'Messages must be 8,000 characters or fewer.' });
  }
  const sessionId = hasNotes ? getSessionId(req, res) : req.body?.sessionId;
  if (hasNotes && !sessionId) return;
  const savedNotes = sessionId
    ? sessionNotesStore.get(getNotesKey(req.user.id, sessionId))
    : '';
  const notesText = hasNotes && savedNotes ? savedNotes : '';

  if (hasNotes && !notesText) {
    return res.status(400).json({
      error: 'Uploaded notes could not be found. Please upload them again.',
    });
  }

  if (!String(prompt || '').trim() && !notesText) {
    return res.status(400).json({ error: 'Enter a message before sending.' });
  }

  try {
    const result = await generateStudyResponse({ prompt, action, notesText });
    return res.json(result);
  } catch (error) {
    return respondWithChatError(res, error);
  }
});

router.post('/upload', handleChatUpload, async (req, res) => {
  try {
    const sessionId = getSessionId(req, res);
    if (!sessionId) return;
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    let extractedText = '';
    const isPdf =
      req.file.mimetype === 'application/pdf' ||
      req.file.originalname.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      const dataBuffer = fs.readFileSync(req.file.path);
      extractedText = await extractPdfText(dataBuffer);
    } else {
      extractedText = fs.readFileSync(req.file.path, 'utf-8');
    }

    // Clean up temp file
    if (fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }

    if (!extractedText || !extractedText.trim()) {
      return res.status(400).json({
        error: 'Is PDF se text nahi nikal paya (shayad scanned image PDF hai).',
      });
    }

    sessionNotesStore.set(getNotesKey(req.user.id, sessionId), extractedText);

    console.log(`✅ PDF parsed for ${sessionId}: ${extractedText.length} chars`);
    res.json({
      success: true,
      fileName: req.file.originalname,
      charCount: extractedText.length,
    });
  } catch (err) {
    if (req.file && fs.existsSync(req.file.path)) {
      fs.unlinkSync(req.file.path);
    }
    console.error('Upload error:', err.code || err.name);
    res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 500).json({
      error: err.code === 'LIMIT_FILE_SIZE'
        ? 'Uploaded files must be 5 MB or smaller.'
        : 'Failed to process the uploaded file.',
    });
  }
});

module.exports = router;