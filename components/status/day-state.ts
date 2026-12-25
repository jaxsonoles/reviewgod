import type { DayStatus } from '@/lib/game/stats';
import { CircleCheck, CircleDashed, Clock, OctagonAlert, TriangleAlert, type LucideIcon } from 'lucide-react-native';

/**
 * How a day is drawn in the strip, as class names for boxes in the space of one bar. The shape alone says how the day
 * went, for players who cannot tell the colours apart: whole, low, broken in two, half filled, or an empty stub.
 */
export interface BarShape {
  /** an outline that never fades, so the bar always stands out from the page */
  frame?: string;
  /** the filled boxes. They pulse while the day is still open. */
  fill: string[];
}

export const DAY_STATE: Record<
  DayStatus['state'],
  { label: string; bar: BarShape; text: string; icon: LucideIcon }
> = {
  ok: { label: 'Operational', bar: { fill: ['inset-y-0 bg-good-fill'] }, text: 'text-good', icon: CircleCheck },
  degraded: { label: 'Degraded', bar: { fill: ['bottom-0 h-3/5 bg-warn-fill'] }, text: 'text-warn', icon: TriangleAlert },
  down: { label: 'Incident', bar: { fill: ['top-0 h-1/4 bg-bad-fill', 'bottom-0 h-1/2 bg-bad-fill'] }, text: 'text-bad', icon: OctagonAlert },
  partial: {
    label: 'Shift not finished',
    bar: { frame: 'inset-y-0 border-primary', fill: ['bottom-0 h-1/2 bg-primary'] },
    text: 'text-accent-foreground',
    icon: Clock,
  },
  none: { label: 'No shift', bar: { frame: 'bottom-0 h-1/3 border-input-strong', fill: [] }, text: 'text-muted-foreground', icon: CircleDashed },
};

/** Today before its first review: still empty, but the whole bar waits to be filled. */
export const TODAY_OPEN: BarShape = { frame: 'inset-y-0 border-primary', fill: ['inset-y-0 bg-primary/35'] };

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
