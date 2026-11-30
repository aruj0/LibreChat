/**
 * Aralab patch 18 — a chat keeps its model for life (`ARALAB_CONVO_LOCK=true`).
 *
 * Mounted on the agents chat send routes (`POST /api/agents/chat` and `/:endpoint`), after
 * `buildEndpointOption`, so the request's model has been through patch 10b alias resolution
 * and `req.body.endpointOption` holds what will actually run. Rules are in
 * `packages/api/src/aralab/convoLock.ts`.
 *
 * - Lock off (unset or anything but `true`): `next()`, upstream behaviour.
 * - New chat (no id, `new`) or an id not stored for this user: `next()`.
 * - Otherwise the stored conversation is the reference; a request (or its side-by-side
 *   `addedConvo`) on another spec, agent or endpoint + model is refused.
 * - The chat cannot be loaded (DB error): refused with a generic message (fail closed).
 *
 * Refusals use the route's established error shape. A plain send goes through
 * `denyRequest` (as `moderateText` does): the user's message is saved in the chat with the
 * error under it, so the typed text is not lost. Regenerate, edit, continue and compaction
 * get the error event only, without writing to the chat (their text is already in it).
 *
 * `/resume` is not mounted: it continues a paused run that passed here when it started, and
 * `resume.js` already refuses a different agent, endpoint or agent configuration.
 * Logs carry ids and bindings only, never message content.
 */
const crypto = require('crypto');
const { logger } = require('@librechat/data-schemas');
const { Constants, getResponseSender } = require('librechat-data-provider');
const {
  isAralabConvoLockEnabled,
  getAralabConvoBinding,
  checkAralabConvoBinding,
  ARALAB_CONVO_LOCK_MESSAGE,
} = require('@librechat/api');
const { getRequestAliasMap } = require('~/server/middleware/aralabModelAlias');
const denyRequest = require('~/server/middleware/denyRequest');
const { sendError } = require('~/server/middleware/error');
const db = require('~/models');

const LOAD_ERROR_MESSAGE =
  'Não foi possível confirmar o modelo deste chat. Tente novamente dentro de momentos.';

/** What will run: `endpointOption` from `buildEndpointOption`, else the raw body. */
function getRequestedFields(body) {
  const option = body.endpointOption;
  if (option == null || typeof option !== 'object') {
    return { endpoint: body.endpoint, model: body.model, spec: body.spec, agent_id: body.agent_id };
  }
  return {
    endpoint: option.endpoint ?? body.endpoint,
    model: option.model_parameters?.model ?? body.model,
    spec: option.spec,
    agent_id: option.agent_id,
  };
}

/** A plain send creates a new user message; the other turn shapes reuse existing ones. */
function isPlainSend(body) {
  return (
    body.isRegenerate !== true &&
    body.isContinued !== true &&
    body.compact !== true &&
    body.editedContent == null
  );
}

/** `canSave: false` when the store itself failed: then nothing is written for any turn shape. */
async function refuse(req, res, text, { canSave = true } = {}) {
  const body = req.body ?? {};
  if (canSave && isPlainSend(body)) {
    return denyRequest(req, res, text);
  }
  return sendError(req, res, {
    sender: getResponseSender(body),
    messageId: crypto.randomUUID(),
    conversationId: body.conversationId,
    parentMessageId: body.parentMessageId,
    text,
    shouldSaveMessage: false,
    user: req.user?.id,
  });
}

async function loadStoredConversation(req, userId, conversationId) {
  const resolved = req.resolvedConversation;
  if (
    resolved != null &&
    typeof resolved === 'object' &&
    resolved.conversationId === conversationId
  ) {
    return resolved;
  }
  return db.getConvo(userId, conversationId);
}

/** The stored binding's label, with the agent's name looked up only on a refusal. */
async function getRefusalLabel(req, stored, binding, options) {
  if (binding.kind !== 'agent') {
    return binding.label;
  }
  try {
    const agentName = await db.getAgentName(binding.value, req.user?.tenantId, {
      userId: req.user?.id,
    });
    return getAralabConvoBinding(stored, { ...options, agentName })?.label ?? binding.label;
  } catch (error) {
    logger.warn('[aralab/convoLock] Could not look up the agent name', { message: error?.message });
    return binding.label;
  }
}

function summarise(binding) {
  return binding == null
    ? null
    : { kind: binding.kind, endpoint: binding.endpoint, value: binding.value };
}

async function aralabConvoLock(req, res, next) {
  if (!isAralabConvoLockEnabled()) {
    return next();
  }
  const body = req.body ?? {};
  const { conversationId } = body;
  if (
    typeof conversationId !== 'string' ||
    conversationId === '' ||
    conversationId === Constants.NEW_CONVO
  ) {
    return next();
  }
  const userId = req.user?.id;

  try {
    let stored;
    try {
      stored = await loadStoredConversation(req, userId, conversationId);
    } catch (error) {
      logger.error('[aralab/convoLock] Could not load the conversation; refusing the request', {
        conversationId,
        message: error?.message,
      });
      return await refuse(req, res, LOAD_ERROR_MESSAGE, { canSave: false });
    }
    if (stored == null) {
      return next();
    }

    const aliasMap = getRequestAliasMap(req);
    const storedOptions = { aliasMap, modelSpecs: req.config?.modelSpecs?.list };
    const storedBinding = getAralabConvoBinding(stored, storedOptions);
    if (storedBinding == null) {
      return next();
    }

    const candidates = [['request', getRequestedFields(body)]];
    const { addedConvo } = body;
    if (addedConvo != null && typeof addedConvo === 'object' && !Array.isArray(addedConvo)) {
      candidates.push(['addedConvo', addedConvo]);
    }

    for (const [source, fields] of candidates) {
      /* No spec config on the request side: it is bound on the endpoint it actually runs on. */
      const requested = getAralabConvoBinding(fields, { aliasMap });
      const result = checkAralabConvoBinding(storedBinding, requested);
      if (result.ok) {
        continue;
      }
      logger.info('[aralab/convoLock] Refused a model switch in an existing chat', {
        conversationId,
        source,
        stored: summarise(storedBinding),
        requested: summarise(requested),
      });
      const label = await getRefusalLabel(req, stored, storedBinding, storedOptions);
      return await refuse(req, res, ARALAB_CONVO_LOCK_MESSAGE(label));
    }
    return next();
  } catch (error) {
    logger.error('[aralab/convoLock] Unexpected error; refusing the request', {
      conversationId,
      message: error?.message,
    });
    if (res.headersSent) {
      return;
    }
    return refuse(req, res, LOAD_ERROR_MESSAGE, { canSave: false });
  }
}

module.exports = aralabConvoLock;
module.exports.aralabConvoLock = aralabConvoLock;
