import { cn } from '@/lib/utils';
import * as React from 'react';
import { Platform, Pressable, View } from 'react-native';

type SwitchProps = Omit<React.ComponentProps<typeof Pressable>, 'onPress' | 'children' | 'role'> & {
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
};

/**
 * A plain on/off switch. Built on Pressable directly: the @rn-primitives web switch drops
 * `className` under Uniwind, which left it zero pixels wide and invisible in the browser.
 */
function Switch({ checked, onCheckedChange, disabled, className, ...props }: SwitchProps) {
  const toggle = () => {
    if (!disabled) onCheckedChange(!checked);
  };
  const webKeys =
    Platform.OS === 'web'
      ? {
          // Space toggles a switch; Pressable on web only answers Enter for this role.
          onKeyDown: (e: { key: string; preventDefault: () => void }) => {
            if (e.key === ' ') {
              e.preventDefault();
              toggle();
            }
          },
        }
      : {};
  return (
    <Pressable
      role="switch"
      aria-checked={checked}
      accessibilityState={{ checked, disabled: !!disabled }}
      disabled={disabled}
      onPress={toggle}
      // The track is 18px tall; give fingers a 44px target.
      hitSlop={13}
      className={cn(
        'h-[1.15rem] w-8 shrink-0 flex-row items-center rounded-full border border-transparent shadow-sm shadow-black/5',
        Platform.select({
          web: 'focus-visible:border-ring focus-visible:ring-ring/50 outline-none transition-all focus-visible:ring-[3px] disabled:cursor-not-allowed',
        }),
        checked ? 'bg-primary' : 'bg-input dark:bg-input/80',
        disabled && 'opacity-50',
        className
      )}
      {...webKeys}
      {...props}>
      <View
        pointerEvents="none"
        className={cn(
          'bg-background size-4 rounded-full',
          Platform.select({ web: 'transition-transform' }),
          checked ? 'dark:bg-primary-foreground translate-x-3.5' : 'dark:bg-foreground translate-x-0'
        )}
      />
    </Pressable>
  );
}

export { Switch };
