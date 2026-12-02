import type { Request, Response } from 'express';

import SQLServerV1 from '../../models/sqlserver/v2008.js';

import SSQLServerV1 from '../../services/connections/sqlserver/v2008.js';
import LSSQLServer1 from '../../services/lists/sqlserver/v2008.js';
import SSSQLServerV1 from '../../services/schemas/sqlserver/v2008.js';
import SQuerySQLServerV1 from '../../services/queries/sqlserver/v2008.js';
import ListObjectsSQLServerV1 from '../../services/database-info/sqlserver/v2008.js';
import DiagramSQLServerV1 from '../../services/diagrams/sqlserver/v2008.js';
import DatabaseVersionService from '../../services/database-version/database-version.js';
import { sendBadRequest, sendInternalError, sendQueryResult, sendServiceResult } from '../../utils/http.js';
import { getConnectionKey, getQueryString } from '../../utils/request-context.js';

import type {
  ConnectionContextPayload,
  QueryRequestBody,
  SchemaRequestBody,
  SqlServerConnectionConfig
} from '../../types.js';

type TableNameParams = { tableName: string };
type ProcedureNameParams = { procedureName: string };
type ObjectNameParams = { objectName: string };

class CSQLServerV1 {
  async testConnection(
    req: Request<Record<string, never>, unknown, SqlServerConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.port || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SSQLServerV1.testConnection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async listDatabasesAndSchemas(req: Request, res: Response): Promise<void> {
    try {
      const lssql1 = new LSSQLServer1();
      const result = await lssql1.listDatabasesAndSchemas(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async connection(
    req: Request<Record<string, never>, unknown, SqlServerConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.port || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    try {
      const result = await SSQLServerV1.connection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async databaseVersion(
    req: Request<Record<string, never>, unknown, SqlServerConnectionConfig & ConnectionContextPayload>,
    res: Response
  ): Promise<void> {
    const { connectionKey, ...config } = req.body;
    if (!config.host || !config.port || !config.user || !config.password) {
      sendBadRequest(res, 'Invalid configuration');
      return;
    }

    const result = await DatabaseVersionService.sqlServer(config);
    sendServiceResult(res, result);
  }

  async getSelectedSchema(req: Request, res: Response): Promise<void> {
    try {
      const result = await SSSQLServerV1.getSelectedSchema(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async setDatabaseAndSchema(
    req: Request<Record<string, never>, unknown, SchemaRequestBody>,
    res: Response
  ): Promise<void> {
    try {
      const result = await SSSQLServerV1.setDatabaseAndSchema(
        req.body.schema,
        req.body.database,
        req.body.connectionKey
      );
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
      const result = await SQuerySQLServerV1.query(
        req.body.sql,
        req.body.maxLines,
        req.body.connectionKey
      );
      sendQueryResult(req, res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsSQLServerV1.listDatabaseObjects(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Error in listObjects controller:', error);
      sendInternalError(res, error);
    }
  }

  async listTableObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await ListObjectsSQLServerV1.listTableObjects(
        getConnectionKey(req),
        getQueryString(req, 'schema')
      );
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Error in listTableObjects controller:', error);
      sendInternalError(res, error);
    }
  }

  async tableColumns(
    req: Request<TableNameParams>,
    res: Response
  ): Promise<void> {
    try {
      const result = await ListObjectsSQLServerV1.tableColumns(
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
      const result = await ListObjectsSQLServerV1.tableKeys(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsSQLServerV1.tableIndexes(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsSQLServerV1.tableDDL(req.params.tableName, getConnectionKey(req));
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
      const result = await ListObjectsSQLServerV1.procedureDDL(req.params.procedureName, getConnectionKey(req));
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

      const result = await ListObjectsSQLServerV1.objectDDL(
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
      sendServiceResult(res, await DiagramSQLServerV1.schemaDiagram(getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async objectDiagram(req: Request<TableNameParams>, res: Response): Promise<void> {
    try {
      sendServiceResult(res, await DiagramSQLServerV1.objectDiagram(req.params.tableName, getConnectionKey(req)));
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
      await new SQLServerV1().disconnect(connectionKey);
      sendServiceResult(res, { success: true, message: 'Disconnected' });
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }
}

export default new CSQLServerV1();
