import type {
  Database as FirebirdDatabase,
  Options as FirebirdOptions,
  QueryResult as FirebirdQueryResult
} from 'node-firebird';

import { loadFirebird } from '../../utils/database-drivers.js';

import type {
  ConnectionStatus,
  FirebirdConnectionConfig,
  QueryRow,
  QueryRows,
  QueryRowsWithColumns
} from '../../types.js';
import { normalizeColumnNames } from '../../utils/query-columns.js';
import {
  DB_CONNECT_TIMEOUT_MS,
  DB_KEEP_ALIVE_DELAY_MS,
  DB_STATEMENT_TIMEOUT_MS,
  closeWithin,
  isConnectionLostError,
  watchConnectionFailures
} from '../../utils/database-runtime.js';

type FirebirdConnectionState = {
  connection: FirebirdDatabase;
  config: FirebirdConnectionConfig;
};

type BlobReader = (callback: (error: unknown, name: string, emitter: NodeJS.EventEmitter) => void) => void;

const BLOB_READ_TIMEOUT_MS = 30_000;

export function toFirebirdError(error: unknown): unknown {
  if (error instanceof Error || typeof error !== 'object' || error === null) {
    return error;
  }

  const details = error as { error?: unknown; message?: unknown };
  if (details.error instanceof Error) {
    return details.error;
  }

  return new Error(String(details.message || 'Firebird error'));
}

class FirebirdV1 {
  private readonly defaultConnectionKey = 'default';
  private static readonly connections = new Map<string, FirebirdConnectionState>();

  async connect(config: FirebirdConnectionConfig, connectionKey?: string): Promise<FirebirdDatabase> {
    const key = this.getConnectionKey(connectionKey);
    if (FirebirdV1.connections.has(key)) {
      await this.disconnect(key);
    }

    const normalizedConfig: FirebirdConnectionConfig = {
      ...config,
      databasePath: String(config.databasePath || '').trim()
    };

    if (!normalizedConfig.databasePath) {
      throw new Error('The Firebird database path or alias is required.');
    }

    const firebird = loadFirebird();
    const options: FirebirdOptions = {
      host: normalizedConfig.host,
      port: Number(normalizedConfig.port) || 3050,
      database: normalizedConfig.databasePath,
      user: normalizedConfig.user,
      password: normalizedConfig.password,
      lowercase_keys: false,
      blobAsText: true,
      encoding: 'UTF8',
      numericMode: firebird.NUMERIC_MODE_SAFE,
      connectTimeout: DB_CONNECT_TIMEOUT_MS,
      enableKeepAlive: true,
      keepAliveInitialDelay: DB_KEEP_ALIVE_DELAY_MS
    } as FirebirdOptions;

    try {
      const connection = await firebird.attachAsync(options);

      watchConnectionFailures(connection, 'Firebird', () => {
        this.dropConnection(key, connection);
      });

      FirebirdV1.connections.set(key, { connection, config: normalizedConfig });
      console.log('Connected to Firebird successfully');
      return connection;
    } catch (error: unknown) {
      console.error('Error connecting to Firebird:', error);
      throw toFirebirdError(error);
    }
  }

  async disconnect(connectionKey?: string): Promise<void> {
    const key = this.getConnectionKey(connectionKey);
    const state = FirebirdV1.connections.get(key);

    if (!state) {
      console.warn('Not connected to Firebird');
      return;
    }

    FirebirdV1.connections.delete(key);
    await closeWithin(() => state.connection.detachAsync(), 'Firebird');
  }

  async executeQuery(
    query: string,
    params: unknown[] = [],
    connectionKey?: string
  ): Promise<QueryRows> {
    const { rows } = await this.executeQueryWithColumns(query, params, connectionKey);
    return rows;
  }

  async executeQueryWithColumns(
    query: string,
    params: unknown[] = [],
    connectionKey?: string
  ): Promise<QueryRowsWithColumns & { rowsAffected?: number }> {
    const key = this.getConnectionKey(connectionKey);
    const state = FirebirdV1.connections.get(key);
    if (!state) {
      throw new Error('Not connected to Firebird.');
    }

    try {
      const result = await state.connection.queryAsync<QueryRow>(query, params as never, {
        withMeta: true,
        ...(DB_STATEMENT_TIMEOUT_MS > 0 ? { timeout: DB_STATEMENT_TIMEOUT_MS } : {})
      } as never) as FirebirdQueryResult<QueryRow>;

      return await this.toQueryResult(result);
    } catch (error: unknown) {
      console.error('Error executing query:', error);
      if (isConnectionLostError(error)) {
        this.dropConnection(key, state.connection);
      }
      throw toFirebirdError(error);
    }
  }

  getStatus(connectionKey?: string): ConnectionStatus {
    return FirebirdV1.connections.has(this.getConnectionKey(connectionKey)) ? 'connected' : 'disconnected';
  }

  getConfig(connectionKey?: string): FirebirdConnectionConfig {
    const state = FirebirdV1.connections.get(this.getConnectionKey(connectionKey));
    if (!state) {
      throw new Error('No configuration available');
    }

    return state.config;
  }

  private async toQueryResult(result: FirebirdQueryResult<QueryRow>): Promise<QueryRowsWithColumns & { rowsAffected?: number }> {
    const rawRows = Array.isArray(result.rows) ? result.rows : result.rows ? [result.rows] : [];
    const rows = await Promise.all(rawRows.map((row) => this.readBlobValues(row)));
    const columns = normalizeColumnNames((result.fields ?? []).map((field) => field.alias || field.field));

    return {
      rows,
      columns,
      ...(result.recordCounts ? { rowsAffected: result.affectedRows } : {})
    };
  }

  private async readBlobValues(row: QueryRow): Promise<QueryRow> {
    const entries = await Promise.all(
      Object.entries(row).map(async ([key, value]) => [
        key,
        typeof value === 'function' ? await this.readBlob(value as unknown as BlobReader) : value
      ] as const)
    );

    return Object.fromEntries(entries) as QueryRow;
  }

  private readBlob(reader: BlobReader): Promise<Buffer | null> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      const timer = setTimeout(() => resolve(null), BLOB_READ_TIMEOUT_MS);
      const finish = (value: Buffer | null): void => {
        clearTimeout(timer);
        resolve(value);
      };

      try {
        reader((error, _name, emitter) => {
          if (error || !emitter) {
            finish(null);
            return;
          }

          emitter.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)));
          emitter.once('end', () => finish(Buffer.concat(chunks)));
          emitter.once('error', () => finish(null));
        });
      } catch {
        finish(null);
      }
    });
  }

  private dropConnection(connectionKey: string, connection: FirebirdDatabase): void {
    if (FirebirdV1.connections.get(connectionKey)?.connection !== connection) {
      return;
    }

    FirebirdV1.connections.delete(connectionKey);
    void closeWithin(() => connection.detachAsync(true), 'Firebird');
  }

  private getConnectionKey(connectionKey?: string): string {
    return connectionKey || this.defaultConnectionKey;
  }
}

export default FirebirdV1;
