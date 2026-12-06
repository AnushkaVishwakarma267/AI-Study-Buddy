const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pdfParseModule = require('pdf-parse');

const APP_ROOT = path.resolve(__dirname, '..');
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = {
  '.pdf': ['application/pdf'],
  '.txt': ['text/plain'],
  '.md': ['text/markdown', 'text/plain'],
};

class DocumentServiceError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'DocumentServiceError';
    this.status = status;
  }
}

function createDocumentService({
  database = require('../db/database'),
  uploadDirectory = process.env.UPLOADS_DIR || path.join(APP_ROOT, 'uploads'),
  parsePdf = extractPdfText,
} = {}) {
  const resolvedUploadDirectory = path.resolve(uploadDirectory);
  fs.mkdirSync(resolvedUploadDirectory, { recursive: true });

  const upload = multer({
    storage: multer.diskStorage({
      destination: resolvedUploadDirectory,
      filename: (req, file, callback) => {
        callback(
          null,
          `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`
        );
      },
    }),
    limits: { fileSize: MAX_FILE_SIZE, files: 1 },
    fileFilter: (req, file, callback) => {
      const extension = path.extname(file.originalname).toLowerCase();
      const accepted = ALLOWED_MIME_TYPES[extension]?.includes(file.mimetype);
      callback(null, Boolean(accepted));
    },
  });

  function createUploadMiddleware(fieldName) {
    return upload.single(fieldName);
  }

  async function persistUploadedFile(file, userId) {
    if (!file) {
      throw new DocumentServiceError(
        400,
        'Choose a PDF, TXT, or Markdown file with a valid file type.'
      );
    }

    try {
      if (!Number.isInteger(userId) || userId < 1) {
        throw new DocumentServiceError(400, 'A valid owner is required.');
      }

      const filePath = assertUploadPath(file.path);
      const extension = path.extname(file.originalname).toLowerCase();
      if (!ALLOWED_MIME_TYPES[extension]?.includes(file.mimetype)) {
        throw new DocumentServiceError(400, 'The uploaded file type is not supported.');
      }

      const fileBuffer = fs.readFileSync(filePath);
      let extractedText;
      let pageCount = null;
      if (extension === '.pdf') {
        const pdfHeader = fileBuffer.toString(
          'latin1',
          0,
          Math.min(fileBuffer.length, 1024)
        );
        if (!pdfHeader.includes('%PDF-')) {
          throw new DocumentServiceError(400, 'The uploaded file is not a valid PDF.');
        }

        let parsed;
        try {
          parsed = normalizePdfResult(await parsePdf(fileBuffer));
        } catch {
          throw new DocumentServiceError(400, 'The PDF file could not be read.');
        }
        extractedText = parsed.text;
        pageCount = parsed.pageCount;
      } else {
        try {
          extractedText = new TextDecoder('utf-8', { fatal: true }).decode(fileBuffer);
        } catch {
          throw new DocumentServiceError(
            400,
            'The uploaded text file must use UTF-8 encoding.'
          );
        }
        if (extractedText.includes('\u0000')) {
          throw new DocumentServiceError(400, 'The uploaded file is not valid text.');
        }
      }

      if (!extractedText || !extractedText.trim()) {
        throw new DocumentServiceError(
          400,
          'No readable text was found in the uploaded document.'
        );
      }

      const originalName = sanitizeOriginalName(file.originalname);
      const storedPath = path.basename(filePath);
      const result = database.prepare(`
        INSERT INTO uploaded_documents
          (user_id, original_name, stored_path, mime_type, file_size, extracted_text, page_count)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        userId,
        originalName,
        storedPath,
        file.mimetype,
        file.size,
        extractedText,
        pageCount
      );

      return database.prepare(`
        SELECT id, user_id, original_name, stored_path, mime_type,
          file_size, extracted_text, page_count, created_at
        FROM uploaded_documents WHERE id = ?
      `).get(result.lastInsertRowid);
    } catch (error) {
      if (typeof file.path === 'string') {
        const filePath = path.resolve(file.path);
        if (isPathInside(resolvedUploadDirectory, filePath) && fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
        }
      }
      throw error;
    }
  }

  function listDocuments(userId) {
    return database.prepare(`
      SELECT id, original_name, mime_type, file_size, page_count, created_at
      FROM uploaded_documents
      WHERE user_id = ?
      ORDER BY created_at DESC, id DESC
    `).all(userId);
  }

  function getOwnedDocument(documentId, userId) {
    if (!Number.isSafeInteger(Number(documentId)) || Number(documentId) < 1) {
      return null;
    }
    return database.prepare(`
      SELECT id, user_id, original_name, stored_path, mime_type,
        file_size, extracted_text, page_count, created_at
      FROM uploaded_documents
      WHERE id = ? AND user_id = ?
    `).get(Number(documentId), userId) || null;
  }

  function deleteDocument(documentId, userId) {
    return database.transaction(() => {
      const document = getOwnedDocument(documentId, userId);
      if (!document) return false;

      const filePath = resolveStoredPath(document.stored_path);
      if (fs.existsSync(filePath)) {
        const fileInfo = fs.lstatSync(filePath);
        if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
          throw new Error('Stored document path is not a regular file.');
        }
        fs.unlinkSync(filePath);
      }

      return database.prepare(
        'DELETE FROM uploaded_documents WHERE id = ? AND user_id = ?'
      ).run(document.id, userId).changes === 1;
    })();
  }

  function resolveStoredPath(storedPath) {
    if (
      typeof storedPath !== 'string' ||
      !storedPath.trim() ||
      storedPath.includes('\u0000') ||
      path.isAbsolute(storedPath)
    ) {
      throw new Error('Stored document path is invalid.');
    }

    const normalized = storedPath.replace(/\\/g, '/');
    let filePath;
    if (!normalized.includes('/')) {
      if (normalized === '.' || normalized === '..' || path.basename(normalized) !== normalized) {
        throw new Error('Stored document path is invalid.');
      }
      filePath = path.resolve(resolvedUploadDirectory, normalized);
    } else {
      filePath = path.resolve(APP_ROOT, storedPath);
    }

    if (!isPathInside(resolvedUploadDirectory, filePath)) {
      throw new Error('Stored document path is outside the upload directory.');
    }

    if (fs.existsSync(filePath)) {
      const fileInfo = fs.lstatSync(filePath);
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
        throw new Error('Stored document path is not a regular file.');
      }
      const uploadRoot = fs.realpathSync(resolvedUploadDirectory);
      const realFilePath = fs.realpathSync(filePath);
      if (!isPathInside(uploadRoot, realFilePath)) {
        throw new Error('Stored document path resolves outside the upload directory.');
      }
    }
    return filePath;
  }

  function assertUploadPath(filePath) {
    const resolved = path.resolve(filePath);
    if (!isPathInside(resolvedUploadDirectory, resolved)) {
      throw new Error('Uploaded file path is outside the upload directory.');
    }
    return resolved;
  }

  return {
    createUploadMiddleware,
    deleteDocument,
    getOwnedDocument,
    listDocuments,
    persistUploadedFile,
    resolveStoredPath,
  };
}

function sanitizeOriginalName(name) {
  const baseName = path.posix.basename(String(name).replace(/\\/g, '/'));
  const sanitized = baseName.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return (sanitized || 'document').slice(0, 255);
}

function isPathInside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative !== '' &&
    relative !== '..' &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative);
}

async function extractPdfText(dataBuffer) {
  if (typeof pdfParseModule === 'function') {
    return normalizePdfResult(await pdfParseModule(dataBuffer));
  }
  if (pdfParseModule && typeof pdfParseModule.PDFParse === 'function') {
    const parser = new pdfParseModule.PDFParse({ data: dataBuffer });
    try {
      return normalizePdfResult(await parser.getText());
    } finally {
      await parser.destroy?.();
    }
  }
  throw new Error('The PDF parser could not be initialized.');
}

function normalizePdfResult(result) {
  const pages = Array.isArray(result?.pages)
    ? result.pages
        .filter((page) => page && typeof page.text === 'string')
        .map((page, index) => ({
          number: Number.isInteger(page.num) && page.num > 0 ? page.num : index + 1,
          text: page.text,
        }))
    : [];
  const text = pages.length
    ? pages.map((page) => `[Page ${page.number}]\n${page.text}`).join('\n\n')
    : String(result?.text || '');

  return {
    text,
    pageCount: Number(result?.total || result?.numpages) || pages.length || null,
  };
}

module.exports = {
  DocumentServiceError,
  createDocumentService,
  extractPdfText,
};
