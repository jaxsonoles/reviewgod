import { useLayout } from '@/components/hooks/use-layout';
import { cn } from '@/lib/utils';
import { Slot } from 'expo-router';
import { View } from 'react-native';
import { Main } from './main';
import { Sidebar } from './sidebar';
import { TabBar } from './tab-bar';

/** Bottom tabs on phones and tablets, a left sidebar from 900px. */
export function AppShell() {
  const { wide } = useLayout();
  // The screen keeps its place when the window gets wide or narrow, so that it is not opened again.
  return (
    <View className={cn('bg-background flex-1', wide && 'flex-row')}>
      {wide ? <Sidebar /> : null}
      <Main>
        <Slot />
      </Main>
      {wide ? null : <TabBar />}
    </View>
  );
}
