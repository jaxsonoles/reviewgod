/// <reference types="bun" />
import { describe, expect, it } from 'bun:test';
import { actionButtonOrder } from '../components/review/action-order';

describe('actionButtonOrder', () => {
  it('puts Request changes before Approve in the wide panel layout', () => {
    expect(actionButtonOrder('panel')).toEqual(['request-changes', 'approve']);
  });

  it('keeps Approve before Request changes in the phone bar layout', () => {
    expect(actionButtonOrder('bar')).toEqual(['approve', 'request-changes']);
  });
});
