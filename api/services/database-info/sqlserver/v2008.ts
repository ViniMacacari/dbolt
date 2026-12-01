import { loadMssql } from '../../../utils/database-drivers.js';

import SQLServerV1 from '../../../models/sqlserver/v2008.js';
import SSSQLServerV1 from '../../schemas/sqlserver/v2008.js';
import { getErrorMessage } from '../../../utils/errors.js';
import { groupDatabaseObjects, toIndexDatabaseObject, toNamedDatabaseObject } from '../../../utils/database-objects.js';
import { quoteIdentifier } from '../../../utils/sql-identifiers.js';

import type {
  DatabaseObject,
  DatabaseObjectsResult,
  QueryRow,
  SqlServerQueryParameter,
  TableColumn,
  TableColumnsResult,
  TableDDLResult,
  TableMetadataRowsResult
} from '../../../types.js';

type NamedObjectRow = QueryRow & {
  name: string;
  type: 'table' | 'view' | 'procedure' | 'function' | 'trigger' | 'sequence' | 'synonym' | 'type';
  table_name?: string;
};
type IndexRow = QueryRow & { index_name: string; table_name: string; index_type: string };
type ColumnRow = QueryRow & TableColumn;
type TableLikeObjectRow = QueryRow & {
  object_id: number | string;
  schema_name: string;
  name: string;
  object_type: 'table' | 'view';
};

class ListObjectsSQLServerV1 {
  private readonly db = new SQLServerV1();

  async listDatabaseObjects(connectionKey?: string): Promise<DatabaseObjectsResult> {
    try {
      const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
      if (!selectedSchema.success) {
        throw new Error(selectedSchema.message);
      }

      const parameters: SqlServerQueryParameter[] = [
        { name: 'schemaName', type: loadMssql().NVarChar, value: selectedSchema.schema }
      ];

      const objects = (await this.db.executeQuery(`
        SELECT
            o.name,
            CASE
              WHEN o.type = 'U' THEN 'table'
              WHEN o.type = 'V' THEN 'view'
              WHEN o.type IN ('P', 'PC') THEN 'procedure'
              WHEN o.type IN ('FN', 'IF', 'TF', 'FS', 'FT') THEN 'function'
              ELSE 'trigger'
            END AS type,
            OBJECT_NAME(o.parent_object_id) AS table_name
        FROM sys.objects o
        WHERE o.schema_id = SCHEMA_ID(@schemaName)
          AND o.type IN ('U', 'V', 'P', 'PC', 'FN', 'IF', 'TF', 'FS', 'FT', 'TR', 'TA')
          AND o.is_ms_shipped = 0
        ORDER BY
          CASE
            WHEN o.type = 'U' THEN 0
            WHEN o.type = 'V' THEN 1
            WHEN o.type IN ('P', 'PC', 'FN', 'IF', 'TF', 'FS', 'FT') THEN 2
            ELSE 3
          END,
          o.name
      `, parameters, connectionKey)) as NamedObjectRow[];

      const indexes = await this.listSchemaIndexes(parameters, connectionKey);
      const additionalObjects = await this.listAdditionalSchemaObjects(parameters, connectionKey);

      const data: DatabaseObject[] = [
        ...objects.map((object, index) =>
          toNamedDatabaseObject(object, object.type, index, String(object.table_name || ''))
        ),
        ...additionalObjects.map((object, index) => toNamedDatabaseObject(object, object.type, index)),
        ...indexes.map((object, index) => toIndexDatabaseObject(object, index))
      ];

      return { success: true, data, ...groupDatabaseObjects(data) };
    } catch (error: unknown) {
      console.error('Error listing database objects:', error);
      return {
        success: false,
        message: 'Error occurred while listing database objects.',
        error: getErrorMessage(error)
      };
    }
  }

