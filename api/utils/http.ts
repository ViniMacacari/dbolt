import type { Request, Response } from 'express';

import type { ServiceResult } from '../types.js';
import { toFailure } from './errors.js';

const NDJSON_CONTENT_TYPE = 'application/x-ndjson';
const NDJSON_ROWS_PER_LINE = 200;

export function sendServiceResult<T extends object>(
  res: Response,
  result: ServiceResult<T>
): void {
  res.status(result.success ? 200 : 500).json(result);
}

export function sendQueryResult<T extends object>(
  req: Request,
  res: Response,
  result: ServiceResult<T>
): void {
  const rows = (result as Record<string, unknown>)['result'];
  const acceptsNdjson = String(req.get('accept') || '').includes(NDJSON_CONTENT_TYPE);

  if (!result.success || !acceptsNdjson || !Array.isArray(rows)) {
    sendServiceResult(res, result);
    return;
  }

  void streamQueryRows(res, result as Record<string, unknown>, rows);
}

async function streamQueryRows(
  res: Response,
  payload: Record<string, unknown>,
  rows: unknown[]
): Promise<void> {
  const { result: _rows, ...meta } = payload;
  const rowCount = rows.length;

  try {
    res.status(200);
    res.setHeader('Content-Type', `${NDJSON_CONTENT_TYPE}; charset=utf-8`);
    res.setHeader('Cache-Control', 'no-cache, no-transform');

    if (!await writeChunk(res, `${JSON.stringify({ ...meta, type: 'meta', rowCount })}\n`)) return;

    for (let start = 0; start < rowCount; start += NDJSON_ROWS_PER_LINE) {
      const end = Math.min(rowCount, start + NDJSON_ROWS_PER_LINE);
      const line = JSON.stringify(rows.slice(start, end));

      for (let index = start; index < end; index++) {
        rows[index] = undefined;
      }

      if (!await writeChunk(res, `${line}\n`)) return;
    }

    res.end(`${JSON.stringify({ type: 'end', rowCount })}\n`);
  } catch (error: unknown) {
    console.error('Failed to stream the query result:', error);
    res.destroy(error instanceof Error ? error : undefined);
  }
}

function writeChunk(res: Response, chunk: string): Promise<boolean> {
  if (res.destroyed || res.writableEnded) {
    return Promise.resolve(false);
  }

  if (res.write(chunk)) {
    return Promise.resolve(true);
  }

  return new Promise((resolve) => {
    const finish = (canContinue: boolean): void => {
      res.off('drain', onDrain);
      res.off('close', onClose);
      resolve(canContinue);
    };
    const onDrain = (): void => finish(true);
    const onClose = (): void => finish(false);

    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

export function sendBadRequest(res: Response, message: string): void {
  res.status(400).json({ success: false, message });
}

export function sendInternalError(
  res: Response,
  error: unknown,
  fallbackMessage = 'Server error'
): void {
  res.status(500).json(toFailure(error, fallbackMessage));
}
