import MySQLV1, { type MySqlFamilyEngine } from '../../../models/mysql/mysql5.js';
import { getErrorMessage } from '../../../utils/errors.js';

import type {
  ConnectionServiceResult,
  DatabaseConnectionConfig
} from '../../../types.js';

export class SMySQLV1 {
  constructor(private readonly engine: MySqlFamilyEngine = 'MySQL') { }

  async testConnection(
    config: DatabaseConnectionConfig,
    connectionKey?: string
  ): Promise<ConnectionServiceResult> {
    const db = new MySQLV1(this.engine);

    try {
      await db.connect(config, connectionKey);
      await db.disconnect(connectionKey);
      return { success: true, message: 'Connection successfully established!' };
    } catch (error: unknown) {
      console.error('Error to connect:', error);
      await db.disconnect(connectionKey);
      return {
        success: false,
        message: `Failed to connect to ${this.engine}`,
        error: getErrorMessage(error)
      };
    }
  }

  async connection(
    config: DatabaseConnectionConfig,
    connectionKey?: string
  ): Promise<ConnectionServiceResult> {
    const db = new MySQLV1(this.engine);

    try {
      await db.connect(config, connectionKey);
      return { success: true, message: 'Connection successfully established!' };
    } catch (error: unknown) {
      console.error('Error to connect:', error);
      return {
        success: false,
        message: `Failed to connect to ${this.engine}`,
        error: getErrorMessage(error)
      };
    }
  }
}

export default new SMySQLV1();
