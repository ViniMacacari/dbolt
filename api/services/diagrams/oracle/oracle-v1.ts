import OracleV1 from '../../../models/oracle/oracle-v1.js';
import SSchemaOracleV1 from '../../schemas/oracle/oracle-v1.js';
import { getErrorMessage } from '../../../utils/errors.js';
import type { DatabaseDiagramResult, DiagramEntity, QueryRow } from '../../../types.js';
import {
  MAX_DIAGRAM_OBJECTS,
  diagramSuccess,
  groupColumns,
  limitedDiagram,
  readRowValue,
  toDiagramEntity,
  toDiagramRelation
} from '../diagram-utils.js';

const CURRENT_SCHEMA = `SYS_CONTEXT('USERENV', 'CURRENT_SCHEMA')`;

const OBJECTS_SQL = `
  SELECT t.TABLE_NAME AS "entity_name", 'table' AS "entity_kind"
  FROM ALL_TABLES t
  WHERE t.OWNER = ${CURRENT_SCHEMA}
    AND t.NESTED = 'NO'
    AND t.SECONDARY = 'N'
    AND (t.IOT_TYPE IS NULL OR t.IOT_TYPE = 'IOT')
    AND t.TABLE_NAME NOT LIKE 'BIN$%'
    AND NOT EXISTS (
      SELECT 1 FROM ALL_MVIEWS m WHERE m.OWNER = t.OWNER AND m.MVIEW_NAME = t.TABLE_NAME
    )
  UNION ALL
  SELECT VIEW_NAME AS "entity_name", 'view' AS "entity_kind"
  FROM ALL_VIEWS
  WHERE OWNER = ${CURRENT_SCHEMA}
  UNION ALL
  SELECT MVIEW_NAME AS "entity_name", 'view' AS "entity_kind"
  FROM ALL_MVIEWS
  WHERE OWNER = ${CURRENT_SCHEMA}
`;

class DiagramOracleV1 {
  private readonly db = new OracleV1();

  async schemaDiagram(connectionKey?: string): Promise<DatabaseDiagramResult> {
    try {
      const selected = await SSchemaOracleV1.getSelectedSchema(connectionKey);
      if (!selected.success) {
        return { success: false, message: selected.message };
      }

      const countRows = await this.db.executeQuery(
        `SELECT COUNT(*) AS "object_count" FROM (${OBJECTS_SQL}) objects`,
        [],
        connectionKey
      ) as QueryRow[];
      const objectCount = Number(readRowValue(countRows[0] || {}, ['object_count']) || 0);
      if (objectCount > MAX_DIAGRAM_OBJECTS) return limitedDiagram(selected.schema, objectCount);

      const objects = await this.loadObjects(connectionKey);
      const columns = await this.loadColumns(connectionKey);
      const relations = await this.loadRelations(connectionKey);
      const groupedColumns = groupColumns(columns);
      const entities = objects.map((object) =>
        toDiagramEntity(object['entity_name'], object['entity_kind'], groupedColumns.get(String(object['entity_name'])) || [])
      );

      return diagramSuccess('schema', selected.schema, entities, relations.map(toDiagramRelation), objectCount);
    } catch (error: unknown) {
      return { success: false, message: 'Could not load the Oracle diagram.', error: getErrorMessage(error) };
    }
  }

  async objectDiagram(objectName: string, connectionKey?: string): Promise<DatabaseDiagramResult> {
    try {
      const objects = await this.loadObjects(connectionKey, objectName);
      const columns = await this.loadColumns(connectionKey, objectName);
      const groupedColumns = groupColumns(columns);
      const entities: DiagramEntity[] = objects.map((object) =>
        toDiagramEntity(object['entity_name'], object['entity_kind'], groupedColumns.get(String(object['entity_name'])) || [])
      );

      return diagramSuccess('object', objectName, entities, []);
    } catch (error: unknown) {
      return { success: false, message: 'Could not load the Oracle object diagram.', error: getErrorMessage(error) };
    }
  }

  private loadObjects(connectionKey?: string, objectName?: string): Promise<QueryRow[]> {
    const name = objectName || null;

    return this.db.executeQuery(`
      SELECT "entity_name", "entity_kind"
      FROM (${OBJECTS_SQL}) objects
      WHERE (:1 IS NULL OR "entity_name" = :2 OR "entity_name" = UPPER(:3))
      ORDER BY "entity_name"
    `, [name, name, name], connectionKey) as Promise<QueryRow[]>;
  }

