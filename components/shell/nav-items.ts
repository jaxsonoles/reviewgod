import { CircleUserRound, History, Inbox, Library, type LucideIcon } from 'lucide-react-native';

export interface NavItem {
  href: '/' | '/practice' | '/postmortems' | '/you';
  label: string;
  icon: LucideIcon;
}

export const NAV_ITEMS: NavItem[] = [
  { href: '/', label: 'Queue', icon: Inbox },
  { href: '/practice', label: 'Practice', icon: Library },
  { href: '/postmortems', label: 'Post-mortems', icon: History },
  { href: '/you', label: 'You', icon: CircleUserRound },
];

export function isActive(pathname: string, href: NavItem['href']) {
  // A whole path segment: '/you/x' is under '/you', '/youtube' is not.
  return pathname === href || (href !== '/' && pathname.startsWith(`${href}/`));
}
