/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import licenses from '@/content/licenses.json';
import { CASES } from '@/lib/game/cases';

interface LicenceEntry {
  spdx: string;
  url: string;
  text: string;
  notice: string | null;
}

const entries = licenses as Record<string, LicenceEntry>;

describe('bundled licences', () => {
  it('covers every repo in CASES and records notice on every entry', () => {
    const caseRepos = new Set(CASES.map((c) => c.repo));
    for (const repo of caseRepos) {
      expect(entries[repo]).toBeDefined();
    }

    for (const [repo, entry] of Object.entries(entries)) {
      expect(typeof entry.spdx).toBe('string');
      expect(typeof entry.url).toBe('string');
      expect(typeof entry.text).toBe('string');
      expect('notice' in entry).toBe(true);
      if (entry.notice !== null) {
        expect(typeof entry.notice).toBe('string');
        expect(entry.notice.trim().length).toBeGreaterThan(0);
      } else {
        expect(entry.notice).toBeNull();
      }
      expect(repo.length).toBeGreaterThan(0);
    }
  });

  it('includes the Apache NOTICE texts for apache/airflow and psf/requests', () => {
    expect(entries['apache/airflow'].notice).toContain('Apache Airflow');
    expect(entries['apache/airflow'].notice).toContain('The Apache Software Foundation');
    expect(entries['psf/requests'].notice).toContain('Requests');
    expect(entries['psf/requests'].notice).toContain('Kenneth Reitz');
    expect(entries['tornadoweb/tornado'].notice).toBeNull();
    expect(entries['home-assistant/core'].notice).toBeNull();
  });
});
