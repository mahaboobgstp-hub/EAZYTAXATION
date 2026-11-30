const GSTIN_CHAR_VALUES = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const VALID_GST_STATE_CODES = new Set([...Array(38)].map((_,i)=>String(i+1).padStart(2,"0")).concat(["97"]));

export function normalizeGSTIN(value) {
  return String(value || "").trim().toUpperCase().replace(/\s+/g, "");
}

export function validateGSTIN(value) {
  const gstin = normalizeGSTIN(value);
  if (!gstin) return { valid: true, normalized: "", reason: null };
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][A-Z0-9]Z[A-Z0-9]$/.test(gstin))
    return { valid: false, normalized: gstin, reason: "GSTIN format must contain 15 valid characters." };
  if (!VALID_GST_STATE_CODES.has(gstin.slice(0, 2)))
    return { valid: false, normalized: gstin, reason: "GSTIN contains an invalid state code." };
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(gstin.slice(2, 12)))
    return { valid: false, normalized: gstin, reason: "GSTIN PAN segment is invalid." };
  const chars = gstin.slice(0, 14);
  let sum = 0;
  let factor = 2;
  for (let i = chars.length - 1; i >= 0; i--) {
    const valueIndex = GSTIN_CHAR_VALUES.indexOf(chars[i]);
    if (valueIndex < 0) return { valid: false, normalized: gstin, reason: "GSTIN contains an invalid character." };
    let product = valueIndex * factor;
    factor = factor === 2 ? 1 : 2;
    product = Math.floor(product / 36) + (product % 36);
    sum += product;
  }
  const checkIndex = (36 - (sum % 36)) % 36;
  if (GSTIN_CHAR_VALUES[checkIndex] !== gstin[14])
    return { valid: false, normalized: gstin, reason: "GSTIN checksum is invalid." };
  return { valid: true, normalized: gstin, reason: null };
}

export function validatePAN(value) {
  const pan = String(value || "").trim().toUpperCase();
  if (!pan) return { valid: true, normalized: "", reason: null };
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return { valid: false, normalized: pan, reason: "PAN format is invalid." };
  return { valid: true, normalized: pan, reason: null };
}

export function validatePartyTaxIds(gstinValue, panValue) {
  const gstinResult = validateGSTIN(gstinValue);
  if (!gstinResult.valid) return { valid: false, gstin: gstinResult.normalized, pan: "", reason: gstinResult.reason };
  const panResult = validatePAN(panValue);
  if (!panResult.valid) return { valid: false, gstin: gstinResult.normalized, pan: panResult.normalized, reason: panResult.reason };
  if (gstinResult.normalized && panResult.normalized && gstinResult.normalized.slice(2, 12) !== panResult.normalized)
    return { valid: false, gstin: gstinResult.normalized, pan: panResult.normalized, reason: "PAN entered does not match the PAN embedded in GSTIN." };
  return { valid: true, gstin: gstinResult.normalized, pan: panResult.normalized, reason: null };
}

export default validateGSTIN;
