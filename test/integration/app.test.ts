import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';

describe('createApp', () => {
  it('does not advertise the framework', async () => {
    const res = await request(createApp()).get('/');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});