  async listTableObjects(connectionKey?: string, schemaName?: string): Promise<DatabaseObjectsResult> {
    try {
      let metadataSchema = schemaName;
      if (!metadataSchema) {
        const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
        if (!selectedSchema.success) {
          throw new Error(selectedSchema.message);
        }
        metadataSchema = selectedSchema.schema;
      }

      const parameters: SqlServerQueryParameter[] = [
        { name: 'schemaName', type: loadMssql().NVarChar, value: metadataSchema }
      ];

      const objects = (await this.db.executeQuery(`
        SELECT
            o.name,
            CASE WHEN o.type = 'V' THEN 'view' ELSE 'table' END AS type
        FROM sys.objects o
        WHERE o.schema_id = SCHEMA_ID(@schemaName)
          AND o.type IN ('U', 'V')
          AND o.is_ms_shipped = 0
        ORDER BY o.name
      `, parameters, connectionKey)) as NamedObjectRow[];

      const data: DatabaseObject[] = objects.map((object, index) =>
        toNamedDatabaseObject(object, object.type === 'view' ? 'view' : 'table', index)
      );

      return { success: true, data, ...groupDatabaseObjects(data) };
    } catch (error: unknown) {
      console.error('Error listing table objects:', error);
      return {
        success: false,
        message: 'Error occurred while listing table objects.',
        error: getErrorMessage(error)
      };
    }
  }

  async tableColumns(
    tableName: string,
    connectionKey?: string,
    schemaName?: string
  ): Promise<TableColumnsResult> {
    try {
      let metadataSchema = schemaName;
      if (!metadataSchema) {
        const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
        if (!selectedSchema.success) {
          throw new Error(selectedSchema.message);
        }
        metadataSchema = selectedSchema.schema;
      }

      const object = await this.resolveTableLikeObject(tableName, metadataSchema, connectionKey);
      if (!object) {
        return { success: true, data: [] };
      }

      const columns = await this.loadObjectColumns(object, connectionKey);

      return {
        success: true,
        data: columns.map((column) => this.toColumnMetadata(column, object.object_type))
      };
    } catch (error: unknown) {
      console.error('Error listing table columns:', error);
      return {
        success: false,
        message: 'Error occurred while listing table columns.',
        error: getErrorMessage(error)
      };
    }
  }

  async tableKeys(tableName: string, connectionKey?: string): Promise<TableMetadataRowsResult> {
    try {
      const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
      if (!selectedSchema.success) {
        throw new Error(selectedSchema.message);
      }

      const parameters: SqlServerQueryParameter[] = [
        { name: 'tableName', type: loadMssql().NVarChar, value: tableName },
        { name: 'schemaName', type: loadMssql().NVarChar, value: selectedSchema.schema }
      ];
      const keys = (await this.db.executeQuery(
        `
          SELECT
            tc.CONSTRAINT_NAME AS name,
            tc.CONSTRAINT_TYPE AS type,
            kcu.COLUMN_NAME AS column_name,
            kcu.ORDINAL_POSITION AS ordinal_position
          FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
          LEFT JOIN INFORMATION_SCHEMA.KEY_COLUMN_USAGE kcu
            ON kcu.CONSTRAINT_SCHEMA = tc.CONSTRAINT_SCHEMA
            AND kcu.CONSTRAINT_NAME = tc.CONSTRAINT_NAME
            AND kcu.TABLE_SCHEMA = tc.TABLE_SCHEMA
            AND kcu.TABLE_NAME = tc.TABLE_NAME
          WHERE tc.TABLE_SCHEMA = @schemaName
            AND tc.TABLE_NAME = @tableName
          ORDER BY tc.CONSTRAINT_TYPE, tc.CONSTRAINT_NAME, kcu.ORDINAL_POSITION
        `,
        parameters,
        connectionKey
      )) as QueryRow[];

      return { success: true, data: keys };
    } catch (error: unknown) {
      return {
        success: false,
        message: 'Error occurred while listing table keys.',
        error: getErrorMessage(error)
      };
    }
  }

