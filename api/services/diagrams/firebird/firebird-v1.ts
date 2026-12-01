import FirebirdV1 from '../../../models/firebird/firebird-v1.js';
import SSchemaFirebirdV1 from '../../schemas/firebird/firebird-v1.js';
import { formatFirebirdFieldType } from '../../database-info/firebird/firebird-v1.js';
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

const USER_RELATIONS = 'COALESCE(r.RDB$SYSTEM_FLAG, 0) = 0';

class DiagramFirebirdV1 {
  private readonly db = new FirebirdV1();

  async schemaDiagram(connectionKey?: string): Promise<DatabaseDiagramResult> {
    try {
      const selected = await SSchemaFirebirdV1.getSelectedDatabase(connectionKey);
      if (!selected.success) {
        return { success: false, message: selected.message };
      }

      const countRows = await this.db.executeQuery(
        `SELECT COUNT(*) AS "object_count" FROM RDB$RELATIONS r WHERE ${USER_RELATIONS}`,
        [],
        connectionKey
      ) as QueryRow[];
      const objectCount = Number(readRowValue(countRows[0] || {}, ['object_count']) || 0);
      if (objectCount > MAX_DIAGRAM_OBJECTS) return limitedDiagram(selected.database, objectCount);

      const objects = await this.loadObjects(connectionKey);
      const columns = await this.loadColumns(connectionKey);
      const relations = await this.loadRelations(connectionKey);
      const groupedColumns = groupColumns(columns);
      const entities = objects.map((object) =>
        toDiagramEntity(object['entity_name'], object['entity_kind'], groupedColumns.get(String(object['entity_name'])) || [])
      );

      return diagramSuccess('schema', selected.database, entities, relations.map(toDiagramRelation), objectCount);
    } catch (error: unknown) {
      return { success: false, message: 'Could not load the Firebird diagram.', error: getErrorMessage(error) };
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
      return { success: false, message: 'Could not load the Firebird object diagram.', error: getErrorMessage(error) };
    }
  }

  private loadObjects(connectionKey?: string, objectName?: string): Promise<QueryRow[]> {
    const filter = objectName ? 'AND r.RDB$RELATION_NAME IN (?, ?)' : '';
    const params = objectName ? [objectName, objectName.toUpperCase()] : [];

    return this.db.executeQuery(`
      SELECT
        TRIM(r.RDB$RELATION_NAME) AS "entity_name",
        CASE WHEN r.RDB$VIEW_BLR IS NULL THEN 'table' ELSE 'view' END AS "entity_kind"
      FROM RDB$RELATIONS r
      WHERE ${USER_RELATIONS} ${filter}
      ORDER BY r.RDB$RELATION_NAME
    `, params, connectionKey) as Promise<QueryRow[]>;
  }

  private async loadColumns(connectionKey?: string, objectName?: string): Promise<QueryRow[]> {
    const filter = objectName ? 'AND rf.RDB$RELATION_NAME IN (?, ?)' : '';
    const params = objectName ? [objectName, objectName.toUpperCase()] : [];
    const rows = await this.db.executeQuery(`
      SELECT
        TRIM(rf.RDB$RELATION_NAME) AS "entity_name",
        TRIM(rf.RDB$FIELD_NAME) AS "column_name",
        f.RDB$FIELD_TYPE AS "field_type",
        f.RDB$FIELD_SUB_TYPE AS "field_sub_type",
        f.RDB$FIELD_LENGTH AS "field_length",
        f.RDB$CHARACTER_LENGTH AS "character_length",
        f.RDB$FIELD_PRECISION AS "field_precision",
        f.RDB$FIELD_SCALE AS "field_scale",
        CASE WHEN COALESCE(rf.RDB$NULL_FLAG, f.RDB$NULL_FLAG, 0) = 1 THEN 0 ELSE 1 END AS "is_nullable",
        CASE WHEN EXISTS (
          SELECT 1
          FROM RDB$RELATION_CONSTRAINTS pk
          INNER JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = pk.RDB$INDEX_NAME
          WHERE pk.RDB$RELATION_NAME = rf.RDB$RELATION_NAME
            AND pk.RDB$CONSTRAINT_TYPE = 'PRIMARY KEY'
            AND s.RDB$FIELD_NAME = rf.RDB$FIELD_NAME
        ) THEN 1 ELSE 0 END AS "primary_key",
        rf.RDB$FIELD_POSITION + 1 AS "ordinal_position"
      FROM RDB$RELATION_FIELDS rf
      INNER JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
      INNER JOIN RDB$RELATIONS r ON r.RDB$RELATION_NAME = rf.RDB$RELATION_NAME
      WHERE ${USER_RELATIONS} ${filter}
      ORDER BY rf.RDB$RELATION_NAME, rf.RDB$FIELD_POSITION
    `, params, connectionKey) as QueryRow[];

    return rows.map((row) => ({ ...row, data_type: formatFirebirdFieldType(row) }));
  }

  private async loadRelations(connectionKey?: string): Promise<QueryRow[]> {
    try {
      return await this.db.executeQuery(`
        SELECT
          TRIM(rc.RDB$CONSTRAINT_NAME) AS "relation_name",
          TRIM(rc.RDB$RELATION_NAME) AS "source_entity",
          TRIM(s.RDB$FIELD_NAME) AS "source_column",
          TRIM(refc.RDB$RELATION_NAME) AS "target_entity",
          TRIM(refs.RDB$FIELD_NAME) AS "target_column"
        FROM RDB$RELATION_CONSTRAINTS rc
        INNER JOIN RDB$REF_CONSTRAINTS ref ON ref.RDB$CONSTRAINT_NAME = rc.RDB$CONSTRAINT_NAME
        INNER JOIN RDB$RELATION_CONSTRAINTS refc ON refc.RDB$CONSTRAINT_NAME = ref.RDB$CONST_NAME_UQ
        INNER JOIN RDB$INDEX_SEGMENTS s ON s.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
        INNER JOIN RDB$INDEX_SEGMENTS refs
          ON refs.RDB$INDEX_NAME = refc.RDB$INDEX_NAME
          AND refs.RDB$FIELD_POSITION = s.RDB$FIELD_POSITION
        WHERE rc.RDB$CONSTRAINT_TYPE = 'FOREIGN KEY'
        ORDER BY rc.RDB$RELATION_NAME, rc.RDB$CONSTRAINT_NAME, s.RDB$FIELD_POSITION
      `, [], connectionKey) as QueryRow[];
    } catch (error: unknown) {
      console.warn('Could not load Firebird diagram relationships:', getErrorMessage(error));
      return [];
    }
  }
}

export default new DiagramFirebirdV1();
