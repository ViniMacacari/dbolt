import FirebirdV1 from '../../../models/firebird/firebird-v1.js';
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

type FirebirdObjectType = 'table' | 'view' | 'procedure' | 'function' | 'package' | 'trigger' | 'sequence' | 'domain';
type NamedObjectRow = QueryRow & { name: string; table_name?: string };
type IndexRow = QueryRow & { index_name: string; table_name: string; index_type?: string };
type TableLikeObjectRow = QueryRow & { name: string; type: 'table' | 'view' };

const SYSTEM_FILTER = 'COALESCE(RDB$SYSTEM_FLAG, 0) = 0';

const FIELD_TYPE_COLUMNS = `
  f.RDB$FIELD_TYPE AS "field_type",
  f.RDB$FIELD_SUB_TYPE AS "field_sub_type",
  f.RDB$FIELD_LENGTH AS "field_length",
  f.RDB$CHARACTER_LENGTH AS "character_length",
  f.RDB$FIELD_PRECISION AS "field_precision",
  f.RDB$FIELD_SCALE AS "field_scale"
`;

const INTEGER_DEFAULT_PRECISION: Record<number, number> = { 7: 4, 8: 9, 16: 18, 26: 38 };

const SIMPLE_FIELD_TYPES: Record<number, string> = {
  7: 'SMALLINT',
  8: 'INTEGER',
  10: 'FLOAT',
  12: 'DATE',
  13: 'TIME',
  16: 'BIGINT',
  23: 'BOOLEAN',
  24: 'DECFLOAT(16)',
  25: 'DECFLOAT(34)',
  26: 'INT128',
  27: 'DOUBLE PRECISION',
  28: 'TIME WITH TIME ZONE',
  29: 'TIMESTAMP WITH TIME ZONE',
  35: 'TIMESTAMP'
};

const TRIGGER_ACTIONS: Record<number, string> = { 1: 'INSERT', 2: 'UPDATE', 3: 'DELETE' };

const DATABASE_TRIGGER_EVENTS: Record<number, string> = {
  8192: 'ON CONNECT',
  8193: 'ON DISCONNECT',
  8194: 'ON TRANSACTION START',
  8195: 'ON TRANSACTION COMMIT',
  8196: 'ON TRANSACTION ROLLBACK'
};

export function formatFirebirdFieldType(row: QueryRow): string {
  const type = Number(row['field_type']);
  const subType = Number(row['field_sub_type'] || 0);
  const scale = -Number(row['field_scale'] || 0);

  if (INTEGER_DEFAULT_PRECISION[type] && (subType === 1 || subType === 2 || scale > 0)) {
    const precision = Number(row['field_precision'] || 0) || INTEGER_DEFAULT_PRECISION[type];
    return `${subType === 2 ? 'DECIMAL' : 'NUMERIC'}(${precision}, ${scale})`;
  }

  if (type === 14 || type === 37) {
    const length = Number(row['character_length'] || row['field_length'] || 0);
    return `${type === 14 ? 'CHAR' : 'VARCHAR'}(${length})`;
  }

  if (type === 261) {
    return subType === 1 ? 'BLOB SUB_TYPE TEXT' : 'BLOB';
  }

  return SIMPLE_FIELD_TYPES[type] || 'UNKNOWN';
}

export function describeFirebirdTriggerType(triggerType: number): string {
  if (DATABASE_TRIGGER_EVENTS[triggerType]) {
    return DATABASE_TRIGGER_EVENTS[triggerType];
  }

  if (triggerType >= 8192) {
    return '';
  }

  const timing = ((triggerType + 1) & 1) === 0 ? 'BEFORE' : 'AFTER';
  const actions = [1, 2, 3]
    .map((slot) => TRIGGER_ACTIONS[((triggerType + 1) >> (slot * 2 - 1)) & 3])
    .filter(Boolean);

  return `${timing} ${actions.join(' OR ')}`;
}

class ListObjectsFirebirdV1 {
  private readonly db = new FirebirdV1();

