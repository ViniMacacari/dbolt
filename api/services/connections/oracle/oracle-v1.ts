import OracleV1 from '../../../models/oracle/oracle-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';

import type {
  ConnectionServiceResult,
  OracleConnectionConfig
} from '../../../types.js';

class SOracleV1 {
  async testConnection(
    config: OracleConnectionConfig,
    connectionKey?: string
  ): Promise<ConnectionServiceResult> {
    const db = new OracleV1();
    const key = connectionKey || `oracle-test-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    try {
      await db.connect(config, key);
      await db.disconnect(key);
      return { success: true, message: 'Connection successfully established!' };
    } catch (error: unknown) {
      console.error('Error to connect:', error);
      return {
        success: false,
        message: 'Failed to connect to Oracle',
        error: getErrorMessage(error)
      };
    }
  }

  async connection(
    config: OracleConnectionConfig,
    connectionKey?: string
  ): Promise<ConnectionServiceResult> {
    const db = new OracleV1();

    try {
      await db.connect(config, connectionKey);
      return { success: true, message: 'Connection successfully established!' };
    } catch (error: unknown) {
      console.error('Error to connect:', error);
      return {
        success: false,
        message: 'Failed to connect to Oracle',
        error: getErrorMessage(error)
      };
    }
  }
}

export default new SOracleV1();
