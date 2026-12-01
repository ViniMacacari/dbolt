import OracleV1 from '../../../models/oracle/oracle-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';

import type {
  DatabaseSchemaListResult,
  QueryRow
} from '../../../types.js';

type SchemaRow = QueryRow & { schema_name: string };
type DatabaseRow = QueryRow & { database_name: string; current_schema: string };

const ORACLE_SYSTEM_SCHEMAS = [
  'ANONYMOUS', 'APEX_PUBLIC_USER', 'APPQOSSYS', 'AUDSYS', 'CTXSYS', 'DBSFWUSER', 'DBSNMP', 'DIP',
  'DVF', 'DVSYS', 'EXFSYS', 'FLOWS_FILES', 'GGSYS', 'GSMADMIN_INTERNAL', 'GSMCATUSER', 'GSMUSER',
  'LBACSYS', 'MDDATA', 'MDSYS', 'MGMT_VIEW', 'OJVMSYS', 'OLAPSYS', 'ORACLE_OCM', 'ORDDATA',
  'ORDPLUGINS', 'ORDSYS', 'OUTLN', 'OWBSYS', 'REMOTE_SCHEDULER_AGENT', 'SI_INFORMTN_SCHEMA',
  'SPATIAL_CSW_ADMIN_USR', 'SPATIAL_WFS_ADMIN_USR', 'SYS', 'SYS$UMF', 'SYSBACKUP', 'SYSDG',
  'SYSKM', 'SYSMAN', 'SYSRAC', 'SYSTEM', 'TSMSYS', 'WMSYS', 'XDB', 'XS$NULL'
];

class LSOracleV1 {
  private readonly db = new OracleV1();

  async listDatabasesAndSchemas(connectionKey?: string): Promise<DatabaseSchemaListResult> {
    if (this.db.getStatus(connectionKey) !== 'connected') {
      return {
        success: false,
        message: 'No active connection. Ensure the database is connected before querying.'
      };
    }

    try {
      const [databaseRow] = (await this.db.executeQuery(`
        SELECT
          SYS_CONTEXT('USERENV', 'DB_NAME') AS "database_name",
          SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA') AS "current_schema"
        FROM DUAL
      `, [], connectionKey)) as DatabaseRow[];
      const schemas = await this.listSchemas(connectionKey);
      const currentSchema = String(databaseRow?.current_schema || '');

      if (currentSchema && !schemas.includes(currentSchema)) {
        schemas.push(currentSchema);
        schemas.sort((left, right) => left.localeCompare(right));
      }

      return {
        success: true,
        data: [
          {
            database: String(databaseRow?.database_name || 'Oracle'),
            schemas
          }
        ]
      };
    } catch (error: unknown) {
      console.error('Error in listSchemas:', error);
      return {
        success: false,
        message: 'Error occurred while listing schemas.',
        error: getErrorMessage(error)
      };
    }
  }

  private async listSchemas(connectionKey?: string): Promise<string[]> {
    try {
      const rows = (await this.db.executeQuery(`
        SELECT USERNAME AS "schema_name"
        FROM ALL_USERS
        WHERE ORACLE_MAINTAINED = 'N'
        ORDER BY USERNAME
      `, [], connectionKey)) as SchemaRow[];

      return rows.map((row) => row.schema_name);
    } catch {
      const placeholders = ORACLE_SYSTEM_SCHEMAS.map((_schema, index) => `:${index + 1}`).join(', ');
      const rows = (await this.db.executeQuery(`
        SELECT USERNAME AS "schema_name"
        FROM ALL_USERS
        WHERE USERNAME NOT IN (${placeholders})
          AND USERNAME NOT LIKE 'APEX\\_%' ESCAPE '\\'
        ORDER BY USERNAME
      `, ORACLE_SYSTEM_SCHEMAS, connectionKey)) as SchemaRow[];

      return rows.map((row) => row.schema_name);
    }
  }
}

export default LSOracleV1;
