import { DIFFICULTY_LABEL, VERDICT } from '@/components/game/verdict-meta';
import { Text } from '@/components/ui/text';
import { points } from '@/lib/game/scoring';
import type { Review } from '@/lib/game/stats';
import type { GameCase } from '@/lib/game/types';
import { cn } from '@/lib/utils';
import { View } from 'react-native';

const MULT = { 1: '1x', 2: '1.5x', 3: '2x' } as const;

/** How the points were made, derived from the engine so it can never disagree with it. */
export function PointsBreakdown({ item, review, counted, uncountedLabel }: { item: GameCase; review: Review; counted: boolean; uncountedLabel: string }) {
  const base = points({ ...item, difficulty: 1 }, review.verdict, { hintUsed: false, diagnosisCorrect: null });
  const scaled = points(item, review.verdict, { hintUsed: false, diagnosisCorrect: null });
  const afterHint = points(item, review.verdict, { hintUsed: review.hintUsed, diagnosisCorrect: null });
  const rows: [string, string][] = [
    [VERDICT[review.verdict].label, String(base)],
    [`${DIFFICULTY_LABEL[item.difficulty]} difficulty, ${MULT[item.difficulty]}`, `${scaled - base >= 0 ? '+' : ''}${scaled - base}`],
  ];
  if (review.hintUsed) rows.push(['Asked a teammate, 30% off', String(afterHint - scaled)]);
  if (review.diagnosisCorrect !== null)
    rows.push([review.diagnosisCorrect ? 'Diagnosis right' : 'Diagnosis missed', `+${review.points - afterHint}`]);

  return (
    <View className="border-border rounded-lg border">
      {rows.map(([label, value]) => (
        <View key={label} className="border-border flex-row justify-between gap-3 border-b px-3.5 py-2.5">
          <Text className="text-muted-foreground text-sm">{label}</Text>
          <Text className="font-mono text-sm">{value}</Text>
        </View>
      ))}
      <View className="flex-row justify-between gap-3 px-3.5 py-3">
        <Text className="font-sans-semibold text-sm">{counted ? 'Total' : uncountedLabel}</Text>
        <Text className={cn('font-mono-semibold text-sm', !counted && 'text-muted-foreground line-through')}>
          {review.points}
        </Text>
      </View>
    </View>
  );
}
