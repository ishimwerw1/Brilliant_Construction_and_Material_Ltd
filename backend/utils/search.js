/**
 * Escape user input before building a regular expression.
 * Prevents special characters (e.g. "+", "(", "[") from breaking the query or
 * causing catastrophic backtracking, while keeping partial matches working.
 */
const escapeRegex = (value) => String(value ?? '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Build a case-insensitive partial-match RegExp from trimmed user input. */
const buildSearchRegex = (value) => new RegExp(escapeRegex(String(value ?? '').trim()), 'i');

/**
 * Rank a result against the typed query so the best matches appear first.
 * Exact barcode/SKU matches win, followed by prefix and word-prefix matches.
 */
const relevanceScore = (query, fields) => {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return 0;
  let best = 0;
  for (const { value, weight = 1 } of fields) {
    const text = String(value || '').trim().toLowerCase();
    if (!text) continue;
    let score = 0;
    if (text === q) score = 100;
    else if (text.startsWith(q)) score = 80;
    else if (text.split(/\s+/).some((part) => part.startsWith(q))) score = 65;
    else if (text.includes(q)) score = 45;
    if (score) best = Math.max(best, score * weight);
  }
  return best;
};

module.exports = { escapeRegex, buildSearchRegex, relevanceScore };
