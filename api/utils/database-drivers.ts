import type * as Firebird from 'node-firebird';
import type * as HanaClient from '@sap/hana-client';
import type * as Mssql from 'mssql';
import type * as MySql from 'mysql2/promise';
import type * as OracleDb from 'oracledb';
import type * as Pg from 'pg';
import type * as Sqlite3 from 'sqlite3';

type FirebirdModule = typeof Firebird;
type HanaClientModule = typeof HanaClient;
type MssqlModule = typeof Mssql;
type MySqlModule = typeof MySql;
type OracleDbModule = typeof OracleDb;
type PgModule = typeof Pg;
type Sqlite3Module = typeof Sqlite3;

let firebird: FirebirdModule | null = null;
let hanaClient: HanaClientModule | null = null;
let mssql: MssqlModule | null = null;
let mysql: MySqlModule | null = null;
let oracledb: OracleDbModule | null = null;
let pg: PgModule | null = null;
let sqlite3: Sqlite3Module | null = null;

export function loadFirebird(): FirebirdModule {
  firebird ??= require('node-firebird') as FirebirdModule;
  return firebird;
}

export function loadHanaClient(): HanaClientModule {
  hanaClient ??= require('@sap/hana-client') as HanaClientModule;
  return hanaClient;
}

export function loadMssql(): MssqlModule {
  mssql ??= require('mssql') as MssqlModule;
  return mssql;
}

export function loadMySql(): MySqlModule {
  mysql ??= require('mysql2/promise') as MySqlModule;
  return mysql;
}

export function loadOracleDb(): OracleDbModule {
  oracledb ??= require('oracledb') as OracleDbModule;
  return oracledb;
}

export function loadPg(): PgModule {
  pg ??= require('pg') as PgModule;
  return pg;
}

export function loadSqlite3(): Sqlite3Module {
  sqlite3 ??= require('sqlite3') as Sqlite3Module;
  return sqlite3;
}
