import type { Request, Response } from 'express';

import MySQLV1 from '../../models/mysql/mysql5.js';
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

export interface MySqlFamilyServices {
  connections: Pick<typeof SMySQLV1, 'testConnection' | 'connection'>;
  createLister: () => Pick<LSMySQL1, 'listDatabasesAndSchemas'>;
  schemas: typeof SSMySQLV1;
  queries: typeof SQueryMySQLV1;
  objects: typeof ListObjectsMySQLV1;
  diagrams: typeof DiagramMySQLV1;
  detectVersion: typeof DatabaseVersionService.mysql;
  disconnect: (connectionKey: string) => Promise<void>;
}

const MYSQL_SERVICES: MySqlFamilyServices = {
  connections: SMySQLV1,
  createLister: () => new LSMySQL1(new MySQLV1()),
  schemas: SSMySQLV1,
  queries: SQueryMySQLV1,
  objects: ListObjectsMySQLV1,
  diagrams: DiagramMySQLV1,
  detectVersion: (config) => DatabaseVersionService.mysql(config),
  disconnect: (connectionKey) => new MySQLV1().disconnect(connectionKey)
};

export class CMySQLV1 {
  constructor(private readonly services: MySqlFamilyServices = MYSQL_SERVICES) { }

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
      const result = await this.services.connections.testConnection(config, connectionKey);
      sendServiceResult(res, result);
    } catch (error: unknown) {
      console.error('Controller error:', error);
      sendInternalError(res, error);
    }
  }

  async listDatabases(req: Request, res: Response): Promise<void> {
    try {
      const result = await this.services.createLister().listDatabasesAndSchemas(getConnectionKey(req));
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
      const result = await this.services.connections.connection(config, connectionKey);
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

    const result = await this.services.detectVersion(config);
    sendServiceResult(res, result);
  }

  async getSelectedDatabase(req: Request, res: Response): Promise<void> {
    try {
      const result = await this.services.schemas.getSelectedDatabase(getConnectionKey(req));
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
      const result = await this.services.schemas.setDatabase(req.body.database ?? '', req.body.connectionKey);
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
      const result = await this.services.queries.query(req.body.sql, req.body.maxLines, req.body.connectionKey);
      sendQueryResult(req, res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listDatabaseObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await this.services.objects.listDatabaseObjects(getConnectionKey(req));
      sendServiceResult(res, result);
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async listTableObjects(req: Request, res: Response): Promise<void> {
    try {
      const result = await this.services.objects.listTableObjects(getConnectionKey(req), getQueryString(req, 'schema'));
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
      const result = await this.services.objects.tableColumns(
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
      const result = await this.services.objects.tableKeys(req.params.tableName, getConnectionKey(req));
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
      const result = await this.services.objects.tableIndexes(req.params.tableName, getConnectionKey(req));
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
      const result = await this.services.objects.tableDDL(req.params.tableName, getConnectionKey(req));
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
      const result = await this.services.objects.procedureDDL(req.params.procedureName, getConnectionKey(req));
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

      const result = await this.services.objects.objectDDL(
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
      sendServiceResult(res, await this.services.diagrams.schemaDiagram(getConnectionKey(req)));
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }

  async objectDiagram(req: Request<TableNameParams>, res: Response): Promise<void> {
    try {
      sendServiceResult(res, await this.services.diagrams.objectDiagram(req.params.tableName, getConnectionKey(req)));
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
      await this.services.disconnect(connectionKey);
      sendServiceResult(res, { success: true, message: 'Disconnected' });
    } catch (error: unknown) {
      sendInternalError(res, error);
    }
  }
}

export default new CMySQLV1();
