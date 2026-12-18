import assert from 'node:assert/strict';
import test from 'node:test';
import type { Response } from 'express';
import { handleTuitionProofImageRequest, type TuitionProofImageRecord } from './tuitionProofImageHandler.ts';

const jpeg = Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff]),
  Buffer.alloc(100, 0x01),
  Buffer.from([0xff, 0xd9]),
]);
const validDataUrl = `data:image/jpeg;base64,${jpeg.toString('base64')}`;

function invoke(input: { proofId: string; role: unknown }, proof?: TuitionProofImageRecord) {
  const state: { status?: number; body?: unknown; headers?: Record<string, string> } = {};
  const res = {
    status(code: number) { state.status = code; return this; },
    json(body: unknown) { state.body = body; return this; },
    set(headers: Record<string, string>) { state.headers = headers; return this; },
    send(body: unknown) { state.body = body; return this; },
  } as unknown as Pick<Response, 'status' | 'json' | 'set' | 'send'>;
  handleTuitionProofImageRequest(input, (id) => id === proof?.id ? proof : undefined, res);
  return state;
}

test('authorized Finance, Admin and Owner can retrieve a pending image', () => {
  for (const role of ['finance', 'admin', 'owner']) {
    const result = invoke({ proofId: 'proof-1', role }, {
      id: 'proof-1', status: 'pending', image_data_url: validDataUrl,
    });
    assert.equal(result.status, 200);
    assert.deepEqual(result.body, jpeg);
    assert.equal(result.headers?.['Content-Type'], 'image/jpeg');
    assert.equal(result.headers?.['Cache-Control'], 'private, no-store, max-age=0');
    assert.equal(result.headers?.['X-Content-Type-Options'], 'nosniff');
    assert.equal(result.headers?.['Content-Disposition'], 'inline');
  }
});

test('unauthorized roles receive the same not-found response as an unknown proof', () => {
  const proof = { id: 'proof-1', status: 'pending', image_data_url: validDataUrl };
  const unknown = invoke({ proofId: 'missing-id', role: 'finance' });
  for (const role of ['student', 'ustaz', 'supervisor', 'operator', 'qa', 'media_officer', null, undefined]) {
    const denied = invoke({ proofId: 'proof-1', role }, proof);
    assert.equal(denied.status, unknown.status);
    assert.deepEqual(denied.body, unknown.body);
    assert.equal(denied.headers, undefined);
  }
});

test('approved, rejected and deleted proofs cannot be fetched', () => {
  for (const status of ['approved', 'rejected', 'deleted', null, undefined]) {
    const result = invoke({ proofId: 'proof-1', role: 'finance' }, {
      id: 'proof-1', status, image_data_url: validDataUrl,
    });
    assert.equal(result.status, 404);
  }
});

test('malformed stored image bytes are not returned', () => {
  const result = invoke({ proofId: 'proof-1', role: 'finance' }, {
    id: 'proof-1', status: 'pending', image_data_url: 'data:image/jpeg;base64,AAAA',
  });
  assert.equal(result.status, 404);
  assert.equal(result.headers, undefined);
});
