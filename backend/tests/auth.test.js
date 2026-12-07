const test = require('node:test');
const assert = require('node:assert/strict');
const app = require('../app');

test('analyst login gates the API and logout clears the session', async () => {
  const server = app.listen(0);
  try {
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const unauthenticated = await fetch(`${baseUrl}/api/rings`);
    assert.equal(unauthenticated.status, 401);

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'analyst', password: 'fraudgraph-dev' })
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie').split(';')[0];

    const session = await fetch(`${baseUrl}/api/auth/session`, { headers: { cookie } });
    assert.equal(session.status, 200);
    assert.equal((await session.json()).authenticated, true);

    const logout = await fetch(`${baseUrl}/api/auth/logout`, { method: 'POST' });
    assert.equal(logout.status, 200);
    const afterLogout = await fetch(`${baseUrl}/api/rings`);
    assert.equal(afterLogout.status, 401);
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  }
});
