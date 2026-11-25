/**
 * Google Docs API connector.
 * 
 * Uses native globalThis.fetch with proper error handling and missing credential fallbacks.
 */

import type { GoogleToken } from '../auth/google';
import { MissingGoogleCredentialsError } from '../auth/google';

export interface GoogleDoc {
  documentId: string;
  title: string;
  body: {
    content: DocumentContent[];
  };
}

export interface DocumentContent {
  paragraph?: {
    elements: ParagraphElement[];
  };
}

export interface ParagraphElement {
  textRun?: {
    content: string;
  };
}

export interface GoogleDocsError {
  error: {
    code: number;
    message: string;
    errors: Array<{ message: string; domain: string; reason: string }>;
  };
}

export interface BatchUpdateRequest {
  requests: Array<{
    insertText?: {
      location: { index: number };
      text: string;
    };
    deleteContentRange?: {
      range: {
        startIndex: number;
        endIndex: number;
      };
    };
    replaceAllText?: {
      containsText: { text: string; matchCase?: boolean };
      replaceText: string;
    };
  }>;
}

export class GoogleDocsConnector {
  private readonly baseUrl = 'https://docs.googleapis.com/v1';

  constructor() {}

  private async authenticatedFetch(token: GoogleToken, url: string, options: RequestInit = {}): Promise<Response> {
    if (!process.env.GOOGLE_CLIENT_ID) {
      throw new MissingGoogleCredentialsError();
    }

    const accessToken = token.access_token;
    
    const response = await globalThis.fetch(url, {
      ...options,
      headers: {
        'Authorization': `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        ...options.headers,
      },
    });

    return response;
  }

  /** Get document metadata and content */
  async getDocument(token: GoogleToken, documentId: string): Promise<GoogleDoc> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/documents/${documentId}`
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDocsError;
      throw new Error(`Google Docs API error: ${error.error?.message || response.statusText}`);
    }

    return (await response.json()) as GoogleDoc;
  }

  /** Extract plain text content from document */
  async getDocumentText(token: GoogleToken, documentId: string): Promise<string> {
    const doc = await this.getDocument(token, documentId);
    return this.extractTextFromDocument(doc);
  }

  /** Extract plain text from document structure */
  private extractTextFromDocument(doc: GoogleDoc): string {
    let text = '';
    
    for (const content of doc.body.content) {
      if (content.paragraph?.elements) {
        for (const element of content.paragraph.elements) {
          if (element.textRun?.content) {
            text += element.textRun.content;
          }
        }
        text += '\n';
      }
    }
    
    return text.trim();
  }

  /** Batch update document content */
  async batchUpdate(
    token: GoogleToken, 
    documentId: string, 
    requests: BatchUpdateRequest['requests']
  ): Promise<void> {
    const response = await this.authenticatedFetch(
      token,
      `${this.baseUrl}/documents/${documentId}:batchUpdate`,
      {
        method: 'POST',
        body: JSON.stringify({ requests }),
      }
    );

    if (!response.ok) {
      const error = await response.json().catch(() => ({})) as GoogleDocsError;
      throw new Error(`Google Docs API error: ${error.error?.message || response.statusText}`);
    }
  }

  /** Replace text in document */
  async replaceText(
    token: GoogleToken, 
    documentId: string, 
    searchText: string, 
    replaceText: string,
    matchCase: boolean = false
  ): Promise<void> {
    await this.batchUpdate(token, documentId, [
      {
        replaceAllText: {
          containsText: { text: searchText, matchCase },
          replaceText,
        },
      },
    ]);
  }

  /** Insert text at specific position */
  async insertText(
    token: GoogleToken, 
    documentId: string, 
    index: number, 
    text: string
  ): Promise<void> {
    await this.batchUpdate(token, documentId, [
      {
        insertText: {
          location: { index },
          text,
        },
      },
    ]);
  }

  /** Delete text range */
  async deleteText(
    token: GoogleToken, 
    documentId: string, 
    startIndex: number, 
    endIndex: number
  ): Promise<void> {
    await this.batchUpdate(token, documentId, [
      {
        deleteContentRange: {
          range: { startIndex, endIndex },
        },
      },
    ]);
  }

  /** Demo fallback - returns mock data when credentials are missing */
  async demoFallback<T>(operation: string, mockData: T): Promise<T> {
    if (!process.env.GOOGLE_CLIENT_ID) {
      // eslint-disable-next-line no-console
      console.log(`[DEMO] Google Docs ${operation} - returning mock data`);
      return mockData;
    }
    throw new MissingGoogleCredentialsError();
  }
}