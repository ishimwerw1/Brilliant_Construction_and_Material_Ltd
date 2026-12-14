const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const InvoiceDocument = require('../models/InvoiceDocument');
const { UPLOAD_DIR, ensureDirs } = require('../config/paths');
const ApiError = require('../utils/ApiError');
const { logFinancialAction, FINANCIAL_ACTIONS } = require('./financialAuditService');

const ALLOWED_MIME = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png']);
const MAX_TEXT = 20000;

const toNumber = (value) => {
  const cleaned = String(value || '')
    .replace(/[^\d.,-]/g, '')
    .replace(/,/g, '');
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
};

// ---------------------------------------------------------------------------
// PDF text extraction (offline, no external library)
// ---------------------------------------------------------------------------
const decodePdfString = (raw) => String(raw)
  .replace(/\\([nrtbf()\\])/g, (_, c) => ({ n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', '(': '(', ')': ')', '\\': '\\' }[c] || c))
  .replace(/\\(\d{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));

const textFromContentStream = (content) => {
  const chunks = [];
  const tokenRegex = /\((?:\\.|[^()\\])*\)\s*Tj|\[(?:[^\][]|\\.)*\]\s*TJ|T\*|Td|TD|ET|BT/g;
  let match;
  while ((match = tokenRegex.exec(content)) !== null) {
    const token = match[0];
    if (token === 'T*' || token === 'Td' || token === 'TD' || token === 'ET') {
      chunks.push('\n');
    } else if (token.endsWith('Tj')) {
      const s = token.match(/^\(((?:\\.|[^()\\])*)\)/);
      if (s) chunks.push(decodePdfString(s[1]));
    } else if (token.endsWith('TJ')) {
      const arr = token.match(/^\[((?:[^\][]|\\.)*)\]/);
      if (arr) {
        const parts = arr[1].match(/\((?:\\.|[^()\\])*\)/g) || [];
        chunks.push(parts.map((p) => decodePdfString(p.slice(1, -1))).join(''));
      }
    }
  }
  return chunks.join(' ').replace(/[ \t]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
};

const extractPdfText = (buffer) => {
  const raw = buffer.toString('latin1');
  const streams = [];
  const streamRegex = /stream\r?\n([\s\S]*?)endstream/g;
  let match;
  while ((match = streamRegex.exec(raw)) !== null) streams.push(match[1]);

  const texts = [];
  for (const stream of streams) {
    const bytes = Buffer.from(stream, 'latin1');
    for (const candidate of [bytes, (() => { try { return zlib.inflateSync(bytes); } catch { return null; } })()]) {
      if (!candidate) continue;
      const text = candidate.toString('latin1');
      if (/\bT[jJ]\b|BT|ET/.test(text)) {
        const extracted = textFromContentStream(text);
        if (extracted) texts.push(extracted);
      }
    }
  }
  return texts.join('\n').trim();
};

// ---------------------------------------------------------------------------
// Optional OCR adapters
// ---------------------------------------------------------------------------
const tryLocalTesseract = async (buffer) => {
  let tesseract;
  try {
    // Optional peer dependency; the application works without it.
    tesseract = require('tesseract.js');
  } catch {
    return null;
  }
  try {
    const result = await tesseract.recognize(buffer, 'eng');
    return result?.data?.text || '';
  } catch (err) {
    console.warn('[ocr] Local Tesseract extraction failed:', err.message);
    return null;
  }
};

const tryExternalOcr = async (file, ocr) => {
  if (!ocr?.endpoint) return null;
  try {
    const form = new FormData();
    form.append('file', new Blob([file.buffer], { type: file.mimetype }), file.originalname);
    form.append('language', ocr.language || 'eng');
    const headers = {};
    if (ocr.apiKey) headers.Authorization = `Bearer ${ocr.apiKey}`;
    const response = await fetch(ocr.endpoint, { method: 'POST', body: form, headers });
    if (!response.ok) throw new Error(`OCR service returned HTTP ${response.status}`);
    const json = await response.json();
    return json.text || json.data?.text || '';
  } catch (err) {
    console.warn('[ocr] External OCR extraction failed:', err.message);
    return null;
  }
};

// ---------------------------------------------------------------------------
// Heuristic invoice parser
// ---------------------------------------------------------------------------
const DATE_PATTERNS = [
  /\b(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})\b/,
  /\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})\b/,
  /\b(\d{1,2})\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{4})\b/i
];

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

const parseDate = (text) => {
  for (const pattern of DATE_PATTERNS) {
    const m = text.match(pattern);
    if (!m) continue;
    let year; let month; let day;
    if (m[3] && /[a-z]/i.test(m[2])) {
      day = Number(m[1]); month = MONTHS[m[2].slice(0, 3).toLowerCase()]; year = Number(m[3]);
    } else if (m[1].length === 4) {
      year = Number(m[1]); month = Number(m[2]) - 1; day = Number(m[3]);
    } else {
      year = Number(m[3]); month = Number(m[2]) - 1; day = Number(m[1]);
    }
    const d = new Date(Date.UTC(year, month, day));
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
};

const findAmountNear = (lines, labels) => {
  for (const line of lines) {
    const lower = line.toLowerCase();
    if (!labels.some((l) => lower.includes(l))) continue;
    const numbers = (line.match(/-?\d[\d,]*\.?\d*/g) || []).map(toNumber).filter((n) => n !== null && n > 0);
    if (numbers.length) return numbers[numbers.length - 1];
  }
  return null;
};

const parseInvoiceText = (text, { type }) => {
  const clean = String(text || '').replace(/\r/g, '\n').replace(/[^\S\n]+/g, ' ').trim();
  const lines = clean.split('\n').map((l) => l.trim()).filter(Boolean);
  const warnings = [];
  const missingFields = [];

  const numberMatch =
    clean.match(/(?:invoice|ebm|facture|receipt)\s*(?:no\.?|number|num)\s*[:\-]?\s*([A-Z0-9][A-Z0-9/_-]{3,})/i) ||
    clean.match(/(?:invoice|ebm|facture|receipt)\s*[:\-]\s*([A-Z0-9][A-Z0-9/_-]{3,})/i);
  const invoiceNumber = numberMatch ? numberMatch[1] : '';

  const date = parseDate(clean);
  const tinMatch = clean.match(/TIN\s*(?:no\.?|number|:)?\s*(\d{9,12})/i);
  const tin = tinMatch ? tinMatch[1] : '';

  const totalAmount = findAmountNear(lines, ['total amount', 'grand total', 'total invoice', 'total ttc', 'amount due']);
  const vatAmount = findAmountNear(lines, ['vat', 'tva', 'tax amount']);
  const taxableAmount = findAmountNear(lines, ['taxable', 'subtotal', 'net amount', 'ht']);
  const discount = findAmountNear(lines, ['discount', 'remise']);

  const rateMatch = clean.match(/(\d{1,2}(?:\.\d+)?)\s*%\s*(?:vat|tva|tax)?/i) ||
    clean.match(/(?:vat|tva|tax)\s*[:(]?\s*(\d{1,2}(?:\.\d+)?)\s*%/i);
  const vatRatePercent = rateMatch ? Number(rateMatch[1]) : null;

  const partyMatch = clean.match(/(?:supplier|vendor|seller|customer|client|from|bill\s*to)\s*[:\-]\s*([^\n]{3,80})/i);
  const partyName = partyMatch ? partyMatch[1].trim() : '';

  // Conservative line-item heuristic. Every field is flagged for review.
  const items = [];
  for (const line of lines) {
    if (items.length >= 50) break;
    if (/total|vat|tva|tax|subtotal|discount|balance|amount due|tin|invoice/i.test(line)) continue;
    const numbers = (line.match(/-?\d[\d,]*\.?\d*/g) || []).map(toNumber).filter((n) => n !== null);
    if (numbers.length < 2) continue;
    const description = line.replace(/-?\d[\d,]*\.?\d*/g, '').replace(/[|;]/g, ' ').trim();
    if (description.length < 3) continue;
    const quantity = numbers[0];
    const unitPrice = numbers[1];
    const lineTotal = numbers[numbers.length - 1];
    if (!quantity || quantity <= 0) continue;
    const plausible = numbers.length >= 2 && (
      numbers.length === 2 ||
      Math.abs(quantity * unitPrice - lineTotal) / Math.max(lineTotal, 1) < 0.15 ||
      Math.abs(quantity * unitPrice - numbers[2]) / Math.max(numbers[2], 1) < 0.15
    );
    if (!plausible) continue;
    items.push({
      productName: description.slice(0, 140),
      sku: '',
      quantity,
      unit: 'piece',
      unitPrice,
      discount: 0,
      vatRatePercent: vatRatePercent || 0,
      extracted: true,
      extractionConfidence: 0.4
    });
  }

  if (!invoiceNumber) missingFields.push('invoiceNumber');
  if (!date) missingFields.push('invoiceDate');
  if (!partyName) missingFields.push(type === 'PURCHASE' ? 'supplierName' : 'customerName');
  if (!totalAmount) missingFields.push('totalAmount');
  if (!items.length) warnings.push('No product lines could be read automatically. Enter the invoice items manually.');
  warnings.push('OCR results are not official RRA verification. Review every field before saving.');

  const found = [invoiceNumber, date, partyName, totalAmount, items.length].filter(Boolean).length;
  const confidence = Math.min(0.9, found / 6);

  return {
    invoiceNumber,
    invoiceDate: date ? date.toISOString().slice(0, 10) : '',
    supplierName: type === 'PURCHASE' ? partyName : '',
    customerName: type === 'SALES' ? partyName : '',
    partyTin: tin,
    supplierTin: type === 'PURCHASE' ? tin : '',
    customerTin: type === 'SALES' ? tin : '',
    totalAmount,
    vatAmount,
    taxableAmount,
    discount,
    vatRatePercent,
    items,
    confidence,
    missingFields,
    warnings,
    textPreview: clean.slice(0, 2000),
    provider: 'LOCAL'
  };
};

const detectProvider = (mimeType, ocr) => {
  if (ocr?.provider === 'DISABLED' || ocr?.enabled === false) return 'DISABLED';
  if (mimeType === 'application/pdf') return 'LOCAL_PDF';
  if (ocr?.provider === 'EXTERNAL' && ocr.endpoint) return 'EXTERNAL';
  return 'LOCAL';
};

const extractDocument = async ({ buffer, mimeType, originalname, invoiceType, ocr }) => {
  const provider = detectProvider(mimeType, ocr);
  if (provider === 'DISABLED') {
    return {
      ok: false,
      reason: 'Document extraction is disabled. Enter the invoice manually.',
      draft: null,
      provider
    };
  }

  let text = '';
  if (mimeType === 'application/pdf') {
    text = extractPdfText(buffer);
  }

  if (!text && provider === 'EXTERNAL') {
    text = await tryExternalOcr({ buffer, mimeType, originalname }, ocr);
  }

  if (!text && mimeType !== 'application/pdf') {
    text = (await tryLocalTesseract(buffer)) || '';
  }

  if (!text) {
    return {
      ok: false,
      reason: mimeType === 'application/pdf'
        ? 'This PDF does not contain readable text (it may be a scan). Enter the invoice manually, or enable an OCR adapter in Financial Settings.'
        : 'Image OCR is not available on this installation. Enter the invoice manually, or enable the optional OCR adapter in Financial Settings. The original document has been preserved.',
      draft: null,
      provider
    };
  }

  const draft = parseInvoiceText(text, { type: invoiceType });
  return { ok: true, draft, text: text.slice(0, MAX_TEXT), provider };
};

const processUpload = async ({ file, invoiceType, user, ocr }) => {
  if (!file) throw new ApiError(400, 'Upload a PDF or JPG/JPEG/PNG invoice document.');
  if (!ALLOWED_MIME.has(file.mimetype)) {
    throw new ApiError(400, 'Only PDF, JPG, JPEG and PNG invoice documents are supported.');
  }
  if (!['PURCHASE', 'SALES'].includes(invoiceType)) {
    throw new ApiError(400, 'Invoice type must be PURCHASE or SALES.');
  }
  ensureDirs();
  const dir = path.join(UPLOAD_DIR, 'financial');
  fs.mkdirSync(dir, { recursive: true });

  const extension = path.extname(file.originalname || '').toLowerCase() ||
    (file.mimetype === 'application/pdf' ? '.pdf' : file.mimetype === 'image/png' ? '.png' : '.jpg');
  const storedName = `${Date.now()}-${crypto.randomUUID()}${extension}`;
  const absolutePath = path.join(dir, storedName);
  fs.writeFileSync(absolutePath, file.buffer);

  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const document = await InvoiceDocument.create({
    invoiceType,
    originalName: file.originalname || storedName,
    storedName,
    relativePath: path.join('financial', storedName).replace(/\\/g, '/'),
    mimeType: file.mimetype,
    size: file.size || file.buffer.length,
    sha256,
    status: 'UPLOADED',
    uploadedBy: user._id
  });

  let extraction;
  try {
    extraction = await extractDocument({
      buffer: file.buffer,
      mimeType: file.mimetype,
      originalname: file.originalname,
      invoiceType,
      ocr
    });
  } catch (err) {
    extraction = { ok: false, reason: `Extraction failed: ${err.message}`, draft: null, provider: 'LOCAL' };
  }

  document.status = extraction.ok ? 'EXTRACTED' : 'EXTRACTION_FAILED';
  document.extraction = extraction.ok ? extraction.draft : { reason: extraction.reason };
  document.extractionConfidence = extraction.draft?.confidence || 0;
  document.extractionWarnings = extraction.draft?.warnings || (extraction.reason ? [extraction.reason] : []);
  document.extractionProvider = extraction.provider || '';
  document.extractedAt = new Date();
  await document.save();

  await logFinancialAction({
    user,
    action: FINANCIAL_ACTIONS.INVOICE_DOCUMENT_UPLOAD,
    entity: 'InvoiceDocument',
    entityId: document._id,
    description: `Uploaded ${invoiceType} invoice document ${document.originalName}`,
    newValue: { originalName: document.originalName, sha256, status: document.status }
  });

  const existing = await InvoiceDocument.findOne({ sha256, _id: { $ne: document._id } })
    .select('originalName createdAt status')
    .lean();

  return {
    document,
    draft: extraction.ok ? extraction.draft : null,
    extractionOk: extraction.ok,
    reason: extraction.ok ? '' : extraction.reason,
    provider: extraction.provider,
    duplicateDocument: existing || null
  };
};

module.exports = {
  ALLOWED_MIME,
  extractPdfText,
  parseInvoiceText,
  extractDocument,
  processUpload
};
