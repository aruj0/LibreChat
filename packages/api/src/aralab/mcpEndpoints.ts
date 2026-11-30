/**
 * Aralab patch 17 — MCP servers only on listed endpoints.
 *
 * Some MCP servers return data that must only reach zero-data-retention models (the
 * `m365` server reads users' mail, Teams and files). With `ARALAB_MCP_ENDPOINTS` set:
 *
 *   ARALAB_MCP_ENDPOINTS=m365=Aralab GPT|Aralab Alternative Thinker|Large File Agents
 *
 * (`server=Endpoint A|Endpoint B;server2=…`, whitespace around tokens trimmed) a listed
 * server is reachable only from agents whose provider/endpoint is one of its endpoints.
 * The endpoint is compared exactly (after trimming) with the served endpoint name —
 * the same value patch 14 (`ARALAB_CODE_ENDPOINTS`) and patch 10a key on: a custom
 * endpoint's `name` from librechat.yaml, e.g. `Aralab GPT`. A null or empty provider is
 * never allowed for a gated server.
 *
 * Enforcement:
 * - `initializeAgent` (initialize.ts) strips the gated tools from `agent.tools` and the
 *   skill-added `allowed-tools`, drops their `tool_options`, and appends
 *   `ARALAB_MCP_UNAVAILABLE_NOTE` to `instructions`. Every agent path passes there:
 *   saved, ephemeral (spec seed or chat MCP picker), added/parallel, subagent, handoff,
 *   memory agent and the Agents API.
 * - `loadEphemeralAgent` (load.ts) and `loadAddedAgent` (added.ts) drop the gated
 *   servers from the resolved `mcpServers` set, so their tools are never looked up and
 *   `req.body.ephemeralAgent.mcp` (which the instruction path reads) never names them.
 * - `applyContextToAgent` (context.ts) drops them from the server list whose
 *   `serverInstructions` are injected, because that list may come straight from the
 *   request body (`ephemeralAgent.mcp`) for a saved agent.
 *
 * Fail-closed parsing: a malformed clause (no `=`, an empty endpoint list) gates that
 * server with no endpoint at all; a clause with no server name gates every server not
 * listed elsewhere. Unset or blank = upstream behaviour (no gating).
 */

import { logger } from '@librechat/data-schemas';
import { Constants, normalizeServerName } from 'librechat-data-provider';

const ENDPOINTS_VAR = 'ARALAB_MCP_ENDPOINTS';

/** Rule key for "every server not listed", set only by a clause without a server name. */
const ANY_SERVER = '*';

export const ARALAB_MCP_UNAVAILABLE_NOTE =
  'Some tools (Microsoft 365) are not available with this model. If the user asks for them, tell them to switch to one of the Aralab models.';

let lastWarnedValue: string | undefined;

function warnMalformed(raw: string, clauses: string[]): void {
  if (lastWarnedValue === raw) {
    return;
  }
  lastWarnedValue = raw;
  logger.error(
    `[aralab/mcpEndpoints] ${ENDPOINTS_VAR} has malformed clause(s) ${JSON.stringify(clauses)}; ` +
      'the affected servers are allowed on no endpoint (fail closed). Expected server=Endpoint A|Endpoint B;…',
  );
}

/**
 * Server → allowed endpoint names. Empty map = the patch is off. A server mapped to an
 * empty set is allowed nowhere. The key `*` (only from a clause without a server name)
 * applies to every server without its own rule.
 */
export function getAralabMcpEndpointRules(
  env: NodeJS.ProcessEnv = process.env,
): Map<string, Set<string>> {
  const raw = env[ENDPOINTS_VAR] ?? '';
  const rules = new Map<string, Set<string>>();
  const malformed: string[] = [];
  for (const clause of raw.split(';')) {
    const text = clause.trim();
    if (text === '') {
      continue;
    }
    const eq = text.indexOf('=');
    const server = (eq === -1 ? text : text.slice(0, eq)).trim();
    const endpoints =
      eq === -1
        ? []
        : text
            .slice(eq + 1)
            .split('|')
            .map((name) => name.trim())
            .filter(Boolean);
    if (eq === -1 || server === '' || endpoints.length === 0) {
      malformed.push(text);
      rules.set(server === '' ? ANY_SERVER : server, new Set());
      continue;
    }
    const existing = rules.get(server);
    if (existing != null && existing.size === 0) {
      /* An earlier malformed clause for this server already closed it. */
      continue;
    }
    rules.set(server, new Set([...(existing ?? []), ...endpoints]));
  }
  if (malformed.length > 0) {
    warnMalformed(raw, malformed);
  }
  return rules;
}

