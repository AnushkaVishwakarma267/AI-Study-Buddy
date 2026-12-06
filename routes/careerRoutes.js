const fs = require('fs');
const express = require('express');
const { validateBody } = require('../middleware/validate');
const {
  CareerServiceError,
  createResumeService,
  validateAnalysisRequest,
  validateDraftRequest,
} = require('../services/resumeService');

function createCareerRouter({
  database = require('../db/database'),
  documentService,
  generateResponse,
} = {}) {
  if (!documentService) throw new Error('A document service is required.');
  const service = createResumeService({ database, generateResponse });
  const router = express.Router();

  router.post(
    '/analyze',
    documentService.createUploadMiddleware('resume'),
    async (req, res, next) => {
      const requestError = validateAnalysisRequest(req.body);
      if (requestError) {
        removeTemporaryUpload(req.file);
        return res.status(400).json({ error: requestError });
      }

      const selectedDocumentId = req.body.documentId === undefined
        ? null
        : parseId(req.body.documentId);
      if ((req.file && req.body.documentId !== undefined) ||
          (!req.file && selectedDocumentId === null)) {
        removeTemporaryUpload(req.file);
        return res.status(400).json({
          error: 'Select one saved PDF resume or upload one PDF resume.',
        });
      }

      try {
        let document;
        if (req.file) {
          if (req.file.mimetype !== 'application/pdf') {
            removeTemporaryUpload(req.file);
            return res.status(400).json({ error: 'Upload a PDF resume.' });
          }
          document = await documentService.persistUploadedFile(req.file, req.user.id);
        } else {
          document = documentService.getOwnedDocument(selectedDocumentId, req.user.id);
          if (!document) return res.status(404).json({ error: 'Resume document not found.' });
        }

        const analysis = await service.analyze(
          req.user.id,
          document,
          req.body.jobDescription.trim()
        );
        return res.status(201).json({ analysis });
      } catch (error) {
        if (error instanceof CareerServiceError || [502, 503, 504].includes(error?.status)) {
          return res.status(error.status).json({
            error: error.publicMessage || error.message,
          });
        }
        return next(error);
      }
    }
  );

  router.get('/analyses', (req, res, next) => {
    try {
      return res.json({ analyses: service.listAnalyses(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/drafts', (req, res, next) => {
    try {
      return res.json({ drafts: service.listDrafts(req.user.id) });
    } catch (error) {
      return next(error);
    }
  });

  router.post('/drafts', validateBody(validateDraftRequest), (req, res, next) => {
    try {
      return res.status(201).json({ draft: service.saveDraft(req.user.id, req.body) });
    } catch (error) {
      return next(error);
    }
  });

  router.get('/drafts/:draftId', (req, res, next) => {
    const draftId = parseId(req.params.draftId);
    if (!draftId) return res.status(400).json({ error: 'Draft ID is invalid.' });
    try {
      const draft = service.getDraft(req.user.id, draftId);
      return draft
        ? res.json({ draft })
        : res.status(404).json({ error: 'Resume draft not found.' });
    } catch (error) {
      return next(error);
    }
  });

  router.put(
    '/drafts/:draftId',
    validateBody(validateDraftRequest),
    (req, res, next) => {
      const draftId = parseId(req.params.draftId);
      if (!draftId) return res.status(400).json({ error: 'Draft ID is invalid.' });
      try {
        const draft = service.updateDraft(req.user.id, draftId, req.body);
        return draft
          ? res.json({ draft })
          : res.status(404).json({ error: 'Resume draft not found.' });
      } catch (error) {
        return next(error);
      }
    }
  );

  return router;
}

function parseId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function removeTemporaryUpload(file) {
  if (file?.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
}

module.exports = createCareerRouter;