  async tableIndexes(tableName: string, connectionKey?: string): Promise<TableMetadataRowsResult> {
    try {
      const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
      if (!selectedSchema.success) {
        throw new Error(selectedSchema.message);
      }

      const indexes = (await this.db.executeQuery(
        `
          SELECT
            i.name AS name,
            i.type_desc AS index_type,
            i.is_unique,
            i.is_primary_key,
            c.name AS column_name,
            ic.key_ordinal AS ordinal_position
          FROM sys.indexes i
          INNER JOIN sys.objects o ON i.object_id = o.object_id
          INNER JOIN sys.schemas s ON o.schema_id = s.schema_id
          LEFT JOIN sys.index_columns ic ON i.object_id = ic.object_id AND i.index_id = ic.index_id
          LEFT JOIN sys.columns c ON ic.object_id = c.object_id AND ic.column_id = c.column_id
          WHERE s.name = @schemaName
            AND o.name = @tableName
            AND o.type IN ('U', 'V')
            AND i.index_id > 0
            AND i.name IS NOT NULL
          ORDER BY i.name, ic.key_ordinal
        `,
        [
          { name: 'tableName', type: loadMssql().NVarChar, value: tableName },
          { name: 'schemaName', type: loadMssql().NVarChar, value: selectedSchema.schema }
        ],
        connectionKey
      )) as QueryRow[];

      return { success: true, data: indexes };
    } catch (error: unknown) {
      return {
        success: false,
        message: 'Error occurred while listing table indexes.',
        error: getErrorMessage(error)
      };
    }
  }

  async tableDDL(tableName: string, connectionKey?: string): Promise<TableDDLResult> {
    try {
      const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
      if (!selectedSchema.success) {
        throw new Error(selectedSchema.message);
      }

      const object = await this.resolveTableLikeObject(tableName, selectedSchema.schema, connectionKey);
      if (!object) {
        return { success: true, ddl: '' };
      }

      if (object.object_type === 'view') {
        const rows = (await this.db.executeQuery(
          `
            SELECT m.definition AS ddl
            FROM sys.sql_modules m
            INNER JOIN sys.objects o ON o.object_id = m.object_id
            WHERE o.object_id = @objectId
              AND o.type = 'V'
          `,
          [{ name: 'objectId', type: loadMssql().Int, value: Number(object.object_id) }],
          connectionKey
        )) as QueryRow[];

        return {
          success: true,
          ddl: this.formatSQLServerViewDDL(object, String(rows[0]?.['ddl'] || ''))
        };
      }

      const columns = (await this.loadObjectColumns(object, connectionKey)) as QueryRow[];
      const columnLines = columns.map((column) => {
        const type = this.formatSQLServerColumnType(column);
        const identity = this.isSQLServerIdentity(column['is_identity'])
          ? ` IDENTITY(${column['identity_seed'] ?? 1}, ${column['identity_increment'] ?? 1})`
          : '';
        const nullable = this.isSQLServerNullable(column['is_nullable']) ? ' NULL' : ' NOT NULL';
        const defaultValue = column['column_default'] ? ` DEFAULT ${String(column['column_default'])}` : '';
        return `  ${quoteIdentifier(String(column['name']))} ${type}${identity}${defaultValue}${nullable}`;
      });
      const ddl = `CREATE TABLE ${quoteIdentifier(object.schema_name)}.${quoteIdentifier(object.name)} (\n${columnLines.join(',\n')}\n);`;

      return { success: true, ddl };
    } catch (error: unknown) {
      return {
        success: false,
        message: 'Error occurred while loading table DDL.',
        error: getErrorMessage(error)
      };
    }
  }

  async procedureDDL(procedureName: string, connectionKey?: string): Promise<TableDDLResult> {
    try {
      const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
      if (!selectedSchema.success) {
        throw new Error(selectedSchema.message);
      }

      const parameters: SqlServerQueryParameter[] = [
        { name: 'procedureName', type: loadMssql().NVarChar, value: procedureName },
        { name: 'schemaName', type: loadMssql().NVarChar, value: selectedSchema.schema }
      ];
      const rows = (await this.db.executeQuery(
        `
          SELECT m.definition AS ddl
          FROM sys.sql_modules m
          INNER JOIN sys.objects o ON o.object_id = m.object_id
          INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
          WHERE s.name = @schemaName
            AND o.name = @procedureName
            AND o.type IN ('P', 'PC', 'FN', 'IF', 'TF', 'FS', 'FT')
        `,
        parameters,
        connectionKey
      )) as QueryRow[];
      const ddl = String(rows[0]?.['ddl'] || '');

      return { success: true, ddl };
    } catch (error: unknown) {
      return {
        success: false,
        message: 'Error occurred while loading procedure DDL.',
        error: getErrorMessage(error)
      };
    }
  }

