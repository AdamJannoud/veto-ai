/**
 * [EXT!] — external-domain write detection (deterministic, zero AI).
 *
 * Compares the recipient email domain against the user's domain. When the
 * recipient is external AND the requested permission is a write permission
 * (writer/editor/owner), the action is HIGH risk, tagged [EXT!], and its
 * default focused action is flipped to VETO with a View-Only alternative.
 */

import type { Permission } from '../types';

export interface ExtAnalysis {
  /** Whether the recipient domain differs from the user's domain. */
  external: boolean;
  /** Whether it is an external write (drives VETO default + View-Only). */
  externalWrite: boolean;
  tag: 'EXT!' | null;
}

export function emailDomain(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  return at >= 0 ? normalized.slice(at + 1) : normalized;
}

export function isWritePermission(permission: Permission): boolean {
  return permission === 'writer' || permission === 'editor' || permission === 'owner';
}

export function analyzeExternalRecipient(
  recipientEmail: string | undefined,
  permission: Permission,
  userDomain: string,
): ExtAnalysis {
  if (!recipientEmail) {
    return { external: false, externalWrite: false, tag: null };
  }
  const domain = emailDomain(recipientEmail);
  const external = domain !== emailDomain(userDomain).toLowerCase();
  const externalWrite = external && isWritePermission(permission);
  return {
    external,
    externalWrite,
    tag: externalWrite ? 'EXT!' : null,
  };
}
