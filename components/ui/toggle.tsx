import { FOCUS_RING } from '@/components/ui/focus-ring';
import { Icon } from '@/components/ui/icon';
import { TextClassContext } from '@/components/ui/text';
import { CONTROL_TEXT_MAX, MaxTextScale } from '@/components/ui/text-scale';
import { cn } from '@/lib/utils';
import * as TogglePrimitive from '@rn-primitives/toggle';
import { cva, type VariantProps } from 'class-variance-authority';
import * as React from 'react';
import { Platform } from 'react-native';

const toggleVariants = cva(
  cn(
    'active:bg-muted group flex max-w-full flex-row items-center justify-center gap-2 rounded-md',
    Platform.select({
      web: 'hover:bg-muted hover:text-muted-foreground aria-invalid:ring-destructive/20 dark:aria-invalid:ring-destructive/40 aria-invalid:border-destructive inline-flex cursor-default transition-[color,box-shadow] disabled:pointer-events-none [&_svg]:pointer-events-none',
    }),
    FOCUS_RING
  ),
  {
    variants: {
      variant: {
        default: 'border border-transparent bg-transparent',
        outline: cn(
          'border-input active:bg-accent border bg-transparent shadow-sm shadow-black/5',
          Platform.select({
            web: 'hover:bg-accent hover:text-accent-foreground',
          })
        ),
      },
      size: {
        default: 'min-h-11 min-w-11 px-3',
        sm: 'min-h-11 min-w-11 px-2.5',
        lg: 'min-h-12 min-w-12 px-3.5',
      },
    },
    defaultVariants: {
      variant: 'default',
      size: 'default',
    },
  }
);

function Toggle({
  className,
  variant,
  size,
  ...props
}: React.ComponentProps<typeof TogglePrimitive.Root> & VariantProps<typeof toggleVariants>) {
  return (
    <TextClassContext.Provider
      value={cn(
        'shrink text-center text-sm text-foreground font-sans-medium',
        props.pressed
          ? 'text-accent-foreground'
          : Platform.select({ web: 'group-hover:text-muted-foreground' }),
        className
      )}>
      <MaxTextScale.Provider value={CONTROL_TEXT_MAX}>
        <TogglePrimitive.Root
          className={cn(
            toggleVariants({ variant, size }),
            props.disabled && 'opacity-50',
            // The fill alone is too quiet to tell on from off, so the edge changes too.
            props.pressed && 'border-accent-foreground bg-accent',
            className
          )}
          {...props}
        />
      </MaxTextScale.Provider>
    </TextClassContext.Provider>
  );
}

function ToggleIcon({ className, ...props }: React.ComponentProps<typeof Icon>) {
  const textClass = React.useContext(TextClassContext);
  return <Icon className={cn('size-4 shrink-0', textClass, className)} {...props} />;
}

export { Toggle, ToggleIcon, toggleVariants };
