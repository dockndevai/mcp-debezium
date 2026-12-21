/**
 * Secret redaction for connector configs. Debezium configs routinely contain
 * `database.password`, `database.user`, credentials store secrets, etc. These
 * must never reach the model, so config values under secret-shaped keys are
 * replaced before any result is returned.
 */
const SECRET_KEY_PATTERN =
  /(password|passwd|secret|token|credential|apikey|api_key|access[._-]?key|private[._-]?key|sasl\.jaas\.config|ssl\.key|keystore|truststore)/i;

export const REDACTED = "***REDACTED***";

/** Whether a config key looks like it holds a secret (same pattern the redaction below uses). */
export function isSecretKey(key: string): boolean {
  return SECRET_KEY_PATTERN.test(key);
}

/** Redact secret-shaped keys in a flat connector config map. */
export function redactConfig(config: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config)) {
    out[k] = SECRET_KEY_PATTERN.test(k) ? REDACTED : v;
  }
  return out;
}

/** Deep variant for nested payloads (connector info includes a `config` map). */
export function redactDeep<T>(value: T): T {
  if (Array.isArray(value)) return value.map(redactDeep) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEY_PATTERN.test(k) && (v === null || typeof v !== "object")) {
        out[k] = REDACTED;
      } else {
        out[k] = redactDeep(v);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Redact secret-shaped values in the response of Kafka Connect's config-validate endpoint
 * (`PUT /connector-plugins/{type}/config/validate`). That call never persists anything — it is a pure
 * dry-run check — but the response echoes every submitted value back inside `configs[].value.value`
 * (and sometimes `recommended_values`), keyed by the field's own name rather than a top-level object key,
 * so the plain key-based redaction above does not reach it. Any field whose name looks secret-shaped is
 * masked here before the result is returned, consistent with every other config the server hands back.
 */
export function redactValidationResult<T>(result: T): T {
  if (!result || typeof result !== "object") return result;
  const r = result as Record<string, unknown>;
  const configs = r.configs;
  if (!Array.isArray(configs)) return result;
  return {
    ...r,
    configs: configs.map((entry) => {
      if (!entry || typeof entry !== "object") return entry;
      const e = entry as Record<string, unknown>;
      const value = e.value;
      if (!value || typeof value !== "object") return e;
      const v = value as Record<string, unknown>;
      const name = typeof v.name === "string" ? v.name : undefined;
      if (!name || !isSecretKey(name)) return e;
      const redactedValue: Record<string, unknown> = { ...v };
      if ("value" in redactedValue && redactedValue.value != null) redactedValue.value = REDACTED;
      if (Array.isArray(redactedValue.recommended_values) && redactedValue.recommended_values.length > 0) {
        redactedValue.recommended_values = [];
      }
      return { ...e, value: redactedValue };
    }),
  } as T;
}

export const _internal = { SECRET_KEY_PATTERN, REDACTED };
