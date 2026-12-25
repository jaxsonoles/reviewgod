import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import type { LineRef } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { Crosshair, MessageSquare, TriangleAlert } from 'lucide-react-native';
import { View } from 'react-native';

export interface LineNote {
  ref: LineRef;
  /** fault: the line that broke. near: close enough. yours: where the player blocked. */
  tone: 'fault' | 'near' | 'yours';
  /** empty: pin the line open without drawing a marker */
  label: string;
  /** what a screen reader says with the line itself, as the marker only comes after it or after the lines below it */
  spoken?: string;
}

const STYLE = {
  fault: { icon: TriangleAlert, pill: 'bg-bad-subtle border-bad/40', text: 'text-bad' },
  near: { icon: Crosshair, pill: 'bg-warn-subtle border-warn/40', text: 'text-warn' },
  yours: { icon: MessageSquare, pill: 'bg-accent border-primary/40', text: 'text-accent-foreground' },
} as const;

/** A labelled marker that sits under a diff line in read-only diffs. */
export function LineNoteRow({ note, indent, width }: { note: LineNote; indent: number; width?: number }) {
  const s = STYLE[note.tone];
  return (
    <View className="bg-background flex-row py-1.5 pr-3" style={{ paddingLeft: indent, width }}>
      <View className={cn('flex-row items-center gap-1.5 rounded-md border px-2 py-1', s.pill)}>
        <Icon as={s.icon} className={cn('size-3.5', s.text)} />
        <Text className={cn('font-sans-medium text-xs', s.text)}>{note.label}</Text>
      </View>
    </View>
  );
}
