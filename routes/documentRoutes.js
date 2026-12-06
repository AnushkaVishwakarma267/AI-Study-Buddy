const express = require('express');
const { DocumentServiceError } = require('../services/documentService');

function createDocumentRouter({ documentService } = {}) {
  if (!documentService) throw new Error('A document service is required.');

  const router = express.Router();

  router.post(
    '/upload',
    documentService.createUploadMiddleware('file'),
    async (req, res, next) => {
      try {
        const document = await documentService.persistUploadedFile(
          req.file,
          req.user.id
        );
        return res.status(201).json({
          document: {
            id: document.id,
            original_name: document.original_name,
            mime_type: document.mime_type,
            file_size: document.file_size,
            page_count: document.page_count,
            created_at: document.created_at,
          },
        });
      } catch (error) {
        if (error instanceof DocumentServiceError) {
          return res.status(error.status).json({ error: error.message });
        }
        return next(error);
      }
    }
  );

  router.get('/', (req, res, next) => {
    try {
      return res.json({ documents: documentService.listDocuments(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.delete('/:id', (req, res, next) => {
    const documentId = Number(req.params.id);
    if (!Number.isSafeInteger(documentId) || documentId < 1) {
      return res.status(400).json({ error: 'Document ID is invalid.' });
    }

    try {
      if (!documentService.deleteDocument(documentId, req.user.id)) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      return res.status(204).end();
    } catch (error) {
      return next(error);
    }
  });

  return router;
}

module.exports = createDocumentRouter;
