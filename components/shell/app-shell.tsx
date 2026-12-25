import { useLayout } from '@/components/hooks/use-layout';
import { Slot } from 'expo-router';
import { View } from 'react-native';
import { Sidebar } from './sidebar';
import { TabBar } from './tab-bar';

/** Bottom tabs on phones and tablets, a left sidebar from 900px. */
export function AppShell() {
  const { wide } = useLayout();
  if (wide) {
    return (
      <View className="bg-background flex-1 flex-row">
        <Sidebar />
        <View className="flex-1">
          <Slot />
        </View>
      </View>
    );
  }
  return (
    <View className="bg-background flex-1">
      <View className="flex-1">
        <Slot />
      </View>
      <TabBar />
    </View>
  );
}
