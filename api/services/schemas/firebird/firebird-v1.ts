import FirebirdV1 from '../../../models/firebird/firebird-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';

import type {
  SchemaChangeResult,
  SelectedSchemaResult
} from '../../../types.js';

export const FIREBIRD_DEFAULT_SCHEMA = 'PUBLIC';

export function getFirebirdDatabaseLabel(databasePath?: string): string {
  const value = String(databasePath || '').trim();
  const fileName = value.split(/[\\/]/).pop() || value;

  return fileName || 'Firebird';
}

class SSchemaFirebirdV1 {
  private readonly db = new FirebirdV1();

  async getSelectedDatabase(connectionKey?: string): Promise<SelectedSchemaResult> {
    try {
      const config = this.db.getConfig(connectionKey);
      return {
        success: true,
        database: getFirebirdDatabaseLabel(config.databasePath),
        schema: FIREBIRD_DEFAULT_SCHEMA
      };
    } catch (error: unknown) {
      throw new Error(`Not connected to Firebird: ${getErrorMessage(error)}`);
    }
  }

  async setDatabase(_databaseName: string, connectionKey?: string): Promise<SchemaChangeResult> {
    try {
      const currentDatabase = await this.getSelectedDatabase(connectionKey);
      return {
        success: true,
        message: 'Firebird database is already selected',
        currentDatabase: currentDatabase.success
          ? { database: currentDatabase.database, schema: currentDatabase.schema }
          : undefined
      };
    } catch (error: unknown) {
      throw new Error(`Failed to set Firebird database: ${getErrorMessage(error)}`);
    }
  }
}

export default new SSchemaFirebirdV1();
