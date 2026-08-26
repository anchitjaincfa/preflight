// src/lib/auth/password.ts — operator password hashing.
//
// bcryptjs at cost 12. The verify path always runs a real bcrypt comparison,
// even when the account does not exist, so response timing does not enumerate
// operator emails.
import "server-only";

import bcrypt from "bcryptjs";

export const BCRYPT_COST = 12;

/**
 * A real bcrypt digest of a value nobody can present. Used to burn the same
 * ~100ms when the email is unknown as when the password is wrong.
 */
const DUMMY_HASH = "$2b$12$C6UzMDM.H6dfI/f/IKcEe.HqjuqiFwrs7Tv6lJIS7iZAHVfSXexcS";

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, BCRYPT_COST);
}

/**
 * Verify a password against a stored hash. Pass `null` for a missing account:
 * the comparison still runs against a dummy hash and still returns false.
 */
export async function verifyPassword(
  password: string,
  storedHash: string | null,
): Promise<boolean> {
  const hash = storedHash ?? DUMMY_HASH;
  try {
    const matched = await bcrypt.compare(password, hash);
    return storedHash === null ? false : matched;
  } catch {
    // A corrupt stored hash is a failed login, never a 500.
    return false;
  }
}
