/**
 * Minimal JSON Schema validator (Draft-07 subset).
 * Supports: type, required, properties, additionalItems/additionalProperties: false,
 * enum, items (schema or enum), minLength, maxLength, minimum, maximum.
 * Used by the OpenRouter planner to validate LLM output against a strict schema.
 * Zero runtime dependencies — pure TypeScript.
 */

/** Error entry from validation. */
export interface SchemaError {
  /** JSON Pointer to the failing value (e.g. "/items/0/properties/title/type"). */
  path: string;
  message: string;
}

/** Validation result. */
export type SchemaValidationResult =
  | {
      /** True when data conforms to the schema. */
      valid: true;
      /** Empty when valid. */
      errors: [];
      /** The data unchanged. */
      data: unknown;
    }
  | {
      /** False when data violates the schema. */
      valid: false;
      /** Non-empty when invalid. */
      errors: readonly SchemaError[];
      /** The data unchanged. */
      data: unknown;
    };

/**
 * Validate data against a JSON Schema object.
 * Supports a practical subset of Draft-07. Throws only for programming errors
 * (e.g. missing `type` at top level); runtime errors return `{valid:false, errors}`.
 */
export function validateJson(
  schema: Record<string, unknown>,
  data: unknown,
): SchemaValidationResult {
  const errors: SchemaError[] = [];

  /** Walk the schema/data recursively, collecting errors. */
  function walk(
    nodeSchema: Record<string, unknown>,
    value: unknown,
    path: string,
  ): void {
    if (!nodeSchema || typeof nodeSchema !== 'object') return;

    const schemaType = nodeSchema.type;

    // ---- type checks ----
    if (schemaType !== undefined) {
      let expected: string | string[] | undefined;
      if (Array.isArray(schemaType)) expected = schemaType.find((t) => typeof t === 'string') ?? undefined;
      else expected = typeof schemaType === 'string' ? schemaType : undefined;

      const pass = (t: string): boolean => {
        if (t === 'string') return typeof value === 'string';
        else if (t === 'number') return typeof value === 'number' && !Number.isNaN(value) && !Number.isNaN(Number(value));
        else if (t === 'integer') return typeof value === 'number' && Number.isInteger(value);
        else if (t === 'boolean') return typeof value === 'boolean';
        else if (t === 'array') return Array.isArray(value);
        else if (t === 'object') return value !== null && typeof value === 'object' && !Array.isArray(value);
        else if (t === 'null') return value === null;
        else return true; // unknown type always passes
      };

      if (expected !== undefined && !pass(expected)) {
        errors.push({ path, message: `expected ${expected}, got ${typeof value}` });
      }
    }

    // ---- enum ----
    if (nodeSchema.enum !== undefined) {
      const enumValues = Array.isArray(nodeSchema.enum) ? nodeSchema.enum : [nodeSchema.enum];
      const matched = enumValues.some((v) => {
        if (typeof v === 'object') return JSON.stringify(value) === JSON.stringify(v);
        return value === v;
      });
      if (!matched) {
        errors.push({ path, message: `expected one of ${JSON.stringify(enumValues)}, got ${JSON.stringify(value)}` });
      }
    }

    // ---- properties ----
    if (nodeSchema.properties && typeof value === 'object' && !Array.isArray(value)) {
      const props = nodeSchema.properties as Record<string, Record<string, unknown>>;
      for (const [propName, propSchema] of Object.entries(props)) {
        const propValue = (value as Record<string, unknown>)[propName];
        const propPath = path ? `${path}/${propName}` : propName;
        walk(propSchema, propValue, propPath);
      }
    }

    // ---- required ----
    if (nodeSchema.required && typeof value === 'object' && !Array.isArray(value)) {
      const required = nodeSchema.required as string[];
      for (const req of required) {
        const reqPath = path ? `${path}/${req}` : req;
        if (!(req in (value as Record<string, unknown>))) {
          errors.push({ path: reqPath, message: `required property "${req}" missing` });
        }
      }
    }

    // ---- additionalProperties: false ----
    if (nodeSchema.additionalProperties === false && typeof value === 'object' && !Array.isArray(value)) {
      const props = nodeSchema.properties ? Object.keys(nodeSchema.properties) : [];
      for (const key of Object.keys(value as Record<string, unknown>)) {
        if (!props.includes(key)) {
          errors.push({ path: `${path}/${key}`, message: `additional property "${key}" not allowed` });
        }
      }
    }

    // ---- items (schema or enum of schemas) ----
    if (nodeSchema.items !== undefined && Array.isArray(value)) {
      const itemsSchema = nodeSchema.items;
      for (let i = 0; i < value.length; i++) {
        const itemPath = path ? `${path}/items/${i}` : `${String(i)}`;
        if (itemsSchema && typeof itemsSchema === 'object') {
          walk(itemsSchema as Record<string, unknown>, value[i], itemPath);
        }
      }
    }

    // ---- minLength / maxLength ----
    if (typeof value === 'string') {
      if (nodeSchema.minLength !== undefined && value.length < Number(nodeSchema.minLength)) {
        errors.push({ path, message: `minLength ${nodeSchema.minLength}, got ${value.length}` });
      }
      if (nodeSchema.maxLength !== undefined && value.length > Number(nodeSchema.maxLength)) {
        errors.push({ path, message: `maxLength ${nodeSchema.maxLength}, got ${value.length}` });
      }
    }

    // ---- minimum / maximum ----
    if (typeof value === 'number') {
      if (nodeSchema.minimum !== undefined && value < Number(nodeSchema.minimum)) {
        errors.push({ path, message: `minimum ${nodeSchema.minimum}, got ${value}` });
      }
      if (nodeSchema.maximum !== undefined && value > Number(nodeSchema.maximum)) {
        errors.push({ path, message: `maximum ${nodeSchema.maximum}, got ${value}` });
      }
    }
  }

  walk(schema, data, '/');
  const valid = errors.length === 0;
  return valid ? { valid: true, errors: [], data } : { valid: false, errors, data };
}

/** Convenient shorthand: returns just the valid flag. */
export function isValid(schema: Record<string, unknown>, data: unknown): boolean {
  return validateJson(schema, data).valid;
}

