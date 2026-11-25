import type { GoogleDrivePermission } from './googleDrive';
/**
 * Real Google Workspace connector (replaces demo sandbox for real operations).
 * 
 * Handles actual Google Drive and Docs operations with proper authentication,
 * fallback to demo mode when credentials are missing, and undo snapshot support.
 */

import type { ActionRecord, Permission } from '../types';
import type { GoogleToken } from '../auth/google';
import { GoogleDriveConnector } from './googleDrive';
import { GoogleDocsConnector } from './googleDocs';
import { MissingGoogleCredentialsError } from '../auth/google';

export interface GoogleSnapshot {
  kind: 'doc-edit' | 'doc-share';
  docId: string;
  timestamp: number;
  data: {
    content?: string;
    permissions?: Array<{ email: string; role: Permission }>;
  };
}

export class GoogleConnector {
  private drive: GoogleDriveConnector;
  private docs: GoogleDocsConnector;
  private snapshots = new Map<string, GoogleSnapshot>();

  constructor() {
    this.drive = new GoogleDriveConnector();
    this.docs = new GoogleDocsConnector();
  }

  /** Check if Google credentials are configured */
  isConfigured(): boolean {
    return !!process.env.GOOGLE_CLIENT_ID && !!process.env.GOOGLE_CLIENT_SECRET;
  }

  /** Apply a real Google action with snapshot */
  async applyAction(token: GoogleToken, action: ActionRecord): Promise<boolean> {
    if (!this.isConfigured()) {
      throw new MissingGoogleCredentialsError();
    }

    try {
      switch (action.kind) {
        case 'doc-edit':
          return await this.applyDocEdit(token, action);
        case 'doc-share':
          return await this.applyDocShare(token, action);
        default:
          return false;
      }
    } catch (error) {
      if (error instanceof MissingGoogleCredentialsError) {
        // Re-throw to trigger HTTP 501 response
        throw error;
      }
      // eslint-disable-next-line no-console
      console.error('Google action failed:', error);
      return false;
    }
  }

  /** Apply document edit with snapshot */
  private async applyDocEdit(token: GoogleToken, action: ActionRecord): Promise<boolean> {
    if (!action.docId || !action.before || !action.after) {
      return false;
    }

    // Take snapshot before modification
    const currentContent = await this.docs.getDocumentText(token, action.docId);
    this.snapshots.set(action.id, {
      kind: 'doc-edit',
      docId: action.docId,
      timestamp: Date.now(),
      data: { content: currentContent },
    });

    // Apply the edit
    await this.docs.replaceText(token, action.docId, action.before, action.after);
    return true;
  }

  /** Apply document share with snapshot */
  private async applyDocShare(token: GoogleToken, action: ActionRecord): Promise<boolean> {
    if (!action.docId || !action.recipientEmail) {
      return false;
    }

    // Take snapshot before modification
    const currentPermissions = await this.drive.listPermissions(token, action.docId);
    const userPermissions = currentPermissions
      .filter(p => p.type === 'user' && p.emailAddress)
      .map(p => ({ 
        email: p.emailAddress!, 
        role: this.mapGoogleRoleToPermission(p.role) 
      }));

    this.snapshots.set(action.id, {
      kind: 'doc-share',
      docId: action.docId,
      timestamp: Date.now(),
      data: { permissions: userPermissions },
    });

    // Apply the share
    const googleRole = this.mapPermissionToGoogleRole(action.permission);
    await this.drive.createPermission(token, action.docId, {
      type: 'user',
      role: googleRole,
      emailAddress: action.recipientEmail,
    });

    return true;
  }

  /** Undo a Google action using snapshot */
  async undoAction(token: GoogleToken, actionId: string): Promise<boolean> {
    const snapshot = this.snapshots.get(actionId);
    if (!snapshot) {
      return false;
    }

    try {
      switch (snapshot.kind) {
        case 'doc-edit':
          return await this.undoDocEdit(token, snapshot);
        case 'doc-share':
          return await this.undoDocShare(token, snapshot);
        default:
          return false;
      }
    } catch (error) {
      // eslint-disable-next-line no-console
      console.error('Google undo failed:', error);
      return false;
    } finally {
      this.snapshots.delete(actionId);
    }
  }

  /** Undo document edit */
  private async undoDocEdit(token: GoogleToken, snapshot: GoogleSnapshot): Promise<boolean> {
    if (!snapshot.data.content) {
      return false;
    }

    // For simplicity, just restore the entire snapshot content
    // In a real implementation, we'd need to be more surgical
    await this.drive.updateFileContent(token, snapshot.docId, snapshot.data.content);
    return true;
  }

  /** Undo document share */
  private async undoDocShare(token: GoogleToken, snapshot: GoogleSnapshot): Promise<boolean> {
    if (!snapshot.data.permissions) {
      return false;
    }

    // Get current permissions
    const currentPermissions = await this.drive.listPermissions(token, snapshot.docId);
    
    // Remove all non-owner user permissions and restore original ones
    for (const perm of currentPermissions) {
      if (perm.type === 'user' && perm.role !== 'owner' && perm.id) {
        await this.drive.deletePermission(token, snapshot.docId, perm.id);
      }
    }

    // Restore original permissions
    for (const perm of snapshot.data.permissions) {
      if (perm.role !== 'owner') {
        const googleRole = this.mapPermissionToGoogleRole(perm.role);
        await this.drive.createPermission(token, snapshot.docId, {
          type: 'user',
          role: googleRole,
          emailAddress: perm.email,
        });
      }
    }

    return true;
  }

  /** Map our permission enum to Google Drive role */
  private mapPermissionToGoogleRole(permission: Permission): GoogleDrivePermission['role'] {
    switch (permission) {
      case 'reader': return 'reader';
      case 'commenter': return 'commenter';
      case 'writer': return 'writer';
      case 'editor': return 'writer'; // Google Docs uses 'writer' for edit access
      case 'owner': return 'owner';
      default: return 'reader';
    }
  }

  /** Map Google Drive role to our permission enum */
  private mapGoogleRoleToPermission(role: string): Permission {
    switch (role.toLowerCase()) {
      case 'owner': return 'owner';
      case 'writer': return 'editor';
      case 'fileorganizer': return 'editor';
      case 'organizer': return 'editor';
      case 'commenter': return 'commenter';
      case 'reader': return 'reader';
      default: return 'reader';
    }
  }

  /** Clean up old snapshots (older than 1 hour) */
  cleanupOldSnapshots(): void {
    const oneHourAgo = Date.now() - 3600000;
    for (const [id, snapshot] of this.snapshots.entries()) {
      if (snapshot.timestamp < oneHourAgo) {
        this.snapshots.delete(id);
      }
    }
  }
}