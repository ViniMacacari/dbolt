import type { Request, Response } from 'express';

import SMySQLV1 from '../../services/connections/mysql/mysql5.js';
import LSMySQL1 from '../../services/lists/mysql/mysql5.js';
import SSMySQLV1 from '../../services/schemas/mysql/mysql5.js';
import SQueryMySQLV1 from '../../services/queries/mysql/mysql5.js';
import ListObjectsMySQLV1 from '../../services/database-info/mysql/mysql5.js';
import DiagramMySQLV1 from '../../services/diagrams/mysql/mysql5.js';
import DatabaseVersionService from '../../services/database-version/database-version.js';
import { sendBadRequest, sendInternalError, sendQueryResult, sendServiceResult } from '../../utils/http.js';
import { getConnectionKey, getQueryString } from '../../utils/request-context.js';

import type {
  ConnectionContextPayload,
  DatabaseConnectionConfig,
  QueryRequestBody,
  SchemaRequestBody
} from '../../types.js';

type TableNameParams = { tableName: string };
type ProcedureNameParams = { procedureName: string };
type ObjectNameParams = { objectName: string };

class CMySQLV1 {
  async testConnection(
    req: Request<Record<string, never>, unknown, DatabaseConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SMySQLV1.testConnection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async listDatabases(req: Request, res: Response): Promise<void> {
    try {
      const lsMySQL1 = new LSMySQL1();
      const result = await lsMySQL1.listDatabasesAndSchemas(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async connection(
    req: Request<Record<string, never>, unknown, DatabaseConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SMySQLV1.connection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async databaseVersion(
    req: Request<Record<string, never>, unknown, DatabaseConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    const result = await DatabaseVersionService.mysql(config);
    sendServiceResult(res, result);
  }

  async getSelectedDatabase(req: Request, res: Response): Promise<void> {
    try {
      const result = await SSMySQLV1.getSelectedDatabase(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async setDatabase(
    req: Request<Record<string, never>, unknown, SchemaRequestBody>,
    res: Response
  ): Promise<void> {
    try {
      const result = await SSMySQLV1.setDatabase(req.body.database ?? '', req.body.connectionKey);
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
      const result = await SQueryMySQLV1.query(req.body.sql, req.body.maxLines, req.body.connectionKey);
      sendQueryResult(req, res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listDatabaseObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsMySQLV1.listDatabaseObjects(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listTableObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsMySQLV1.listTableObjects(getConnectionKey(req), getQueryString(req, 'schema'));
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
      const result = await ListObjectsMySQLV1.tableColumns(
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
      const result = await ListObjectsMySQLV1.tableKeys(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsMySQLV1.tableIndexes(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsMySQLV1.tableDDL(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsMySQLV1.procedureDDL(req.params.procedureName, getConnectionKey(req));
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

      const result = await ListObjectsMySQLV1.objectDDL(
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
      sendServiceResult(res, await DiagramMySQLV1.schemaDiagram(getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async objectDiagram(req: Request<TableNameParams>, res: Response): Promise<void> {
    try {
      sendServiceResult(res, await DiagramMySQLV1.objectDiagram(req.params.tableName, getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }
}

export default new CMySQLV1();
