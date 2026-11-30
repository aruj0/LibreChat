/**
 * Aralab patch 18 — a chat keeps its model for life (owner decision 30/11/2026).
 *
 * Microsoft 365 content fetched in a chat on a zero-data-retention model (Aralab GPT …)
 * must not reach a non-ZDR model (Claude) as history, which happens when the same chat is
 * switched. With `ARALAB_CONVO_LOCK=true`, the agents chat route (`aralabConvoLock`
 * middleware, after `buildEndpointOption`) refuses any request on an existing chat whose
 * spec, agent or endpoint + model differs from the one the chat is stored with. Send,
 * regenerate, edit and continue all pass there. Patch 17 is the complementary tool gate.
 *
 * The binding of a conversation (stored document or request), in precedence order:
 * - `spec`: the model spec name. Its endpoint is the one the spec serves in the CURRENT
 *   config (so moving a spec in librechat.yaml does not lock chats out), else the stored
 *   endpoint. The model behind a spec is not compared, for the same reason. An agents spec
 *   additionally keeps the chat on its own agent or the agent the spec names now.
 * - `agent`: a persisted agent (`agent_…`) on the agents endpoint. Ephemeral ids
 *   (`ephemeral`, `<endpoint>__<model>___<sender>`) never bind; an agent id sent on another
 *   endpoint is ignored too, since that request runs an ephemeral agent on that endpoint.
 * - `model`: endpoint + model. The model is compared after patch 10b alias resolution:
 *   a label resolves to its real id, and ids that alias to the same label are one model
 *   (the endpoint is still compared exactly).
 * A stored chat with none of these (legacy) is not locked.
 */
import { EModelEndpoint, isAgentsEndpoint, isEphemeralAgentId } from 'librechat-data-provider';
import type { ModelAliasMap } from './modelAlias';
import { resolveAliasedModel } from './modelAlias';

export type AralabConvoBindingKind = 'spec' | 'agent' | 'model';

export type AralabConvoBinding = {
  kind: AralabConvoBindingKind;
  endpoint: string;
  value: string;
  /** What the user recognises: spec label or name, agent name, else the (aliased) model. */
  label: string;
  /** Spec bindings on the agents endpoint: the conversation's own persisted agent. */
  agentId?: string;
  /** Spec bindings on the agents endpoint: the agent the spec names in the current config. */
  specAgentId?: string;
};

export type AralabConvoFields = {
  endpoint?: string | null;
  model?: string | null;
  spec?: string | null;
  agent_id?: string | null;
};

type SpecLike = {
  name?: string;
  label?: string | null;
  preset?: { endpoint?: string | null; agent_id?: string | null } | null;
};

export type AralabConvoBindingOptions = {
  /** Patch 10b alias map; without it models compare as sent. */
  aliasMap?: ModelAliasMap;
  /** `modelSpecs.list` of the current config. Pass it for the STORED side only: the request
   *  side must be bound on the endpoint it actually runs on. */
  modelSpecs?: ReadonlyArray<SpecLike> | null;
  /** Name of the stored agent, when the caller looked it up. */
  agentName?: string | null;
};

export type AralabConvoCheck = { ok: true } | { ok: false; label: string };

const ALIAS_KEY = 'alias:';

export const ARALAB_CONVO_LOCK_MESSAGE = (label: string): string =>
  `Este chat está ligado ao modelo ${label}. Abra um novo chat para usar outro modelo.`;

/** True only for `ARALAB_CONVO_LOCK=true`. Read on every call. */
export function isAralabConvoLockEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ARALAB_CONVO_LOCK === 'true';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value : undefined;
}

function persistedAgentId(value: unknown): string | undefined {
  const id = text(value);
  return id != null && !isEphemeralAgentId(id) ? id : undefined;
}

/** Canonical model key and display label on an endpoint, after alias resolution. */
function resolveModel(
  endpoint: string,
  model: string,
  map: ModelAliasMap | undefined,
): { key: string; label: string } {
  if (map == null) {
    return { key: model, label: model };
  }
  const real = resolveAliasedModel(endpoint, model, map);
  const alias = map.toAlias.get(real) ?? map.toAlias.get(model);
  return alias != null ? { key: `${ALIAS_KEY}${alias}`, label: alias } : { key: real, label: real };
}

