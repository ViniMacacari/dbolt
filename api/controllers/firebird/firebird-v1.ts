import type { Request, Response } from 'express';

import FirebirdV1 from '../../models/firebird/firebird-v1.js';

import SFirebirdV1 from '../../services/connections/firebird/firebird-v1.js';
import LSFirebirdV1 from '../../services/lists/firebird/firebird-v1.js';
import SSchemaFirebirdV1 from '../../services/schemas/firebird/firebird-v1.js';
import SQueryFirebirdV1 from '../../services/queries/firebird/firebird-v1.js';
import ListObjectsFirebirdV1 from '../../services/database-info/firebird/firebird-v1.js';
import DiagramFirebirdV1 from '../../services/diagrams/firebird/firebird-v1.js';
import DatabaseVersionService from '../../services/database-version/database-version.js';
import { sendBadRequest, sendInternalError, sendQueryResult, sendServiceResult } from '../../utils/http.js';
import { getConnectionKey, getQueryString } from '../../utils/request-context.js';

import type {
  ConnectionContextPayload,
  FirebirdConnectionConfig,
  QueryRequestBody,
  SchemaRequestBody
} from '../../types.js';

type TableNameParams = { tableName: string };
type ProcedureNameParams = { procedureName: string };
type ObjectNameParams = { objectName: string };

class CFirebirdV1 {
  async testConnection(
    req: Request<Record<string, never>, unknown, FirebirdConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password || !config.databasePath) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SFirebirdV1.testConnection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async connection(
    req: Request<Record<string, never>, unknown, FirebirdConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password || !config.databasePath) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SFirebirdV1.connection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async databaseVersion(
    req: Request<Record<string, never>, unknown, FirebirdConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password || !config.databasePath) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    const result = await DatabaseVersionService.firebird(config);
    sendServiceResult(res, result);
  }

  async listDatabasesAndSchemas(req: Request, res: Response): Promise<void> {
    try {
      const result = await new LSFirebirdV1().listDatabasesAndSchemas(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async getSelectedSchema(req: Request, res: Response): Promise<void> {
    try {
      const result = await SSchemaFirebirdV1.getSelectedDatabase(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async setSchema(
    req: Request<Record<string, never>, unknown, SchemaRequestBody>,
    res: Response
  ): Promise<void> {
    try {
      const result = await SSchemaFirebirdV1.setDatabase(req.body.database ?? '', req.body.connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async query(
    req: Request<Record<string, never>, unknown, QueryRequestBody>,
    res: Response
  ): Promise<void> {
    try {
      const result = await SQueryFirebirdV1.query(req.body.sql, req.body.maxLines, req.body.connectionKey);
      sendQueryResult(req, res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listDatabaseObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.listDatabaseObjects(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listTableObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.listTableObjects(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async tableColumns(
    req: Request<TableNameParams>,
    res: Response
  ): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.tableColumns(req.params.tableName, getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async tableKeys(
    req: Request<TableNameParams>,
    res: Response
  ): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.tableKeys(req.params.tableName, getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async tableIndexes(
    req: Request<TableNameParams>,
    res: Response
  ): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.tableIndexes(req.params.tableName, getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async tableDDL(
    req: Request<TableNameParams>,
    res: Response
  ): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.tableDDL(req.params.tableName, getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async procedureDDL(
    req: Request<ProcedureNameParams>,
    res: Response
  ): Promise<void> {
    try {
      const result = await ListObjectsFirebirdV1.procedureDDL(req.params.procedureName, getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async objectDDL(req: Request<ObjectNameParams>, res: Response): Promise<void> {
    try {
      const type = getQueryString(req, 'type');
      if (!type) {
        sendBadRequest(res, 'Object type is required.');
        return;
      }

      const result = await ListObjectsFirebirdV1.objectDDL(
        { name: req.params.objectName, type, table: getQueryString(req, 'table') },
        getConnectionKey(req)
      );
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async schemaDiagram(req: Request, res: Response): Promise<void> {
    try {
      sendServiceResult(res, await DiagramFirebirdV1.schemaDiagram(getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async objectDiagram(req: Request<TableNameParams>, res: Response): Promise<void> {
    try {
      sendServiceResult(res, await DiagramFirebirdV1.objectDiagram(req.params.tableName, getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async disconnect(
    req: Request<Record<string, never>, unknown, ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const connectionKey = req.body?.connectionKey;
    if (!connectionKey || connectionKey === 'default') {
      sendBadRequest(res, 'A dedicated connection key is required');
      return;
    }

    try {
      await new FirebirdV1().disconnect(connectionKey);
      sendServiceResult(res, { success: true, message: 'Disconnected' });
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }
}

export default new CFirebirdV1();
