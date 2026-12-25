import { plainTitle } from '@/components/common/title-text';
import { getCase } from '@/lib/game/cases';

const GAME = 'Got Through';

/** What each route in `app/` is called in browser tabs, bookmarks and the history. Folders in brackets are left out. */
const TITLES: Record<string, string> = {
  index: 'Queue',
  practice: 'Practice',
  postmortems: 'Post-mortems',
  you: 'Performance review',
  about: 'How cases are made',
  licenses: 'Licences',
  oncall: 'On call',
  report: 'Shift report',
  tutorial: 'Tutorial',
  welcome: 'Welcome',
  '+not-found': 'Page not found',
};

/**
 * The title of the page at these router segments. A review is named after its pull request, as its own heading is, and
 * never after how it ended: the title must not give a case away.
 */
export function pageTitle(segments: readonly string[], id = ''): string {
  const route = segments.filter((s) => !/^\(.+\)$/.test(s)).join('/') || 'index';
  if (route === 'review/[id]') {
    const item = getCase(id);
    return `${item ? `Review: ${plainTitle(item.title)}` : 'No pull request here'} - ${GAME}`;
  }
  return TITLES[route] ? `${TITLES[route]} - ${GAME}` : GAME;
}
