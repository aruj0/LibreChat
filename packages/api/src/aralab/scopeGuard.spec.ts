import { tmpdir } from 'os';
import { join } from 'path';
import { logger } from '@librechat/data-schemas';
import { mkdtempSync, rmSync, writeFileSync } from 'fs';
import { encodeEphemeralAgentId } from 'librechat-data-provider';
import type { ScopeGuardConfig } from './scopeGuard';
import { applyScopeGuardInstructions, isScopeGuarded, loadScopeGuardConfig } from './scopeGuard';

jest.mock('@librechat/data-schemas', () => ({
  logger: { error: jest.fn(), warn: jest.fn(), info: jest.fn(), debug: jest.fn() },
}));

const cfg: ScopeGuardConfig = { text: '# Scope\nrule' };

const EPHEMERAL_ID = encodeEphemeralAgentId({
  endpoint: 'openAI',
  model: 'gpt-4o',
  sender: 'GPT-4o',
});

describe('isScopeGuarded', () => {
  it('is guarded when no value is stored', () => {
    expect(isScopeGuarded({ id: 'agent_abc', hasOwnInstructions: true })).toBe(true);
  });
  it('is guarded when the value is true or null', () => {
    expect(isScopeGuarded({ id: 'agent_abc', scope_guard: true, hasOwnInstructions: true })).toBe(
      true,
    );
    expect(isScopeGuarded({ id: 'agent_abc', scope_guard: null, hasOwnInstructions: true })).toBe(
      true,
    );
  });
  it('is not guarded on an explicit false', () => {
    expect(isScopeGuarded({ id: 'agent_abc', scope_guard: false, hasOwnInstructions: true })).toBe(
      false,
    );
  });
  it('is never guarded as an ephemeral agent', () => {
    expect(EPHEMERAL_ID.startsWith('agent_')).toBe(false);
    expect(isScopeGuarded({ id: EPHEMERAL_ID, hasOwnInstructions: true })).toBe(false);
  });
  it('is not guarded without instructions of its own', () => {
    expect(isScopeGuarded({ id: 'agent_abc', hasOwnInstructions: false })).toBe(false);
  });
});

describe('applyScopeGuardInstructions', () => {
  it('appends to non-empty stable instructions', () => {
    const a: { instructions?: string; additional_instructions?: string } = {
      instructions: 'Persona',
      additional_instructions: undefined,
    };
    applyScopeGuardInstructions(a, cfg);
    expect(a.instructions).toBe('Persona\n\n# Scope\nrule');
    expect(a.additional_instructions).toBeUndefined();
  });
  it('joins additional_instructions when the stable block is empty', () => {
    const a = { instructions: '', additional_instructions: 'Persona with date' };
    applyScopeGuardInstructions(a, cfg);
    expect(a.instructions).toBe('');
    expect(a.additional_instructions).toBe('Persona with date\n\n# Scope\nrule');
  });
  it('does not append twice', () => {
    const a = { instructions: 'Persona' };
    applyScopeGuardInstructions(a, cfg);
    applyScopeGuardInstructions(a, cfg);
    expect(a.instructions).toBe('Persona\n\n# Scope\nrule');
  });
  it('does nothing without a config', () => {
    const a = { instructions: 'Persona' };
    applyScopeGuardInstructions(a, null);
    expect(a.instructions).toBe('Persona');
  });
});

describe('loadScopeGuardConfig', () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'aralab-scope-guard-'));
    (logger.warn as jest.Mock).mockClear();
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('returns null and warns once when the variable is unset', () => {
    expect(loadScopeGuardConfig({})).toBeNull();
    expect(loadScopeGuardConfig({})).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
  it('returns null when the file is missing', () => {
    const env = { ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE: join(dir, 'missing.md') };
    expect(loadScopeGuardConfig(env)).toBeNull();
    expect(loadScopeGuardConfig(env)).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
  it('returns null when the path is a directory', () => {
    expect(loadScopeGuardConfig({ ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE: dir })).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
  it('returns null when the file is only whitespace', () => {
    const file = join(dir, 'blank.md');
    writeFileSync(file, '  \n');
    expect(loadScopeGuardConfig({ ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE: file })).toBeNull();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
  it('keeps the cached text when the file is deleted after the first load', () => {
    const file = join(dir, 'gone.md');
    writeFileSync(file, '# Scope\nrule');
    const env = { ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE: file };
    const first = loadScopeGuardConfig(env);
    expect(first).toEqual({ text: '# Scope\nrule' });
    rmSync(file);
    expect(loadScopeGuardConfig(env)).toBe(first);
    expect(logger.warn).not.toHaveBeenCalled();
  });
  it('returns the trimmed text of a readable file', () => {
    const file = join(dir, 'scope.md');
    writeFileSync(file, '\n# Scope\nrule\n\n');
    const result = loadScopeGuardConfig({ ARALAB_SCOPE_GUARD_INSTRUCTIONS_FILE: file });
    expect(result).toEqual({ text: '# Scope\nrule' });
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
