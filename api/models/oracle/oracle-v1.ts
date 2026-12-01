import type {
  BindParameters,
  Connection as OracleConnection,
  ExecuteOptions,
  FetchTypeResponse,
  Metadata,
  Result as OracleResult
} from 'oracledb';

import { loadOracleDb } from '../../utils/database-drivers.js';

import type {
  ConnectionStatus,
  OracleConnectionConfig,
  QueryRows,
  QueryRowsWithColumns
} from '../../types.js';
import { normalizeColumnNames } from '../../utils/query-columns.js';
import {
  DB_CONNECT_TIMEOUT_MS,
  DB_KEEP_ALIVE_DELAY_MS,
  DB_STATEMENT_TIMEOUT_MS,
  closeWithin,
  isConnectionLostError
} from '../../utils/database-runtime.js';

type OracleConnectionState = {
  connection: OracleConnection;
  config: OracleConnectionConfig;
};

const MAX_SAFE_NUMBER_DIGITS = 15;

export function buildOracleConnectString(config: Pick<OracleConnectionConfig, 'host' | 'port' | 'serviceName'>): string {
  const host = String(config.host || '').trim();
  if (/[/()]/.test(host)) {
    return host;
  }

  const port = String(config.port || '').trim();
  const serviceName = String(config.serviceName || '').trim();
  const address = port ? `${host}:${port}` : host;

  return serviceName ? `${address}/${serviceName}` : address;
}

export function toOracleSafeNumber(value: string | null): number | string | null {
  if (value === null || value === undefined) {
    return null;
  }

  const significantDigits = value.replace(/^[-+]?0*/, '').replace('.', '').replace(/^0+/, '').length;
  if (significantDigits > MAX_SAFE_NUMBER_DIGITS) {
    return value;
  }

  const numberValue = Number(value);
  return Number.isFinite(numberValue) ? numberValue : value;
}

class OracleV1 {
  private readonly defaultConnectionKey = 'default';
  private static readonly connections = new Map<string, OracleConnectionState>();

  async connect(config: OracleConnectionConfig, connectionKey?: string): Promise<OracleConnection> {
    const key = this.getConnectionKey(connectionKey);
    if (OracleV1.connections.has(key)) {
      await this.disconnect(key);
    }

    const normalizedConfig: OracleConnectionConfig = {
      ...config,
      serviceName: String(config.serviceName || '').trim() || undefined
    };

    try {
      const connection = await loadOracleDb().getConnection({
        user: normalizedConfig.user,
        password: normalizedConfig.password,
        connectString: buildOracleConnectString(normalizedConfig),
        connectTimeout: this.toSeconds(DB_CONNECT_TIMEOUT_MS),
        expireTime: Math.max(1, Math.ceil(DB_KEEP_ALIVE_DELAY_MS / 60_000))
      });

      if (DB_STATEMENT_TIMEOUT_MS > 0) {
        connection.callTimeout = DB_STATEMENT_TIMEOUT_MS;
      }

      OracleV1.connections.set(key, { connection, config: normalizedConfig });
      console.log('Connected to Oracle successfully');
      return connection;
    } catch (error: unknown) {
      console.error('Error connecting to Oracle:', error);
      throw error;
    }
  }

  async disconnect(connectionKey?: string): Promise<void> {
    const key = this.getConnectionKey(connectionKey);
    const state = OracleV1.connections.get(key);

    if (!state) {
      console.warn('Not connected to Oracle');
      return;
    }

    OracleV1.connections.delete(key);
    await closeWithin(() => state.connection.close(), 'Oracle');
  }

  async executeQuery(
    query: string,
    params: BindParameters = [],
    connectionKey?: string
  ): Promise<QueryRows> {
    const { rows } = await this.executeQueryWithColumns(query, params, connectionKey);
    return rows;
  }

  async executeQueryWithColumns(
    query: string,
    params: BindParameters = [],
    connectionKey?: string
  ): Promise<QueryRowsWithColumns & { rowsAffected?: number }> {
    const key = this.getConnectionKey(connectionKey);
    const state = OracleV1.connections.get(key);
    if (!state) {
      throw new Error('Not connected to Oracle.');
    }

    try {
      const result = await state.connection.execute<Record<string, unknown>>(query, params, this.getExecuteOptions());
      return this.toQueryResult(result);
    } catch (error: unknown) {
      console.error('Error executing query:', error);
      this.dropLostConnection(key, state.connection, error);
      throw error;
    }
  }

  getStatus(connectionKey?: string): ConnectionStatus {
    return OracleV1.connections.has(this.getConnectionKey(connectionKey)) ? 'connected' : 'disconnected';
  }

  getConfig(connectionKey?: string): OracleConnectionConfig {
    const state = OracleV1.connections.get(this.getConnectionKey(connectionKey));
    if (!state) {
      throw new Error('No configuration available');
    }

    return state.config;
  }

  private getExecuteOptions(): ExecuteOptions {
    const oracledb = loadOracleDb();

    return {
      outFormat: oracledb.OUT_FORMAT_OBJECT,
      autoCommit: true,
      fetchTypeHandler: (metadata: Metadata<unknown>): FetchTypeResponse | undefined => {
        if (metadata.dbType === oracledb.DB_TYPE_NUMBER) {
          return { type: oracledb.STRING, converter: toOracleSafeNumber as never };
        }

        if (metadata.dbType === oracledb.DB_TYPE_CLOB || metadata.dbType === oracledb.DB_TYPE_NCLOB) {
          return { type: oracledb.STRING };
        }

        if (metadata.dbType === oracledb.DB_TYPE_BLOB) {
          return { type: oracledb.BUFFER };
        }

        return undefined;
      }
    };
  }

  private toQueryResult(result: OracleResult<Record<string, unknown>>): QueryRowsWithColumns & { rowsAffected?: number } {
    return {
      rows: (result.rows ?? []) as QueryRows,
      columns: normalizeColumnNames((result.metaData ?? []).map((column) => column.name)),
      ...(typeof result.rowsAffected === 'number' ? { rowsAffected: result.rowsAffected } : {})
    };
  }

  private dropLostConnection(connectionKey: string, connection: OracleConnection, error: unknown): void {
    if (!isConnectionLostError(error) || OracleV1.connections.get(connectionKey)?.connection !== connection) {
      return;
    }

    console.warn('Lost the Oracle connection:', error);
    OracleV1.connections.delete(connectionKey);
    void closeWithin(() => connection.close(), 'Oracle');
  }

  private toSeconds(milliseconds: number): number {
    return Math.max(1, Math.ceil(milliseconds / 1000));
  }

  private getConnectionKey(connectionKey?: string): string {
    return connectionKey || this.defaultConnectionKey;
  }
}

export default OracleV1;
