import { Text } from '@/components/ui/text';
import { View } from 'react-native';

export function Description({ text }: { text: string }) {
  return (
    <View className="gap-2">
      <Text role="heading" aria-level={2} className="font-sans-semibold text-sm">
        Description
      </Text>
      <Text className="text-[15px] leading-6">{text}</Text>
    </View>
  );
}
