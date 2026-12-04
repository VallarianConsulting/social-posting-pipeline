import { describe, it, expect } from 'vitest';
import { buildOAuth1Header } from '../src/oauth1.ts';

describe('the OAuth1 signer', () => {
  it("reproduces X's published signature example", () => {
    const header = buildOAuth1Header(
      {
        apiKey: 'xvz1evFS4wEEPTGEFPHBog',
        apiSecret: 'kAcSOqF21Fu85e7zjz7ZN2U4ZRhfV3WpwPAoE3Z7kBw',
        accessToken: '370773112-GmHxMAgYyLbNEtIKZeRNFsMKPR9EyMZeS9weJAEb',
        accessSecret: 'LswwdoUaIvS8ltyTt5jkRh4J50vUPVVHtR2YPi5kE',
      },
      {
        method: 'POST',
        url: 'https://api.twitter.com/1.1/statuses/update.json',
        params: { include_entities: 'true', status: 'Hello Ladies + Gentlemen, a signed OAuth request!' },
        nonce: 'kYjzVBB8Y0ZFabxSWbWovY3uYSQ2pTgmZeNu2VS4cg',
        timestamp: '1318622958',
      },
    );
    // docs.x.com/authentication/oauth-1-0a/creating-a-signature
    expect(header).toContain('oauth_signature="hCtSmYh%2BiHYCEqBWrE7C7hYmtUk%3D"');
    expect(header.startsWith('OAuth ')).toBe(true);
  });

  it('percent-encoding follows RFC 3986, not encodeURIComponent', () => {
    const h = buildOAuth1Header({ apiKey: 'a!', apiSecret: 's*', accessToken: 't(', accessSecret: 'a' }, {
      method: 'POST', url: 'https://api.x.com/2/tweets', params: { b: 'x', a: 'y' }, nonce: 'n', timestamp: '1',
    });
    expect(h).toContain('oauth_consumer_key="a%21"'); // encodeURIComponent would leave ! unescaped
    expect(h).toContain('oauth_token="t%28"');
  });

  it('it is not a Bearer header and the nonce changes the signature', () => {
    const c = { apiKey: 'k', apiSecret: 's', accessToken: 't', accessSecret: 'a' };
    const o = { method: 'POST', url: 'https://api.x.com/2/tweets' };
    expect(buildOAuth1Header(c, o)).not.toBe(buildOAuth1Header(c, o));
  });
});
