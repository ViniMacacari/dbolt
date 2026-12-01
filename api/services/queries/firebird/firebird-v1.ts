import FirebirdV1 from '../../../models/firebird/firebird-v1.js';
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

const ROW_LIMITING_CLAUSES = ['first', 'skip', 'rows', 'fetch', 'offset'];

export function prepareFirebirdStatement(sql: string): string {
  return trimStatementTerminator(sql.replace(/(\r?\n|^)\s*\^\s*$/, ''));
}

class SQueryFirebirdV1 {
  private readonly db = new FirebirdV1();

  async query(
    sql: string,
    maxLines: number | null = null,
    connectionKey?: string,
    includeTotalRows: boolean = true
  ): Promise<QueryExecutionResult> {
    let totalRows: number | null = null;
    const executableSql = prepareFirebirdStatement(sql);
    const isSelectQuery = isReadOnlySelectQuery(executableSql);
    const rowLimit = normalizeRowLimit(maxLines);

    if (isSelectQuery && includeTotalRows) {
      try {
        const countResult = (await this.db.executeQuery(this.getCountQuery(executableSql), [], connectionKey)) as CountRow[];
        const total = countResult[0]?.TOTAL_ROWS;
        totalRows = total === null || total === undefined ? null : Number(total);
      } catch (error: unknown) {
        console.warn('Unable to count Firebird query rows. Running main query without total row count.', error);
      }
    }

    const limitedSql = rowLimit && isSelectQuery
      ? this.limitQueryResult(executableSql, rowLimit)
      : executableSql;

    const { rows: result, columns } = await this.db.executeQueryWithColumns(limitedSql, [], connectionKey);

    if (!isSelectQuery && result.length === 0) {
      return {
        success: true,
        database: 'Firebird',
        result: buildCommandResult(executableSql),
        totalRows: null
      };
    }

    return {
      success: true,
      database: 'Firebird',
      result,
      columns,
      totalRows
    };
  }

  limitQueryResult(sql: string, maxLines: number): string {
    const { prefix, mainSql } = splitCtePrefix(trimStatementTerminator(sql));
    return `${prefix}SELECT FIRST ${Math.max(0, Math.floor(maxLines))} * FROM (\n${mainSql}\n) limited_query_result`;
  }

  getCountQuery(sql: string): string {
    if (!isReadOnlySelectQuery(sql)) {
      throw new Error('Not a SELECT query for count calculation');
    }

    const hasRowLimitingClause = ROW_LIMITING_CLAUSES.some((clause) => hasTopLevelClause(sql, clause));
    const countableSql = hasRowLimitingClause ? trimStatementTerminator(sql) : removeTopLevelOrderBy(sql);
    const { prefix, mainSql } = splitCtePrefix(countableSql);

    return `${prefix}SELECT COUNT(*) AS "TOTAL_ROWS" FROM (\n${mainSql}\n) count_query`;
  }
}

export default new SQueryFirebirdV1();
