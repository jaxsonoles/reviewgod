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
import { ChevronDown } from 'lucide-react-native';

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
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={active ? 'secondary' : 'outline'}
          size="sm"
          accessibilityLabel={`${label}: ${current.label}`}
          className={active ? 'border-primary/40 bg-accent border' : ''}>
          <Text className={active ? 'text-accent-foreground' : ''}>
            {label}
            {active ? `: ${current.label}` : ''}
          </Text>
          <Icon as={ChevronDown} className="text-muted-foreground size-3.5" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-52">
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {note ? <Text className="text-muted-foreground px-2 pb-1.5 text-xs leading-4">{note}</Text> : null}
        <DropdownMenuSeparator />
        <DropdownMenuRadioGroup value={current.value} onValueChange={onChange}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value} closeOnPress>
              <Text>{o.label}</Text>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