function findRule(rules: Map<string, Set<string>>, server: string): Set<string> | undefined {
  const direct = rules.get(server);
  if (direct != null) {
    return direct;
  }
  /* Tool keys embed `normalizeServerName(server)`: match a listed raw name by its
   * normalized form as well, so `M365 Mail` also gates the key suffix `M365_Mail`. */
  for (const [name, endpoints] of rules) {
    if (name !== ANY_SERVER && normalizeServerName(name) === server) {
      return endpoints;
    }
  }
  return rules.get(ANY_SERVER);
}

function isAllowedByRules(
  rules: Map<string, Set<string>>,
  server: string,
  provider: string | null | undefined,
): boolean {
  if (rules.size === 0) {
    return true;
  }
  const endpoints = findRule(rules, server);
  if (endpoints == null) {
    return true;
  }
  const name = typeof provider === 'string' ? provider.trim() : '';
  return name !== '' && endpoints.has(name);
}

/** Whether an agent on this provider/endpoint may use this MCP server. */
export function isAralabMcpServerAllowed(
  server: string,
  provider: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return isAllowedByRules(getAralabMcpEndpointRules(env), server, provider);
}

/** The server of an MCP tool key (text after the last delimiter), or null for a non-MCP tool. */
function serverOfToolKey(tool: string): string | null {
  const index = tool.lastIndexOf(Constants.mcp_delimiter);
  return index === -1 ? null : tool.slice(index + Constants.mcp_delimiter.length);
}

/** Splits tool keys into those this provider may use and the gated ones it may not. */
export function stripAralabGatedMcpTools(
  tools: string[] | undefined,
  provider: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): { tools: string[]; removed: string[] } {
  const list = tools ?? [];
  const rules = getAralabMcpEndpointRules(env);
  if (rules.size === 0) {
    return { tools: [...list], removed: [] };
  }
  const kept: string[] = [];
  const removed: string[] = [];
  for (const tool of list) {
    const server = typeof tool === 'string' ? serverOfToolKey(tool) : null;
    if (server != null && !isAllowedByRules(rules, server, provider)) {
      removed.push(tool);
    } else {
      kept.push(tool);
    }
  }
  return { tools: kept, removed };
}

/** Splits MCP server names into those this provider may use and the gated ones it may not. */
export function filterAralabAllowedMcpServers(
  servers: Iterable<string>,
  provider: string | null | undefined,
  env: NodeJS.ProcessEnv = process.env,
): { servers: string[]; removed: string[] } {
  const rules = getAralabMcpEndpointRules(env);
  const kept: string[] = [];
  const removed: string[] = [];
  for (const server of servers) {
    if (isAllowedByRules(rules, server, provider)) {
      kept.push(server);
    } else {
      removed.push(server);
    }
  }
  return { servers: kept, removed };
}

/**
 * Marker the loaders (`loadEphemeralAgent`, `loadAddedAgent`) put on an agent whose gated
 * servers they dropped, so `initializeAgent` appends the note once, after instructions
 * resolve. Symbol-keyed, like `inference.ts`'s `agentInferenceSource`: it survives object
 * spreads but is never part of `JSON.stringify`, BSON or `Object.keys`, so it is neither
 * sent to the model nor persisted.
 */
const mcpRemovedMarker = Symbol('aralabMcpRemoved');
type WithMcpRemovedMarker = { [mcpRemovedMarker]?: string[] };

/** Records on the agent object the servers a loader dropped (merged, deduplicated). */
export function markAralabMcpRemoved(agent: object, servers: readonly string[]): void {
  if (servers.length === 0) {
    return;
  }
  const target = agent as WithMcpRemovedMarker;
  target[mcpRemovedMarker] = [...new Set([...(target[mcpRemovedMarker] ?? []), ...servers])];
}

/** The servers a loader dropped for this agent, or an empty list. */
export function getAralabMcpRemovedMarker(agent: object | null | undefined): string[] {
  return [...((agent as WithMcpRemovedMarker | null | undefined)?.[mcpRemovedMarker] ?? [])];
}

/** Instructions with the unavailable-tools note appended (as the stable block's last part). */
export function withAralabMcpUnavailableNote(instructions: string | null | undefined): string {
  return [instructions, ARALAB_MCP_UNAVAILABLE_NOTE].filter(Boolean).join('\n\n');
}

/** The distinct servers of removed tool keys, for logging (never tool arguments). */
export function aralabMcpServersOf(tools: readonly string[]): string[] {
  return [...new Set(tools.map((tool) => serverOfToolKey(tool) ?? tool))];
}
