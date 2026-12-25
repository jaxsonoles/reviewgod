import { Spoken } from '@/components/common/spoken';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { Commendation } from '@/lib/game/commendations';
import { cn } from '@/lib/utils';
import { Medal } from 'lucide-react-native';
import { View } from 'react-native';

function earnedOn(at: number): string {
  return new Date(at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/** Earned ones with their date; the rest say how to earn them. */
export function CommendationList({ items }: { items: Commendation[] }) {
  return (
    <View role="list" className="border-border overflow-hidden rounded-lg border">
      {items.map((c, i) => {
        const when = c.earnedAt === null ? null : earnedOn(c.earnedAt);
        const earned = when !== null;
        return (
          <View
            key={c.id}
            role="listitem"
            className={cn('flex-row items-start gap-3 px-4 py-3', i > 0 && 'border-border border-t')}
            accessible>
            <View
              className={cn(
                'size-9 items-center justify-center rounded-lg',
                earned ? 'bg-accent' : 'border-border border border-dashed'
              )}>
              <Icon as={Medal} className={cn('size-[18px]', earned ? 'text-accent-foreground' : 'text-muted-foreground')} />
            </View>
            <View className="min-w-0 flex-1 gap-0.5">
              <View className="flex-row flex-wrap items-baseline justify-between gap-x-3">
                <Text className={cn('font-sans-semibold text-sm', !earned && 'text-muted-foreground')}>{c.title}</Text>
                {/* The date alone does not say what it is the date of. */}
                <Spoken>{when ? `Earned ${when}.` : 'Not earned yet.'}</Spoken>
                <Text className="text-muted-foreground font-mono text-xs" aria-hidden>
                  {when ?? 'Not yet'}
                </Text>
              </View>
              <Text className="text-muted-foreground text-[13px] leading-5">{c.description}</Text>
            </View>
          </View>
        );
      })}
    </View>
  );
}
