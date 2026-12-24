import app from '@/app.json';

/** The project's home on GitHub. Every link the app builds to its own repository starts here. */
export const REPO_URL = 'https://github.com/jaxsonoles/reviewgod';

export const APP_VERSION = app.expo.version;

const MAX_MESSAGE = 300;
const MAX_FRAMES = 8;
const MAX_FRAME = 140;
/** Browsers and GitHub both take more, but a long link is hard to paste and may be cut on the way. */
const MAX_URL = 4000;

/** Home folders first, as they can hold a person's name, with or without spaces in it. */
const HOME = /(?:file:\/{2,3})?(?:\b[A-Za-z]:)?[\\/]+(?:Users|home)[\\/]+[^\\/\n:"()]+/gi;
const WINDOWS_PATH = /(?:file:\/{2,3})?\b[A-Za-z]:[\\/](?:[^\\/\n:"()]+[\\/]+)*/g;
const URL_PATH = /\b[a-z][a-z0-9+.-]*:\/\/[^\s)]*\//gi;
const POSIX_PATH = /(^|[\s("'`@~])[\\/](?=\S)(?:[^\\/\n:"()]+[\\/]+)*/gm;

/** Cuts every path and address down to its file name. */
function stripPaths(text: string): string {
  return text
    .replace(/\?[^\s:)]*(?=:\d+)/g, '')
    .replace(HOME, '~')
    .replace(WINDOWS_PATH, '')
    .replace(URL_PATH, '')
    .replace(POSIX_PATH, '$1')
    .replace(/~/g, '');
}

/** Cuts without leaving half an emoji behind, which could not be put in a link. */
function cut(text: string, max: number): string {
  return (text.length > max ? `${text.slice(0, max)}...` : text).replace(/[\uD800-\uDFFF]/gu, '');
}

/** The error as one line. A JSON error quotes the text it failed on, which could be the save, so its words are dropped. */
function errorLine(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown error';
  const message = /\bJSON\b/.test(error.message) ? 'could not read some JSON' : error.message;
  return cut(stripPaths(`${error.name}: ${message}`).replace(/\s+/g, ' ').trim(), MAX_MESSAGE);
}

/** The top of the stack: only lines that are call frames, so a message repeated above them is left out. */
function frames(error: unknown): string[] {
  if (!(error instanceof Error) || !error.stack) return [];
  const head = `${error.name}: ${error.message}`;
  const stack = error.stack.startsWith(head) ? error.stack.slice(head.length) : error.stack;
  return stack
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^at .*(:\d+:\d+\)?|\((native|<anonymous>)\))$/.test(l) || /@.*:\d+:\d+$/.test(l))
    .slice(0, MAX_FRAMES)
    .map((l) => cut(stripPaths(l), MAX_FRAME));
}

/**
 * What a player can copy or send about a crash. Only what is listed here goes in: never reviews,
 * settings or anything else from the save, and never what kind of case it was.
 */
export function errorDetails(error: unknown, at: { route: string; platform: string }): string {
  const caseId = /^\/review\/([^/?#]+)/.exec(at.route)?.[1];
  return [
    errorLine(error),
    '',
    `App version: ${APP_VERSION}`,
    `Platform: ${at.platform}`,
    `Route: ${cut(at.route, 200)}`,
    ...(caseId ? [`Case: ${cut(caseId, 100)}`] : []),
    '',
    ...frames(error),
  ]
    .join('\n')
    .trim();
}

function issueUrl(title: string, body: string): string {
  return `${REPO_URL}/issues/new?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}

/** A new-issue page with the details filled in. Nothing is posted until the player submits it on GitHub. */
export function errorIssueUrl(details: string): string {
  const lines = details.replace(/```/g, "'''").split('\n');
  const title = `Error: ${cut(lines[0], 80)}`;
  const url = () => issueUrl(title, `What were you doing when this happened?\n\n\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
  // Drop frames from the bottom until the link fits.
  while (url().length > MAX_URL && lines.length > 1) lines.pop();
  return url();
}

/** A blank report from the You screen, with the version and platform filled in. */
export function problemIssueUrl(platform: string): string {
  return issueUrl('', `What happened, and what did you expect?\n\n\nApp version: ${APP_VERSION}\nPlatform: ${platform}`);
}
