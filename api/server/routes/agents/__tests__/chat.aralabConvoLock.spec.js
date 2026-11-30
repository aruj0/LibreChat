/* Aralab patch 18: the lock runs on the send routes, after buildEndpointOption, not on /resume. */
const express = require('express');
const request = require('supertest');

const mockPass = (_req, _res, next) => next();
const mockOrder = [];
const mockConvoLock = jest.fn((req, _res, next) => {
  mockOrder.push(`lock:${req.path}`);
  next();
});

jest.mock('@librechat/api', () => ({
  validateChatMessageIds: (...args) => mockPass(...args),
  createMessageFilterPii: () => mockPass,
  generateCheckAccess: () => mockPass,
  skipAgentCheck: jest.fn(),
  createChatResumeContext: () => mockPass,
  GenerationJobManager: { getJob: jest.fn() },
  getSafeErrorMetadata: jest.fn(),
}));
jest.mock('~/server/middleware', () => ({
  moderateText: (...args) => mockPass(...args),
  validateConvoAccess: (...args) => mockPass(...args),
  buildEndpointOption: (req, _res, next) => {
    mockOrder.push(`build:${req.path}`);
    next();
  },
  canAccessAgentFromBody: () => mockPass,
}));
jest.mock(
  '~/server/middleware/validate/subagentThreadTurn',
  () =>
    (...args) =>
      mockPass(...args),
);
jest.mock(
  '~/server/middleware/aralabConvoLock',
  () =>
    (...args) =>
      mockConvoLock(...args),
);
jest.mock('~/server/services/Endpoints/agents', () => ({ initializeClient: jest.fn() }));
jest.mock('~/server/services/Endpoints/agents/title', () => jest.fn());
jest.mock('~/models', () => ({ getFiles: jest.fn(), getRoleByName: jest.fn() }));
jest.mock('~/server/controllers/agents/request', () => (_req, res) => res.sendStatus(204));
jest.mock('~/server/controllers/agents/resume', () => (_req, res) => res.sendStatus(204));

describe('agents chat route: Aralab convo lock mount', () => {
  const app = express();
  app.use(express.json());
  app.use(require('../chat'));

  beforeEach(() => {
    mockOrder.length = 0;
    mockConvoLock.mockClear();
  });

  it.each(['/', '/Aralab%20GPT'])('runs the lock after buildEndpointOption on %s', async (path) => {
    await request(app).post(path).send({ conversationId: 'c1' }).expect(204);
    expect(mockConvoLock).toHaveBeenCalledTimes(1);
    expect(mockOrder.map((step) => step.split(':')[0])).toEqual(['build', 'lock']);
  });

  it('does not run the lock on /resume', async () => {
    await request(app).post('/resume').send({ conversationId: 'c1' }).expect(204);
    expect(mockConvoLock).not.toHaveBeenCalled();
  });
});
