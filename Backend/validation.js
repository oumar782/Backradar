import { z } from 'zod';

/**
 * Convert empty, whitespace-only, or literal 'null'/'undefined' strings and null to undefined.
 */
export function stripEmpty(value) {
  if (value === undefined || value === null) return undefined;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'null' || trimmed === 'undefined') return undefined;
  }
  return value;
}

/**
 * Convert empty, whitespace-only, or literal 'null'/'undefined' strings to null while preserving undefined.
 */
export function emptyToNull(value) {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '' || trimmed === 'null' || trimmed === 'undefined') return null;
  }
  return value;
}

function normalizeId(value, { nullable = false } = {}) {
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && value.trim() === '')) {
    return nullable ? null : undefined;
  }
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value);
  if (typeof value === 'string') return value.trim();
  return value;
}

/**
 * Trimmed optional text schema converting empty strings to null or undefined.
 */
export function optionalText(maxLength, { nullable = true } = {}) {
  if (nullable) {
    return z.preprocess(emptyToNull, z.string().trim().max(maxLength).nullable().optional());
  }
  return z.preprocess(stripEmpty, z.string().trim().min(1).max(maxLength).optional());
}

/**
 * Optional email schema accepting empty strings as null.
 */
export function optionalEmail(maxLength = 255) {
  return z.preprocess(emptyToNull, z.string().trim().email().max(maxLength).nullable().optional());
}

/**
 * Positive bigint ID string schema accepting numeric inputs and optionally empty/null.
 */
export function idField({ required = false, nullable = false } = {}) {
  const base = z.string().regex(/^[1-9]\d{0,18}$/);
  if (required) return z.preprocess(value => normalizeId(value, { nullable: false }), base);
  if (nullable) return z.preprocess(value => normalizeId(value, { nullable: true }), base.nullable().optional());
  return z.preprocess(value => normalizeId(value, { nullable: false }), base.optional());
}

/**
 * Coercing numeric schema supporting HTML numeric strings, French commas, and blank values.
 */
export function numberField({ integer = false, min, max, positive = false, required = false, nullable = false } = {}) {
  let base = z.number();
  if (integer) base = base.int();
  if (positive) base = base.positive();
  if (min !== undefined) base = base.min(min);
  if (max !== undefined) base = base.max(max);

  const preprocess = value => {
    if (value === undefined) return undefined;
    if (value === null || (typeof value === 'string' && value.trim() === '')) {
      return nullable ? null : undefined;
    }
    if (typeof value === 'string') {
      return Number(value.trim().replace(',', '.'));
    }
    return value;
  };

  if (required) return z.preprocess(preprocess, base);
  if (nullable) return z.preprocess(preprocess, base.nullable().optional());
  return z.preprocess(preprocess, base.optional());
}

/**
 * Coercing boolean schema accepting booleans and string/numeric equivalents.
 */
export function booleanField() {
  return z.preprocess(value => {
    const cleaned = stripEmpty(value);
    if (cleaned === undefined) return undefined;
    if (typeof cleaned === 'boolean') return cleaned;
    if (cleaned === 'true' || cleaned === '1' || cleaned === 1 || cleaned === 'on') return true;
    if (cleaned === 'false' || cleaned === '0' || cleaned === 0 || cleaned === 'off') return false;
    return cleaned;
  }, z.boolean().optional());
}

/**
 * Normalize accented/capitalized enum labels (e.g. "Entrée" -> "entree", "En attente" -> "en_attente").
 */
export function normalizeEnumToken(value) {
  const cleaned = stripEmpty(value);
  if (typeof cleaned !== 'string') return cleaned;
  return cleaned
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replaceAll(/[\u0300-\u036f]/g, '')
    .replaceAll(/[\s-]+/g, '_');
}

/**
 * Enum schema treating blank strings/null as undefined and normalizing case/accents.
 */
export function enumField(values) {
  return z.preprocess(normalizeEnumToken, z.enum(values).optional());
}

/**
 * ISO date (YYYY-MM-DD) schema accepting full ISO datetimes and blank values.
 */
export function dateField({ required = false, nullable = false } = {}) {
  const preprocess = value => {
    if (value === undefined) return undefined;
    if (value === null || (typeof value === 'string' && value.trim() === '')) {
      return nullable ? null : undefined;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      return /^\d{4}-\d{2}-\d{2}T/.test(trimmed) ? trimmed.slice(0, 10) : trimmed;
    }
    return value;
  };

  const base = z.iso.date();
  if (required) return z.preprocess(preprocess, base);
  if (nullable) return z.preprocess(preprocess, base.nullable().optional());
  return z.preprocess(preprocess, base.optional());
}

/**
 * String-array schema accepting arrays or comma-separated strings.
 */
export function stringArrayField(maxItems, maxItemLength) {
  return z.preprocess(value => {
    const cleaned = stripEmpty(value);
    if (cleaned === undefined) return undefined;
    if (typeof cleaned === 'string') {
      return cleaned.split(',').map(item => item.trim()).filter(Boolean);
    }
    if (Array.isArray(cleaned)) {
      return cleaned.map(item => String(item).trim()).filter(Boolean);
    }
    return cleaned;
  }, z.array(z.string().max(maxItemLength)).max(maxItems).optional());
}

/**
 * Validate a request payload with Zod and return structured result without touching res.
 */
export function parseBody(schema, value, label = 'Validation') {
  const safeValue = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  const result = schema.safeParse(safeValue);
  if (!result.success) {
    const issues = result.error.issues.map(issue => ({
      path: issue.path.join('.'),
      code: issue.code,
      message: issue.message
    }));
    console.warn(`[${label}] Données invalides:`, issues);
    return {
      ok: false,
      error: {
        status: 400,
        body: {
          success: false,
          message: 'Données invalides.',
          fields: issues.map(issue => issue.path).filter(Boolean)
        }
      }
    };
  }
  return { ok: true, data: result.data };
}
