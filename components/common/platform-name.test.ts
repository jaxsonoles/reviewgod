/// <reference types="bun" />
import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { mockPlatform, mockReactNative, resetPlatformMock } from '../test-mocks';

mockReactNative();
const { platformName } = await import('./platform-name');

describe('platformName', () => {
  beforeEach(() => resetPlatformMock());
  afterEach(() => resetPlatformMock());

  it('returns plain "web" on web without appending a version', () => {
    mockPlatform.OS = 'web';
    mockPlatform.Version = '99.0';
    expect(platformName()).toBe('web');
  });

  it('includes the OS and string or numeric version on iOS and Android', () => {
    mockPlatform.OS = 'ios';
    mockPlatform.Version = '26.0';
    expect(platformName()).toBe('ios 26.0');

    mockPlatform.OS = 'android';
    mockPlatform.Version = 36;
    expect(platformName()).toBe('android 36');
  });
});
