import OracleV1 from '../../../models/oracle/oracle-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';
import { groupDatabaseObjects, toIndexDatabaseObject, toNamedDatabaseObject } from '../../../utils/database-objects.js';
import { quoteIdentifier } from '../../../utils/sql-identifiers.js';

import type {
  DatabaseObject,
  DatabaseObjectsResult,
  QueryRow,
  TableColumn,
  TableColumnsResult,
  TableDDLResult,
  TableMetadataRowsResult
} from '../../../types.js';

type OracleObjectType =
  | 'table'
  | 'view'
  | 'materialized_view'
  | 'procedure'
  | 'function'
  | 'package'
  | 'trigger'
  | 'sequence'
  | 'synonym'
  | 'type';

type NamedObjectRow = QueryRow & { name: string; type: OracleObjectType; table_name?: string };
type IndexRow = QueryRow & { index_name: string; table_name: string; index_type?: string };
type ColumnRow = QueryRow & TableColumn;
type TableLikeObjectRow = QueryRow & {
  schema_name: string;
  name: string;
  type: 'table' | 'view' | 'materialized_view';
};
type ObjectLocationRow = QueryRow & { schema_name: string; name: string; object_type: string };

const CURRENT_SCHEMA = `SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')`;

const METADATA_TYPES: Record<string, string> = {
  table: 'TABLE',
  view: 'VIEW',
  materialized_view: 'MATERIALIZED_VIEW',
  procedure: 'PROCEDURE',
  function: 'FUNCTION',
  package: 'PACKAGE',
  trigger: 'TRIGGER',
  sequence: 'SEQUENCE',
  synonym: 'SYNONYM',
  type: 'TYPE',
  index: 'INDEX'
};

const SOURCE_TYPES: Record<string, string[]> = {
  procedure: ['PROCEDURE'],
  function: ['FUNCTION'],
  package: ['PACKAGE', 'PACKAGE BODY'],
  trigger: ['TRIGGER'],
  type: ['TYPE', 'TYPE BODY']
};

