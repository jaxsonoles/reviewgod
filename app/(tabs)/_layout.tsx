import { AppShell } from '@/components/shell/app-shell';
import { useGame } from '@/lib/game/store';
import { Redirect } from 'expo-router';

export default function TabsLayout() {
  const hydrated = useGame((s) => s.hydrated);
  const onboarded = useGame((s) => s.settings.onboarded);
  if (hydrated && !onboarded) return <Redirect href="/welcome" />;
  return <AppShell />;
}
