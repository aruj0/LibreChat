import { Constants } from 'librechat-data-provider';
import type { AppConfig } from '@librechat/data-schemas';
import {
  ARALAB_CONVO_LOCK_MESSAGE,
  isAralabConvoLockEnabled,
  getAralabConvoBinding,
  checkAralabConvoBinding,
  checkAralabAgentContinuation,
} from './convoLock';
import { buildModelAliasMap } from './modelAlias';

const GLM = 'z-ai/glm-5.3-flash';
const NEON = 'google/gemini-4-neon';
const SONNET = 'anthropic/claude-sonnet-5.5';

const aliasMap = buildModelAliasMap(
  {
    endpoints: {
      custom: [
        { name: 'Aralab GPT', modelDisplayLabel: 'Aralab GPT', models: { default: [NEON, GLM] } },
        { name: 'Claude', models: { default: [SONNET] } },
      ],
    },
  } as unknown as AppConfig,
  { ARALAB_ALIAS_ENDPOINTS: 'Aralab GPT' },
);

const modelSpecs = [
  { name: 'aralab-gpt', label: 'Aralab Fast', preset: { endpoint: 'Aralab GPT', model: NEON } },
  { name: 'aralab-thinker', label: 'Aralab Thinker', preset: { endpoint: 'Aralab GPT' } },
  { name: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', preset: { endpoint: 'Claude' } },
  {
    name: 'aralab-crm-agent',
    label: 'CRM Agent',
    preset: { endpoint: 'agents', agent_id: 'agent_crm_v2' },
  },
];
const opts = { aliasMap, modelSpecs };

describe('Aralab patch 18: a chat keeps its model', () => {
  it('is on only for ARALAB_CONVO_LOCK=true', () => {
    expect(isAralabConvoLockEnabled({})).toBe(false);
    expect(isAralabConvoLockEnabled({ ARALAB_CONVO_LOCK: 'false' })).toBe(false);
    expect(isAralabConvoLockEnabled({ ARALAB_CONVO_LOCK: '1' })).toBe(false);
    expect(isAralabConvoLockEnabled({ ARALAB_CONVO_LOCK: 'true' })).toBe(true);
  });

  it('words the refusal in PT-PT', () => {
    expect(ARALAB_CONVO_LOCK_MESSAGE('Aralab Fast')).toBe(
      'Este chat está ligado ao modelo Aralab Fast. Abra um novo chat para usar outro modelo.',
    );
  });

  describe('getAralabConvoBinding', () => {
    it('prefers the spec, labelled from the config', () => {
      expect(
        getAralabConvoBinding(
          { spec: 'aralab-gpt', endpoint: 'Aralab GPT', model: NEON, agent_id: 'agent_x' },
          opts,
        ),
      ).toMatchObject({
        kind: 'spec',
        endpoint: 'Aralab GPT',
        value: 'aralab-gpt',
        label: 'Aralab Fast',
      });
    });

    it('takes the endpoint of a spec from the current config, so a yaml change does not lock out', () => {
      const binding = getAralabConvoBinding(
        { spec: 'aralab-gpt', endpoint: 'Old Endpoint', model: 'old/model' },
        opts,
      );
      expect(binding).toMatchObject({ kind: 'spec', endpoint: 'Aralab GPT', value: 'aralab-gpt' });
    });

    it('labels an unknown spec with its name and keeps the stored endpoint', () => {
      expect(getAralabConvoBinding({ spec: 'gone', endpoint: 'Claude' }, opts)).toMatchObject({
        kind: 'spec',
        endpoint: 'Claude',
        value: 'gone',
        label: 'gone',
      });
    });

    it('takes a persisted agent on the agents endpoint next, labelled with its name', () => {
      expect(
        getAralabConvoBinding(
          { endpoint: 'agents', agent_id: 'agent_abc', model: SONNET },
          { ...opts, agentName: 'Supply Chain Agent' },
        ),
      ).toMatchObject({
        kind: 'agent',
        endpoint: 'agents',
        value: 'agent_abc',
        label: 'Supply Chain Agent',
      });
    });

    it('ignores the ephemeral agent id', () => {
      for (const agent_id of [
        Constants.EPHEMERAL_AGENT_ID as string,
        `Aralab GPT__${GLM}___Aralab GPT`,
      ]) {
        expect(
          getAralabConvoBinding({ endpoint: 'Aralab GPT', model: GLM, agent_id }, opts),
        ).toMatchObject({ kind: 'model', endpoint: 'Aralab GPT', label: 'Aralab GPT' });
      }
    });

    it('does not take an agent id sent on a non-agents endpoint (it would run ephemeral)', () => {
      expect(
        getAralabConvoBinding({ endpoint: 'Claude', model: SONNET, agent_id: 'agent_abc' }, opts),
      ).toMatchObject({ kind: 'model', endpoint: 'Claude', label: SONNET });
    });

    it('falls back to endpoint + model, with the alias label, never the z-ai id', () => {
      const binding = getAralabConvoBinding({ endpoint: 'Aralab GPT', model: GLM }, opts);
      expect(binding).toMatchObject({ kind: 'model', endpoint: 'Aralab GPT', label: 'Aralab GPT' });
      expect(binding?.label).not.toMatch(/glm|z-ai/i);
    });

    it('returns null when nothing usable is stored (legacy chats)', () => {
      expect(getAralabConvoBinding({}, opts)).toBeNull();
      expect(getAralabConvoBinding({ endpoint: 'Aralab GPT' }, opts)).toBeNull();
      expect(getAralabConvoBinding({ model: GLM }, opts)).toBeNull();
      expect(getAralabConvoBinding({ endpoint: 'agents', agent_id: 'ephemeral' }, opts)).toBeNull();
      expect(getAralabConvoBinding(null, opts)).toBeNull();
      expect(getAralabConvoBinding({ spec: '', endpoint: '', model: '' }, opts)).toBeNull();
    });
  });

  describe('checkAralabConvoBinding', () => {
    const bind = (c: Parameters<typeof getAralabConvoBinding>[0], extra = {}) =>
      getAralabConvoBinding(c, { ...opts, ...extra });

    it('passes the same binding', () => {
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT', model: NEON }),
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT', model: NEON }),
        ),
      ).toEqual({ ok: true });
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'agents', agent_id: 'agent_abc' }),
          bind({ endpoint: 'agents', agent_id: 'agent_abc' }),
        ),
      ).toEqual({ ok: true });
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Claude', model: SONNET }),
          bind({ endpoint: 'Claude', model: SONNET }),
        ),
      ).toEqual({ ok: true });
    });

    it('passes a stored chat with no usable binding (legacy)', () => {
      expect(
        checkAralabConvoBinding(bind({}), bind({ spec: 'claude-sonnet-5-5', endpoint: 'Claude' })),
      ).toEqual({ ok: true });
    });

    it('refuses a request with no usable binding on a bound chat', () => {
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT' }),
          bind({ endpoint: 'Claude' }),
        ),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
    });

    it('refuses another spec, also between Aralab models', () => {
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT' }),
          bind({ spec: 'claude-sonnet-5-5', endpoint: 'Claude' }),
        ),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT' }),
          bind({ spec: 'aralab-thinker', endpoint: 'Aralab GPT' }),
        ),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
    });

    it('refuses a spec sent on an endpoint other than the one the spec serves', () => {
      /* The request side is bound on the endpoint it actually runs on (no spec config). */
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT' }),
          getAralabConvoBinding(
            { spec: 'aralab-gpt', endpoint: 'Claude', model: SONNET },
            { aliasMap },
          ),
        ),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
    });

    it('refuses dropping the spec for an agent or a raw model', () => {
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT', model: NEON }),
          bind({ endpoint: 'Aralab GPT', model: NEON }),
        ),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
      expect(
        checkAralabConvoBinding(
          bind({ spec: 'aralab-gpt', endpoint: 'Aralab GPT' }),
          bind({ endpoint: 'agents', agent_id: 'agent_abc' }),
        ),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
    });

    it('refuses another agent, labelled with the stored agent name', () => {
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'agents', agent_id: 'agent_abc' }, { agentName: 'Supply Chain Agent' }),
          bind({ endpoint: 'agents', agent_id: 'agent_other' }),
        ),
      ).toEqual({ ok: false, label: 'Supply Chain Agent' });
    });

    it('refuses another endpoint or model (Aralab GPT → Claude)', () => {
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Aralab GPT', model: GLM }),
          bind({ endpoint: 'Claude', model: SONNET }),
        ),
      ).toEqual({ ok: false, label: 'Aralab GPT' });
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Claude', model: SONNET }),
          bind({ endpoint: 'Claude', model: 'anthropic/claude-opus-5.5' }),
        ),
      ).toEqual({ ok: false, label: SONNET });
    });

    it('treats the alias label and the real id as the same model', () => {
      /* Stored label, request real id (patch 10b resolves the request first) … */
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Aralab GPT', model: 'Aralab GPT' }),
          bind({ endpoint: 'Aralab GPT', model: NEON }),
        ),
      ).toEqual({ ok: true });
      /* … and the reverse. */
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Aralab GPT', model: NEON }),
          bind({ endpoint: 'Aralab GPT', model: 'Aralab GPT' }),
        ),
      ).toEqual({ ok: true });
      /* A model rotated behind the same label (the label resolves to the first id). */
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Aralab GPT', model: GLM }),
          bind({ endpoint: 'Aralab GPT', model: 'Aralab GPT' }),
        ),
      ).toEqual({ ok: true });
      /* The label does not make another endpoint equal. */
      expect(
        checkAralabConvoBinding(
          bind({ endpoint: 'Aralab GPT', model: 'Aralab GPT' }),
          bind({ endpoint: 'Claude', model: 'Aralab GPT' }),
        ),
      ).toEqual({ ok: false, label: 'Aralab GPT' });
    });

    it('keeps an agent spec on its own agent, or the agent the spec names now', () => {
      const stored = bind({
        spec: 'aralab-crm-agent',
        endpoint: 'agents',
        agent_id: 'agent_crm_v1',
      });
      expect(stored).toMatchObject({ kind: 'spec', endpoint: 'agents', label: 'CRM Agent' });
      const req = (agent_id: string) =>
        getAralabConvoBinding(
          { spec: 'aralab-crm-agent', endpoint: 'agents', agent_id },
          { aliasMap },
        );
      expect(checkAralabConvoBinding(stored, req('agent_crm_v1'))).toEqual({ ok: true });
      expect(checkAralabConvoBinding(stored, req('agent_crm_v2'))).toEqual({ ok: true });
      expect(checkAralabConvoBinding(stored, req('agent_on_claude'))).toEqual({
        ok: false,
        label: 'CRM Agent',
      });
    });
  });
  describe('server-started turns in an agent-spec chat (fix round 1)', () => {
    /* Queued turns, promoted steers and background/subagent completions post
     * `{ endpoint: 'agents', agent_id, conversationId }` with no spec (triggers/host.ts). */
    const stored = () =>
      getAralabConvoBinding(
        { spec: 'aralab-crm-agent', endpoint: 'agents', agent_id: 'agent_crm_v1' },
        opts,
      );
    const trigger = (agent_id: string) =>
      getAralabConvoBinding({ endpoint: 'agents', agent_id }, { aliasMap });

    it("accepts the chat's own agent, or the agent the spec names now", () => {
      expect(checkAralabConvoBinding(stored(), trigger('agent_crm_v1'))).toEqual({ ok: true });
      expect(checkAralabConvoBinding(stored(), trigger('agent_crm_v2'))).toEqual({ ok: true });
    });

    it('still refuses another agent', () => {
      expect(checkAralabConvoBinding(stored(), trigger('agent_on_claude'))).toEqual({
        ok: false,
        label: 'CRM Agent',
      });
    });

    it('does not extend to specs on other endpoints', () => {
      const custom = getAralabConvoBinding(
        { spec: 'aralab-gpt', endpoint: 'Aralab GPT', agent_id: 'agent_x' },
        opts,
      );
      expect(checkAralabConvoBinding(custom, trigger('agent_x'))).toEqual({
        ok: false,
        label: 'Aralab Fast',
      });
    });
  });

  describe('checkAralabAgentContinuation (Agents API, fix round 1)', () => {
    const on = { ARALAB_CONVO_LOCK: 'true' };
    const uiChat = { endpoint: 'Aralab GPT', model: NEON, spec: 'aralab-gpt' };
    const claudeAgent = { id: 'agent_claude', model: SONNET };

    it('passes everything when the lock is off', () => {
      expect(
        checkAralabAgentContinuation({ conversation: uiChat, agent: claudeAgent, env: {} }),
      ).toEqual({ ok: true });
    });

    it('refuses a saved agent continuing a chat bound to something else', () => {
      expect(
        checkAralabAgentContinuation({
          conversation: uiChat,
          agent: claudeAgent,
          aliasMap,
          modelSpecs,
          env: on,
        }),
      ).toEqual({ ok: false, label: 'Aralab Fast' });
    });

    it('passes the agent the chat is bound to (also through its agent spec)', () => {
      const agentChat = { endpoint: 'agents', agent_id: 'agent_claude', model: SONNET };
      expect(
        checkAralabAgentContinuation({ conversation: agentChat, agent: claudeAgent, env: on }),
      ).toEqual({ ok: true });
      expect(
        checkAralabAgentContinuation({
          conversation: { spec: 'aralab-crm-agent', endpoint: 'agents', agent_id: 'agent_crm_v1' },
          agent: { id: 'agent_crm_v1' },
          modelSpecs,
          env: on,
        }),
      ).toEqual({ ok: true });
    });

    it('passes a chat with no usable binding (legacy) or no conversation', () => {
      expect(
        checkAralabAgentContinuation({ conversation: {}, agent: claudeAgent, env: on }),
      ).toEqual({ ok: true });
      expect(
        checkAralabAgentContinuation({ conversation: null, agent: claudeAgent, env: on }),
      ).toEqual({ ok: true });
    });
  });
});
