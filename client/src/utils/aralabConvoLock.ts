/**
 * Aralab patch 18 — a chat keeps its model for life (client side, always on).
 *
 * The server (`ARALAB_CONVO_LOCK`) refuses a request on an existing chat whose spec, agent
 * or endpoint + model differs from the stored one. Upstream switches "modular" chats IN
 * PLACE when the user picks another model, so every picker checks this first and, on a
 * switch, opens a new chat with the choice instead (leaving the current one untouched).
 * Re-picking what the chat already uses keeps upstream behaviour. Precedence mirrors the
 * server: spec, then a persisted agent on the agents endpoint, then endpoint + model.
 *
 * Deliberately free of `~/utils` imports: hook tests mock that barrel.
 */
import { Constants, isAgentsEndpoint, isEphemeralAgentId } from 'librechat-data-provider';

export type AralabSelection = {
  conversationId?: string | null;
  endpoint?: string | null;
  model?: string | null;
  spec?: string | null;
  agent_id?: string | null;
};

type Binding = { kind: 'spec' | 'agent' | 'model'; endpoint: string; value: string };

const present = (value: unknown): value is string => typeof value === 'string' && value !== '';

function getBinding(c: AralabSelection): Binding | null {
  const endpoint = c.endpoint ?? '';
  if (present(c.spec)) {
    return { kind: 'spec', endpoint, value: c.spec };
  }
  if (present(c.agent_id) && !isEphemeralAgentId(c.agent_id) && isAgentsEndpoint(endpoint)) {
    return { kind: 'agent', endpoint, value: c.agent_id };
  }
  if (present(endpoint) && present(c.model)) {
    return { kind: 'model', endpoint, value: c.model };
  }
  return null;
}

/** A chat that exists on the server (it has an id other than `new`), so it has messages. */
export function isAralabExistingChat(conversation?: AralabSelection | null): boolean {
  const id = conversation?.conversationId;
  return present(id) && id !== Constants.NEW_CONVO;
}

/**
 * True when picking `selection` in `conversation` must open a new chat instead of switching
 * in place: the chat exists and the selection binds it to something else. A selection that
 * names only the chat's own endpoint (no model) keeps a model-bound chat as it is.
 */
export function isAralabModelSwitch(
  conversation: AralabSelection | null | undefined,
  selection: AralabSelection,
): boolean {
  if (conversation == null || !isAralabExistingChat(conversation)) {
    return false;
  }
  const current = getBinding(conversation);
  const next = getBinding(selection);
  if (current == null) {
    return true;
  }
  if (next == null) {
    return !(
      current.kind === 'model' &&
      !present(selection.spec) &&
      selection.endpoint === current.endpoint
    );
  }
  return (
    current.kind !== next.kind || current.endpoint !== next.endpoint || current.value !== next.value
  );
}
