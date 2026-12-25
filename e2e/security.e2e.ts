import type { BrowserContext, Page } from '@playwright/test';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { CASES } from '../lib/game/cases';
import { shiftNumber } from '../lib/game/daily';
import { type Verdict } from '../lib/game/scoring';
import type { GameCase } from '@/lib/game/types';
import {
  button,
  dayWith,
  decisionFor,
  expect,
  heading,
  openQueue,
  play,
  playShift,
  readSave,
  savedGame,
  seed,
  test,
} from './helpers';

interface CspViolation {
  effectiveDirective: string;
  violatedDirective: string;
  blockedURI: string;
  disposition: string;
  sourceFile: string;
  lineNumber: number;
}

const { day, plan } = dayWith(['caught', 'got-through', 'false-alarm']);

/** Records every Content Security Policy violation across every page in the context. */
async function watchCspViolations(context: BrowserContext): Promise<CspViolation[]> {
  const seen: CspViolation[] = [];
  await context.exposeBinding('__recordCspViolation', (_source, violation: CspViolation) => {
    seen.push(violation);
  });
  await context.addInitScript(() => {
    addEventListener('securitypolicyviolation', (ev) => {
      const e = ev as SecurityPolicyViolationEvent;
      const record = (window as unknown as { __recordCspViolation?: (v: CspViolation) => void }).__recordCspViolation;
      record?.({
        effectiveDirective: e.effectiveDirective,
        violatedDirective: e.violatedDirective,
        blockedURI: e.blockedURI,
        disposition: e.disposition,
        sourceFile: e.sourceFile,
        lineNumber: e.lineNumber,
      });
    });
  });
  return seen;
}

async function catchShares(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const shared: string[] = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (value: string) => void shared.push(value) },
      configurable: true,
    });
    delete (Navigator.prototype as { share?: unknown }).share;
  });
  return () => page.evaluate(() => (window as unknown as { shared: string[] }).shared);
}

const answer = (item: GameCase, good: boolean) => {
  const wanted: Verdict[] = item.kind === 'bug' ? (good ? ['caught', 'close'] : ['got-through']) : good ? ['clean-approve'] : ['false-alarm'];
  const verdict = wanted.find((v) => decisionFor(item, v))!;
  return { item, verdict, decision: decisionFor(item, verdict)! };
};

test('every kind of response sends the policy, and it allows no inline script but the known ones', async ({ request }) => {
  for (const [path, status] of [['/', 200], ['/licenses', 200], ['/sw-register.js', 200], ['/no-such-page', 404]] as const) {
    const res = await request.get(path);
    expect(res.status(), path).toBe(status);
    const policy = res.headers()['content-security-policy'];
    expect(policy, path).toMatch(/(^|; )script-src 'self' 'sha256-[\w+/]+='(;|$)/);
    expect(policy, path).toContain("frame-ancestors 'none'");
  }
});

test.describe('service worker registration under CSP', () => {
  test.use({ serviceWorkers: 'allow' });

  test('loads /sw-register.js and registers the service worker with zero CSP violations', async ({ page, context }) => {
    const violations = await watchCspViolations(context);
    const swRegResponse = page.waitForResponse((res) => new URL(res.url()).pathname === '/sw-register.js');
    const htmlResponse = await page.goto('/');
    expect(htmlResponse?.status()).toBe(200);
    expect(await htmlResponse?.text()).toContain('src="/sw-register.js"');

    const reg = await swRegResponse;
    expect(reg.status()).toBe(200);

    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      if (!navigator.serviceWorker.controller) {
        await new Promise<void>((resolve) =>
          navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true })
        );
      }
    });

    await expect(page.getByText('First day on the team')).toBeVisible();
    expect(violations).toEqual([]);
  });
});

test('a full shift, on-call run, share, and Licences screen run with zero CSP violations', async ({ page, context }) => {
  test.slow();
  const violations = await watchCspViolations(context);
  const shares = await catchShares(page);

  await seed(page, savedGame());
  await openQueue(page);

  // Full daily shift + report + Share
  await button(page, 'Start review').click();
  await playShift(page, plan);
  await button(page, 'Read shift report').click();
  await expect(heading(page, `Shift ${shiftNumber(day)} report`, 1)).toBeVisible();
  await button(page, 'Share').click();
  await expect(button(page, 'Copied to clipboard')).toBeVisible();
  expect((await shares()).length).toBe(1);

  // On-call run + summary + Share
  await page.goto('/oncall');
  await button(page, 'Take the pager').click();
  await expect.poll(async () => (await readSave(page)).state.onCall.run?.order.length ?? 0).toBeGreaterThan(0);
  const order = (await readSave(page)).state.onCall.run!.order.map((id) => CASES.find((c) => c.id === id)!);
  for (let i = 0; i < 3; i++) {
    await play(page, answer(order[i], false));
    await button(page, i < 2 ? 'Next page' : 'See how the run went').click();
  }
  await expect(heading(page, 'Out of error budget')).toBeVisible();
  await button(page, 'Share').click();
  await expect(button(page, 'Copied to clipboard')).toBeVisible();
  expect((await shares()).length).toBe(1);

  // Licences and remaining top-level screens
  for (const [path, title] of [
    ['/licenses', 'Licences'],
    ['/about', 'How cases are made'],
    ['/practice', 'Practice'],
    ['/postmortems', 'Post-mortems'],
    ['/you', 'Performance review'],
  ] as const) {
    await page.goto(path);
    await expect(heading(page, title, 1)).toBeVisible();
  }

  // Themes, saving to a file, and a dialog, which adds a style element of its own while it is open
  await page.getByRole('radio', { name: 'Dark' }).click();
  await page.getByRole('radio', { name: 'System' }).click();
  const download = page.waitForEvent('download');
  await button(page, 'Export').click();
  expect((await download).suggestedFilename()).toMatch(/^got-through-\d{4}-\d{2}-\d{2}\.json$/);
  await button(page, 'Reset').click();
  await expect(button(page, 'Reset everything')).toBeVisible();
  await expect(page.locator('body')).toHaveCSS('overscroll-behavior', 'contain');

  expect(violations).toEqual([]);
});

test('framing the site from another origin is blocked by frame-ancestors none', async ({ page, baseURL, errors }) => {
  const target = new URL('/', baseURL).toString();
  let server: Server | undefined;
  try {
    server = createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(`<!doctype html><html><body><iframe id="game" src="${target}"></iframe></body></html>`);
    });
    await new Promise<void>((done) => server!.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;

    const consoleErrors: string[] = [];
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    errors.allow(/frame-ancestors|Refused to frame/i);

    await page.goto(`http://127.0.0.1:${port}/`);
    await expect.poll(() => consoleErrors.some((msg) => /frame-ancestors/i.test(msg))).toBe(true);

    const frame = page.locator('#game').contentFrame();
    await expect(frame.getByText('First day on the team')).toBeHidden();
    await expect(frame.getByText('Today’s shift')).toBeHidden();
  } finally {
    server?.close();
  }
});
