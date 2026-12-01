import { useEffect } from 'react';
import { FormProvider, useForm } from 'react-hook-form';
import { act, render, screen, fireEvent } from '@testing-library/react';
import type { UseFormReturn } from 'react-hook-form';
import type { AgentForm } from '~/common';
import ScopeGuard from '../ScopeGuard';

jest.mock('~/hooks', () => ({
  useLocalize: () => (key: string) => key,
}));

let methodsRef: UseFormReturn<AgentForm>;

function Harness({ initial }: { initial?: boolean }) {
  const methods = useForm<AgentForm>({
    defaultValues: { scope_guard: initial } as Partial<AgentForm>,
  });
  useEffect(() => {
    methodsRef = methods;
  });
  methodsRef = methods;
  return (
    <FormProvider {...methods}>
      <ScopeGuard />
    </FormProvider>
  );
}

const getSwitch = () => screen.getByRole('switch');

describe('ScopeGuard', () => {
  it('shows on for an agent with no stored value', () => {
    render(<Harness />);
    expect(getSwitch()).toHaveAttribute('aria-checked', 'true');
  });

  it('shows off for an agent stored as off', () => {
    render(<Harness initial={false} />);
    expect(getSwitch()).toHaveAttribute('aria-checked', 'false');
  });

  it('turning it off writes an explicit false', () => {
    render(<Harness />);
    fireEvent.click(getSwitch());
    expect(methodsRef.getValues('scope_guard')).toBe(false);
  });

  it('turning it back on writes an explicit true', () => {
    render(<Harness />);
    fireEvent.click(getSwitch());
    fireEvent.click(getSwitch());
    expect(methodsRef.getValues('scope_guard')).toBe(true);
    expect(getSwitch()).toHaveAttribute('aria-checked', 'true');
  });

  it('shows on after switching from an off agent to one with no stored value', () => {
    render(<Harness />);
    act(() => methodsRef.reset({ scope_guard: false } as Partial<AgentForm>));
    expect(getSwitch()).toHaveAttribute('aria-checked', 'false');
    act(() => methodsRef.reset({ name: 'next' } as Partial<AgentForm>));
    expect(getSwitch()).toHaveAttribute('aria-checked', 'true');
    expect(methodsRef.getValues('scope_guard')).not.toBe(false);
  });
});
