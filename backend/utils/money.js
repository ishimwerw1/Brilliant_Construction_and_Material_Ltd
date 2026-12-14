/**
 * Central money helpers.
 *
 * The existing application stores monetary values as JavaScript numbers. To keep
 * the new financial module consistent (and to avoid floating-point drift in
 * totals) every computed amount passes through round2, which rounds half away
 * from zero to two decimal places. Rwandan Francs (RWF) have no minor unit, so
 * most values are whole numbers.
 */
const round2 = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return 0;
  return Math.round((n + Number.EPSILON) * 100) / 100;
};

const toNumber = (value, fallback = 0) => {
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
};

const nonNegative = (value) => Math.max(0, round2(value));

/**
 * Calculates a single invoice line from its raw inputs.
 * gross     = quantity * unitPrice
 * taxable   = gross - discount
 * vat       = taxable * vatRatePercent / 100 (unless an explicit amount is given)
 * lineTotal = taxable + vat
 */
const computeLine = ({ quantity, unitPrice, discount = 0, vatRatePercent = 0, vatAmount }) => {
  const qty = Math.max(0, toNumber(quantity));
  const price = Math.max(0, toNumber(unitPrice));
  const lineDiscount = Math.min(nonNegative(discount), round2(qty * price));
  const gross = round2(qty * price);
  const taxableAmount = round2(gross - lineDiscount);
  const rate = Math.max(0, toNumber(vatRatePercent));
  const computedVat = round2((taxableAmount * rate) / 100);
  const vat = vatAmount === undefined || vatAmount === null || vatAmount === ''
    ? computedVat
    : nonNegative(vatAmount);
  return {
    quantity: qty,
    unitPrice: price,
    discount: lineDiscount,
    vatRatePercent: rate,
    taxableAmount,
    vatAmount: vat,
    lineTotal: round2(taxableAmount + vat)
  };
};

const sum = (rows, key) => round2(rows.reduce((s, r) => s + toNumber(r[key]), 0));

module.exports = { round2, toNumber, nonNegative, computeLine, sum };