  async listDatabaseObjects(connectionKey?: string): Promise<DatabaseObjectsResult> {
    try {
      const tables = await this.listNames(`
        SELECT TRIM(RDB$RELATION_NAME) AS "name"
        FROM RDB$RELATIONS
        WHERE ${SYSTEM_FILTER} AND RDB$VIEW_BLR IS NULL
        ORDER BY 1
      `, connectionKey);
      const views = await this.listNames(`
        SELECT TRIM(RDB$RELATION_NAME) AS "name"
        FROM RDB$RELATIONS
        WHERE ${SYSTEM_FILTER} AND RDB$VIEW_BLR IS NOT NULL
        ORDER BY 1
      `, connectionKey);
      const procedures = await this.listStandaloneRoutines('RDB$PROCEDURES', 'RDB$PROCEDURE_NAME', connectionKey);
      const functions = await this.listStandaloneRoutines('RDB$FUNCTIONS', 'RDB$FUNCTION_NAME', connectionKey);
      const packages = await this.listOptionalNames(`
        SELECT TRIM(RDB$PACKAGE_NAME) AS "name"
        FROM RDB$PACKAGES
        WHERE ${SYSTEM_FILTER}
        ORDER BY 1
      `, connectionKey);
      const triggers = await this.listNames(`
        SELECT TRIM(t.RDB$TRIGGER_NAME) AS "name", TRIM(t.RDB$RELATION_NAME) AS "table_name"
        FROM RDB$TRIGGERS t
        WHERE COALESCE(t.RDB$SYSTEM_FLAG, 0) = 0
          AND NOT EXISTS (
            SELECT 1 FROM RDB$CHECK_CONSTRAINTS cc WHERE cc.RDB$TRIGGER_NAME = t.RDB$TRIGGER_NAME
          )
        ORDER BY t.RDB$RELATION_NAME, t.RDB$TRIGGER_NAME
      `, connectionKey);
      const sequences = await this.listNames(`
        SELECT TRIM(RDB$GENERATOR_NAME) AS "name"
        FROM RDB$GENERATORS
        WHERE ${SYSTEM_FILTER}
        ORDER BY 1
      `, connectionKey);
      const domains = await this.listNames(`
        SELECT TRIM(RDB$FIELD_NAME) AS "name"
        FROM RDB$FIELDS
        WHERE ${SYSTEM_FILTER} AND RDB$FIELD_NAME NOT STARTING WITH 'RDB$'
        ORDER BY 1
      `, connectionKey);
      const indexes = (await this.db.executeQuery(`
        SELECT
          TRIM(i.RDB$INDEX_NAME) AS "index_name",
          TRIM(i.RDB$RELATION_NAME) AS "table_name",
          CASE WHEN i.RDB$UNIQUE_FLAG = 1 THEN 'UNIQUE' ELSE 'INDEX' END AS "index_type"
        FROM RDB$INDICES i
        INNER JOIN RDB$RELATIONS r ON r.RDB$RELATION_NAME = i.RDB$RELATION_NAME
        WHERE COALESCE(i.RDB$SYSTEM_FLAG, 0) = 0
          AND COALESCE(r.RDB$SYSTEM_FLAG, 0) = 0
        ORDER BY i.RDB$RELATION_NAME, i.RDB$INDEX_NAME
      `, [], connectionKey)) as IndexRow[];

      const named = (rows: NamedObjectRow[], type: FirebirdObjectType) =>
        rows.map((object, index) => toNamedDatabaseObject(object, type, index, String(object.table_name || '')));

      const data: DatabaseObject[] = [
        ...named(tables, 'table'),
        ...named(views, 'view'),
        ...named(procedures, 'procedure'),
        ...named(functions, 'function'),
        ...named(packages, 'package'),
        ...named(triggers, 'trigger'),
        ...named(sequences, 'sequence'),
        ...named(domains, 'domain'),
        ...indexes.map((object, index) => toIndexDatabaseObject(object, index))
      ];

      return { success: true, data, ...groupDatabaseObjects(data) };
    } catch (error: unknown) {
      console.error('Error listing database objects in Firebird:', error);
      return {
        success: false,
        message: 'Error occurred while listing database objects.',
        error: getErrorMessage(error)
      };
    }
  }