  private formatSQLServerColumnType(column: QueryRow): string {
    const dataType = String(column['data_type'] || '');
    const characterLength = column['character_maximum_length'];
    if (characterLength && ['char', 'varchar', 'nchar', 'nvarchar', 'binary', 'varbinary'].includes(dataType)) {
      return `${dataType}(${Number(characterLength) === -1 ? 'MAX' : characterLength})`;
    }

    if (column['numeric_precision'] && ['decimal', 'numeric'].includes(dataType)) {
      return `${dataType}(${column['numeric_precision']}, ${column['numeric_scale'] || 0})`;
    }

    return dataType;
  }

  private async resolveTableLikeObject(
    tableName: string,
    schemaName: string,
    connectionKey?: string
  ): Promise<TableLikeObjectRow | null> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          o.object_id,
          s.name AS schema_name,
          o.name,
          CASE WHEN o.type = 'V' THEN 'view' ELSE 'table' END AS object_type
        FROM sys.objects o
        INNER JOIN sys.schemas s ON s.schema_id = o.schema_id
        WHERE s.name = @schemaName
          AND o.name = @tableName
          AND o.type IN ('U', 'V')
        ORDER BY CASE WHEN o.type = 'U' THEN 0 ELSE 1 END
      `,
      [
        { name: 'tableName', type: loadMssql().NVarChar, value: tableName },
        { name: 'schemaName', type: loadMssql().NVarChar, value: schemaName }
      ],
      connectionKey
    )) as TableLikeObjectRow[];

    return rows[0] || null;
  }

  private async listSchemaIndexes(
    parameters: SqlServerQueryParameter[],
    connectionKey?: string
  ): Promise<IndexRow[]> {
    try {
      return (await this.db.executeQuery(`
        SELECT
            i.name AS index_name,
            o.name AS table_name,
            i.type_desc AS index_type,
            'index' AS type
        FROM sys.indexes i
        INNER JOIN sys.objects o ON o.object_id = i.object_id
        WHERE o.schema_id = SCHEMA_ID(@schemaName)
          AND o.type IN ('U', 'V')
          AND o.is_ms_shipped = 0
          AND i.index_id > 0
          AND i.name IS NOT NULL
        ORDER BY o.name, i.name
      `, parameters, connectionKey)) as IndexRow[];
    } catch (error: unknown) {
      console.warn('Could not list SQL Server indexes while loading schema objects:', getErrorMessage(error));
      return [];
    }
  }

  async objectDDL(
    object: { name: string; type: string; table?: string },
    connectionKey?: string
  ): Promise<TableDDLResult> {
    if (object.type === 'procedure' || object.type === 'function') {
      return this.procedureDDL(object.name, connectionKey);
    }

    try {
      const selectedSchema = await SSSQLServerV1.getSelectedSchema(connectionKey);
      if (!selectedSchema.success) throw new Error(selectedSchema.message);
      const parameters: SqlServerQueryParameter[] = [
        { name: 'objectName', type: loadMssql().NVarChar, value: object.name },
        { name: 'schemaName', type: loadMssql().NVarChar, value: selectedSchema.schema }
      ];

      if (object.type === 'trigger') {
        const rows = (await this.db.executeQuery(
          `
            SELECT m.definition AS ddl
            FROM sys.sql_modules m
            INNER JOIN sys.objects o ON o.object_id = m.object_id
            WHERE o.schema_id = SCHEMA_ID(@schemaName)
              AND o.name = @objectName
              AND o.type IN ('TR', 'TA')
          `,
          parameters,
          connectionKey
        )) as QueryRow[];
        return { success: true, ddl: String(rows[0]?.['ddl'] || '') };
      }

      if (object.type === 'synonym') {
        const rows = (await this.db.executeQuery(
          `
            SELECT base_object_name
            FROM sys.synonyms
            WHERE schema_id = SCHEMA_ID(@schemaName)
              AND name = @objectName
          `,
          parameters,
          connectionKey
        )) as QueryRow[];
        const target = String(rows[0]?.['base_object_name'] || '');
        const qualified = `${quoteIdentifier(selectedSchema.schema)}.${quoteIdentifier(object.name)}`;
        return { success: true, ddl: target ? `CREATE SYNONYM ${qualified} FOR ${target}` : '' };
      }

      if (object.type === 'sequence') {
        const rows = (await this.db.executeQuery(
          `
            SELECT TYPE_NAME(user_type_id) AS data_type, start_value, increment,
                   minimum_value, maximum_value, is_cycling, cache_size
            FROM sys.sequences
            WHERE schema_id = SCHEMA_ID(@schemaName)
              AND name = @objectName
          `,
          parameters,
          connectionKey
        )) as QueryRow[];
        const row = rows[0];
        if (!row) return { success: true, ddl: '' };
        const qualified = `${quoteIdentifier(selectedSchema.schema)}.${quoteIdentifier(object.name)}`;
        const ddl = [
          `CREATE SEQUENCE ${qualified} AS ${row['data_type']}`,
          `START WITH ${row['start_value']}`,
          `INCREMENT BY ${row['increment']}`,
          `MINVALUE ${row['minimum_value']}`,
          `MAXVALUE ${row['maximum_value']}`,
          this.isSQLServerIdentity(row['is_cycling']) ? 'CYCLE' : 'NO CYCLE',
          Number(row['cache_size'] || 0) > 0 ? `CACHE ${row['cache_size']}` : 'NO CACHE'
        ].join('\n  ');
        return { success: true, ddl };
      }

      if (object.type === 'type') {
        const rows = (await this.db.executeQuery(
          `
            SELECT t.user_type_id, t.is_table_type, TYPE_NAME(t.system_type_id) AS data_type,
                   CASE WHEN TYPE_NAME(t.system_type_id) IN ('nchar', 'nvarchar') AND t.max_length > 0
                        THEN t.max_length / 2 ELSE t.max_length END AS character_maximum_length,
                   t.precision AS numeric_precision, t.scale AS numeric_scale, t.is_nullable
            FROM sys.types t
            INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
            WHERE s.name = @schemaName
              AND t.name = @objectName
              AND t.is_user_defined = 1
          `,
          parameters,
          connectionKey
        )) as QueryRow[];
        const typeRow = rows[0];
        if (!typeRow) return { success: true, ddl: '' };
        const qualified = `${quoteIdentifier(selectedSchema.schema)}.${quoteIdentifier(object.name)}`;

        if (!this.isSQLServerIdentity(typeRow['is_table_type'])) {
          const baseType = this.formatSQLServerColumnType(typeRow);
          const nullable = this.isSQLServerNullable(typeRow['is_nullable']) ? ' NULL' : ' NOT NULL';
          return { success: true, ddl: `CREATE TYPE ${qualified} FROM ${baseType}${nullable}` };
        }

        const columnRows = (await this.db.executeQuery(
          `
            SELECT c.name, bt.name AS data_type,
                   CASE WHEN bt.name IN ('nchar', 'nvarchar') AND c.max_length > 0
                        THEN c.max_length / 2 ELSE c.max_length END AS character_maximum_length,
                   c.precision AS numeric_precision, c.scale AS numeric_scale, c.is_nullable
            FROM sys.table_types tt
            INNER JOIN sys.columns c ON c.object_id = tt.type_table_object_id
            INNER JOIN sys.types bt ON bt.user_type_id = c.user_type_id
            WHERE tt.user_type_id = @typeId
            ORDER BY c.column_id
          `,
          [{ name: 'typeId', type: loadMssql().Int, value: Number(typeRow['user_type_id']) }],
          connectionKey
        )) as QueryRow[];
        const columns = columnRows.map((column) =>
          `  ${quoteIdentifier(String(column['name']))} ${this.formatSQLServerColumnType(column)}` +
          (this.isSQLServerNullable(column['is_nullable']) ? ' NULL' : ' NOT NULL')
        );
        return { success: true, ddl: `CREATE TYPE ${qualified} AS TABLE (\n${columns.join(',\n')}\n)` };
      }

      return { success: false, message: `SQL Server does not support exporting ${object.type} through this provider.` };
    } catch (error: unknown) {
      return {
        success: false,
        message: `Error occurred while loading ${object.type} DDL.`,
        error: getErrorMessage(error)
      };
    }
  }

  private async listAdditionalSchemaObjects(
    parameters: SqlServerQueryParameter[],
    connectionKey?: string
  ): Promise<NamedObjectRow[]> {
    const queries = [
      `
        SELECT name, 'synonym' AS type
        FROM sys.synonyms
        WHERE schema_id = SCHEMA_ID(@schemaName)
        ORDER BY name
      `,
      `
        SELECT t.name, 'type' AS type
        FROM sys.types t
        INNER JOIN sys.schemas s ON s.schema_id = t.schema_id
        WHERE s.name = @schemaName
          AND t.is_user_defined = 1
        ORDER BY t.name
      `,
      `
        SELECT name, 'sequence' AS type
        FROM sys.sequences
        WHERE schema_id = SCHEMA_ID(@schemaName)
        ORDER BY name
      `
    ];
    const objects: NamedObjectRow[] = [];

    for (const query of queries) {
      try {
        objects.push(...await this.db.executeQuery(query, parameters, connectionKey) as NamedObjectRow[]);
      } catch (error: unknown) {
        console.warn('Could not list an optional SQL Server object type:', getErrorMessage(error));
      }
    }

    return objects;
  }

  private async loadObjectColumns(object: TableLikeObjectRow, connectionKey?: string): Promise<ColumnRow[]> {
    return (await this.db.executeQuery(
      `
        SELECT
          c.name AS name,
          t.name AS data_type,
          CASE
            WHEN t.name IN ('nchar', 'nvarchar') AND c.max_length > 0 THEN c.max_length / 2
            ELSE c.max_length
          END AS character_maximum_length,
          c.precision AS numeric_precision,
          c.scale AS numeric_scale,
          c.is_nullable,
          dc.definition AS column_default,
          c.collation_name,
          c.is_identity,
          identity_columns.seed_value AS identity_seed,
          identity_columns.increment_value AS identity_increment,
          c.is_computed,
          cc.definition AS computed_definition,
          ep.value AS description,
          c.column_id AS ordinal_position
        FROM sys.columns c
        INNER JOIN sys.types t ON t.user_type_id = c.user_type_id
        LEFT JOIN sys.default_constraints dc ON dc.object_id = c.default_object_id
        LEFT JOIN sys.computed_columns cc
          ON cc.object_id = c.object_id
          AND cc.column_id = c.column_id
        LEFT JOIN sys.identity_columns identity_columns
          ON identity_columns.object_id = c.object_id
          AND identity_columns.column_id = c.column_id
        LEFT JOIN sys.extended_properties ep
          ON ep.major_id = c.object_id
          AND ep.minor_id = c.column_id
          AND ep.name = 'MS_Description'
        WHERE c.object_id = @objectId
        ORDER BY c.column_id
      `,
      [{ name: 'objectId', type: loadMssql().Int, value: Number(object.object_id) }],
      connectionKey
    )) as ColumnRow[];
  }

  private toColumnMetadata(column: QueryRow, objectType: TableLikeObjectRow['object_type']): TableColumn {
    return {
      name: String(column['name'] || ''),
      type: this.formatSQLServerColumnType(column),
      data_type: column['data_type'],
      character_maximum_length: column['character_maximum_length'],
      numeric_precision: column['numeric_precision'],
      numeric_scale: column['numeric_scale'],
      is_nullable: column['is_nullable'],
      column_default: column['column_default'],
      collation_name: column['collation_name'],
      is_identity: column['is_identity'],
      identity_seed: column['identity_seed'],
      identity_increment: column['identity_increment'],
      is_computed: column['is_computed'],
      computed_definition: column['computed_definition'],
      description: column['description'],
      ordinal_position: column['ordinal_position'],
      object_type: objectType
    };
  }

  private formatSQLServerViewDDL(object: TableLikeObjectRow, definition: string): string {
    const trimmed = definition.trim();
    if (!trimmed) {
      return '';
    }

    if (/^create\s+(or\s+alter\s+)?view\b/i.test(trimmed)) {
      return trimmed;
    }

    return `CREATE VIEW ${quoteIdentifier(object.schema_name)}.${quoteIdentifier(object.name)} AS\n${trimmed}`;
  }

  private isSQLServerNullable(value: QueryRow[keyof QueryRow]): boolean {
    return value === true || value === 1 || value === 'YES' || value === 'true';
  }

  private isSQLServerIdentity(value: QueryRow[keyof QueryRow]): boolean {
    return value === true || value === 1 || value === 'true';
  }
}

export default new ListObjectsSQLServerV1();
