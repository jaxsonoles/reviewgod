import { ScrollViewStyleReset } from 'expo-router/html';
import { type PropsWithChildren } from 'react';

const DESCRIPTION =
  'A code review game. Read real merged changes from open-source Python projects, block the line that broke things or approve the ones that held.';

// Paint the right background before the app boots so there is no white flash in dark mode.
const BOOT_CSS = `
html, body, #root { background-color: #ffffff; }
@media (prefers-color-scheme: dark) { html, body, #root { background-color: #0e1115; } }
html.dark, html.dark body, html.dark #root { background-color: #0e1115; }
html.light, html.light body, html.light #root { background-color: #ffffff; }
body { -webkit-font-smoothing: antialiased; -moz-osx-font-smoothing: grayscale; }
`;

// sw.js only exists in a built site (tools/make_sw.mjs), so this does nothing in development.
const REGISTER_SW = process.env.NODE_ENV === 'production'
  ? `if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}));`
  : null;

export default function Root({ children }: PropsWithChildren) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <meta name="description" content={DESCRIPTION} />
        <meta name="application-name" content="Got Through" />
        <meta name="apple-mobile-web-app-title" content="Got Through" />
        <meta name="theme-color" content="#ffffff" media="(prefers-color-scheme: light)" />
        <meta name="theme-color" content="#0e1115" media="(prefers-color-scheme: dark)" />
        <meta property="og:title" content="Got Through" />
        <meta property="og:description" content={DESCRIPTION} />
        <link rel="manifest" href="/manifest.json" />
        <link rel="apple-touch-icon" href="/icon-192.png" />
        <ScrollViewStyleReset />
        <style dangerouslySetInnerHTML={{ __html: BOOT_CSS }} />
        {REGISTER_SW && <script dangerouslySetInnerHTML={{ __html: REGISTER_SW }} />}
      </head>
      <body>{children}</body>
    </html>
  );
}