  async listTableObjects(connectionKey?: string): Promise<DatabaseObjectsResult> {
    try {
      const objects = (await this.db.executeQuery(`
        SELECT
          TRIM(RDB$RELATION_NAME) AS "name",
          CASE WHEN RDB$VIEW_BLR IS NULL THEN 'table' ELSE 'view' END AS "type"
        FROM RDB$RELATIONS
        WHERE ${SYSTEM_FILTER}
        ORDER BY 1
      `, [], connectionKey)) as TableLikeObjectRow[];

      const data: DatabaseObject[] = objects.map((object, index) =>
        toNamedDatabaseObject(object, object.type === 'view' ? 'view' : 'table', index)
      );

      return { success: true, data, ...groupDatabaseObjects(data) };
    } catch (error: unknown) {
      console.error('Error listing table objects in Firebird:', error);
      return {
        success: false,
        message: 'Error occurred while listing table objects.',
        error: getErrorMessage(error)
      };
    }
  }

  async tableColumns(tableName: string, connectionKey?: string): Promise<TableColumnsResult> {
    try {
      const object = await this.resolveTableLikeObject(tableName, connectionKey);
      if (!object) {
        return { success: true, data: [] };
      }

      const columns = await this.loadColumns(object.name, connectionKey);

      return {
        success: true,
        data: columns.map((column) => this.toColumnMetadata(column, object.type))
      };
    } catch (error: unknown) {
      console.error('Error listing table columns in Firebird:', error);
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

      return { success: true, data: await this.loadKeys(object.name, connectionKey) };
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
            TRIM(i.RDB$INDEX_NAME) AS "name",
            CASE WHEN i.RDB$UNIQUE_FLAG = 1 THEN 'UNIQUE' ELSE 'INDEX' END AS "index_type",
            CASE WHEN i.RDB$INDEX_TYPE = 1 THEN 'DESC' ELSE 'ASC' END AS "sort_order",
            TRIM(s.RDB$FIELD_NAME) AS "column_name",
            s.RDB$FIELD_POSITION + 1 AS "ordinal_position",
            i.RDB$EXPRESSION_SOURCE AS "expression"
          FROM RDB$INDICES i
          LEFT JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = i.RDB$INDEX_NAME
          WHERE i.RDB$RELATION_NAME = ?
          ORDER BY i.RDB$INDEX_NAME, s.RDB$FIELD_POSITION
        `,
        [object.name],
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

      const ddl = object.type === 'view'
        ? await this.buildViewDDL(object.name, connectionKey)
        : await this.buildTableDDL(object.name, connectionKey);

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
      const procedureDDL = await this.buildProcedureDDL(procedureName, connectionKey);
      if (procedureDDL) {
        return { success: true, ddl: procedureDDL };
      }

      return { success: true, ddl: await this.buildFunctionDDL(procedureName, connectionKey) };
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

    if (type === 'table' || type === 'view') {
      return this.tableDDL(object.name, connectionKey);
    }

    try {
      const builders: Record<string, (name: string, key?: string) => Promise<string>> = {
        procedure: (name, key) => this.buildProcedureDDL(name, key),
        function: (name, key) => this.buildFunctionDDL(name, key),
        package: (name, key) => this.buildPackageDDL(name, key),
        trigger: (name, key) => this.buildTriggerDDL(name, key),
        sequence: (name, key) => this.buildSequenceDDL(name, key),
        domain: (name, key) => this.buildDomainDDL(name, key),
        index: (name, key) => this.buildIndexDDL(name, key)
      };
      const builder = builders[type];

      if (!builder) {
        return { success: false, message: `Firebird does not support exporting ${object.type} through this provider.` };
      }

      return { success: true, ddl: await builder(this.normalizeName(object.name), connectionKey) };
    } catch (error: unknown) {
      return {
        success: false,
        message: `Error occurred while loading ${object.type} DDL.`,
        error: getErrorMessage(error)
      };
    }
  }

  private async listNames(sql: string, connectionKey?: string): Promise<NamedObjectRow[]> {
    return (await this.db.executeQuery(sql, [], connectionKey)) as NamedObjectRow[];
  }

  private async listOptionalNames(sql: string, connectionKey?: string): Promise<NamedObjectRow[]> {
    try {
      return await this.listNames(sql, connectionKey);
    } catch {
      return [];
    }
  }

  private async listStandaloneRoutines(catalog: string, nameColumn: string, connectionKey?: string): Promise<NamedObjectRow[]> {
    try {
      return await this.listNames(`
        SELECT TRIM(${nameColumn}) AS "name"
        FROM ${catalog}
        WHERE ${SYSTEM_FILTER} AND RDB$PACKAGE_NAME IS NULL
        ORDER BY 1
      `, connectionKey);
    } catch {
      return this.listNames(`
        SELECT TRIM(${nameColumn}) AS "name"
        FROM ${catalog}
        WHERE ${SYSTEM_FILTER}
        ORDER BY 1
      `, connectionKey);
    }
  }

  private async resolveTableLikeObject(tableName: string, connectionKey?: string): Promise<TableLikeObjectRow | null> {
    const exactName = this.normalizeName(tableName);
    if (!exactName) {
      return null;
    }

    const rows = (await this.db.executeQuery(
      `
        SELECT
          TRIM(RDB$RELATION_NAME) AS "name",
          CASE WHEN RDB$VIEW_BLR IS NULL THEN 'table' ELSE 'view' END AS "type"
        FROM RDB$RELATIONS
        WHERE RDB$RELATION_NAME IN (?, ?)
        ORDER BY CASE WHEN RDB$RELATION_NAME = ? THEN 0 ELSE 1 END
      `,
      [exactName, exactName.toUpperCase(), exactName],
      connectionKey
    )) as TableLikeObjectRow[];

    return rows[0] || null;
  }

  private async loadColumns(relationName: string, connectionKey?: string): Promise<QueryRow[]> {
    return (await this.db.executeQuery(
      `
        SELECT
          TRIM(rf.RDB$FIELD_NAME) AS "name",
          TRIM(rf.RDB$FIELD_SOURCE) AS "field_source",
          ${FIELD_TYPE_COLUMNS},
          COALESCE(rf.RDB$NULL_FLAG, f.RDB$NULL_FLAG, 0) AS "not_null",
          COALESCE(rf.RDB$DEFAULT_SOURCE, f.RDB$DEFAULT_SOURCE) AS "default_source",
          f.RDB$COMPUTED_SOURCE AS "computed_source",
          rf.RDB$DESCRIPTION AS "comment",
          rf.RDB$FIELD_POSITION + 1 AS "ordinal_position"
        FROM RDB$RELATION_FIELDS rf
        INNER JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
        WHERE rf.RDB$RELATION_NAME = ?
        ORDER BY rf.RDB$FIELD_POSITION
      `,
      [relationName],
      connectionKey
    )) as QueryRow[];
  }

  private async loadKeys(relationName: string, connectionKey?: string): Promise<QueryRow[]> {
    return (await this.db.executeQuery(
      `
        SELECT
          TRIM(rc.RDB$CONSTRAINT_NAME) AS "name",
          TRIM(rc.RDB$CONSTRAINT_TYPE) AS "type",
          TRIM(s.RDB$FIELD_NAME) AS "column_name",
          s.RDB$FIELD_POSITION + 1 AS "ordinal_position",
          TRIM(refc.RDB$RELATION_NAME) AS "referenced_table",
          TRIM(refs.RDB$FIELD_NAME) AS "referenced_column",
          TRIM(ref.RDB$UPDATE_RULE) AS "update_rule",
          TRIM(ref.RDB$DELETE_RULE) AS "delete_rule"
        FROM RDB$RELATION_CONSTRAINTS rc
        INNER JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
        LEFT JOIN RDB$REF_CONSTRAINTS ref ON ref.RDB$CONSTRAINT_NAME = rc.RDB$CONSTRAINT_NAME
        LEFT JOIN RDB$RELATION_CONSTRAINTS refc ON refc.RDB$CONSTRAINT_NAME = ref.RDB$CONST_NAME_UQ
        LEFT JOIN RDB$INDEX_SEGMENTS refs
          ON refs.RDB$INDEX_NAME = refc.RDB$INDEX_NAME
          AND refs.RDB$FIELD_POSITION = s.RDB$FIELD_POSITION
        WHERE rc.RDB$RELATION_NAME = ?
          AND rc.RDB$CONSTRAINT_TYPE IN ('PRIMARY KEY', 'UNIQUE', 'FOREIGN KEY')
        ORDER BY rc.RDB$CONSTRAINT_TYPE, rc.RDB$CONSTRAINT_NAME, s.RDB$FIELD_POSITION
      `,
      [relationName],
      connectionKey
    )) as QueryRow[];
  }

  private toColumnMetadata(column: QueryRow, objectType: 'table' | 'view'): TableColumn {
    return {
      name: String(column['name'] || ''),
      type: formatFirebirdFieldType(column),
      data_type: formatFirebirdFieldType(column),
      domain: this.isUserDomain(column['field_source']) ? column['field_source'] : null,
      is_nullable: Number(column['not_null'] || 0) === 1 ? 'NO' : 'YES',
      default_value: this.stripDefaultKeyword(column['default_source']),
      computed: column['computed_source'] ?? null,
      comment: column['comment'] ?? null,
      ordinal_position: column['ordinal_position'],
      object_type: objectType
    };
  }

  private async buildTableDDL(relationName: string, connectionKey?: string): Promise<string> {
    const columns = await this.loadColumns(relationName, connectionKey);
    const keys = await this.loadKeys(relationName, connectionKey);

    const columnLines = columns.map((column) => {
      const name = quoteIdentifier(String(column['name']));
      if (column['computed_source']) {
        return `  ${name} COMPUTED BY ${String(column['computed_source']).trim()}`;
      }

      const type = this.isUserDomain(column['field_source'])
        ? quoteIdentifier(String(column['field_source']))
        : formatFirebirdFieldType(column);
      const defaultValue = String(column['default_source'] || '').trim();
      const notNull = Number(column['not_null'] || 0) === 1 ? ' NOT NULL' : '';

      return `  ${name} ${type}${defaultValue ? ` ${defaultValue}` : ''}${notNull}`;
    });

    const constraintLines = this.groupKeys(keys).map((key) => {
      const columnList = key.columns.map((column) => quoteIdentifier(column)).join(', ');
      const prefix = `  CONSTRAINT ${quoteIdentifier(key.name)} ${key.type} (${columnList})`;

      if (key.type !== 'FOREIGN KEY') {
        return prefix;
      }

      const referencedColumns = key.referencedColumns.map((column) => quoteIdentifier(column)).join(', ');
      const updateRule = key.updateRule && key.updateRule !== 'RESTRICT' ? ` ON UPDATE ${key.updateRule}` : '';
      const deleteRule = key.deleteRule && key.deleteRule !== 'RESTRICT' ? ` ON DELETE ${key.deleteRule}` : '';

      return `${prefix} REFERENCES ${quoteIdentifier(key.referencedTable)} (${referencedColumns})${updateRule}${deleteRule}`;
    });

    return `CREATE TABLE ${quoteIdentifier(relationName)} (\n${[...columnLines, ...constraintLines].join(',\n')}\n);`;
  }

  private groupKeys(keys: QueryRow[]): Array<{
    name: string;
    type: string;
    columns: string[];
    referencedTable: string;
    referencedColumns: string[];
    updateRule: string;
    deleteRule: string;
  }> {
    const groups = new Map<string, ReturnType<ListObjectsFirebirdV1['groupKeys']>[number]>();

    keys.forEach((key) => {
      const name = String(key['name'] || '');
      const group = groups.get(name) ?? {
        name,
        type: String(key['type'] || ''),
        columns: [],
        referencedTable: String(key['referenced_table'] || ''),
        referencedColumns: [],
        updateRule: String(key['update_rule'] || ''),
        deleteRule: String(key['delete_rule'] || '')
      };

      group.columns.push(String(key['column_name'] || ''));
      if (key['referenced_column']) {
        group.referencedColumns.push(String(key['referenced_column']));
      }

      groups.set(name, group);
    });

    return Array.from(groups.values());
  }

  private async buildViewDDL(viewName: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `SELECT RDB$VIEW_SOURCE AS "source" FROM RDB$RELATIONS WHERE RDB$RELATION_NAME = ?`,
      [viewName],
      connectionKey
    )) as QueryRow[];
    const source = String(rows[0]?.['source'] || '').trim();
    if (!source) {
      return '';
    }

    const columns = await this.loadColumns(viewName, connectionKey);
    const columnList = columns.map((column) => quoteIdentifier(String(column['name']))).join(', ');

    return `CREATE OR ALTER VIEW ${quoteIdentifier(viewName)} (${columnList}) AS\n${source.replace(/;\s*$/, '')};`;
  }

  private async buildProcedureDDL(procedureName: string, connectionKey?: string): Promise<string> {
    const name = this.normalizeName(procedureName);
    const rows = (await this.db.executeQuery(
      `
        SELECT TRIM(RDB$PROCEDURE_NAME) AS "name", RDB$PROCEDURE_SOURCE AS "source"
        FROM RDB$PROCEDURES
        WHERE RDB$PROCEDURE_NAME IN (?, ?)
        ORDER BY CASE WHEN RDB$PROCEDURE_NAME = ? THEN 0 ELSE 1 END
      `,
      [name, name.toUpperCase(), name],
      connectionKey
    )) as QueryRow[];
    const procedure = rows[0];
    if (!procedure) {
      return '';
    }

    const parameters = (await this.db.executeQuery(
      `
        SELECT
          TRIM(p.RDB$PARAMETER_NAME) AS "name",
          p.RDB$PARAMETER_TYPE AS "direction",
          TRIM(p.RDB$FIELD_SOURCE) AS "field_source",
          ${FIELD_TYPE_COLUMNS}
        FROM RDB$PROCEDURE_PARAMETERS p
        INNER JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = p.RDB$FIELD_SOURCE
        WHERE p.RDB$PROCEDURE_NAME = ?
        ORDER BY p.RDB$PARAMETER_TYPE, p.RDB$PARAMETER_NUMBER
      `,
      [procedure['name']],
      connectionKey
    )) as QueryRow[];

    const formatParameters = (direction: number) => parameters
      .filter((parameter) => Number(parameter['direction']) === direction)
      .map((parameter) => `  ${quoteIdentifier(String(parameter['name']))} ${this.formatParameterType(parameter)}`);
    const inputs = formatParameters(0);
    const outputs = formatParameters(1);

    return [
      `CREATE OR ALTER PROCEDURE ${quoteIdentifier(String(procedure['name']))}${inputs.length ? ` (\n${inputs.join(',\n')}\n)` : ''}`,
      outputs.length ? `RETURNS (\n${outputs.join(',\n')}\n)` : '',
      'AS',
      String(procedure['source'] || '').trim()
    ].filter(Boolean).join('\n');
  }

  private async buildFunctionDDL(functionName: string, connectionKey?: string): Promise<string> {
    const name = this.normalizeName(functionName);

    try {
      const rows = (await this.db.executeQuery(
        `
          SELECT
            TRIM(RDB$FUNCTION_NAME) AS "name",
            RDB$FUNCTION_SOURCE AS "source",
            RDB$RETURN_ARGUMENT AS "return_argument",
            TRIM(RDB$ENTRYPOINT) AS "entry_point",
            TRIM(RDB$MODULE_NAME) AS "module_name"
          FROM RDB$FUNCTIONS
          WHERE RDB$FUNCTION_NAME IN (?, ?)
          ORDER BY CASE WHEN RDB$FUNCTION_NAME = ? THEN 0 ELSE 1 END
        `,
        [name, name.toUpperCase(), name],
        connectionKey
      )) as QueryRow[];
      const fn = rows[0];
      if (!fn) {
        return '';
      }

      const argumentsRows = (await this.db.executeQuery(
        `
          SELECT
            TRIM(a.RDB$ARGUMENT_NAME) AS "name",
            a.RDB$ARGUMENT_POSITION AS "position",
            TRIM(a.RDB$FIELD_SOURCE) AS "field_source",
            ${FIELD_TYPE_COLUMNS}
          FROM RDB$FUNCTION_ARGUMENTS a
          INNER JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = a.RDB$FIELD_SOURCE
          WHERE a.RDB$FUNCTION_NAME = ?
          ORDER BY a.RDB$ARGUMENT_POSITION
        `,
        [fn['name']],
        connectionKey
      )) as QueryRow[];

      return this.formatFunctionDDL(fn, argumentsRows);
    } catch {
      return this.buildLegacyFunctionDDL(name, connectionKey);
    }
  }

  private formatFunctionDDL(fn: QueryRow, argumentsRows: QueryRow[]): string {
    const returnPosition = Number(fn['return_argument'] || 0);
    const returnArgument = argumentsRows.find((argument) => Number(argument['position']) === returnPosition);
    const inputs = argumentsRows
      .filter((argument) => argument !== returnArgument)
      .map((argument) => `  ${quoteIdentifier(String(argument['name'] || `ARG${argument['position']}`))} ${this.formatParameterType(argument)}`);
    const returns = returnArgument ? this.formatParameterType(returnArgument) : '';
    const name = quoteIdentifier(String(fn['name']));
    const source = String(fn['source'] || '').trim();

    if (!source) {
      return [
        `DECLARE EXTERNAL FUNCTION ${name}`,
        inputs.map((input) => input.trim()).join(', '),
        returns ? `RETURNS ${returns}` : '',
        fn['entry_point'] ? `ENTRY_POINT '${fn['entry_point']}'` : '',
        fn['module_name'] ? `MODULE_NAME '${fn['module_name']}';` : ''
      ].filter(Boolean).join('\n');
    }

    return [
      `CREATE OR ALTER FUNCTION ${name}${inputs.length ? ` (\n${inputs.join(',\n')}\n)` : ' ()'}`,
      `RETURNS ${returns}`,
      'AS',
      source
    ].join('\n');
  }

  private async buildLegacyFunctionDDL(name: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          TRIM(RDB$FUNCTION_NAME) AS "name",
          RDB$RETURN_ARGUMENT AS "return_argument",
          TRIM(RDB$ENTRYPOINT) AS "entry_point",
          TRIM(RDB$MODULE_NAME) AS "module_name"
        FROM RDB$FUNCTIONS
        WHERE RDB$FUNCTION_NAME IN (?, ?)
      `,
      [name, name.toUpperCase()],
      connectionKey
    )) as QueryRow[];
    const fn = rows[0];
    if (!fn) {
      return '';
    }

