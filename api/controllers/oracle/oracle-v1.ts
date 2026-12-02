import type { Request, Response } from 'express';

import OracleV1 from '../../models/oracle/oracle-v1.js';

import SOracleV1 from '../../services/connections/oracle/oracle-v1.js';
import LSOracleV1 from '../../services/lists/oracle/oracle-v1.js';
import SSchemaOracleV1 from '../../services/schemas/oracle/oracle-v1.js';
import SQueryOracleV1 from '../../services/queries/oracle/oracle-v1.js';
import ListObjectsOracleV1 from '../../services/database-info/oracle/oracle-v1.js';
import DiagramOracleV1 from '../../services/diagrams/oracle/oracle-v1.js';
import DatabaseVersionService from '../../services/database-version/database-version.js';
import { sendBadRequest, sendInternalError, sendQueryResult, sendServiceResult } from '../../utils/http.js';
import { getConnectionKey, getQueryString } from '../../utils/request-context.js';

import type {
  ConnectionContextPayload,
  OracleConnectionConfig,
  QueryRequestBody,
  SchemaRequestBody
} from '../../types.js';

type TableNameParams = { tableName: string };
type ProcedureNameParams = { procedureName: string };
type ObjectNameParams = { objectName: string };

class COracleV1 {
  async testConnection(
    req: Request<Record<string, never>, unknown, OracleConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SOracleV1.testConnection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async connection(
    req: Request<Record<string, never>, unknown, OracleConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SOracleV1.connection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async databaseVersion(
    req: Request<Record<string, never>, unknown, OracleConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    const result = await DatabaseVersionService.oracle(config);
    sendServiceResult(res, result);
  }

  async listDatabasesAndSchemas(req: Request, res: Response): Promise<void> {
    try {
      const result = await new LSOracleV1().listDatabasesAndSchemas(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async getSelectedSchema(req: Request, res: Response): Promise<void> {
    try {
      const result = await SSchemaOracleV1.getSelectedSchema(getConnectionKey(req));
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
      const result = await SSchemaOracleV1.setSchema(req.body.schema ?? '', req.body.connectionKey);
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
      const result = await SQueryOracleV1.query(req.body.sql, req.body.maxLines, req.body.connectionKey);
      sendQueryResult(req, res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listDatabaseObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsOracleV1.listDatabaseObjects(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listTableObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsOracleV1.listTableObjects(getConnectionKey(req), getQueryString(req, 'schema'));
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
      const result = await ListObjectsOracleV1.tableColumns(
        req.params.tableName,
        getConnectionKey(req),
        getQueryString(req, 'schema')
      );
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
      const result = await ListObjectsOracleV1.tableKeys(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsOracleV1.tableIndexes(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsOracleV1.tableDDL(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsOracleV1.procedureDDL(req.params.procedureName, getConnectionKey(req));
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

      const result = await ListObjectsOracleV1.objectDDL(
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
      sendServiceResult(res, await DiagramOracleV1.schemaDiagram(getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async objectDiagram(req: Request<TableNameParams>, res: Response): Promise<void> {
    try {
      sendServiceResult(res, await DiagramOracleV1.objectDiagram(req.params.tableName, getConnectionKey(req)));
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
      await new OracleV1().disconnect(connectionKey);
      sendServiceResult(res, { success: true, message: 'Disconnected' });
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }
}

export default new COracleV1();
