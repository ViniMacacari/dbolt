import { CMySQLV1 } from '../mysql/mysql5.js';
import DatabaseVersionService from '../../services/database-version/database-version.js';
import {
  MariaDbConnections,
  MariaDbDiagrams,
  MariaDbObjects,
  MariaDbQueries,
  MariaDbSchemas,
  createMariaDbLister,
  createMariaDbModel
} from '../../services/mariadb/mariadb-services.js';

export default new CMySQLV1({
  connections: MariaDbConnections,
  createLister: createMariaDbLister,
  schemas: MariaDbSchemas,
  queries: MariaDbQueries,
  objects: MariaDbObjects,
  diagrams: MariaDbDiagrams,
  detectVersion: (config) => DatabaseVersionService.mariadb(config),
  disconnect: (connectionKey) => createMariaDbModel().disconnect(connectionKey)
});
