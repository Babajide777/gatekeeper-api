import { z } from 'zod';
import type { ZodOpenApiPathsObject } from 'zod-openapi';
import { dataEnvelope, dataResponse, errorResponse } from '../../lib/openapi.js';
import { publicUserSchema } from '../users/user.dto.js';
import {
  forgotPasswordSchema,
  loginSchema,
  resendVerificationSchema,
  resetPasswordSchema,
  signupSchema,
  verifyEmailSchema,
} from './auth.schemas.js';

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
      description:
        'Creates the account and sends a verification email. The account cannot log in until the email is verified.',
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
        '403': errorResponse(
          'Correct password, but the email address is not verified yet (`EMAIL_NOT_VERIFIED`)',
        ),
      },
    },
  },
  '/api/v1/auth/verify-email': {
    post: {
      tags,
      summary: 'Verify an email address',
      description:
        'Redeems the token from the verification email (the `token` query parameter of its link). Each token works once and expires after 24 hours. On success a welcome email is sent and the account can log in.',
      requestBody: { content: { 'application/json': { schema: verifyEmailSchema } } },
      responses: {
        '200': {
          description: 'Email verified',
          content: { 'application/json': { schema: userResponseSchema } },
        },
        '400': errorResponse(
          'Token missing (`VALIDATION_ERROR`), or unknown, used or expired (`INVALID_VERIFICATION_TOKEN`)',
        ),
      },
    },
  },
  '/api/v1/auth/resend-verification': {
    post: {
      tags,
      summary: 'Send a new verification email',
      description:
        "Always answers 202 with the same message, so it can't be used to find out which emails are registered. A new email is only sent for an unverified account, at most once a minute; it invalidates earlier links.",
      requestBody: { content: { 'application/json': { schema: resendVerificationSchema } } },
      responses: {
        '202': dataResponse('Request accepted', z.object({ message: z.string() })),
        '400': errorResponse('Invalid email (`VALIDATION_ERROR`)'),
      },
    },
  },
  '/api/v1/auth/forgot-password': {
    post: {
      tags,
      summary: 'Request a password reset email',
      description:
        "Always answers 202 with the same message, so it can't be used to find out which emails are registered. If the address has an account, a reset link is emailed (at most once a minute); it expires after 30 minutes and invalidates earlier links.",
      requestBody: { content: { 'application/json': { schema: forgotPasswordSchema } } },
      responses: {
        '202': dataResponse('Request accepted', z.object({ message: z.string() })),
        '400': errorResponse('Invalid email (`VALIDATION_ERROR`)'),
      },
    },
  },
  '/api/v1/auth/reset-password': {
    post: {
      tags,
      summary: 'Set a new password',
      description:
        "Redeems the token from the reset email (the `token` query parameter of its link) and sets a new password. Signs the account out on every device, clears this browser's refresh cookie, and emails a security notice. An unverified account becomes verified, since opening the link proves the address.",
      requestBody: { content: { 'application/json': { schema: resetPasswordSchema } } },
      responses: {
        '200': dataResponse('Password changed', z.object({ message: z.string() })),
        '400': errorResponse(
          'Invalid input such as a short password (`VALIDATION_ERROR`), or an unknown, used or expired token (`INVALID_RESET_TOKEN`)',
        ),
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
