import OracleV1 from '../../../models/oracle/oracle-v1.js';
import {
  hasTopLevelClause,
  isReadOnlySelectQuery,
  normalizeRowLimit,
  removeTopLevelOrderBy,
  splitCtePrefix,
  trimStatementTerminator
} from '../../../utils/sql-query.js';
import { buildCommandResult } from '../../../utils/query-command-result.js';

import type {
  QueryExecutionResult,
  QueryRow
} from '../../../types.js';

type CountRow = QueryRow & { TOTAL_ROWS: number | string | null };

const PLSQL_BLOCK_PATTERN =
  /^(declare|begin|create\s+(or\s+replace\s+)?((editionable|noneditionable)\s+)?(procedure|function|package|trigger|type|library|java))\b/i;

export function stripLeadingOracleComments(sql: string): string {
  let remainingSql = sql;

  while (true) {
    const nextSql = remainingSql.trimStart();

    if (nextSql.startsWith('--')) {
      const lineBreakIndex = nextSql.search(/\r\n|\r|\n/);
      if (lineBreakIndex === -1) return '';
      remainingSql = nextSql.slice(lineBreakIndex);
      continue;
    }

    if (nextSql.startsWith('/*')) {
      const commentEnd = nextSql.indexOf('*/');
      if (commentEnd === -1) return '';
      remainingSql = nextSql.slice(commentEnd + 2);
      continue;
    }

    return nextSql;
  }
}

export function isOraclePlsqlBlock(sql: string): boolean {
  return PLSQL_BLOCK_PATTERN.test(stripLeadingOracleComments(sql));
}

export function prepareOracleStatement(sql: string): string {
  const withoutSlashTerminator = sql.replace(/(\r?\n|^)\s*\/\s*$/, '').trimEnd();

  if (isOraclePlsqlBlock(withoutSlashTerminator)) {
    return withoutSlashTerminator.trim();
  }

  return trimStatementTerminator(withoutSlashTerminator);
}

class SQueryOracleV1 {
  private readonly db = new OracleV1();

  async query(
    sql: string,
    maxLines: number | null = null,
    connectionKey?: string,
    includeTotalRows: boolean = true
  ): Promise<QueryExecutionResult> {
    let totalRows: number | null = null;
    const executableSql = prepareOracleStatement(sql);
    const isSelectQuery = !isOraclePlsqlBlock(executableSql) && isReadOnlySelectQuery(executableSql);
    const rowLimit = normalizeRowLimit(maxLines);

    if (isSelectQuery && includeTotalRows) {
      try {
        const countResult = (await this.db.executeQuery(this.getCountQuery(executableSql), [], connectionKey)) as CountRow[];
        const total = countResult[0]?.TOTAL_ROWS;
        totalRows = total === null || total === undefined ? null : Number(total);
      } catch (error: unknown) {
        console.warn('Unable to count Oracle query rows. Running main query without total row count.', error);
      }
    }

    const limitedSql = rowLimit && isSelectQuery
      ? this.limitQueryResult(executableSql, rowLimit)
      : executableSql;

    const { rows: result, columns } = await this.db.executeQueryWithColumns(limitedSql, [], connectionKey);

    if (!isSelectQuery && result.length === 0) {
      return {
        success: true,
        database: 'Oracle',
        result: buildCommandResult(executableSql),
        totalRows: null
      };
    }

    return {
      success: true,
      database: 'Oracle',
      result,
      columns,
      totalRows
    };
  }

  limitQueryResult(sql: string, maxLines: number): string {
    const { prefix, mainSql } = splitCtePrefix(trimStatementTerminator(sql));
    return `${prefix}SELECT * FROM (\n${mainSql}\n) limited_query_result\nWHERE ROWNUM <= ${Math.max(0, Math.floor(maxLines))}`;
  }

  getCountQuery(sql: string): string {
    if (!isReadOnlySelectQuery(sql)) {
      throw new Error('Not a SELECT query for count calculation');
    }

    const hasRowLimitingClause = hasTopLevelClause(sql, 'fetch') || hasTopLevelClause(sql, 'offset');
    const countableSql = hasRowLimitingClause ? trimStatementTerminator(sql) : removeTopLevelOrderBy(sql);
    const { prefix, mainSql } = splitCtePrefix(countableSql);

    return `${prefix}SELECT COUNT(*) AS "TOTAL_ROWS" FROM (\n${mainSql}\n) count_query`;
  }
}

export default new SQueryOracleV1();
