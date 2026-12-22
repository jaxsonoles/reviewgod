import { Button } from '@/components/ui/button';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { Textarea } from '@/components/ui/textarea';
import type { LineRef } from '@/lib/game/types';
import { UserRound } from 'lucide-react-native';
import { View } from 'react-native';

interface CommentBoxProps {
  at: LineRef;
  value: string;
  onChange: (v: string) => void;
  onCancel: () => void;
}

/** The inline blocking comment anchored under the selected line. */
export function CommentBox({ at, value, onChange, onCancel }: CommentBoxProps) {
  return (
    <View className="bg-background border-border border-y px-3 py-3">
      <View className="border-primary/50 bg-card gap-3 rounded-lg border p-3">
        <View className="flex-row items-center gap-2">
          <View className="bg-primary size-6 items-center justify-center rounded-full">
            <Icon as={UserRound} className="text-primary-foreground size-3.5" />
          </View>
          <Text className="font-sans-medium text-[13px]">Your blocking comment</Text>
          <Text className="text-muted-foreground font-mono text-xs">
            {at.side === 'old' ? 'removed ' : ''}line {at.line}
          </Text>
        </View>
        <Textarea
          value={value}
          onChangeText={onChange}
          placeholder="What would you ask the author to change? (optional)"
          accessibilityLabel="Comment for the author, optional"
          numberOfLines={2}
          className="min-h-14 text-sm"
        />
        <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <Text className="text-muted-foreground flex-1 text-xs leading-4">Send it with Request changes.</Text>
          <Button variant="ghost" size="sm" onPress={onCancel}>
            <Text>Pick another line</Text>
          </Button>
        </View>
      </View>
    </View>
  );
}
