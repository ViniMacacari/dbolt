import MySQLV1 from '../../models/mysql/mysql5.js';
import { SMySQLV1 } from '../connections/mysql/mysql5.js';
import { ListObjectsMySQLV1 } from '../database-info/mysql/mysql5.js';
import { DiagramMySQLV1 } from '../diagrams/mysql/mysql5.js';
import { LSMySQL1 } from '../lists/mysql/mysql5.js';
import { SQueryMySQLV1 } from '../queries/mysql/mysql5.js';
import { SSMySQLV1 } from '../schemas/mysql/mysql5.js';

export const createMariaDbModel = (): MySQLV1 => new MySQLV1('MariaDB');

export const MariaDbConnections = new SMySQLV1('MariaDB');
export const MariaDbSchemas = new SSMySQLV1(createMariaDbModel());
export const MariaDbQueries = new SQueryMySQLV1(createMariaDbModel());
export const MariaDbObjects = new ListObjectsMySQLV1(createMariaDbModel());
export const MariaDbDiagrams = new DiagramMySQLV1(createMariaDbModel());
export const createMariaDbLister = (): LSMySQL1 => new LSMySQL1(createMariaDbModel());
