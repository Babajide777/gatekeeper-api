import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { dataEnvelope, errorResponse } from '../../lib/openapi.js';
import { publicUserSchema } from '../users/user.dto.js';
import { loginSchema, signupSchema } from './auth.schemas.js';

const userPayloadSchema = z.object({ user: publicUserSchema }).strict();
const userResponseSchema = dataEnvelope(userPayloadSchema).meta({ id: 'UserResponse' });

/** Payload returned by /login and /refresh. */
const authTokensSchema = z
  .object({
    user: publicUserSchema,
    accessToken: z.string().meta({ description: 'JWT to send as `Authorization: Bearer …`' }),
    tokenType: z.literal('Bearer'),
    expiresIn: z
      .number()
      .int()
      .meta({ description: 'Access token lifetime in seconds', examples: [900] }),
  })
  .strict();

/** Full body of /login and /refresh. Tests parse real responses with it. */
export const authTokensResponseSchema = dataEnvelope(authTokensSchema).meta({
  id: 'AuthTokensResponse',
});

/** Full body of /signup and /me. Tests parse real responses with it. */
export { userResponseSchema };

const setsRefreshCookie = {
  'Set-Cookie': {
    description:
      '`refresh_token`: httpOnly, SameSite=Strict, Path=/api/v1/auth. Your browser stores it and sends it to /refresh and /logout automatically.',
    schema: { type: 'string' as const },
  },
};

const tags = ['Auth'];

export const authPaths: ZodOpenApiPathsObject = {
  '/api/v1/auth/signup': {
    post: {
      tags,
      summary: 'Create an account',
      requestBody: { content: { 'application/json': { schema: signupSchema } } },
      responses: {
        '201': {
          description: 'Account created',
          content: { 'application/json': { schema: userResponseSchema } },
        },
        '400': errorResponse('Validation failed (`VALIDATION_ERROR`)'),
        '409': errorResponse('An account with this email already exists (`CONFLICT`)'),
      },
    },
  },
  '/api/v1/auth/login': {
    post: {
      tags,
      summary: 'Log in',
      description:
        'Returns an access token in the body and sets the refresh token cookie. Unknown emails and wrong passwords return the same error.',
      requestBody: { content: { 'application/json': { schema: loginSchema } } },
      responses: {
        '200': {
          description: 'Logged in',
          headers: setsRefreshCookie,
          content: { 'application/json': { schema: authTokensResponseSchema } },
        },
        '400': errorResponse('Validation failed (`VALIDATION_ERROR`)'),
        '401': errorResponse('Email or password is incorrect (`INVALID_CREDENTIALS`)'),
      },
    },
  },
  '/api/v1/auth/refresh': {
    post: {
      tags,
      summary: 'Rotate the refresh token',
      description:
        'Exchanges the refresh cookie for a new access token and a new refresh cookie. Each refresh token works once; reusing one revokes every session from that login.',
      security: [{ refreshCookie: [] }],
      responses: {
        '200': {
          description: 'New token pair issued',
          headers: setsRefreshCookie,
          content: { 'application/json': { schema: authTokensResponseSchema } },
        },
        '401': errorResponse(
          'Missing, expired or revoked token (`INVALID_REFRESH_TOKEN`), or reuse detected (`REFRESH_TOKEN_REUSED`)',
        ),
      },
    },
  },
  '/api/v1/auth/logout': {
    post: {
      tags,
      summary: 'Log out of this session',
      description: 'Revokes the session behind the refresh cookie and clears it. Always succeeds.',
      security: [{ refreshCookie: [] }],
      responses: { '204': { description: 'Logged out' } },
    },
  },
  '/api/v1/auth/logout-all': {
    post: {
      tags,
      summary: 'Log out of every session',
      description: "Revokes all of the caller's sessions on every device.",
      security: [{ bearerAuth: [] }],
      responses: {
        '204': { description: 'All sessions revoked' },
        '401': errorResponse('Missing or invalid access token'),
      },
    },
  },
  '/api/v1/auth/me': {
    get: {
      tags,
      summary: 'Get the current user',
      security: [{ bearerAuth: [] }],
      responses: {
        '200': {
          description: 'The authenticated user',
          content: { 'application/json': { schema: userResponseSchema } },
        },
        '401': errorResponse(
          'Missing (`UNAUTHORIZED`), invalid (`INVALID_TOKEN`) or expired (`TOKEN_EXPIRED`) access token',
        ),
      },
    },
  },
};
