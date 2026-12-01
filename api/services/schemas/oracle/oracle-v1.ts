import OracleV1 from '../../../models/oracle/oracle-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';
import { normalizeIdentifier, quoteSafeIdentifier } from '../../../utils/sql-identifiers.js';

import type {
  ConnectionServiceResult,
  QueryRow,
  SelectedSchemaResult
} from '../../../types.js';

type CurrentSchemaRow = QueryRow & { database_name: string; schema_name: string };
type SchemaExistsRow = QueryRow & { schema_name: string };

class SSchemaOracleV1 {
  private readonly db = new OracleV1();

  async getSelectedSchema(connectionKey?: string): Promise<SelectedSchemaResult> {
    try {
      const result = (await this.db.executeQuery(
        `
          SELECT
            SYS_CONTEXT('USERENV', 'DB_NAME') AS "database_name",
            SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS "schema_name"
          FROM DUAL
        `,
        [],
        connectionKey
      )) as CurrentSchemaRow[];

      return {
        success: true,
        database: String(result[0]?.database_name || 'Oracle'),
        schema: String(result[0]?.schema_name || '')
      };
    } catch {
      throw new Error('Not connected to Oracle');
    }
  }

  async setSchema(schemaName: string, connectionKey?: string): Promise<ConnectionServiceResult> {
    try {
      const normalizedSchemaName = normalizeIdentifier(schemaName, 'Schema name');
      const schemaExists = (await this.db.executeQuery(
        `
          SELECT USERNAME AS "schema_name"
          FROM ALL_USERS
          WHERE USERNAME = :1
        `,
        [normalizedSchemaName],
        connectionKey
      )) as SchemaExistsRow[];

      if (schemaExists.length === 0) {
        throw new Error(`Schema "${normalizedSchemaName}" does not exist`);
      }

      await this.db.executeQuery(
        `ALTER SESSION SET CURRENT_SCHEMA = ${quoteSafeIdentifier(normalizedSchemaName, '"', 'Schema name')}`,
        [],
        connectionKey
      );

      return { success: true, message: `Schema changed to ${normalizedSchemaName}` };
    } catch (error: unknown) {
      throw new Error(`Failed to set schema: ${getErrorMessage(error)}`);
    }
  }
}

export default new SSchemaOracleV1();
