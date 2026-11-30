const NEON = 'google/gemini-4-neon';
const GLM = 'z-ai/glm-5.3-flash';
const SONNET = 'anthropic/claude-sonnet-5.5';
const SECRET_TEXT = 'resumo do email confidencial do cliente';
const MESSAGE = (label) =>
  `Este chat está ligado ao modelo ${label}. Abra um novo chat para usar outro modelo.`;

const mockLogger = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
jest.mock('@librechat/data-schemas', () => ({
  ...jest.requireActual('@librechat/data-schemas'),
  logger: mockLogger,
}));

const mockGetConvo = jest.fn();
const mockGetAgentName = jest.fn();
jest.mock('~/models', () => ({
  getConvo: (...args) => mockGetConvo(...args),
  getAgentName: (...args) => mockGetAgentName(...args),
}));

const mockDenyRequest = jest.fn(async () => undefined);
jest.mock(
  '~/server/middleware/denyRequest',
  () =>
    (...args) =>
      mockDenyRequest(...args),
);

const mockSendError = jest.fn(async () => undefined);
jest.mock('~/server/middleware/error', () => ({
  sendError: (...args) => mockSendError(...args),
}));

const mockAliasMap = { current: undefined };
jest.mock('~/server/middleware/aralabModelAlias', () => ({
  getRequestAliasMap: () => mockAliasMap.current,
}));

const { buildModelAliasMap } = require('@librechat/api');
const aralabConvoLock = require('./aralabConvoLock');

