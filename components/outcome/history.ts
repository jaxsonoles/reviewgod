import { formatDay, formatIsoDate, plural, yearsUntil } from '@/components/game/dates';
import type { GameCase } from '@/lib/game/types';
import { GitMerge, ShieldCheck, Undo2, Wrench } from 'lucide-react-native';
import type { LinkItem } from './sections';
import type { TimelineItem } from './timeline';

/** The real dates, straight from the case data. */
export function caseTimeline(c: GameCase): TimelineItem[] {
  const merged: TimelineItem = {
    type: 'event',
    icon: GitMerge,
    tone: 'neutral',
    date: formatIsoDate(c.original.date),
    title: c.pr ? `Merged as pull request #${c.pr.number} into ${c.pr.base}` : 'Pushed without a pull request',
    detail: c.original.sha.slice(0, 7),
  };
  const o = c.outcome;
  if (o.type === 'held') {
    return [
      merged,
      { type: 'span', label: `On the main branch for ${yearsUntil(c.original.date, o.checked)}`, tone: 'good' },
      {
        type: 'event',
        icon: ShieldCheck,
        tone: 'good',
        date: formatDay(o.checked, { year: true }),
        title: 'Last checked: still on the main branch',
        detail: `HEAD at ${o.headSha.slice(0, 7)}`,
      },
    ];
  }
  return [
    merged,
    { type: 'span', label: o.daysLive < 1 ? 'Fixed within a day' : `Unfixed for ${plural(o.daysLive, 'day')}`, tone: 'bad' },
    {
      type: 'event',
      icon: o.type === 'revert' ? Undo2 : Wrench,
      tone: 'bad',
      date: formatIsoDate(o.fix.date),
      title: o.type === 'revert' ? 'Reverted' : 'Hotfixed',
      // The quote block below already shows the subject when the quote is just the subject.
      detail: o.fix.subject.includes(o.quote.trim()) ? o.fix.sha.slice(0, 7) : `${o.fix.sha.slice(0, 7)}  ${o.fix.subject}`,
    },
  ];
}

export function caseLinks(c: GameCase): LinkItem[] {
  const links: LinkItem[] = [];
  if (c.pr) links.push({ label: `Pull request #${c.pr.number}`, detail: c.repo, url: c.pr.url });
  links.push({ label: 'Original commit', detail: c.original.sha.slice(0, 10), url: c.original.url });
  if (c.outcome.type !== 'held') {
    links.push({
      label: c.outcome.type === 'revert' ? 'Revert commit' : 'Fix commit',
      detail: c.outcome.fix.sha.slice(0, 10),
      url: c.outcome.fix.url,
    });
  }
  for (const l of c.links) if (!links.some((x) => x.url === l.url)) links.push({ label: l.label, url: l.url });
  return links;
}
