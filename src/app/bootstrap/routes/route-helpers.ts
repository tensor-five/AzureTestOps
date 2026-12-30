import { randomUUID } from 'node:crypto';
import { isViewReadRequestId } from '../../../shared/diagnostics/view-read-diagnostics.js';
import type { SharedRead } from '../../../application/ports/shared-read.port.js';
import type { IncomingMessage, ServerResponse } from "node:http";

const CONTENT_SECURITY_POLICY =
  "default-src 'self'; base-uri 'self'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; " +
  "script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self' data:; connect-src 'self'";

export function applySecurityHeaders(res: ServerResponse): void {
  res.setHeader("content-security-policy", CONTENT_SECURITY_POLICY);
  res.setHeader("x-frame-options", "DENY");
  res.setHeader("x-content-type-options", "nosniff");
  res.setHeader("referrer-policy", "no-referrer");
}

export function writeJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  applySecurityHeaders(res);
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.end(`${JSON.stringify(payload)}\n`);
}

export async function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalSize = 0;
    const limit = 1024 * 1024;

    req.on("data", (chunk: Buffer) => {
      totalSize += chunk.length;
      if (totalSize > limit) {
        req.destroy();
        reject(new Error("Request body too large"));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

export function parseJsonBody(body: string): unknown {
  if (body.length === 0) {
    return null;
  }
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

export function errorPayload(error: unknown, fallback: string): { code: string; message: string } {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return {
      code: typeof code === "string" ? code : fallback,
      message: error.message
    };
  }
  return { code: fallback, message: "Unexpected error." };
}

/** `refreshId` names the refresh a read belongs to; a request without a valid one starts its own. */
export function sharedReadFrom(searchParams: URLSearchParams): SharedRead {
  const supplied = searchParams.get('refreshId');
  return { refreshId: isViewReadRequestId(supplied) ? supplied : randomUUID(), ...(searchParams.get('preview') === '1' ? { preview: true } : {}) };
}

/** Azure no longer knows something the shared suites, cases or runs still name, or knows a suite they miss. */
const OUTDATED_STRUCTURE = /^(?:(?:SUITE_TREE|TEST_CASES|POINTS|RESULTS|HYDRATION)_HTTP_404$|SUITE_TREE_ROOT_NOT_FOUND_|Suite-Baum unvollständig:)/;

/**
 * Runs one view load. If shared suites or runs turn out to be outdated (created or deleted in Azure
 * meanwhile), they are dropped and the load runs once more with new services. Other failures, such as
 * an expired login or throttling, keep the shared data for the views that already have it.
 */
export async function loadWithCurrentStructure<S extends { discardSharedStructure?: () => boolean }, T>(
  services: () => S, load: (services: S) => Promise<T>, signal: AbortSignal
): Promise<T> {
  const first = services();
  try {
    return await load(first);
  } catch (error) {
    if (signal.aborted || !(error instanceof Error && OUTDATED_STRUCTURE.test(error.message)) || !first.discardSharedStructure?.()) throw error;
    return load(services());
  }
}
