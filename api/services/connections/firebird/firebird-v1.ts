import FirebirdV1 from '../../../models/firebird/firebird-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';

import type {
  ConnectionServiceResult,
  FirebirdConnectionConfig
} from '../../../types.js';

class SFirebirdV1 {
  async testConnection(
    config: FirebirdConnectionConfig,
    connectionKey?: string
  ): Promise<ConnectionServiceResult> {
    const db = new FirebirdV1();
    const key = connectionKey || `firebird-test-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

    try {
      await db.connect(config, key);
      await db.disconnect(key);
      return { success: true, message: 'Connection successfully established!' };
    } catch (error: unknown) {
      console.error('Error to connect:', error);
      return {
        success: false,
        message: 'Failed to connect to Firebird',
        error: getErrorMessage(error)
      };
    }
  }

  async connection(
    config: FirebirdConnectionConfig,
    connectionKey?: string
  ): Promise<ConnectionServiceResult> {
    const db = new FirebirdV1();

    try {
      await db.connect(config, connectionKey);
      return { success: true, message: 'Connection successfully established!' };
    } catch (error: unknown) {
      console.error('Error to connect:', error);
      return {
        success: false,
        message: 'Failed to connect to Firebird',
        error: getErrorMessage(error)
      };
    }
  }
}

export default new SFirebirdV1();
