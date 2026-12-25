import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const GITHUB = join(import.meta.dir, '..', '.github');
const read = (file: string) => readFileSync(join(GITHUB, file), 'utf8');

interface Field {
  type: string;
  id?: string;
  attributes: { label?: string; value?: string; options?: string[] };
  validations?: { required?: boolean };
}

describe('GitHub templates', () => {
  it('has a form that asks for what a case needs, and for a fix only if there is one', () => {
    const form = Bun.YAML.parse(read('ISSUE_TEMPLATE/propose-case.yml')) as { name: string; description: string; body: Field[] };
    expect(form.name).toBeTruthy();
    expect(form.description).toBeTruthy();
    const fields = form.body.filter((f) => f.type !== 'markdown');
    expect(fields.map((f) => [f.id, f.validations?.required ?? false])).toEqual([
      ['kind', true],
      ['repo', true],
      ['original', true],
      ['fix', false],
      ['what-happened', true],
      ['fair', true],
    ]);
    // GitHub refuses a form with a field that has no label, or two with the same one.
    const labels = fields.map((f) => f.attributes.label);
    expect(labels.every(Boolean)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('keeps blank issues on, which the report links in the game open', () => {
    expect(Bun.YAML.parse(read('ISSUE_TEMPLATE/config.yml'))).toMatchObject({ blank_issues_enabled: true });
  });
});