const config = {
  endpoints: {
    custom: [
      { name: 'Aralab GPT', modelDisplayLabel: 'Aralab GPT', models: { default: [NEON, GLM] } },
      { name: 'Claude', models: { default: [SONNET] } },
    ],
  },
  modelSpecs: {
    list: [
      { name: 'aralab-gpt', label: 'Aralab Fast', preset: { endpoint: 'Aralab GPT', model: NEON } },
      { name: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', preset: { endpoint: 'Claude' } },
      {
        name: 'aralab-fault-finder',
        label: 'Fault Finder Assistant',
        preset: { endpoint: 'agents', agent_id: 'agent_ff' },
      },
    ],
  },
};

const STORED_SPEC_CHAT = {
  conversationId: 'convo-1',
  user: 'user-1',
  endpoint: 'Aralab GPT',
  model: NEON,
  spec: 'aralab-gpt',
  agent_id: `Aralab GPT__${NEON}___Aralab Fast`,
};

/** The request as the route sees it after `buildEndpointOption`. */
function makeReq({ body = {}, option, resolvedConversation } = {}) {
  const req = {
    user: { id: 'user-1', tenantId: undefined },
    config,
    body: {
      conversationId: 'convo-1',
      parentMessageId: 'parent-1',
      messageId: 'msg-1',
      text: SECRET_TEXT,
      endpoint: 'Aralab GPT',
      model: NEON,
      spec: 'aralab-gpt',
      ...body,
    },
  };
  req.body.endpointOption = option ?? {
    spec: req.body.spec ?? undefined,
    endpoint: req.body.endpoint,
    agent_id: req.body.agent_id,
    model_parameters: { model: req.body.model },
  };
  if (resolvedConversation !== undefined) {
    req.resolvedConversation = resolvedConversation;
  }
  return req;
}

async function run(req) {
  const next = jest.fn();
  await aralabConvoLock(req, {}, next);
  return next;
}

const CLAUDE_BODY = { endpoint: 'Claude', model: SONNET, spec: 'claude-sonnet-5-5' };

describe('aralabConvoLock (patch 18)', () => {
  const saved = process.env.ARALAB_CONVO_LOCK;
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ARALAB_CONVO_LOCK = 'true';
    mockAliasMap.current = buildModelAliasMap(config, { ARALAB_ALIAS_ENDPOINTS: 'Aralab GPT' });
    mockGetConvo.mockResolvedValue(STORED_SPEC_CHAT);
  });
  afterAll(() => {
    if (saved === undefined) {
      delete process.env.ARALAB_CONVO_LOCK;
    } else {
      process.env.ARALAB_CONVO_LOCK = saved;
    }
  });

  it('passes everything when the lock is off, without loading the chat', async () => {
    for (const value of [undefined, 'false', '']) {
      if (value === undefined) {
        delete process.env.ARALAB_CONVO_LOCK;
      } else {
        process.env.ARALAB_CONVO_LOCK = value;
      }
      const next = await run(makeReq({ body: CLAUDE_BODY }));
      expect(next).toHaveBeenCalledWith();
    }
    expect(mockGetConvo).not.toHaveBeenCalled();
    expect(mockDenyRequest).not.toHaveBeenCalled();
    expect(mockSendError).not.toHaveBeenCalled();
  });

  it('passes a new chat without loading anything', async () => {
    for (const conversationId of [undefined, null, '', 'new']) {
      const next = await run(makeReq({ body: { ...CLAUDE_BODY, conversationId } }));
      expect(next).toHaveBeenCalledWith();
    }
    expect(mockGetConvo).not.toHaveBeenCalled();
  });

  it('passes an id that is not stored for this user (treated as a new chat)', async () => {
    mockGetConvo.mockResolvedValue(null);
    const next = await run(makeReq({ body: CLAUDE_BODY }));
    expect(mockGetConvo).toHaveBeenCalledWith('user-1', 'convo-1');
    expect(next).toHaveBeenCalledWith();
  });

  it('passes the same model', async () => {
    const next = await run(makeReq());
    expect(next).toHaveBeenCalledWith();
    expect(mockDenyRequest).not.toHaveBeenCalled();
  });

  it('passes the alias label stored against the resolved id sent, and the reverse', async () => {
    mockGetConvo.mockResolvedValue({
      conversationId: 'convo-1',
      endpoint: 'Aralab GPT',
      model: 'Aralab GPT',
    });
    expect(await run(makeReq({ body: { spec: null, model: NEON } }))).toHaveBeenCalledWith();
    mockGetConvo.mockResolvedValue({
      conversationId: 'convo-1',
      endpoint: 'Aralab GPT',
      model: GLM,
    });
    expect(
      await run(makeReq({ body: { spec: null, model: 'Aralab GPT' } })),
    ).toHaveBeenCalledWith();
  });

  it('refuses Aralab GPT → Claude with the PT-PT message, keeping the typed text', async () => {
    const req = makeReq({ body: CLAUDE_BODY });
    const next = await run(req);
    expect(next).not.toHaveBeenCalled();
    expect(mockDenyRequest).toHaveBeenCalledWith(req, {}, MESSAGE('Aralab Fast'));
    expect(mockSendError).not.toHaveBeenCalled();
  });

  it('refuses another model on the same endpoint without a spec', async () => {
    mockGetConvo.mockResolvedValue({
      conversationId: 'convo-1',
      endpoint: 'Claude',
      model: SONNET,
    });
    const next = await run(
      makeReq({ body: { endpoint: 'Claude', model: 'anthropic/claude-opus-5.5', spec: null } }),
    );
    expect(next).not.toHaveBeenCalled();
    expect(mockDenyRequest).toHaveBeenCalledWith(expect.anything(), {}, MESSAGE(SONNET));
  });

  it.each([
    ['regenerate', { isRegenerate: true }],
    ['edit', { editedContent: { index: 0, text: 'x', type: 'text' } }],
    ['continue', { isContinued: true }],
  ])('refuses a %s on another model without writing to the chat', async (_name, extra) => {
    const req = makeReq({ body: { ...CLAUDE_BODY, ...extra } });
    const next = await run(req);
    expect(next).not.toHaveBeenCalled();
    expect(mockDenyRequest).not.toHaveBeenCalled();
    expect(mockSendError).toHaveBeenCalledWith(
      req,
      {},
      expect.objectContaining({
        text: MESSAGE('Aralab Fast'),
        conversationId: 'convo-1',
        shouldSaveMessage: false,
      }),
    );
  });

  it('checks a fork like any other chat (the fork copies the binding)', async () => {
    mockGetConvo.mockResolvedValue({ ...STORED_SPEC_CHAT, conversationId: 'fork-1' });
    expect(await run(makeReq({ body: { conversationId: 'fork-1' } }))).toHaveBeenCalledWith();
    const next = await run(makeReq({ body: { ...CLAUDE_BODY, conversationId: 'fork-1' } }));
    expect(next).not.toHaveBeenCalled();
    expect(mockGetConvo).toHaveBeenLastCalledWith('user-1', 'fork-1');
    expect(mockDenyRequest).toHaveBeenCalledWith(expect.anything(), {}, MESSAGE('Aralab Fast'));
  });

  it('refuses another agent, naming the stored agent', async () => {
    mockGetConvo.mockResolvedValue({
      conversationId: 'convo-1',
      endpoint: 'agents',
      agent_id: 'agent_supply',
      model: NEON,
    });
    mockGetAgentName.mockResolvedValue('Supply Chain Agent');
    const body = { endpoint: 'agents', agent_id: 'agent_other', spec: null, model: undefined };
    const next = await run(makeReq({ body }));
    expect(next).not.toHaveBeenCalled();
    expect(mockGetAgentName).toHaveBeenCalledWith('agent_supply', undefined, { userId: 'user-1' });
    expect(mockDenyRequest).toHaveBeenCalledWith(
      expect.anything(),
      {},
      MESSAGE('Supply Chain Agent'),
    );
  });

  it('refuses a side-by-side (added) conversation on another model', async () => {
    const next = await run(
      makeReq({
        body: { addedConvo: { endpoint: 'Claude', model: SONNET, spec: 'claude-sonnet-5-5' } },
      }),
    );
    expect(next).not.toHaveBeenCalled();
    expect(mockDenyRequest).toHaveBeenCalledWith(expect.anything(), {}, MESSAGE('Aralab Fast'));
  });

  it('passes a legacy chat with no usable binding', async () => {
    mockGetConvo.mockResolvedValue({ conversationId: 'convo-1', title: 'old' });
    expect(await run(makeReq({ body: CLAUDE_BODY }))).toHaveBeenCalledWith();
  });

  it('refuses with a generic error when the chat cannot be loaded', async () => {
    mockGetConvo.mockRejectedValue(new Error('Error getting single conversation'));
    const next = await run(makeReq());
    expect(next).not.toHaveBeenCalled();
    expect(mockDenyRequest).not.toHaveBeenCalled();
    expect(mockSendError).toHaveBeenCalledWith(
      expect.anything(),
      {},
      expect.objectContaining({
        text: expect.stringMatching(/^Não foi possível/),
        shouldSaveMessage: false,
      }),
    );
  });

  it('reuses the conversation validateConvoAccess already loaded', async () => {
    const next = await run(makeReq({ body: CLAUDE_BODY, resolvedConversation: STORED_SPEC_CHAT }));
    expect(mockGetConvo).not.toHaveBeenCalled();
    expect(next).not.toHaveBeenCalled();
    expect(mockDenyRequest).toHaveBeenCalled();
  });

  describe('server-started turns in an agent-spec chat (fix round 1)', () => {
    /* The exact loopback body of queued turns, promoted steers and subagent/background
     * completions (packages/api/src/agents/triggers/host.ts): no spec, no model. */
    const triggerReq = (agent_id) => {
      const body = {
        text: 'queued follow-up',
        endpoint: 'agents',
        agent_id,
        parentMessageId: 'parent-1',
        conversationId: 'convo-ff',
      };
      return {
        user: { id: 'user-1' },
        config,
        body: {
          ...body,
          /* What buildOptions returns for it: no spec (enforce: false, so
           * restoreAgentTriggerModelSpec does not restore it). */
          endpointOption: { endpoint: 'agents', agent_id, model_parameters: {} },
        },
      };
    };

    beforeEach(() => {
      mockGetConvo.mockResolvedValue({
        conversationId: 'convo-ff',
        endpoint: 'agents',
        spec: 'aralab-fault-finder',
        agent_id: 'agent_ff',
        model: NEON,
      });
    });

    it("passes the chat's own agent", async () => {
      expect(await run(triggerReq('agent_ff'))).toHaveBeenCalledWith();
      expect(mockDenyRequest).not.toHaveBeenCalled();
    });

    it('still refuses another agent', async () => {
      const next = await run(triggerReq('agent_on_claude'));
      expect(next).not.toHaveBeenCalled();
      expect(mockDenyRequest).toHaveBeenCalledWith(
        expect.anything(),
        {},
        MESSAGE('Fault Finder Assistant'),
      );
    });
  });

  it('never logs the message text', async () => {
    await run(makeReq({ body: CLAUDE_BODY }));
    mockGetConvo.mockRejectedValue(new Error('db down'));
    await run(makeReq());
    const logged = JSON.stringify([
      mockLogger.info.mock.calls,
      mockLogger.warn.mock.calls,
      mockLogger.error.mock.calls,
      mockLogger.debug.mock.calls,
    ]);
    expect(logged).toContain('convo-1');
    expect(logged).not.toContain(SECRET_TEXT);
  });
});
