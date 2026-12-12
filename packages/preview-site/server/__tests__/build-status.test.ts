import { type IncomingMessage, type ServerResponse } from 'node:http';

import { describe, expect, it } from 'vitest';

import { handleBuildStatus } from '../handlers';
import { __testHooks } from '../builder';

function call(url: string): { status: number; body: string } {
  let body = '';
  const res = {
    statusCode: 200,
    setHeader: () => undefined,
    end: (chunk?: string) => {
      body = chunk ?? '';
    },
  };
  handleBuildStatus(
    { url } as IncomingMessage,
    res as unknown as ServerResponse
  );
  return { status: res.statusCode, body };
}

describe('GET /api/build-status', () => {
  it('rejects anything that is not a 12-char hex hash', () => {
    for (const bad of ['', '..%2F..%2Fetc', 'ABCDEF012345', 'abc', 'abcdef0123456']) {
      expect(call(`/api/build-status?hash=${bad}`).status).toBe(400);
    }
  });

  it("answers 'missing' for a hash this process knows nothing about", () => {
    const r = call('/api/build-status?hash=0123456789ab');
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ hash: '0123456789ab', status: 'missing' });
  });

  it('reports a recorded failure as an error', () => {
    __testHooks.setError('fedcba987654', 'boom');
    try {
      const r = call('/api/build-status?hash=fedcba987654');
      expect(JSON.parse(r.body)).toMatchObject({ status: 'error', error: 'boom' });
    } finally {
      __testHooks.clearErrors();
    }
  });
});
