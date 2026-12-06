const multer = require('multer');

function validateBody(validate) {
  return (req, res, next) => {
    const error = validate(req.body || {});
    if (error) return res.status(400).json({ error });
    return next();
  };
}

function errorHandler(error, req, res, next) {
  if (res.headersSent) return next(error);

  if (error instanceof multer.MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return res.status(tooLarge ? 413 : 400).json({
      error: tooLarge ? 'File exceeds the 10 MB size limit.' : 'Invalid file upload.',
    });
  }

  if (error?.status === 400 && error?.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must contain valid JSON.' });
  }
  if ([400, 401, 403, 404, 413].includes(error?.status)) {
    return res.status(error.status).json({ error: error.message });
  }

  console.error('Request failed.');
  return res.status(500).json({ error: 'An unexpected server error occurred.' });
}

module.exports = { validateBody, errorHandler };
