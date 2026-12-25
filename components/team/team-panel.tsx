import { Text } from '@/components/ui/text';
import { View } from 'react-native';
import { TEAM, TEAM_ORDER } from './team';
import { TeammateAvatar } from './teammate-avatar';

/** Who you work with. They are made up; About says so. */
export function TeamPanel() {
  return (
    <View className="border-border overflow-hidden rounded-lg border">
      {TEAM_ORDER.map((id, i) => {
        const who = TEAM[id];
        return (
          <View key={id} className={i > 0 ? 'border-border flex-row items-center gap-3 border-t px-4 py-3' : 'flex-row items-center gap-3 px-4 py-3'}>
            <TeammateAvatar who={who} />
            <View className="min-w-0 flex-1">
              <Text className="font-sans-medium text-sm">{who.name}</Text>
              <Text className="text-muted-foreground text-xs" numberOfLines={1}>
                {who.role}
              </Text>
            </View>
          </View>
        );
      })}
      <Text className="text-muted-foreground border-border border-t px-4 py-2.5 text-xs leading-4">
        Ask them for a hint on any review. The team is made up. The hints are written for each case.
      </Text>
    </View>
  );
}
