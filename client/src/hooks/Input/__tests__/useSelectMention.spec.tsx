/**
 * Aralab patch 18: a chat keeps its model. In a chat that already has messages, picking another
 * spec, model, agent or preset opens a NEW chat with that choice and leaves the current
 * conversation untouched; a new chat (and re-picking the current choice) behaves as upstream.
 */
import { RecoilRoot } from 'recoil';
import { MemoryRouter } from 'react-router-dom';
import { act, renderHook } from '@testing-library/react';
import { Constants, EModelEndpoint } from 'librechat-data-provider';
import type { TConversation, TEndpointsConfig, TModelSpec, TPreset } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import useSelectMention from '../useSelectMention';

const mockGetDefaultConversation = jest.fn();
jest.mock('~/hooks', () => ({
  useDefaultConvo: () => mockGetDefaultConversation,
}));

const NEON = 'google/gemini-4-neon';
const SONNET = 'anthropic/claude-sonnet-5.5';

const endpointsConfig = {
  [EModelEndpoint.agents]: { order: 0 },
  'Aralab GPT': { type: EModelEndpoint.custom, order: 1 },
  Claude: { type: EModelEndpoint.custom, order: 2 },
} as unknown as TEndpointsConfig;

const modelSpecs = [
  { name: 'aralab-gpt', label: 'Aralab Fast', preset: { endpoint: 'Aralab GPT', model: NEON } },
  {
    name: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5',
    preset: { endpoint: 'Claude', model: SONNET },
  },
] as unknown as TModelSpec[];

const presets = [
  { presetId: 'p-claude', title: 'Claude preset', endpoint: 'Claude', model: SONNET },
] as unknown as TPreset[];

const existingChat = (): TConversation =>
  ({
    conversationId: 'convo-1',
    title: 'Mail summary',
    endpoint: 'Aralab GPT',
    endpointType: EModelEndpoint.custom,
    model: NEON,
    spec: 'aralab-gpt',
  }) as unknown as TConversation;

function wrapper({ children }: { children: ReactNode }) {
  return (
    <RecoilRoot>
      <MemoryRouter>{children}</MemoryRouter>
    </RecoilRoot>
  );
}

function setup(conversation: TConversation | null) {
  const newConversation = jest.fn();
  const snapshot = JSON.parse(JSON.stringify(conversation));
  const handlers = renderHook(
    () =>
      useSelectMention({
        presets,
        modelSpecs,
        endpointsConfig,
        newConversation,
        returnHandlers: true,
        getConversation: () => conversation,
      }) as {
        onSelectSpec: (spec?: TModelSpec) => void;
        onSelectEndpoint: (endpoint?: string | null, kwargs?: Record<string, string>) => void;
      },
    { wrapper },
  );
  const mention = renderHook(
    () =>
      useSelectMention({
        presets,
        modelSpecs,
        endpointsConfig,
        newConversation,
        getConversation: () => conversation,
      }) as { onSelectMention: (option: Record<string, unknown>) => void },
    { wrapper },
  );
  return {
    newConversation,
    handlers: handlers.result,
    mention: mention.result,
    unchanged: () => expect(JSON.parse(JSON.stringify(conversation))).toEqual(snapshot),
  };
}

/** The conversation a `newConversation` call would open. */
const openedId = (call: unknown[]) =>
  (call[0] as { template?: Partial<TConversation> }).template?.conversationId ??
  Constants.NEW_CONVO;

describe('useSelectMention (patch 18: switching opens a new chat)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    /* In-place (modular) switches build the next state from the CURRENT conversation. */
    mockGetDefaultConversation.mockImplementation(
      ({ conversation, preset }: { conversation: TConversation; preset: TPreset }) => ({
        ...conversation,
        ...preset,
        conversationId: conversation.conversationId,
      }),
    );
  });

  it('opens a new chat when another spec is picked in an existing chat', () => {
    const { newConversation, handlers, unchanged } = setup(existingChat());
    act(() => handlers.current.onSelectSpec(modelSpecs[1]));
    expect(newConversation).toHaveBeenCalledTimes(1);
    expect(openedId(newConversation.mock.calls[0])).toBe(Constants.NEW_CONVO);
    expect(newConversation.mock.calls[0][0].preset).toMatchObject({
      spec: 'claude-sonnet-5-5',
      endpoint: 'Claude',
    });
    expect(mockGetDefaultConversation).not.toHaveBeenCalled();
    unchanged();
  });

  it('opens a new chat when another endpoint/model is picked in an existing chat', () => {
    const { newConversation, handlers, unchanged } = setup(existingChat());
    act(() => handlers.current.onSelectEndpoint('Claude', { model: SONNET }));
    expect(newConversation).toHaveBeenCalledTimes(1);
    expect(openedId(newConversation.mock.calls[0])).toBe(Constants.NEW_CONVO);
    expect(newConversation.mock.calls[0][0].preset).toMatchObject({
      endpoint: 'Claude',
      model: SONNET,
    });
    unchanged();
  });

  it('opens a new chat when an agent is picked in an existing chat', () => {
    const { newConversation, handlers, unchanged } = setup(existingChat());
    act(() =>
      handlers.current.onSelectEndpoint(EModelEndpoint.agents, { agent_id: 'agent_supply' }),
    );
    expect(newConversation).toHaveBeenCalledTimes(1);
    expect(openedId(newConversation.mock.calls[0])).toBe(Constants.NEW_CONVO);
    expect(newConversation.mock.calls[0][0].preset).toMatchObject({
      endpoint: EModelEndpoint.agents,
      agent_id: 'agent_supply',
    });
    unchanged();
  });

  it('opens a new chat for @-mentions of a spec, an agent or a preset in an existing chat', () => {
    const { newConversation, mention, unchanged } = setup(existingChat());
    act(() => mention.current.onSelectMention({ type: 'modelSpec', value: 'claude-sonnet-5-5' }));
    act(() =>
      mention.current.onSelectMention({ type: EModelEndpoint.agents, value: 'agent_supply' }),
    );
    act(() => mention.current.onSelectMention({ type: 'preset', value: 'p-claude' }));
    expect(newConversation).toHaveBeenCalledTimes(3);
    for (const call of newConversation.mock.calls) {
      expect(openedId(call)).toBe(Constants.NEW_CONVO);
    }
    expect(mockGetDefaultConversation).not.toHaveBeenCalled();
    unchanged();
  });

  it('keeps the chat when the current spec is picked again', () => {
    const { newConversation, handlers } = setup(existingChat());
    act(() => handlers.current.onSelectSpec(modelSpecs[0]));
    expect(newConversation).toHaveBeenCalledTimes(1);
    expect(openedId(newConversation.mock.calls[0])).toBe('convo-1');
  });

  it('is unchanged in a new chat', () => {
    const fresh = { ...existingChat(), conversationId: Constants.NEW_CONVO } as TConversation;
    const { newConversation, handlers } = setup(fresh);
    act(() => handlers.current.onSelectSpec(modelSpecs[1]));
    act(() =>
      handlers.current.onSelectEndpoint(EModelEndpoint.agents, { agent_id: 'agent_supply' }),
    );
    expect(newConversation).toHaveBeenCalledTimes(2);
    expect(newConversation.mock.calls[0][0]).toMatchObject({
      template: { conversationId: Constants.NEW_CONVO },
      preset: { spec: 'claude-sonnet-5-5' },
      keepAddedConvos: true,
    });
    expect(newConversation.mock.calls[1][0]).toMatchObject({
      template: { conversationId: Constants.NEW_CONVO, agent_id: 'agent_supply' },
      keepAddedConvos: true,
    });
  });
});
