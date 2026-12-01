import { Switch } from '@librechat/client';
import { Controller, useFormContext } from 'react-hook-form';
import type { AgentForm } from '~/common';
import { useLocalize } from '~/hooks';

/**
 * Aralab patch 19. "Keep to its purpose": on unless explicitly switched off.
 * The form value stays `undefined` until touched, so saving other edits never
 * writes the flag onto an agent; toggling writes an explicit boolean.
 */
export default function ScopeGuard() {
  const localize = useLocalize();
  const { control } = useFormContext<AgentForm>();

  return (
    <div className="mb-4">
      <div className="flex items-center justify-between gap-3">
        <label htmlFor="scope_guard" className="text-text-primary font-medium">
          {localize('com_agents_scope_guard')}
        </label>
        <Controller
          name="scope_guard"
          control={control}
          render={({ field }) => (
            <Switch
              id="scope_guard"
              checked={field.value !== false}
              onCheckedChange={field.onChange}
              aria-label={localize('com_agents_scope_guard')}
            />
          )}
        />
      </div>
      <p className="text-text-secondary mt-1 text-xs">{localize('com_agents_scope_guard_info')}</p>
    </div>
  );
}
