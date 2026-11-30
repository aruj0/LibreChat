import { EModelEndpoint } from 'librechat-data-provider';
import { isAralabExistingChat, isAralabModelSwitch } from '../aralabConvoLock';

const chat = { conversationId: 'c1', endpoint: 'Aralab GPT', model: 'm1' };

describe('isAralabModelSwitch (patch 18)', () => {
  it('never applies to a new chat', () => {
    for (const conversationId of [undefined, null, '', 'new']) {
      expect(isAralabExistingChat({ conversationId })).toBe(false);
      expect(
        isAralabModelSwitch({ ...chat, conversationId }, { endpoint: 'Claude', model: 'x' }),
      ).toBe(false);
    }
  });

  it('is false for the binding the chat already has', () => {
    expect(isAralabModelSwitch(chat, { endpoint: 'Aralab GPT', model: 'm1' })).toBe(false);
    expect(
      isAralabModelSwitch({ ...chat, spec: 's1' }, { endpoint: 'Aralab GPT', spec: 's1' }),
    ).toBe(false);
    /* Safe direction: a spec now served elsewhere opens a new chat rather than risk a refusal. */
    expect(isAralabModelSwitch({ ...chat, spec: 's1' }, { endpoint: 'Other', spec: 's1' })).toBe(
      true,
    );
    const agentChat = {
      conversationId: 'c1',
      endpoint: EModelEndpoint.agents,
      agent_id: 'agent_a',
    };
    expect(
      isAralabModelSwitch(agentChat, { endpoint: EModelEndpoint.agents, agent_id: 'agent_a' }),
    ).toBe(false);
  });

  it('keeps a model chat when only its own endpoint is picked', () => {
    expect(isAralabModelSwitch(chat, { endpoint: 'Aralab GPT' })).toBe(false);
    expect(
      isAralabModelSwitch({ ...chat, spec: 's1' }, { endpoint: 'Aralab GPT', spec: null }),
    ).toBe(true);
  });

  it('is true for another spec, agent, endpoint or model', () => {
    expect(isAralabModelSwitch({ ...chat, spec: 's1' }, { spec: 's2' })).toBe(true);
    expect(isAralabModelSwitch(chat, { endpoint: 'Aralab GPT', model: 'm2' })).toBe(true);
    expect(isAralabModelSwitch(chat, { endpoint: 'Claude', model: 'm1' })).toBe(true);
    expect(
      isAralabModelSwitch(chat, { endpoint: EModelEndpoint.agents, agent_id: 'agent_a' }),
    ).toBe(true);
  });

  it('ignores ephemeral agent ids, as the server does', () => {
    expect(
      isAralabModelSwitch(
        { ...chat, agent_id: 'Aralab GPT__m1___Aralab GPT' },
        {
          endpoint: 'Aralab GPT',
          model: 'm1',
          agent_id: 'ephemeral',
        },
      ),
    ).toBe(false);
  });

  it('opens a new chat from a chat with no usable binding', () => {
    expect(isAralabModelSwitch({ conversationId: 'c1' }, { endpoint: 'Claude', model: 'x' })).toBe(
      true,
    );
  });
});