export function getAralabConvoBinding(
  c: AralabConvoFields | null | undefined,
  options: AralabConvoBindingOptions = {},
): AralabConvoBinding | null {
  if (c == null) {
    return null;
  }
  const { aliasMap, modelSpecs, agentName } = options;
  const endpoint = text(c.endpoint);
  const model = text(c.model);

  const spec = text(c.spec);
  if (spec != null) {
    const def = modelSpecs?.find((item) => item?.name === spec);
    const specEndpoint = text(def?.preset?.endpoint) ?? endpoint ?? '';
    const binding: AralabConvoBinding = {
      kind: 'spec',
      endpoint: specEndpoint,
      value: spec,
      label: text(def?.label) ?? spec,
    };
    if (isAgentsEndpoint(specEndpoint)) {
      const own = persistedAgentId(c.agent_id);
      const named = persistedAgentId(def?.preset?.agent_id);
      if (own != null) {
        binding.agentId = own;
      }
      if (named != null) {
        binding.specAgentId = named;
      }
    }
    return binding;
  }

  const agentId = persistedAgentId(c.agent_id);
  if (agentId != null && isAgentsEndpoint(endpoint)) {
    const label =
      text(agentName) ??
      (endpoint != null && model != null ? resolveModel(endpoint, model, aliasMap).label : agentId);
    return { kind: 'agent', endpoint: endpoint as string, value: agentId, label };
  }

  if (endpoint != null && model != null) {
    const { key, label } = resolveModel(endpoint, model, aliasMap);
    return { kind: 'model', endpoint, value: key, label };
  }
  return null;
}

/**
 * `stored` null = a chat with no usable binding (legacy): passes. A request with no usable
 * binding on a bound chat is refused: upstream would pick a default model for it.
 */
export function checkAralabConvoBinding(
  stored: AralabConvoBinding | null,
  requested: AralabConvoBinding | null,
): AralabConvoCheck {
  if (stored == null) {
    return { ok: true };
  }
  const refuse: AralabConvoCheck = { ok: false, label: stored.label };
  /* An agents spec chat continued as the bare agent: server-started turns (queued turns,
   * promoted steers, subagent and background-tool completions, triggers/host.ts) post
   * `{ endpoint: 'agents', agent_id }` without the spec. Same persisted agent, same model. */
  if (
    stored.kind === 'spec' &&
    requested?.kind === 'agent' &&
    isAgentsEndpoint(stored.endpoint) &&
    requested.endpoint === stored.endpoint &&
    (requested.value === stored.agentId || requested.value === stored.specAgentId)
  ) {
    return { ok: true };
  }
  if (
    requested == null ||
    requested.kind !== stored.kind ||
    requested.endpoint !== stored.endpoint ||
    requested.value !== stored.value
  ) {
    return refuse;
  }
  if (stored.kind === 'spec' && requested.agentId != null) {
    const allowed = [stored.agentId, stored.specAgentId].filter((id) => id != null);
    if (allowed.length > 0 && !allowed.includes(requested.agentId)) {
      return refuse;
    }
  }
  return { ok: true };
}

/**
 * The Agents API (`/api/agents/v1/responses` with `previous_response_id`) continuing an
 * EXISTING conversation on a saved agent: the same rule as the chat route, with the agent
 * the API is about to run as the request. Lock off (`ARALAB_CONVO_LOCK` not `true`), no
 * conversation, or a conversation with no usable binding: ok.
 */
export function checkAralabAgentContinuation(params: {
  conversation: AralabConvoFields | null | undefined;
  agent: { id?: string | null; model?: string | null } | null | undefined;
  aliasMap?: ModelAliasMap;
  modelSpecs?: AralabConvoBindingOptions['modelSpecs'];
  env?: NodeJS.ProcessEnv;
}): AralabConvoCheck {
  const { conversation, agent, aliasMap, modelSpecs, env = process.env } = params;
  if (!isAralabConvoLockEnabled(env) || conversation == null) {
    return { ok: true };
  }
  const stored = getAralabConvoBinding(conversation, { aliasMap, modelSpecs });
  const requested = getAralabConvoBinding(
    { endpoint: EModelEndpoint.agents, agent_id: agent?.id, model: agent?.model },
    { aliasMap },
  );
  return checkAralabConvoBinding(stored, requested);
}
