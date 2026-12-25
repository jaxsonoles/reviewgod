import { Skeleton } from '@/components/ui/skeleton';
import { View } from 'react-native';

/** Placeholder rows while saved progress loads from storage. */
export function ListSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <View
      className="border-border overflow-hidden rounded-lg border"
      role="img"
      aria-busy
      accessibilityLabel="Loading">
      {Array.from({ length: rows }, (_, i) => (
        <View key={i} className="border-border gap-2 border-b px-4 py-4 last:border-b-0">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-3 w-40" />
        </View>
      ))}
    </View>
  );
}
