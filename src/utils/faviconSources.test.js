import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { faviconSources } from './faviconSources.js';

const srcs = (item) => faviconSources(item).map(s => s.src);

describe('faviconSources', () => {
  it('tries the saved icon, then the icon service, then the site file', () => {
    assert.deepEqual(srcs({ url: 'https://github.com/a/b', favIconUrl: 'https://github.githubassets.com/favicons/favicon.png' }), [
      'https://github.githubassets.com/favicons/favicon.png',
      'https://www.google.com/s2/favicons?domain_url=https%3A%2F%2Fgithub.com&sz=64',
      'https://github.com/favicon.ico',
    ]);
  });

  it("falls back to the site's icon for a subdomain the service doesn't know", () => {
    assert.equal(srcs({ url: 'https://get.kazekit.com/download' }).at(-1),
      'https://www.google.com/s2/favicons?domain_url=https%3A%2F%2Fkazekit.com&sz=64');
  });

  it('rejects the 16px placeholder from the icon service', () => {
    const service = faviconSources({ url: 'https://kazekit.com' }).filter(s => s.src.includes('s2/favicons'));
    assert.ok(service.length && service.every(s => s.minWidth === 32));
  });

  it('ignores non-web urls and unusable saved icons', () => {
    assert.deepEqual(srcs({ url: 'file:///tmp/x.txt', favIconUrl: 'chrome://favicon/x' }), []);
    assert.deepEqual(srcs({ url: 'not a url' }), []);
  });
});