    const argumentsRows = (await this.db.executeQuery(
      `
        SELECT
          a.RDB$ARGUMENT_POSITION AS "position",
          a.RDB$FIELD_TYPE AS "field_type",
          a.RDB$FIELD_SUB_TYPE AS "field_sub_type",
          a.RDB$FIELD_LENGTH AS "field_length",
          a.RDB$CHARACTER_LENGTH AS "character_length",
          a.RDB$FIELD_PRECISION AS "field_precision",
          a.RDB$FIELD_SCALE AS "field_scale"
        FROM RDB$FUNCTION_ARGUMENTS a
        WHERE a.RDB$FUNCTION_NAME = ?
        ORDER BY a.RDB$ARGUMENT_POSITION
      `,
      [fn['name']],
      connectionKey
    )) as QueryRow[];

    return this.formatFunctionDDL(fn, argumentsRows);
  }

  private async buildPackageDDL(packageName: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          TRIM(RDB$PACKAGE_NAME) AS "name",
          RDB$PACKAGE_HEADER_SOURCE AS "header",
          RDB$PACKAGE_BODY_SOURCE AS "body"
        FROM RDB$PACKAGES
        WHERE RDB$PACKAGE_NAME IN (?, ?)
      `,
      [packageName, packageName.toUpperCase()],
      connectionKey
    )) as QueryRow[];
    const pkg = rows[0];
    if (!pkg) {
      return '';
    }

    const name = quoteIdentifier(String(pkg['name']));
    const sections = [`CREATE OR ALTER PACKAGE ${name}\nAS\n${String(pkg['header'] || '').trim()}`];
    if (String(pkg['body'] || '').trim()) {
      sections.push(`RECREATE PACKAGE BODY ${name}\nAS\n${String(pkg['body']).trim()}`);
    }

    return sections.join('\n\n');
  }

  private async buildTriggerDDL(triggerName: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          TRIM(RDB$TRIGGER_NAME) AS "name",
          TRIM(RDB$RELATION_NAME) AS "table_name",
          RDB$TRIGGER_TYPE AS "trigger_type",
          RDB$TRIGGER_SEQUENCE AS "position",
          RDB$TRIGGER_INACTIVE AS "inactive",
          RDB$TRIGGER_SOURCE AS "source"
        FROM RDB$TRIGGERS
        WHERE RDB$TRIGGER_NAME IN (?, ?)
      `,
      [triggerName, triggerName.toUpperCase()],
      connectionKey
    )) as QueryRow[];
    const trigger = rows[0];
    if (!trigger) {
      return '';
    }

    const event = describeFirebirdTriggerType(Number(trigger['trigger_type'] || 0));
    const header = [
      `CREATE OR ALTER TRIGGER ${quoteIdentifier(String(trigger['name']))}`,
      trigger['table_name'] ? `FOR ${quoteIdentifier(String(trigger['table_name']))}` : '',
      Number(trigger['inactive'] || 0) === 1 ? 'INACTIVE' : 'ACTIVE',
      event,
      `POSITION ${Number(trigger['position'] || 0)}`
    ].filter(Boolean).join(' ');

    return `${header}\n${String(trigger['source'] || '').trim()}`;
  }

  private async buildSequenceDDL(sequenceName: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `SELECT TRIM(RDB$GENERATOR_NAME) AS "name" FROM RDB$GENERATORS WHERE RDB$GENERATOR_NAME IN (?, ?)`,
      [sequenceName, sequenceName.toUpperCase()],
      connectionKey
    )) as QueryRow[];
    const name = String(rows[0]?.['name'] || '');
    if (!name) {
      return '';
    }

    const quotedName = quoteIdentifier(name);
    const valueRows = (await this.db.executeQuery(
      `SELECT GEN_ID(${quotedName}, 0) AS "current_value" FROM RDB$DATABASE`,
      [],
      connectionKey
    )) as QueryRow[];
    const currentValue = valueRows[0]?.['current_value'] ?? 0;

    return `CREATE SEQUENCE ${quotedName};\nALTER SEQUENCE ${quotedName} RESTART WITH ${currentValue};`;
  }

  private async buildDomainDDL(domainName: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          TRIM(f.RDB$FIELD_NAME) AS "name",
          ${FIELD_TYPE_COLUMNS},
          f.RDB$DEFAULT_SOURCE AS "default_source",
          f.RDB$VALIDATION_SOURCE AS "validation_source",
          COALESCE(f.RDB$NULL_FLAG, 0) AS "not_null"
        FROM RDB$FIELDS f
        WHERE f.RDB$FIELD_NAME IN (?, ?)
      `,
      [domainName, domainName.toUpperCase()],
      connectionKey
    )) as QueryRow[];
    const domain = rows[0];
    if (!domain) {
      return '';
    }

    return [
      `CREATE DOMAIN ${quoteIdentifier(String(domain['name']))} AS ${formatFirebirdFieldType(domain)}`,
      String(domain['default_source'] || '').trim(),
      Number(domain['not_null'] || 0) === 1 ? 'NOT NULL' : '',
      String(domain['validation_source'] || '').trim()
    ].filter(Boolean).join('\n  ') + ';';
  }

  private async buildIndexDDL(indexName: string, connectionKey?: string): Promise<string> {
    const rows = (await this.db.executeQuery(
      `
        SELECT
          TRIM(i.RDB$INDEX_NAME) AS "name",
          TRIM(i.RDB$RELATION_NAME) AS "table_name",
          i.RDB$UNIQUE_FLAG AS "unique_flag",
          i.RDB$INDEX_TYPE AS "index_type",
          i.RDB$EXPRESSION_SOURCE AS "expression",
          TRIM(s.RDB$FIELD_NAME) AS "column_name"
        FROM RDB$INDICES i
        LEFT JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = i.RDB$INDEX_NAME
        WHERE i.RDB$INDEX_NAME IN (?, ?)
        ORDER BY s.RDB$FIELD_POSITION
      `,
      [indexName, indexName.toUpperCase()],
      connectionKey
    )) as QueryRow[];
    const index = rows[0];
    if (!index) {
      return '';
    }

    const kind = [
      Number(index['unique_flag'] || 0) === 1 ? 'UNIQUE' : '',
      Number(index['index_type'] || 0) === 1 ? 'DESC' : ''
    ].filter(Boolean).join(' ');
    const target = index['expression']
      ? `COMPUTED BY ${String(index['expression']).trim()}`
      : `(${rows.map((row) => quoteIdentifier(String(row['column_name']))).join(', ')})`;

    return `CREATE ${kind ? `${kind} ` : ''}INDEX ${quoteIdentifier(String(index['name']))} ON ${quoteIdentifier(String(index['table_name']))} ${target};`;
  }

  private formatParameterType(parameter: QueryRow): string {
    return this.isUserDomain(parameter['field_source'])
      ? `TYPE OF ${quoteIdentifier(String(parameter['field_source']))}`
      : formatFirebirdFieldType(parameter);
  }

  private isUserDomain(fieldSource: unknown): boolean {
    const value = String(fieldSource || '').trim();
    return Boolean(value) && !value.toUpperCase().startsWith('RDB$');
  }

  private stripDefaultKeyword(value: unknown): string | null {
    const text = String(value ?? '').trim();
    return text ? text.replace(/^default\s+/i, '') : null;
  }

  private normalizeName(name: string): string {
    return String(name || '').trim().replace(/^"(.*)"$/, '$1');
  }
}

export default new ListObjectsFirebirdV1();
