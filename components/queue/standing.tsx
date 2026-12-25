import { pct, Stat, StatGroup } from '@/components/common/stat';
import { plural } from '@/components/game/dates';
import type { Stats } from '@/lib/game/stats';

/** Streak, catch rate and points in one row. */
export function Standing({ stats }: { stats: Stats }) {
  return (
    <StatGroup>
      <Stat label="Streak" value={plural(stats.streak, 'day')} note={`Best ${stats.bestStreak}`} />
      <Stat label="Catch rate" value={pct(stats.catchRate)} empty="None yet" note={`${stats.caught} caught`} />
      <Stat label="Points" value={stats.totalPoints.toLocaleString('en-US')} note={`${stats.reviewed} reviewed`} />
    </StatGroup>
  );
}
