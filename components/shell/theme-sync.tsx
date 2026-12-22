import { useGame } from '@/lib/game/store';
import * as React from 'react';
import { Uniwind } from 'uniwind';

/** Applies the saved theme preference once the store has loaded it. */
export function ThemeSync() {
  const hydrated = useGame((s) => s.hydrated);
  const theme = useGame((s) => s.settings.theme);

  React.useEffect(() => {
    if (hydrated) Uniwind.setTheme(theme);
  }, [hydrated, theme]);

  return null;
}
