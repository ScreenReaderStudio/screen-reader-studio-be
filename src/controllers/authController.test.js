import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

import express from 'express';

const previousSupabaseUrl = process.env.SUPABASE_URL;
const previousSupabaseServiceKey = process.env.SUPABASE_SERVICE_KEY;

process.env.SUPABASE_URL = 'https://test.supabase.co';
process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
const { handleLogout } = await import('./authController.js');
const { setAccessTokenCookie } = await import('./authCookie.js');

if (previousSupabaseUrl === undefined) {
  delete process.env.SUPABASE_URL;
} else {
  process.env.SUPABASE_URL = previousSupabaseUrl;
}

if (previousSupabaseServiceKey === undefined) {
  delete process.env.SUPABASE_SERVICE_KEY;
} else {
  process.env.SUPABASE_SERVICE_KEY = previousSupabaseServiceKey;
}

// 쿠키 속성을 순서와 대소문자에 상관없이 비교할 수 있게 나눈다. 값과 만료 관련 속성은 따로 본다.
function parseSetCookie(header) {
  const [, ...attributes] = header.split(';').map((part) => part.trim());
  const flags = attributes
    .filter((attribute) => !/^(expires|max-age)=/i.test(attribute))
    .map((attribute) => attribute.toLowerCase())
    .sort();
  const expires = attributes.find((attribute) => /^expires=/i.test(attribute))?.slice(8);

  return { flags, expires };
}

describe('handleLogout', () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = express();

    app.post('/login', (req, res) => {
      setAccessTokenCookie(res, 'token-value');
      res.json({ ok: true });
    });
    app.post('/logout', handleLogout);
    server = app.listen(0, '127.0.0.1');
    await new Promise((resolve) => server.once('listening', resolve));
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  after(() => {
    server?.close();
  });

  it('로그인할 때와 같은 속성으로 쿠키를 지워, 다른 사이트에서 보낸 요청에서도 삭제가 거부되지 않는다', async () => {
    const loginResponse = await fetch(`${baseUrl}/login`, { method: 'POST' });
    const logoutResponse = await fetch(`${baseUrl}/logout`, { method: 'POST' });
    const loginCookie = parseSetCookie(loginResponse.headers.get('set-cookie'));
    const logoutCookie = parseSetCookie(logoutResponse.headers.get('set-cookie'));

    assert.equal(logoutResponse.status, 200);
    assert.deepEqual(loginCookie.flags, ['httponly', 'path=/', 'samesite=none', 'secure']);
    assert.deepEqual(logoutCookie.flags, loginCookie.flags);
    assert.equal(new Date(logoutCookie.expires).getTime(), 0);
  });
});
