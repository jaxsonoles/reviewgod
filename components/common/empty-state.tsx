import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { LucideIcon } from 'lucide-react-native';
import * as React from 'react';
import { View } from 'react-native';

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: LucideIcon;
  title: string;
  body: string;
  action?: React.ReactNode;
}) {
  return (
    <View className="border-border items-center gap-3 rounded-lg border border-dashed px-6 py-10">
      <View className="bg-muted size-10 items-center justify-center rounded-full">
        <Icon as={icon} className="text-muted-foreground size-5" />
      </View>
      <View className="max-w-sm items-center gap-1">
        <Text className="font-sans-semibold text-center text-[15px]">{title}</Text>
        <Text className="text-muted-foreground text-center text-sm leading-5">{body}</Text>
      </View>
      {action}
    </View>
  );
}
