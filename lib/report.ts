import app from '@/app.json';
import { getCase } from './game/cases';

/** The project's home on GitHub. Every link the app builds to its own repository starts here. */
export const REPO_URL = 'https://github.com/jaxsonoles/reviewgod';

export const APP_VERSION = app.expo.version;

const MAX_MESSAGE = 300;
const MAX_FRAMES = 8;
const MAX_FRAME = 140;
/** Browsers and GitHub both take more, but a long link is hard to paste and may be cut on the way. */
const MAX_URL = 4000;
/** An error can quote a whole save. Nothing past this much of a message or a stack is looked at. */
const MAX_RAW_MESSAGE = 2000;
const MAX_RAW_STACK = 20_000;
/** More lines than `errorDetails` ever writes. */
const MAX_LINES = 30;

/** A word with nothing in it that a path, an address or quoted data needs. */
const PLAIN_WORD = /^[\w$#.,;!()+-]+:?$/;
const CONTRACTION = /([a-z])'(?:[a-z]|re|ve|ll)([.,;:)]*)$/;
const IP_ADDRESS = /\d\.\d+\.\d/;
/** Long with a digit in it, as keys and ids are, or a dash and a dot, as host names have. Names in code are neither. */
const KEY_OR_HOST = /^(?=.*\d).{20}|^.{60}|-.*\.\w|\.\w.*-/;
/** What engines put in quotes right after these words is a name from the code. Any other quote may hold anything. */
const NAMES_CODE = /^\(?(?:reading|setting|evaluating|property|execute|construct)$/i;
const QUOTED_NAME = /^(['"])[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)*\1[.,;:)]*$/;
/** The clear start of a quote, a path or an address, so the words before it are not part of it. */
const STARTS_PRIVATE = /^\(?(?:["'`\u2018\u201C\\/]|[a-z][a-z0-9+.-]*:\/\/|[a-z]:[\\/])/i;

const CODE_FILE = /^[\w.$+[\]-]+\.(?:jsx?|mjs|cjs|tsx?|bundle|jsbundle|hbc)$/i;
/** `at name (address:1:2)`, from Chrome and phones. */
const AT_FRAME = /^at (?:async |new )?([\w$.<>]+)(?: \[as [\w$.]+\])? \((?:address at )?(.*):(\d+):(\d+)\)$/;
/** `at address:1:2`, for a function without a name. */
const AT_ADDRESS = /^at ()(.*):(\d+):(\d+)$/;
const BUILT_IN_FRAME = /^at [\w$.<>]+ \((?:native|<anonymous>)\)$/;
/** `name@https://address:1:2`, from Safari and Firefox. */
const NAME_AT_FRAME = /^(?:([\w$.]+)[/<]*|[^@]*)@([a-z][a-z-]*:\/\/.*):(\d+):(\d+)$/i;

/** The screens of the game. Any other address may hold anything. */
export const SCREENS = ['practice', 'postmortems', 'you', 'about', 'licenses', 'oncall', 'report', 'tutorial', 'welcome'];

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

/** A text field of whatever was thrown, which may lack it, hold something else there, or refuse to be read. */
function field(error: unknown, key: 'name' | 'message' | 'stack'): string {
  try {
    const value: unknown = (error as Error)[key];
    return typeof value === 'string' ? value : '';
  } catch {
    return '';
  }
}

/**
 * The start of a message, up to the first word that is not known to be harmless. Nothing is picked out of the
 * middle, as there is no telling where a path or a quote ends.
 */
function safeStart(message: string): string {
  const words = message.slice(0, MAX_RAW_MESSAGE).split(/\s+/).filter(Boolean);
  // The last word may have lost the part that gives it away.
  if (message.length > MAX_RAW_MESSAGE) words.pop();
  const end = words.findIndex(
    (word, i) =>
      // Being quoted as a name from the code excuses the quotes only. A key or an id can be shaped like a name.
      IP_ADDRESS.test(word) ||
      KEY_OR_HOST.test(word) ||
      (!PLAIN_WORD.test(word.replace(CONTRACTION, '$1$2')) && !(QUOTED_NAME.test(word) && NAMES_CODE.test(words[i - 1] ?? '')))
  );
  if (end < 0 && message.length <= MAX_RAW_MESSAGE) return cut(words.join(' '), MAX_MESSAGE);
  const kept = end < 0 ? words : words.slice(0, end);
  // "Last/file" may follow the "First" of a folder called "First Last". Only what a colon closed off is safe then.
  if (end >= 0 && !STARTS_PRIVATE.test(words[end])) while (kept.length && !kept[kept.length - 1].endsWith(':')) kept.pop();
  return [cut(kept.join(' '), MAX_MESSAGE), '[rest left out]'].filter(Boolean).join(' ');
}

/** The error as one line. */
function errorLine(error: unknown): string {
  if (!(error instanceof Error)) return 'Unknown error';
  const name = /^\w{1,60}$/.exec(field(error, 'name'))?.[0] ?? 'Error';
  return `${name}: ${safeStart(field(error, 'message'))}`;
}

/** The file name at the end of an address, if it is one of code. */
function fileName(address: string): string {
  const path = address.replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]*/i, '').split(/[?#]/, 1)[0];
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1);
  return CODE_FILE.test(name) ? name : 'unknown';
}

/** One call: the function, the file name, the line and the column. Anything else is not a call. */
function frame(line: string): string | null {
  if (BUILT_IN_FRAME.test(line)) return line;
  const m = AT_FRAME.exec(line) ?? AT_ADDRESS.exec(line) ?? NAME_AT_FRAME.exec(line);
  if (!m) return null;
  const place = `${fileName(m[2])}:${m[3]}:${m[4]}`;
  return m[1] ? `at ${m[1]} (${place})` : `at ${place}`;
}

/** The top of the stack. */
function frames(error: unknown): string[] {
  if (!(error instanceof Error)) return [];
  let stack = field(error, 'stack');
  // Most engines repeat the message above the calls, and a message can hold lines that look like calls.
  const message = field(error, 'message');
  const at = message ? stack.indexOf(message) : -1;
  if (at >= 0 && at < 100 && /^(?:.*: )?$/.test(stack.slice(0, at))) stack = stack.slice(at + message.length);
  return stack
    .slice(0, MAX_RAW_STACK)
    .split('\n')
    .map((l) => frame(l.trim()))
    .filter((l) => l !== null)
    .slice(0, MAX_FRAMES)
    .map((l) => cut(l, MAX_FRAME));
}

/**
 * What a player can copy or send about a crash. Only what is listed here goes in, and only the parts of it that are
 * known to be safe: never reviews, settings or anything else from the save, never a folder, an address or quoted
 * text, and never what kind of case it was. `route` is undefined when the router could not say.
 */
export function errorDetails(error: unknown, at: { route: string | undefined; platform: string }): string {
  const path = (at.route ?? '').slice(0, 200).split(/[?#]/, 1)[0];
  const caseId = getCase(/^\/review\/([^/]+)$/.exec(path)?.[1] ?? '')?.id;
  const route = path === '/' || caseId || SCREENS.includes(path.slice(1)) ? path : 'unknown';
  return [
    errorLine(error),
    '',
    `App version: ${APP_VERSION}`,
    `Platform: ${at.platform}`,
    `Route: ${route}`,
    ...(caseId ? [`Case: ${caseId}`] : []),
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
  // Half an emoji cannot be put in a link.
  const whole = (text: string) => text.replace(/[\uD800-\uDFFF]/gu, '');
  const lines = details.split('\n', MAX_LINES).map((l) => whole(l.slice(0, MAX_URL)).replace(/```/g, "'''"));
  const url = () =>
    issueUrl(`Error: ${whole(cut(lines[0], 80))}`, `What were you doing when this happened?\n\n\n\`\`\`\n${lines.join('\n')}\n\`\`\``);
  const tooLong = () => url().length > MAX_URL;
  // Frames matter least, then the end of the message. The route and the case go only if nothing else is left to drop.
  while (tooLong() && lines.length > 1 && lines[lines.length - 1].startsWith('at ')) lines.pop();
  const message = lines[0];
  for (let max = message.length >> 1; tooLong() && max > 0; max >>= 1) lines[0] = whole(cut(message, max));
  while (tooLong() && lines.length > 1) lines.pop();
  return url();
}

/** A blank report from the You screen, with the version and platform filled in. */
export function problemIssueUrl(platform: string): string {
  return issueUrl('', `What happened, and what did you expect?\n\n\nApp version: ${APP_VERSION}\nPlatform: ${platform}`);
}
