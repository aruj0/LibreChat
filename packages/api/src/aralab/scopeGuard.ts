/**
 * Aralab patch 19 — agent scope guard.
 *
 * Every saved agent with instructions of its own gets the scope-guard text from
 * `ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE` appended, unless its builder toggle
 * `scope_guard` is explicitly `false` (absent, `null` and `true` all mean guarded).
 * Ephemeral agents (model-spec / plain chats) and agents with no instructions of
 * their own are never guarded. The call sits in `initializeAgent`, like patch 10a.
 *
 * Where it goes (same rule as `applyConfidentialInstructions`):
 * - non-empty `instructions` (stable block): append there, so with prompt caching the text
 *   does not end up in the dynamic block next to a stable persona.
 * - empty `instructions` (persona moved to `additional_instructions` by `{{current_date}}`-style
 *   vars): append to `additional_instructions`.
 */
import { readFileSync } from 'fs';
import { logger } from '@librechat/data-schemas';
import { isEphemeralAgentId } from 'librechat-data-provider';

export type ScopeGuardConfig = { text: string };

const FILE_VAR = 'ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE';

/** Keyed by the variable's value: one read and at most one warning per distinct value. */
const cache = new Map<string, ScopeGuardConfig | null>();

function resolve(file: string | undefined): ScopeGuardConfig | null {
  if (!file?.trim()) {
    logger.warn(`[aralab/scopeGuard] ${FILE_VAR} is unset; scope guard is disabled`);
    return null;
  }
  let text: string;
  try {
    text = readFileSync(file, 'utf8').trim();
  } catch (error) {
    logger.warn(
      `[aralab/scopeGuard] Cannot read ${FILE_VAR} (${file}): ${(error as Error).message}; scope guard is disabled`,
    );
    return null;
  }
  if (text === '') {
    logger.warn(`[aralab/scopeGuard] ${FILE_VAR} (${file}) is empty; scope guard is disabled`);
    return null;
  }
  return { text };
}

/** Reads ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE once per distinct value. null (cached, one
 *  logger.warn) when the variable is unset or the file is missing, unreadable or blank. */
export function loadScopeGuardConfig(
  env: NodeJS.ProcessEnv = process.env,
): ScopeGuardConfig | null {
  const file = env[FILE_VAR];
  const key = file ?? '';
  if (cache.has(key)) {
    return cache.get(key) ?? null;
  }
  const config = resolve(file);
  cache.set(key, config);
  return config;
}

/** False for an ephemeral id, for scope_guard === false, and when hasOwnInstructions is false. */
export function isScopeGuarded(agent: {
  id?: string | null;
  scope_guard?: boolean | null;
  hasOwnInstructions: boolean;
}): boolean {
  // A missing id counts as ephemeral (fail-open; saved agents always have an id).
  if (isEphemeralAgentId(agent.id)) {
    return false;
  }
  if (agent.scope_guard === false) {
    return false;
  }
  return agent.hasOwnInstructions;
}

/** Same placement rule as applyConfidentialInstructions; no-op when cfg is null or either
 *  field already contains cfg.text. */
export function applyScopeGuardInstructions(
  agent: { instructions?: string | null; additional_instructions?: string | null },
  cfg: ScopeGuardConfig | null,
): void {
  if (cfg == null) {
    return;
  }
  if (
    agent.instructions?.includes(cfg.text) === true ||
    agent.additional_instructions?.includes(cfg.text) === true
  ) {
    return;
  }
  const append = (existing: string | null | undefined): string =>
    existing == null || existing === '' ? cfg.text : `${existing}\n\n${cfg.text}`;
  if (agent.instructions != null && agent.instructions.trim() !== '') {
    agent.instructions = append(agent.instructions);
  } else {
    agent.additional_instructions = append(agent.additional_instructions);
  }
}
