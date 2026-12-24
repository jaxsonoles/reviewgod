import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Icon } from '@/components/ui/icon';
import { Text } from '@/components/ui/text';
import { cn } from '@/lib/utils';
import { ChevronDown } from 'lucide-react-native';
import { ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FILTER_MENU_EDGE_GAP, filterMenuMaxHeight } from './filter-layout';

export interface FilterOption {
  value: string;
  label: string;
}

/** A filter chip that opens a single-choice menu. The first option means "any". */
export function FilterMenu({
  label,
  options,
  value,
  onChange,
  note,
}: {
  label: string;
  options: FilterOption[];
  value: string;
  onChange: (v: string) => void;
  note?: string;
}) {
  const current = options.find((o) => o.value === value) ?? options[0];
  const active = current.value !== options[0].value;
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const contentInsets = {
    top: insets.top + FILTER_MENU_EDGE_GAP,
    bottom: insets.bottom + FILTER_MENU_EDGE_GAP,
    left: insets.left + FILTER_MENU_EDGE_GAP,
    right: insets.right + FILTER_MENU_EDGE_GAP,
  };
  const maxListHeight = filterMenuMaxHeight(windowHeight, insets.top, insets.bottom);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={active ? 'secondary' : 'outline'}
          size="sm"
          accessibilityLabel={`${label}: ${current.label}`}
          className={cn('max-w-full', active && 'border-primary/40 bg-accent border')}>
          <Text numberOfLines={1} className={cn('shrink', active && 'text-accent-foreground')}>
            {label}
            {active ? `: ${current.label}` : ''}
          </Text>
          <Icon as={ChevronDown} className="text-muted-foreground size-3.5 shrink-0" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" sideOffset={4} insets={contentInsets} className="min-w-52">
        <DropdownMenuLabel className="shrink-0">{label}</DropdownMenuLabel>
        {note ? <Text className="text-muted-foreground shrink-0 px-2 pb-1.5 text-xs leading-4">{note}</Text> : null}
        <DropdownMenuSeparator className="shrink-0" />
        <ScrollView
          className="min-h-0"
          style={{ flexGrow: 0, flexShrink: 1, maxHeight: maxListHeight }}
          nestedScrollEnabled>
          <DropdownMenuRadioGroup value={current.value} onValueChange={onChange}>
            {options.map((o) => (
              <DropdownMenuRadioItem key={o.value} value={o.value} textValue={o.label} closeOnPress>
                <Text>{o.label}</Text>
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </ScrollView>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