const CHARACTER_TYPES = ['VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'VARCHAR'];
const BINARY_LENGTH_TYPES = ['RAW', 'UROWID'];

class ListObjectsOracleV1 {
  private readonly db = new OracleV1();

  async listDatabaseObjects(connectionKey?: string): Promise<DatabaseObjectsResult> {
    try {
      const tables = (await this.db.executeQuery(`
        SELECT t.TABLE_NAME AS "name", 'table' AS "type"
        FROM ALL_TABLES t
        WHERE t.OWNER = ${CURRENT_SCHEMA}
          AND t.NESTED = 'NO'
          AND t.SECONDARY = 'N'
          AND (t.IOT_TYPE IS NULL OR t.IOT_TYPE = 'IOT')
          AND t.TABLE_NAME NOT LIKE 'BIN$%'
          AND NOT EXISTS (
            SELECT 1
            FROM ALL_MVIEWS m
            WHERE m.OWNER = t.OWNER
              AND m.MVIEW_NAME = t.TABLE_NAME
          )
        ORDER BY t.TABLE_NAME
      `, [], connectionKey)) as NamedObjectRow[];

      const objects = (await this.db.executeQuery(`
        SELECT
          o.OBJECT_NAME AS "name",
          CASE o.OBJECT_TYPE
            WHEN 'VIEW' THEN 'view'
            WHEN 'MATERIALIZED VIEW' THEN 'materialized_view'
            WHEN 'PROCEDURE' THEN 'procedure'
            WHEN 'FUNCTION' THEN 'function'
            WHEN 'PACKAGE' THEN 'package'
            WHEN 'SEQUENCE' THEN 'sequence'
            WHEN 'SYNONYM' THEN 'synonym'
            ELSE 'type'
          END AS "type"
        FROM ALL_OBJECTS o
        WHERE o.OWNER = ${CURRENT_SCHEMA}
          AND o.OBJECT_TYPE IN ('VIEW', 'MATERIALIZED VIEW', 'PROCEDURE', 'FUNCTION', 'PACKAGE', 'SEQUENCE', 'SYNONYM', 'TYPE')
          AND o.OBJECT_NAME NOT LIKE 'BIN$%'
          AND o.SECONDARY = 'N'
        ORDER BY o.OBJECT_NAME
      `, [], connectionKey)) as NamedObjectRow[];

      const triggers = (await this.db.executeQuery(`
        SELECT TRIGGER_NAME AS "name", TABLE_NAME AS "table_name", 'trigger' AS "type"
        FROM ALL_TRIGGERS
        WHERE OWNER = ${CURRENT_SCHEMA}
          AND TRIGGER_NAME NOT LIKE 'BIN$%'
        ORDER BY TABLE_NAME, TRIGGER_NAME
      `, [], connectionKey)) as NamedObjectRow[];

      const indexes = await this.listIndexes(connectionKey);

      const data: DatabaseObject[] = [
        ...tables.map((object, index) => toNamedDatabaseObject(object, 'table', index)),
        ...objects.map((object, index) => toNamedDatabaseObject(object, object.type, index)),
        ...triggers.map((object, index) => toNamedDatabaseObject(object, 'trigger', index, String(object.table_name || ''))),
        ...indexes.map((object, index) => toIndexDatabaseObject(object, index))
      ];

      return { success: true, data, ...groupDatabaseObjects(data) };
    } catch (error: unknown) {
      console.error('Error listing database objects in Oracle:', error);
      return {
        success: false,
        message: 'Error occurred while listing database objects.',
        error: getErrorMessage(error)
      };
    }
  }

  async listTableObjects(connectionKey?: string, schemaName?: string): Promise<DatabaseObjectsResult> {
    try {
      const objects = (await this.db.executeQuery(`
        SELECT "name", "type"
        FROM (
          SELECT t.TABLE_NAME AS "name", 'table' AS "type"
          FROM ALL_TABLES t
          WHERE t.OWNER = COALESCE(:1, ${CURRENT_SCHEMA})
            AND t.NESTED = 'NO'
            AND t.SECONDARY = 'N'
            AND (t.IOT_TYPE IS NULL OR t.IOT_TYPE = 'IOT')
            AND t.TABLE_NAME NOT LIKE 'BIN$%'
            AND NOT EXISTS (
              SELECT 1
              FROM ALL_MVIEWS m
              WHERE m.OWNER = t.OWNER
                AND m.MVIEW_NAME = t.TABLE_NAME
            )
          UNION ALL
          SELECT VIEW_NAME AS "name", 'view' AS "type"
          FROM ALL_VIEWS
          WHERE OWNER = COALESCE(:2, ${CURRENT_SCHEMA})
          UNION ALL
          SELECT MVIEW_NAME AS "name", 'view' AS "type"
          FROM ALL_MVIEWS
          WHERE OWNER = COALESCE(:3, ${CURRENT_SCHEMA})
        ) objects
        ORDER BY "name"
      `, [schemaName || null, schemaName || null, schemaName || null], connectionKey)) as NamedObjectRow[];

      const data: DatabaseObject[] = objects.map((object, index) =>
        toNamedDatabaseObject(object, object.type === 'view' ? 'view' : 'table', index)
      );

      return { success: true, data, ...groupDatabaseObjects(data) };
    } catch (error: unknown) {
      console.error('Error listing table objects in Oracle:', error);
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
      const object = await this.resolveTableLikeObject(tableName, connectionKey, schemaName);
      if (!object) {
        return { success: true, data: [] };
      }

      const columns = await this.loadObjectColumns(object, connectionKey);

      return {
        success: true,
        data: columns.map((column) => this.toColumnMetadata(column, object.type))
      };
    } catch (error: unknown) {
      console.error('Error listing table columns in Oracle:', error);
      return {
        success: false,
        message: 'Error occurred while listing table columns.',
        error: getErrorMessage(error)
      };
    }
  }

  async tableKeys(tableName: string, connectionKey?: string): Promise<TableMetadataRowsResult> {
    try {
      const object = await this.resolveTableLikeObject(tableName, connectionKey);
      if (!object || object.type === 'view') {
        return { success: true, data: [] };
      }

      const keys = (await this.db.executeQuery(
        `
          SELECT
            c.CONSTRAINT_NAME AS "name",
            CASE c.CONSTRAINT_TYPE
              WHEN 'P' THEN 'PRIMARY KEY'
              WHEN 'U' THEN 'UNIQUE'
              WHEN 'R' THEN 'FOREIGN KEY'
              ELSE 'CONSTRAINT'
            END AS "type",
            cc.COLUMN_NAME AS "column_name",
            cc.POSITION AS "ordinal_position",
            rc.TABLE_NAME AS "referenced_table",
            rcc.COLUMN_NAME AS "referenced_column"
          FROM ALL_CONSTRAINTS c
          INNER JOIN ALL_CONS_COLUMNS cc
            ON cc.OWNER = c.OWNER
            AND cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
            AND cc.TABLE_NAME = c.TABLE_NAME
          LEFT JOIN ALL_CONSTRAINTS rc
            ON rc.OWNER = c.R_OWNER
            AND rc.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME
          LEFT JOIN ALL_CONS_COLUMNS rcc
            ON rcc.OWNER = rc.OWNER
            AND rcc.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
            AND rcc.POSITION = cc.POSITION
          WHERE c.OWNER = :1
            AND c.TABLE_NAME = :2
            AND c.CONSTRAINT_TYPE IN ('P', 'U', 'R')
          ORDER BY c.CONSTRAINT_TYPE, c.CONSTRAINT_NAME, cc.POSITION
        `,
        [object.schema_name, object.name],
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
      const object = await this.resolveTableLikeObject(tableName, connectionKey);
      if (!object || object.type === 'view') {
        return { success: true, data: [] };
      }

      const indexes = (await this.db.executeQuery(
        `
          SELECT
            i.INDEX_NAME AS "name",
            i.INDEX_TYPE AS "index_type",
            i.UNIQUENESS AS "uniqueness",
            ic.COLUMN_NAME AS "column_name",
            ic.COLUMN_POSITION AS "ordinal_position",
            ic.DESCEND AS "sort_order"
          FROM ALL_INDEXES i
          LEFT JOIN ALL_IND_COLUMNS ic
            ON ic.INDEX_OWNER = i.OWNER
            AND ic.INDEX_NAME = i.INDEX_NAME
          WHERE i.TABLE_OWNER = :1
            AND i.TABLE_NAME = :2
            AND i.INDEX_TYPE <> 'LOB'
          ORDER BY i.INDEX_NAME, ic.COLUMN_POSITION
        `,
        [object.schema_name, object.name],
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
      const object = await this.resolveTableLikeObject(tableName, connectionKey);
      if (!object) {
        return { success: true, ddl: '' };
      }

      const metadataDDL = await this.loadMetadataDDL(object.type, object.name, object.schema_name, connectionKey);
      if (metadataDDL) {
        return { success: true, ddl: metadataDDL };
      }

      if (object.type === 'view' || object.type === 'materialized_view') {
        return { success: true, ddl: await this.buildViewDDL(object, connectionKey) };
      }

      return { success: true, ddl: await this.buildTableDDL(object, connectionKey) };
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
      const location = await this.resolveObject(procedureName, ['PROCEDURE', 'FUNCTION', 'PACKAGE'], connectionKey);
      if (!location) {
        return { success: true, ddl: '' };
      }

      const type = location.object_type.toLowerCase();
      return { success: true, ddl: await this.loadSourceObjectDDL(type, location, connectionKey) };
    } catch (error: unknown) {
      return {
        success: false,
        message: 'Error occurred while loading procedure DDL.',
        error: getErrorMessage(error)
      };
    }
  }

  async objectDDL(
    object: { name: string; type: string; table?: string },
    connectionKey?: string
  ): Promise<TableDDLResult> {
    const type = String(object.type || '').toLowerCase();

    if (type === 'table' || type === 'view' || type === 'materialized_view') {
      return this.tableDDL(object.name, connectionKey);
    }

    if (!METADATA_TYPES[type]) {
      return { success: false, message: `Oracle does not support exporting ${object.type} through this provider.` };
    }

    try {
      const objectType = type === 'index' ? 'INDEX' : METADATA_TYPES[type].replace('_', ' ');
      const location = await this.resolveObject(object.name, [objectType], connectionKey);
      if (!location) {
        return { success: true, ddl: '' };
      }

      if (SOURCE_TYPES[type]) {
        return { success: true, ddl: await this.loadSourceObjectDDL(type, location, connectionKey) };
      }

      const metadataDDL = await this.loadMetadataDDL(type, location.name, location.schema_name, connectionKey);
      if (metadataDDL) {
        return { success: true, ddl: metadataDDL };
      }

      if (type === 'sequence') {
        return { success: true, ddl: await this.buildSequenceDDL(location, connectionKey) };
      }

      if (type === 'synonym') {
        return { success: true, ddl: await this.buildSynonymDDL(location, connectionKey) };
      }

      return { success: true, ddl: '' };
    } catch (error: unknown) {
      return {
        success: false,
        message: `Error occurred while loading ${object.type} DDL.`,
        error: getErrorMessage(error)
      };
    }
  }

  private async loadSourceObjectDDL(
    type: string,
    location: ObjectLocationRow,
    connectionKey?: string
  ): Promise<string> {
    const metadataDDL = await this.loadMetadataDDL(type, location.name, location.schema_name, connectionKey);
    if (metadataDDL) {
      return metadataDDL;
    }

    return this.buildSourceDDL(type, location, connectionKey);
  }

  private async loadMetadataDDL(
    type: string,
    name: string,
    schemaName: string,
    connectionKey?: string
  ): Promise<string> {
    const metadataType = METADATA_TYPES[type];
    if (!metadataType) {
      return '';
    }

    try {
      await this.configureMetadataTransform(connectionKey);
      const rows = (await this.db.executeQuery(
        `SELECT DBMS_METADATA.GET_DDL(:1, :2, :3) AS "ddl" FROM DUAL`,
        [metadataType, name, schemaName],
        connectionKey
      )) as QueryRow[];

      return String(rows[0]?.['ddl'] || '').trim();
    } catch (error: unknown) {
      console.warn('Could not load Oracle DDL with DBMS_METADATA:', getErrorMessage(error));
      return '';
    }
  }

  private async configureMetadataTransform(connectionKey?: string): Promise<void> {
    await this.db.executeQuery(
      `
        BEGIN
          DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'SEGMENT_ATTRIBUTES', FALSE);
          DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'STORAGE', FALSE);
          DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'SQLTERMINATOR', TRUE);
          DBMS_METADATA.SET_TRANSFORM_PARAM(DBMS_METADATA.SESSION_TRANSFORM, 'PRETTY', TRUE);
        END;
      `,
      [],
      connectionKey
    );
  }

  private async buildSourceDDL(type: string, location: ObjectLocationRow, connectionKey?: string): Promise<string> {
    const sourceTypes = SOURCE_TYPES[type] || [location.object_type];
    const sections: string[] = [];

    for (const sourceType of sourceTypes) {
      const rows = (await this.db.executeQuery(
        `
          SELECT TEXT AS "text"
          FROM ALL_SOURCE
          WHERE OWNER = :1
            AND NAME = :2
            AND TYPE = :3
          ORDER BY LINE
        `,
        [location.schema_name, location.name, sourceType],
        connectionKey
      )) as QueryRow[];
      const source = rows.map((row) => String(row['text'] ?? '')).join('').trim();

      if (source) {
        sections.push(`CREATE OR REPLACE ${source}\n/`);
      }
    }

    return sections.join('\n\n');
  }

  private async buildViewDDL(object: TableLikeObjectRow, connectionKey?: string): Promise<string> {
    const isMaterialized = object.type === 'materialized_view';
    const rows = (await this.db.executeQuery(
      isMaterialized
        ? `SELECT QUERY AS "definition" FROM ALL_MVIEWS WHERE OWNER = :1 AND MVIEW_NAME = :2`
        : `SELECT TEXT AS "definition" FROM ALL_VIEWS WHERE OWNER = :1 AND VIEW_NAME = :2`,
      [object.schema_name, object.name],
      connectionKey
    )) as QueryRow[];
    const definition = String(rows[0]?.['definition'] || '').trim();
    if (!definition) {
      return '';
    }

    const keyword = isMaterialized ? 'MATERIALIZED VIEW' : 'OR REPLACE VIEW';
    return `CREATE ${keyword} ${this.qualifiedName(object.schema_name, object.name)} AS\n${definition.replace(/;\s*$/, '')};`;
  }

  private async buildTableDDL(object: TableLikeObjectRow, connectionKey?: string): Promise<string> {
    const columns = await this.loadObjectColumns(object, connectionKey);
    const columnLines = columns.map((column) => {
      const type = this.formatColumnType(column);
      const defaultValue = String(column['default_value'] ?? '').trim();
      const nullable = column['nullable'] === 'N' ? ' NOT NULL' : '';
      return `  ${quoteIdentifier(String(column['name']))} ${type}${defaultValue ? ` DEFAULT ${defaultValue}` : ''}${nullable}`;
    });

    return `CREATE TABLE ${this.qualifiedName(object.schema_name, object.name)} (\n${columnLines.join(',\n')}\n);`;
  }

  private async buildSequenceDDL(location: ObjectLocationRow, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          MIN_VALUE AS "min_value",
          MAX_VALUE AS "max_value",
          INCREMENT_BY AS "increment_by",
          CYCLE_FLAG AS "cycle_flag",
          ORDER_FLAG AS "order_flag",
          CACHE_SIZE AS "cache_size",
          LAST_NUMBER AS "last_number"
        FROM ALL_SEQUENCES
        WHERE SEQUENCE_OWNER = :1
          AND SEQUENCE_NAME = :2
      `,
      [location.schema_name, location.name],
      connectionKey
    )) as QueryRow[];
    const row = rows[0];
    if (!row) {
      return '';
    }

    return [
      `CREATE SEQUENCE ${this.qualifiedName(location.schema_name, location.name)}`,
      `START WITH ${row['last_number']}`,
      `INCREMENT BY ${row['increment_by']}`,
      `MINVALUE ${row['min_value']}`,
      `MAXVALUE ${row['max_value']}`,
      row['cycle_flag'] === 'Y' ? 'CYCLE' : 'NOCYCLE',
      Number(row['cache_size'] || 0) > 0 ? `CACHE ${row['cache_size']}` : 'NOCACHE',
      row['order_flag'] === 'Y' ? 'ORDER' : 'NOORDER'
    ].join('\n  ') + ';';
  }

  private async buildSynonymDDL(location: ObjectLocationRow, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT TABLE_OWNER AS "target_owner", TABLE_NAME AS "target_name", DB_LINK AS "db_link"
        FROM ALL_SYNONYMS
        WHERE OWNER = :1
          AND SYNONYM_NAME = :2
      `,
      [location.schema_name, location.name],
      connectionKey
    )) as QueryRow[];
    const row = rows[0];
    if (!row) {
      return '';
    }

    const target = [row['target_owner'], row['target_name']]
      .filter(Boolean)
      .map((part) => quoteIdentifier(String(part)))
      .join('.');
    const dbLink = row['db_link'] ? `@${String(row['db_link'])}` : '';

    return `CREATE OR REPLACE SYNONYM ${this.qualifiedName(location.schema_name, location.name)} FOR ${target}${dbLink};`;
  }

  private async resolveObject(
    objectName: string,
    objectTypes: string[],
    connectionKey?: string
  ): Promise<ObjectLocationRow | null> {
    const [exactName, upperName] = this.buildLookupNames(objectName);
    if (!exactName) {
      return null;
    }

    const typePlaceholders = objectTypes.map((_type, index) => `:${index + 3}`).join(', ');
    const orderPlaceholder = `:${objectTypes.length + 3}`;
    const rows = (await this.db.executeQuery(
      `
        SELECT "schema_name", "name", "object_type"
        FROM (
          SELECT OWNER AS "schema_name", OBJECT_NAME AS "name", OBJECT_TYPE AS "object_type"
          FROM ALL_OBJECTS
          WHERE OWNER = ${CURRENT_SCHEMA}
            AND OBJECT_NAME IN (:1, :2)
            AND OBJECT_TYPE IN (${typePlaceholders})
          ORDER BY CASE WHEN OBJECT_NAME = ${orderPlaceholder} THEN 0 ELSE 1 END
        )
        WHERE ROWNUM = 1
      `,
      [exactName, upperName, ...objectTypes, exactName],
      connectionKey
    )) as ObjectLocationRow[];

    return rows[0] || null;
  }

  private async resolveTableLikeObject(
    tableName: string,
    connectionKey?: string,
    schemaName?: string
  ): Promise<TableLikeObjectRow | null> {
    const [exactName, upperName] = this.buildLookupNames(tableName);
    if (!exactName) {
      return null;
    }

    const schema = schemaName || null;
    const rows = (await this.db.executeQuery(
      `
        SELECT "schema_name", "name", "type"
        FROM (
          SELECT "schema_name", "name", "type"
          FROM (
            SELECT OWNER AS "schema_name", MVIEW_NAME AS "name", 'materialized_view' AS "type", 0 AS "priority"
            FROM ALL_MVIEWS
            WHERE OWNER = COALESCE(:1, ${CURRENT_SCHEMA})
              AND MVIEW_NAME IN (:2, :3)
            UNION ALL
            SELECT OWNER AS "schema_name", TABLE_NAME AS "name", 'table' AS "type", 1 AS "priority"
            FROM ALL_TABLES
            WHERE OWNER = COALESCE(:4, ${CURRENT_SCHEMA})
              AND TABLE_NAME IN (:5, :6)
            UNION ALL
            SELECT OWNER AS "schema_name", VIEW_NAME AS "name", 'view' AS "type", 2 AS "priority"
            FROM ALL_VIEWS
            WHERE OWNER = COALESCE(:7, ${CURRENT_SCHEMA})
              AND VIEW_NAME IN (:8, :9)
          ) objects
          ORDER BY CASE WHEN "name" = :10 THEN 0 ELSE 1 END, "priority"
        )
        WHERE ROWNUM = 1
      `,
      [schema, exactName, upperName, schema, exactName, upperName, schema, exactName, upperName, exactName],
      connectionKey
    )) as TableLikeObjectRow[];

    return rows[0] || null;
  }

  private async loadObjectColumns(object: TableLikeObjectRow, connectionKey?: string): Promise<ColumnRow[]> {
    return (await this.db.executeQuery(
      `
        SELECT
          c.TABLE_NAME AS "object_name",
          c.COLUMN_NAME AS "name",
          c.DATA_TYPE AS "data_type",
          c.DATA_LENGTH AS "length",
          c.CHAR_LENGTH AS "char_length",
          c.CHAR_USED AS "char_used",
          c.DATA_PRECISION AS "precision",
          c.DATA_SCALE AS "scale",
          c.NULLABLE AS "nullable",
          c.DATA_DEFAULT AS "default_value",
          cc.COMMENTS AS "comment",
          c.COLUMN_ID AS "ordinal_position"
        FROM ALL_TAB_COLUMNS c
        LEFT JOIN ALL_COL_COMMENTS cc
          ON cc.OWNER = c.OWNER
          AND cc.TABLE_NAME = c.TABLE_NAME
          AND cc.COLUMN_NAME = c.COLUMN_NAME
        WHERE c.OWNER = :1
          AND c.TABLE_NAME = :2
        ORDER BY c.COLUMN_ID
      `,
      [object.schema_name, object.name],
      connectionKey
    )) as ColumnRow[];
  }

  private toColumnMetadata(column: QueryRow, objectType: TableLikeObjectRow['type']): TableColumn {
    return {
      name: String(column['name'] || ''),
      type: this.formatColumnType(column),
      data_type: column['data_type'],
      length: column['length'],
      precision: column['precision'],
      scale: column['scale'],
      is_nullable: column['nullable'] === 'N' ? 'NO' : 'YES',
      default_value: typeof column['default_value'] === 'string' ? column['default_value'].trim() : column['default_value'],
      comment: column['comment'],
      ordinal_position: column['ordinal_position'],
      object_type: objectType === 'table' ? 'table' : 'view'
    };
  }

  private formatColumnType(column: QueryRow): string {
    const dataType = String(column['data_type'] || '');
    const precision = column['precision'];
    const scale = column['scale'];

    if (CHARACTER_TYPES.includes(dataType)) {
      const usesChars = column['char_used'] === 'C' && !dataType.startsWith('N');
      const length = dataType.startsWith('N') || usesChars ? column['char_length'] : column['length'];
      return `${dataType}(${length}${usesChars ? ' CHAR' : ''})`;
    }

    if (BINARY_LENGTH_TYPES.includes(dataType) && column['length']) {
      return `${dataType}(${column['length']})`;
    }

    if (dataType === 'NUMBER' && precision !== null && precision !== undefined) {
      return Number(scale || 0) > 0 ? `NUMBER(${precision}, ${scale})` : `NUMBER(${precision})`;
    }

    if (dataType === 'NUMBER' && Number(scale) === 0) {
      return 'INTEGER';
    }

    if (dataType === 'FLOAT' && precision) {
      return `FLOAT(${precision})`;
    }

    return dataType;
  }

  private qualifiedName(schemaName: string, name: string): string {
    return `${quoteIdentifier(schemaName)}.${quoteIdentifier(name)}`;
  }

  private buildLookupNames(name: string): [string, string] {
    const exactName = String(name || '').trim().replace(/^"(.*)"$/, '$1');
    return [exactName, exactName.toUpperCase()];
  }

  private async listIndexes(connectionKey?: string): Promise<IndexRow[]> {
    try {
      return (await this.db.executeQuery(`
        SELECT
          INDEX_NAME AS "index_name",
          TABLE_NAME AS "table_name",
          INDEX_TYPE AS "index_type"
        FROM ALL_INDEXES
        WHERE OWNER = ${CURRENT_SCHEMA}
          AND INDEX_TYPE <> 'LOB'
          AND INDEX_NAME NOT LIKE 'BIN$%'
        ORDER BY TABLE_NAME, INDEX_NAME
      `, [], connectionKey)) as IndexRow[];
    } catch (error: unknown) {
      console.warn('Could not list Oracle indexes:', getErrorMessage(error));
      return [];
    }
  }
}

export default new ListObjectsOracleV1();
