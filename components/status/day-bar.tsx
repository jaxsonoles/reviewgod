import { cn } from '@/lib/utils';
import type * as React from 'react';
import { View } from 'react-native';
import Animated from 'react-native-reanimated';
import type { BarShape } from './day-state';

/** Draws the shape of one day into the box around it. */
export function DayBar({ shape, fillStyle }: { shape: BarShape; fillStyle?: React.ComponentProps<typeof Animated.View>['style'] }) {
  return (
    <>
      {shape.frame ? <View className={cn('absolute inset-x-0 rounded-[2px] border', shape.frame)} /> : null}
      <Animated.View style={fillStyle} className="absolute inset-0">
        {shape.fill.map((box) => (
          <View key={box} className={cn('absolute inset-x-0 rounded-[2px]', box)} />
        ))}
      </Animated.View>
    </>
  );
}
