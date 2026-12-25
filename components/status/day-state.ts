import type { DayStatus } from '@/lib/game/stats';
import { CircleCheck, CircleDashed, Clock, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react-native';

export const DAY_STATE: Record<
  DayStatus['state'],
  { label: string; bar: string; text: string; icon: LucideIcon }
> = {
  ok: { label: 'Operational', bar: 'bg-good-fill', text: 'text-good', icon: CircleCheck },
  degraded: { label: 'Degraded', bar: 'bg-warn-fill', text: 'text-warn', icon: TriangleAlert },
  down: { label: 'Incident', bar: 'bg-bad-fill', text: 'text-bad', icon: OctagonAlert },
  partial: { label: 'Shift not finished', bar: 'bg-primary/55', text: 'text-accent-foreground', icon: Clock },
  none: { label: 'No shift', bar: 'bg-idle', text: 'text-muted-foreground', icon: CircleDashed },
};

/** The status-page headline for today. */
export function headline(today: DayStatus | undefined): string {
  switch (today?.state) {
    case 'ok':
      return 'All systems operational';
    case 'degraded':
      return 'Degraded performance';
    case 'down':
      return 'Major incident today';
    case 'partial':
      return 'Shift in progress';
    default:
      return 'Waiting for today’s shift';
  }
}
