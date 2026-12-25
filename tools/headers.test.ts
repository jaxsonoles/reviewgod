/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { hashOf, headersFor, inlineCode, parseHeaders } from './headers.mjs';

describe('finding the code inside a page', () => {
  it('takes inline scripts, and leaves files, comments, styles and text alone', () => {
    const html = `<!doctype html><html><head><!-- <script>comment()</script> -->
      <style>a::after{content:"<script>style()</script>"}</style>
      <script src="/sw-register.js" defer></script><SCRIPT async>one("</p>");</SCRIPT></head>
      <body><p title="a > b" data-src="x">&lt;script&gt;text()&lt;/script&gt; onclick="no"</p>
      <script type="module" data-src="x">two();
</script ></body></html>`;
    expect(inlineCode(html)).toEqual({ scripts: ['one("</p>");', 'two();\n'], attributes: [] });
  });

  it('takes attributes that hold code', () => {
    const attributes = ['onclick="go()"', "onLoad='go()'", 'onerror=go()', 'href="javascript:go()"', 'href=" JavaScript:go()"'];
    for (const attribute of attributes) {
      expect(inlineCode(`<a class="x" ${attribute}>y</a>`).attributes).toEqual([attribute]);
    }
    expect(inlineCode('<script onload="go()" src="/a.js"></script>')).toEqual({ scripts: [], attributes: ['onload="go()"'] });
    expect(inlineCode('<a href="/on" aria-label="onclick=1" data-on="1">y</a>').attributes).toEqual([]);
  });

  it('does not take the rest of a tag name for an attribute', () => {
    for (const html of ['<font>a</font>', '<content>a</content>', '<nonsense class="x">a</nonsense>', '<option value="on">a</option>', '<my-onion/>']) {
      expect([html, inlineCode(html).attributes]).toEqual([html, []]);
    }
    expect(inlineCode('<font onclick="go()">a</font>').attributes).toEqual(['onclick="go()"']);
  });
});

it('hashes a script the way browsers do', () => {
  // The example in the Content Security Policy specification.
  expect(hashOf("alert('Hello, world.');")).toBe("'sha256-qznLcsROx4GACP2dm0UCKCzCG+HiZ1guq6ZZDob/Tng='");
  expect(hashOf('a();\r\nb();\rc();')).toBe(hashOf('a();\nb();\nc();'));
});

describe('the headers Cloudflare Pages sends for an address', () => {
  const sent = (text: string) => headersFor(parseHeaders(text), '/a')['x-a'];

  it('lets the detach lines of a block go first, wherever they stand', () => {
    expect(sent('/a\n  X-A: one\n  ! X-A\n  X-A: two\n')).toBe('one, two');
    expect(sent('/a\n  X-A: one\n  ! X-A\n')).toBe('one');
    expect(sent('/*\n  X-A: all\n/a\n  X-A: one\n  ! X-A\n')).toBe('one');
  });

  it('joins what several blocks set, unless a later block detaches it', () => {
    expect(sent('/*\n  X-A: all\n/a\n  X-A: one\n')).toBe('all, one');
    expect(sent('/*\n  X-A: all\n/a\n  ! X-A\n')).toBeUndefined();
  });
});
