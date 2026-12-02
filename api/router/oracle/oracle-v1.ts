import express from 'express';

import COracleV1 from '../../controllers/oracle/oracle-v1.js';

const router = express.Router();

router.post('/test-connection', (req, res) => {
  void COracleV1.testConnection(req, res);
});
router.post('/connect', (req, res) => {
  void COracleV1.connection(req, res);
});
router.post('/disconnect', (req, res) => {
  void COracleV1.disconnect(req, res);
});
router.post('/database-version', (req, res) => {
  void COracleV1.databaseVersion(req, res);
});
router.get('/list-databases-and-schemas', (req, res) => {
  void COracleV1.listDatabasesAndSchemas(req, res);
});
router.get('/get-selected-schema', (req, res) => {
  void COracleV1.getSelectedSchema(req, res);
});
router.post('/set-schema', (req, res) => {
  void COracleV1.setSchema(req, res);
});
router.post('/query', (req, res) => {
  void COracleV1.query(req, res);
});
router.get('/list-objects', (req, res) => {
  void COracleV1.listDatabaseObjects(req, res);
});
router.get('/list-table-objects', (req, res) => {
  void COracleV1.listTableObjects(req, res);
});
router.get('/table-columns/:tableName', (req, res) => {
  void COracleV1.tableColumns(req, res);
});
router.get('/table-keys/:tableName', (req, res) => {
  void COracleV1.tableKeys(req, res);
});
router.get('/table-indexes/:tableName', (req, res) => {
  void COracleV1.tableIndexes(req, res);
});
router.get('/table-ddl/:tableName', (req, res) => {
  void COracleV1.tableDDL(req, res);
});
router.get('/diagram/schema', (req, res) => {
  void COracleV1.schemaDiagram(req, res);
});
router.get('/diagram/object/:tableName', (req, res) => {
  void COracleV1.objectDiagram(req, res);
});
router.get('/procedure-ddl/:procedureName', (req, res) => {
  void COracleV1.procedureDDL(req, res);
});
router.get('/object-ddl/:objectName', (req, res) => {
  void COracleV1.objectDDL(req, res);
});

export default router;