  private loadColumns(connectionKey?: string, objectName?: string): Promise<QueryRow[]> {
    const name = objectName || null;

    return this.db.executeQuery(`
      SELECT
        c.TABLE_NAME AS "entity_name",
        c.COLUMN_NAME AS "column_name",
        CASE
          WHEN c.DATA_TYPE IN ('VARCHAR2', 'NVARCHAR2', 'CHAR', 'NCHAR', 'RAW')
            THEN c.DATA_TYPE || '(' || CASE WHEN c.CHAR_LENGTH > 0 THEN c.CHAR_LENGTH ELSE c.DATA_LENGTH END || ')'
          WHEN c.DATA_TYPE = 'NUMBER' AND c.DATA_PRECISION IS NOT NULL AND NVL(c.DATA_SCALE, 0) > 0
            THEN 'NUMBER(' || c.DATA_PRECISION || ',' || c.DATA_SCALE || ')'
          WHEN c.DATA_TYPE = 'NUMBER' AND c.DATA_PRECISION IS NOT NULL
            THEN 'NUMBER(' || c.DATA_PRECISION || ')'
          ELSE c.DATA_TYPE
        END AS "data_type",
        CASE WHEN c.NULLABLE = 'Y' THEN 1 ELSE 0 END AS "is_nullable",
        CASE WHEN EXISTS (
          SELECT 1
          FROM ALL_CONSTRAINTS pk
          INNER JOIN ALL_CONS_COLUMNS pkc
            ON pkc.OWNER = pk.OWNER
            AND pkc.CONSTRAINT_NAME = pk.CONSTRAINT_NAME
          WHERE pk.OWNER = c.OWNER
            AND pk.TABLE_NAME = c.TABLE_NAME
            AND pk.CONSTRAINT_TYPE = 'P'
            AND pkc.COLUMN_NAME = c.COLUMN_NAME
        ) THEN 1 ELSE 0 END AS "primary_key",
        c.COLUMN_ID AS "ordinal_position"
      FROM ALL_TAB_COLUMNS c
      WHERE c.OWNER = ${CURRENT_SCHEMA}
        AND c.TABLE_NAME NOT LIKE 'BIN$%'
        AND (:1 IS NULL OR c.TABLE_NAME = :2 OR c.TABLE_NAME = UPPER(:3))
      ORDER BY c.TABLE_NAME, c.COLUMN_ID
    `, [name, name, name], connectionKey) as Promise<QueryRow[]>;
  }

  private async loadRelations(connectionKey?: string): Promise<QueryRow[]> {
    try {
      return await this.db.executeQuery(`
        SELECT
          c.CONSTRAINT_NAME AS "relation_name",
          c.TABLE_NAME AS "source_entity",
          cc.COLUMN_NAME AS "source_column",
          rc.TABLE_NAME AS "target_entity",
          rcc.COLUMN_NAME AS "target_column"
        FROM ALL_CONSTRAINTS c
        INNER JOIN ALL_CONS_COLUMNS cc
          ON cc.OWNER = c.OWNER
          AND cc.CONSTRAINT_NAME = c.CONSTRAINT_NAME
        INNER JOIN ALL_CONSTRAINTS rc
          ON rc.OWNER = c.R_OWNER
          AND rc.CONSTRAINT_NAME = c.R_CONSTRAINT_NAME
        INNER JOIN ALL_CONS_COLUMNS rcc
          ON rcc.OWNER = rc.OWNER
          AND rcc.CONSTRAINT_NAME = rc.CONSTRAINT_NAME
          AND rcc.POSITION = cc.POSITION
        WHERE c.OWNER = ${CURRENT_SCHEMA}
          AND c.CONSTRAINT_TYPE = 'R'
          AND rc.OWNER = ${CURRENT_SCHEMA}
        ORDER BY c.TABLE_NAME, c.CONSTRAINT_NAME, cc.POSITION
      `, [], connectionKey) as QueryRow[];
    } catch (error: unknown) {
      console.warn('Could not load Oracle diagram relationships:', getErrorMessage(error));
      return [];
    }
  }
}

export default new DiagramOracleV1();
