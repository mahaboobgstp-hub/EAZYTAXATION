import test from "node:test";
import assert from "node:assert/strict";
import { normalizeGSTIN, validateGSTIN, validatePAN, validatePartyTaxIds } from "../src/utils/gstinValidation.js";

test("normalizes GSTIN case and whitespace", () => {
  assert.equal(normalizeGSTIN(" 27aapfu0939f1zv "), "27AAPFU0939F1ZV");
});

test("accepts empty GSTIN for unregistered party", () => {
  assert.deepEqual(validateGSTIN(""), { valid: true, normalized: "", reason: null });
});

test("rejects malformed GSTIN format", () => {
  assert.equal(validateGSTIN("27ABCDE1234F1Z").valid, false);
});

test("rejects invalid state code", () => {
  assert.equal(validateGSTIN("00AAPFU0939F1ZV").reason, "GSTIN contains an invalid state code.");
});

test("rejects a checksum mismatch", () => {
  assert.equal(validateGSTIN("27AAPFU0939F1ZA").reason, "GSTIN checksum is invalid.");
});

test("validates optional PAN format", () => {
  assert.equal(validatePAN("aapfu0939f").valid, true);
  assert.equal(validatePAN("AAPFU0939").valid, false);
});

test("cross-checks PAN against GSTIN", () => {
  assert.equal(validatePartyTaxIds("27AAPFU0939F1ZV", "AAPFU0939F").valid, true);
  assert.equal(validatePartyTaxIds("27AAPFU0939F1ZV", "AAAAA0000A").reason, "PAN entered does not match the PAN embedded in GSTIN.");
});
