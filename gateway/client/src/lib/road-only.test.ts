// @vitest-environment happy-dom
import { test, expect, afterEach } from 'vitest';
import { isRoadOnly, trustPageUrl } from './road-only.ts';

afterEach(() => {
  document.querySelector('meta[name="idk-road-screen"]')?.remove();
});

test('the app is road-only when the page has the public apps door mark', () => {
  expect(isRoadOnly()).toBe(false);

  const meta = document.createElement('meta');
  meta.name = 'idk-road-screen';
  meta.content = 'apps-door';
  document.head.append(meta);

  expect(isRoadOnly()).toBe(true);
});

test('the trust page sends the browser back to the road screen', () => {
  expect(trustPageUrl()).toBe('/.idk-door/trust?next=%2Fadmin%2F');
});
