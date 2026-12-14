/**
 * Minimal, dependency-free PDF table generator.
 *
 * It intentionally supports only what financial reports need: a title, subtitle,
 * meta line, a paginated table, totals row and page numbers. Keeping it local
 * avoids adding a browser/print dependency to the offline application.
 */
const sanitize = (value) => String(value ?? '')
  .normalize('NFKD')
  .replace(/[\u0300-\u036f]/g, '')
  .replace(/[^\x20-\x7E]/g, '?')
  .replace(/\\/g, '\\\\')
  .replace(/\(/g, '\\(')
  .replace(/\)/g, '\\)');

const number = (value) => {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    return Number.isInteger(value) ? value.toLocaleString('en-US') : value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  return String(value);
};

const estimateWidth = (text, fontSize) => sanitize(text).length * fontSize * 0.5;

const makeColumns = (columns, pageWidth, margin) => {
  const available = pageWidth - margin * 2;
  const weights = columns.map((c) => {
    const labelLen = String(c.label).length;
    const sample = (c.sample || '').length;
    const weight = c.width || Math.min(26, Math.max(8, Math.max(labelLen, sample) * 0.9));
    return weight;
  });
  const total = weights.reduce((s, w) => s + w, 0) || 1;
  let x = margin;
  return columns.map((c, i) => {
    const width = (weights[i] / total) * available;
    const col = { ...c, x, width };
    x += width;
    return col;
  });
};

const createTablePdf = ({ title, subtitle = '', meta = '', columns, rows, totals = null, footer = '' }) => {
  const landscape = columns.length > 6;
  const pageWidth = landscape ? 842 : 595;
  const pageHeight = landscape ? 595 : 842;
  const margin = 28;
  const fontSize = 7;
  const headerSize = 7.5;
  const rowHeight = 15;
  const headerHeight = 19;
  const tableTop = pageHeight - 78;
  const rowsPerPage = Math.max(8, Math.floor((tableTop - 50) / rowHeight));
  const cols = makeColumns(columns, pageWidth, margin);
  const pages = [];

  const safeRows = rows && rows.length ? rows : [columns.reduce((acc, c) => ({ ...acc, [c.key]: '' }), {})];

  const drawText = (x, y, size, font, text, align = 'left', width = 0) => {
    const s = sanitize(text);
    let tx = x;
    if (align === 'right') tx = x + width - estimateWidth(s, size) - 2;
    else if (align === 'center') tx = x + (width - estimateWidth(s, size)) / 2;
    return `BT /${font} ${size} Tf ${tx.toFixed(2)} ${y.toFixed(2)} Td (${s}) Tj ET`;
  };

  const truncate = (text, width, size) => {
    const maxChars = Math.max(3, Math.floor(width / (size * 0.5)) - 1);
    const s = String(text ?? '');
    return s.length > maxChars ? `${s.slice(0, maxChars - 1)}…`.replace('…', '..') : s;
  };

  let index = 0;
  let pageNo = 1;
  do {
    const chunk = safeRows.slice(index, index + rowsPerPage);
    const content = [];
    content.push('q 0.05 0.23 0.40 rg');
    content.push(`28 ${pageHeight - 34} ${pageWidth - 56} 3 re f Q`);

    content.push(drawText(margin, pageHeight - 52, 14, 'F2', title));
    if (subtitle) content.push(drawText(margin, pageHeight - 64, 8, 'F1', subtitle));
    if (meta) content.push(drawText(margin, pageHeight - 73, 6.5, 'F1', meta));

    let y = tableTop;
    content.push('q 0.91 0.93 0.96 rg');
    content.push(`${margin} ${y - 5} ${pageWidth - margin * 2} ${headerHeight - 6} re f Q`);
    for (const col of cols) {
      content.push(drawText(col.x + 2, y, headerSize, 'F2', truncate(col.label, col.width, headerSize), col.align, col.width));
    }
    y -= headerHeight;
    content.push('q 0.70 0.75 0.80 RG 0.5 w');
    content.push(`${margin} ${(y + 4).toFixed(2)} m ${pageWidth - margin} ${(y + 4).toFixed(2)} l S Q`);

    for (const row of chunk) {
      const isTotal = row.__total;
      if (isTotal) {
        content.push('q 0.96 0.97 0.99 rg');
        content.push(`${margin} ${(y - 4).toFixed(2)} ${pageWidth - margin * 2} ${rowHeight} re f Q`);
      }
      for (const col of cols) {
        const raw = col.type === 'money' || col.type === 'number' ? number(row[col.key]) : row[col.key];
        content.push(drawText(col.x + 2, y, fontSize, isTotal ? 'F2' : 'F1', truncate(raw, col.width, fontSize), col.align, col.width));
      }
      y -= rowHeight;
      content.push('q 0.88 0.90 0.93 RG 0.3 w');
      content.push(`${margin} ${(y + 4).toFixed(2)} m ${pageWidth - margin} ${(y + 4).toFixed(2)} l S Q`);
    }

    if (totals && pageNo === Math.ceil(safeRows.length / rowsPerPage)) {
      const row = { ...totals, __total: true };
      if (y < 45) {
        // Keep room for the totals row; it will appear on the next page.
      } else {
        content.push('q 0.96 0.97 0.99 rg');
        content.push(`${margin} ${(y - 4).toFixed(2)} ${pageWidth - margin * 2} ${rowHeight} re f Q`);
        for (const col of cols) {
          const raw = col.type === 'money' || col.type === 'number' ? number(row[col.key]) : row[col.key];
          content.push(drawText(col.x + 2, y, fontSize, 'F2', truncate(raw, col.width, fontSize), col.align, col.width));
        }
        y -= rowHeight;
      }
    }

    const generatedAt = new Date().toLocaleString('en-GB');
    content.push(drawText(margin, 24, 6, 'F1', footer || 'Inventory Management System'));
    content.push(drawText(margin, 15, 6, 'F1', `Generated ${generatedAt}`));
    content.push(drawText(margin, 15, 6, 'F1', `Page ${pageNo}`, 'right', pageWidth - margin * 2));

    pages.push(content.join('\n'));
    index += rowsPerPage;
    pageNo += 1;
  } while (index < safeRows.length);

  // Build PDF objects.
  const objects = [];
  const pageObjectNumbers = pages.map((_, i) => 5 + i * 2);
  objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objects[2] = `<< /Type /Pages /Kids [${pageObjectNumbers.map((n) => `${n} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
  objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';

  pages.forEach((content, i) => {
    const pageObj = 5 + i * 2;
    const contentObj = pageObj + 1;
    objects[pageObj] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj} 0 R >>`;
    const stream = content;
    objects[contentObj] = `<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}\nendstream`;
  });

  let pdf = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
  const offsets = [0];
  for (let i = 1; i < objects.length; i += 1) {
    if (!objects[i]) continue;
    offsets[i] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  const count = objects.length;
  pdf += `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i += 1) {
    pdf += `${String(offsets[i] || 0).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
};

module.exports = { createTablePdf };
