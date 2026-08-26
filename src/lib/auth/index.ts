// src/lib/auth/index.ts — public entrypoint for authentication.
//
// A7 (report share links) and A9 (operator console) import from here. Nothing
// outside this folder may deep-import its files.
export {
  MAX_TOKEN_CHARS,
  TOKEN_BYTES,
  apiKeyPrefix,
  hashPresentedToken,
  hashToken,
  isWellFormedToken,
  mintToken,
  mintTokenPair,
  tokensMatch,
  verifyToken,
  type TokenKind,
} from "./tokens";

export {
  AuthError,
  badOrigin,
  forbidden,
  isAuthError,
  rateLimited,
  unauthorized,
} from "./errors";

export { BCRYPT_COST, hashPassword, verifyPassword } from "./password";

export {
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createOperatorSession,
  destroyOperatorSession,
  getOperatorSession,
  requireOperator,
  requireOperatorApi,
  type OperatorSession,
} from "./session";

export { allowedOrigins, assertSameOrigin, isSameOrigin } from "./origin";

export {
  readPresentedKey,
  requireApiKey,
  resolveApiKey,
  type ApiKeyIdentity,
} from "./api-keys";
