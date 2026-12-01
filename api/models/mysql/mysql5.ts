import type {
  Connection as MySqlConnection,
  ConnectionOptions as MySqlConnectionOptions,
  OkPacket,
  ResultSetHeader,
  RowDataPacket
} from 'mysql2/promise';

import { loadMySql } from '../../utils/database-drivers.js';

import type {
  ConnectionStatus,
  DatabaseConnectionConfig,
  QueryRows,
  QueryRowsWithColumns
} from '../../types.js';
import { normalizeColumnNames } from '../../utils/query-columns.js';
import {
  DB_CONNECT_TIMEOUT_MS,
  DB_CLOSE_TIMEOUT_MS,
  DB_KEEP_ALIVE_DELAY_MS,
  closeWithin,
  watchConnectionFailures
} from '../../utils/database-runtime.js';

type MySqlConnectionInput = DatabaseConnectionConfig | MySqlConnectionOptions;

type MySqlExecutionResult =
  | RowDataPacket[][]
  | RowDataPacket[]
  | OkPacket
  | OkPacket[]
  | ResultSetHeader;

export type MySqlFamilyEngine = 'MySQL' | 'MariaDB';

class MySQLV1 {
  private readonly defaultConnectionKey = 'default';

  constructor(readonly engine: MySqlFamilyEngine = 'MySQL') { }
  private static readonly connections = new Map<string, { connection: MySqlConnection; config: MySqlConnectionOptions }>();

  async connect(config: MySqlConnectionInput, connectionKey?: string): Promise<MySqlConnection> {
    const key = this.getConnectionKey(connectionKey);
    if (MySQLV1.connections.has(key)) {
      await this.disconnect(key);
    }

    const normalizedConfig: MySqlConnectionOptions = {
      ...config,
      port:
        typeof config.port === 'number'
          ? config.port
          : config.port !== undefined
            ? Number.parseInt(String(config.port), 10)
            : undefined,
      connectTimeout: DB_CONNECT_TIMEOUT_MS,
      enableKeepAlive: true,
      keepAliveInitialDelay: DB_KEEP_ALIVE_DELAY_MS
    };

    try {
      const connection = await loadMySql().createConnection(normalizedConfig);

      watchConnectionFailures(connection, this.engine, () => {
        this.dropLostConnection(key, connection);
      });

      MySQLV1.connections.set(key, { connection, config: normalizedConfig });
      console.log(`Connected to ${this.engine} successfully`);
      return connection;
    } catch (error: unknown) {
      console.error(`Error connecting to ${this.engine}:`, error);
      throw error;
    }
  }

  private dropLostConnection(connectionKey: string, connection: MySqlConnection): void {
    if (MySQLV1.connections.get(connectionKey)?.connection === connection) {
      MySQLV1.connections.delete(connectionKey);
    }
  }

  private destroyQuietly(connection: MySqlConnection): void {
    try {
      connection.destroy();
    } catch (error: unknown) {
      console.warn(`Could not release the ${this.engine} connection:`, error);
    }
  }

  async disconnect(connectionKey?: string): Promise<void> {
    const key = this.getConnectionKey(connectionKey);
    const state = MySQLV1.connections.get(key);

    if (!state) {
      console.warn(`Not connected to ${this.engine}`);
      return;
    }

    MySQLV1.connections.delete(key);
    await closeWithin(() => state.connection.end(), this.engine, DB_CLOSE_TIMEOUT_MS)
      .finally(() => this.destroyQuietly(state.connection));
  }

  async executeQuery(
    query: string,
    params: readonly unknown[] = [],
    connectionKey?: string
  ): Promise<QueryRows> {
    const state = MySQLV1.connections.get(this.getConnectionKey(connectionKey));
    if (!state) {
      throw new Error(`Not connected to ${this.engine}.`);
    }

    try {
      const [rows] = await state.connection.execute<MySqlExecutionResult>(query, [
        ...params
      ]);

      return Array.isArray(rows) ? (rows as unknown as QueryRows) : [];
    } catch (error: unknown) {
      console.error('Error executing query:', error);
      throw error;
    }
  }

  async executeQueryWithColumns(
    query: string,
    params: readonly unknown[] = [],
    connectionKey?: string
  ): Promise<QueryRowsWithColumns> {
    const state = MySQLV1.connections.get(this.getConnectionKey(connectionKey));
    if (!state) {
      throw new Error(`Not connected to ${this.engine}.`);
    }

    try {
      const [rows, fields] = await state.connection.execute<MySqlExecutionResult>(query, [
        ...params
      ]);

      return {
        rows: Array.isArray(rows) ? (rows as unknown as QueryRows) : [],
        columns: normalizeColumnNames((fields ?? []).map((field) => field?.name))
      };
    } catch (error: unknown) {
      console.error('Error executing query:', error);
      throw error;
    }
  }

  getStatus(connectionKey?: string): ConnectionStatus {
    return MySQLV1.connections.has(this.getConnectionKey(connectionKey)) ? 'connected' : 'disconnected';
  }

  getConfig(connectionKey?: string): MySqlConnectionOptions {
    const state = MySQLV1.connections.get(this.getConnectionKey(connectionKey));
    if (!state) {
      throw new Error('No configuration available');
    }

    return state.config;
  }

  private getConnectionKey(connectionKey?: string): string {
    const key = connectionKey || this.defaultConnectionKey;
    if (this.engine === 'MySQL') return key;

    const prefix = `${this.engine}:`;
    return key.startsWith(prefix) ? key : `${prefix}${key}`;
  }
}

export default MySQLV1;
