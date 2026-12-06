const pdfParseModule = require('pdf-parse');

function normalizePdfText(text) {
  return String(text || '')
    .replace(/\0/g, '')
    .replace(/^\s*--\s*\d+\s+of\s+\d+\s*--\s*$/gim, '')
    .trim();
}

async function extractPdfText(dataBuffer) {
  if (!Buffer.isBuffer(dataBuffer) || dataBuffer.length === 0) {
    throw new TypeError('A non-empty PDF buffer is required.');
  }

  if (typeof pdfParseModule === 'function') {
    const data = await pdfParseModule(dataBuffer);
    return normalizePdfText(data.text);
  }

  if (typeof pdfParseModule?.PDFParse === 'function') {
    const parser = new pdfParseModule.PDFParse({ data: dataBuffer });
    try {
      const result = await parser.getText();
      return normalizePdfText(result.text);
    } finally {
      await parser.destroy?.();
    }
  }

  throw new Error('The PDF parser is unavailable.');
}

module.exports = { extractPdfText };
