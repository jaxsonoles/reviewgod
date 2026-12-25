import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import type { Teammate, TeammateId } from './team';

const TINT: Record<TeammateId, { bg: string; fg: string }> = {
  priya: { bg: 'bg-accent', fg: 'text-accent-foreground' },
  marcus: { bg: 'bg-foreground', fg: 'text-background' },
  lena: { bg: 'bg-secondary border border-border', fg: 'text-foreground' },
};

/** Initials only: the team is made up, so no faces. */
export function TeammateAvatar({ who, size = 'md' }: { who: Teammate; size?: 'sm' | 'md' }) {
  const tint = TINT[who.id];
  return (
    <Avatar alt={who.name} className={size === 'sm' ? 'size-7' : 'size-9'}>
      <AvatarFallback className={tint.bg}>
        <Text className={cn('font-sans-semibold', size === 'sm' ? 'text-[11px]' : 'text-xs', tint.fg)}>{who.initials}</Text>
      </AvatarFallback>
    </Avatar>
  );
}
