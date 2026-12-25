import { Main } from '@/components/shell/main';
import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { router } from 'expo-router';
import { FileQuestion } from 'lucide-react-native';
import { View } from 'react-native';

export function NotFoundView({ title, body }: { title: string; body: string }) {
  return (
    <Main className="bg-background flex-1 items-center justify-center px-6">
      <View className="max-w-sm items-center gap-4">
        <View className="bg-muted size-12 items-center justify-center rounded-xl">
          <Icon as={FileQuestion} className="text-muted-foreground size-6" />
        </View>
        <Text role="heading" aria-level={1} className="font-sans-semibold text-center text-xl">
          {title}
        </Text>
        <Text className="text-muted-foreground text-center text-[15px] leading-6">{body}</Text>
        <Button onPress={() => router.dismissTo('/')}>
          <Text>Go to the queue</Text>
        </Button>
      </View>
    </Main>
  );
}
