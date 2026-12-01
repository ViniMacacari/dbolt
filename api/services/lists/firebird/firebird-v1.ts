import FirebirdV1 from '../../../models/firebird/firebird-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';
import { getFirebirdDatabaseLabel, FIREBIRD_DEFAULT_SCHEMA } from '../../schemas/firebird/firebird-v1.js';

import type { DatabaseSchemaListResult } from '../../../types.js';

class LSFirebirdV1 {
  private readonly db = new FirebirdV1();

  async listDatabasesAndSchemas(connectionKey?: string): Promise<DatabaseSchemaListResult> {
    if (this.db.getStatus(connectionKey) !== 'connected') {
      return {
        success: false,
        message: 'No active connection. Ensure the database is connected before querying.'
      };
    }

    try {
      return {
        success: true,
        data: [
          {
            database: getFirebirdDatabaseLabel(this.db.getConfig(connectionKey).databasePath),
            schemas: [FIREBIRD_DEFAULT_SCHEMA]
          }
        ]
      };
    } catch (error: unknown) {
      console.error('Error in listDatabasesAndSchemas:', error);
      return {
        success: false,
        message: 'Error occurred while listing Firebird databases.',
        error: getErrorMessage(error)
      };
    }
  }
}

export default LSFirebirdV1;
