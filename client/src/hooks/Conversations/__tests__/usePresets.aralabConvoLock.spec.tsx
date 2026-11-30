/** Aralab patch 18: a preset on another model in a chat with messages opens a new chat. */
import axios from 'axios';
import { RecoilRoot } from 'recoil';
import { MemoryRouter } from 'react-router-dom';
import { ToastContext } from '@librechat/client';
import { act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Constants, EModelEndpoint, QueryKeys } from 'librechat-data-provider';
import type { TConversation, TPreset } from 'librechat-data-provider';
import type { ReactNode } from 'react';
import { AuthContextProvider } from '~/hooks/AuthContext';
import usePresets from '../usePresets';

const mockNewConversation = jest.fn();
const mockGetDefaultConversation = jest.fn();
let mockConversation: TConversation | null = null;

jest.mock('~/hooks/useNewConvo', () => ({
  __esModule: true,
  default: () => ({ newConversation: mockNewConversation }),
}));
jest.mock('~/hooks/Conversations/useDefaultConvo', () => ({
  __esModule: true,
  default: () => mockGetDefaultConversation,
}));
jest.mock('~/hooks/Conversations/useGetConversation', () => ({
  __esModule: true,
  default: () => () => mockConversation,
}));

const SONNET = 'anthropic/claude-sonnet-5.5';

function wrapper() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData([QueryKeys.endpoints], {
    'Aralab GPT': { type: EModelEndpoint.custom },
    Claude: { type: EModelEndpoint.custom },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <RecoilRoot>
          <MemoryRouter>
            <AuthContextProvider authConfig={{ loginRedirect: '', test: true }}>
              <ToastContext.Provider value={{ showToast: jest.fn() }}>
                {children}
              </ToastContext.Provider>
            </AuthContextProvider>
          </MemoryRouter>
        </RecoilRoot>
      </QueryClientProvider>
    );
  };
}

describe('usePresets.onSelectPreset (patch 18)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    jest.spyOn(axios, 'get').mockResolvedValue({ data: {} });
    mockGetDefaultConversation.mockImplementation(({ conversation, preset }) => ({
      ...conversation,
      ...preset,
      conversationId: conversation.conversationId,
    }));
  });

  it('opens a new chat for a preset on another model in an existing chat', () => {
    mockConversation = {
      conversationId: 'convo-1',
      endpoint: 'Aralab GPT',
      endpointType: EModelEndpoint.custom,
      model: 'google/gemini-4-neon',
    } as unknown as TConversation;
    const { result } = renderHook(() => usePresets(), { wrapper: wrapper() });
    act(() => result.current.onSelectPreset({ endpoint: 'Claude', model: SONNET } as TPreset));
    expect(mockNewConversation).toHaveBeenCalledTimes(1);
    const [{ template, preset }] = mockNewConversation.mock.calls[0];
    expect(template?.conversationId ?? Constants.NEW_CONVO).toBe(Constants.NEW_CONVO);
    expect(preset).toMatchObject({ endpoint: 'Claude', model: SONNET });
    expect(mockGetDefaultConversation).not.toHaveBeenCalled();
    expect(mockConversation.conversationId).toBe('convo-1');
    expect(mockConversation.endpoint).toBe('Aralab GPT');
  });

  it('keeps the chat for a preset on the model it already uses', () => {
    mockConversation = {
      conversationId: 'convo-1',
      endpoint: 'Claude',
      endpointType: EModelEndpoint.custom,
      model: SONNET,
    } as unknown as TConversation;
    const { result } = renderHook(() => usePresets(), { wrapper: wrapper() });
    act(() => result.current.onSelectPreset({ endpoint: 'Claude', model: SONNET } as TPreset));
    expect(mockGetDefaultConversation).toHaveBeenCalledTimes(1);
    expect(mockNewConversation.mock.calls[0][0].template.conversationId).toBe('convo-1');
  });
});
