import { Injectable } from '@angular/core'
import type { SqlCodeFormatterOptions } from './sql-code-formatter.service'

type ResolvedSqlCodeFormatterOptions = Required<SqlCodeFormatterOptions>
type SqlBlockType = 'begin' | 'case' | 'if' | 'loop'
type SqlSection = 'select' | 'from' | 'list' | 'set' | 'predicate' | 'join' | null

interface IndentContext {
  openerLevel: number
  contentLevel: number
  blockDepth: number
  outerSection: SqlSection
}

interface SqlStatement {
  text: string
  terminated: boolean
  trailingComment?: string
}

interface FormattedLine {
  level: number
  text: string
}

interface ControlHeader {
  kind: 'open' | 'branch' | 'close' | 'line'
  lines: FormattedLine[]
  rest: string
}

interface CommaListEntry {
  value: string
  leadingComments: string[]
  trailingComment?: string
}

@Injectable({
  providedIn: 'root'
})
export class SqlFormatterLayoutService {
  private readonly lineCommentPattern = /^__DBOLT_SQL_LINE_COMMENT_\d+__$/
  private readonly protectedValuePattern = /__DBOLT_SQL_(?:LINE_COMMENT_|FMT_)(\d+)__/g
  private readonly blankLineMarker = '__DBOLT_SQL_BLANK_LINE__'
  private readonly selectFunctionMaxLength = 40
  private readonly inlineCaseBranchMaxLength = 40
  private readonly concatenationMaxLength = 80
  private readonly arithmeticBreakMinLength = 48
  private readonly spacedParenthesisWords = new Set([
    'AND', 'AS', 'ELSE', 'EXISTS', 'IF', 'IN', 'NOT', 'ON', 'OR', 'OVER', 'RETURN', 'THEN', 'VALUES', 'WHEN', 'WHILE'
  ])
  private readonly nonFunctionWords = new Set([
    'AND', 'ALL', 'ANY', 'AS', 'BY', 'ELSE', 'EXISTS', 'FROM', 'IF', 'IN', 'INTO', 'JOIN', 'NOT', 'ON', 'OR', 'OVER',
    'RETURN', 'SELECT', 'SOME', 'TABLE', 'THEN', 'USING', 'VALUES', 'WHEN', 'WHERE', 'WHILE'
  ])
  private protectedValues: string[] = []

  format(sql: string, options: ResolvedSqlCodeFormatterOptions, protectedValues: string[] = []): string {
    this.protectedValues = protectedValues

    return this.splitStatements(sql)
      .map((statement) => this.formatStatement(statement, options))
      .join(options.blankLineBetweenStatements ? '\n\n' : '\n')
      .trim()
  }

  private formatStatement(statement: SqlStatement, options: ResolvedSqlCodeFormatterOptions): string {
    const text = statement.text.trim()
    if (!text) return ''

    const formatted = this.formatStatementText(text, options)
    const terminator = statement.terminated ? ';' : ''
    const trailingComment = statement.trailingComment ? ` ${statement.trailingComment}` : ''

    return `${formatted}${terminator}${trailingComment}`
  }

  private formatStatementText(sql: string, options: ResolvedSqlCodeFormatterOptions): string {
    const { comments, body } = this.takeLeadingComments(sql)
    if (!body) return comments.join('\n')

    return [...comments, this.formatStatementBody(body, options)].join('\n')
  }

  private takeLeadingComments(sql: string): { comments: string[]; body: string } {
    const comments: string[] = []
    let body = sql.trim()
    let match: RegExpMatchArray | null

    while ((match = body.match(/^(__DBOLT_SQL_LINE_COMMENT_\d+__)\s*/))) {
      comments.push(match[1])
      body = body.slice(match[0].length)
    }

    return { comments, body: body.trim() }
  }

  private formatStatementBody(sql: string, options: ResolvedSqlCodeFormatterOptions): string {
    const lines = this.formatStatementKind(sql, options)
    if (lines) return this.renderLines(lines, options)

    return this.formatCreateOrAlterStatement(sql, options) ?? this.formatQueryStatement(sql, options, 0)
  }

  private formatStatementKind(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] | null {
    if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:PROCEDURE|PROC|FUNCTION)\b/i.test(sql)) return this.formatRoutine(sql, options)
    if (/^CREATE\s+(?:OR\s+REPLACE\s+)?TRIGGER\b/i.test(sql)) return this.formatTrigger(sql, options)
    if (/^DO\b/i.test(sql)) return this.formatDoBlock(sql, options)
    if (/^BEGIN\b(?!\s+(?:TRAN|TRANSACTION|WORK)\b)/i.test(sql)) return this.formatProceduralBlock(sql, options)
    if (/^CREATE\s+(?:(?:GLOBAL|LOCAL)\s+)?(?:TEMPORARY\s+)?(?:(?:COLUMN|ROW|VIRTUAL|HISTORY)\s+)?TABLE\b/i.test(sql)) return this.formatTableDefinition(sql)
    if (/^CREATE\s+(?:OR\s+REPLACE\s+)?TYPE\b/i.test(sql)) return this.formatTableDefinition(sql)
    if (/^CREATE\s+(?:OR\s+REPLACE\s+)?SEQUENCE\b/i.test(sql)) return this.formatSequence(sql)
    if (/^CREATE\s+(?:UNIQUE\s+)?(?:[A-Za-z]+\s+)?INDEX\b/i.test(sql)) return this.formatIndex(sql)
    if (/^CREATE\s+(?:OR\s+REPLACE\s+)?(?:PUBLIC\s+)?SYNONYM\b/i.test(sql)) return this.formatSplitClauses(sql, /^FOR\b/i)
    if (/^ALTER\s+TABLE\b/i.test(sql)) return this.formatAlterTable(sql)
    if (/^(GRANT|REVOKE)\b/i.test(sql)) return this.formatGrant(sql)
    if (/^CALL\b/i.test(sql)) return this.formatCall(sql)
    if (/^MERGE\s+INTO\b/i.test(sql)) return this.formatMerge(sql, options)
    if (/^(INSERT|UPSERT|REPLACE)\b/i.test(sql)) return this.formatInsert(sql, options)
    if (/^EXEC(?:UTE)?\s+IMMEDIATE\b/i.test(sql)) return this.formatSplitClauses(sql, /^(INTO|USING)\b/i)
    if (/^(SIGNAL|RESIGNAL)\b/i.test(sql)) return this.formatSplitClauses(sql, /^SET\b/i)
    if (/^RETURN\s+(SELECT|WITH)\b/i.test(sql)) return this.formatLeadingQuery(sql, /^RETURN/i, options)
    if (/^DECLARE\b/i.test(sql)) return this.formatDeclare(sql, options)
    if (/^\S+\s*:=/.test(sql)) return this.formatAssignment(sql, options)
    if (/^[A-Za-z_][A-Za-z0-9_$#]*\s*=\s*(SELECT|WITH)\b/i.test(sql)) return this.formatLeadingQuery(sql, /^[A-Za-z_][A-Za-z0-9_$#]*\s*=/, options)

    return null
  }

  private renderLines(lines: FormattedLine[], options: ResolvedSqlCodeFormatterOptions): string {
    const indentUnit = ' '.repeat(options.indentSize)

    return lines
      .flatMap((line) => line.text.split('\n').map((text) => ({ level: line.level, text })))
      .map((line) => line.text.trim() ? `${indentUnit.repeat(line.level)}${line.text.trimEnd()}` : '')
      .join('\n')
  }

  private textLines(text: string, level: number): FormattedLine[] {
    return text.split('\n').map((line) => ({ level, text: line }))
  }

  private inline(text: string): string {
    return this.normalizeLineSpacing(
      text
        .replace(/\s+/g, ' ')
        .replace(/(__DBOLT_SQL_LINE_COMMENT_\d+__)\s*/g, '$1\n')
        .trim()
    )
  }

  private appendToLastFormattedLine(lines: FormattedLine[], suffix: string): FormattedLine[] {
    if (!suffix || !lines.length) return lines

    const last = lines[lines.length - 1]
    return [...lines.slice(0, -1), { level: last.level, text: `${last.text}${suffix}` }]
  }

  private formatParenthesizedItems(
    prefix: string,
    inner: string,
    suffix: string,
    level: number,
    formatItem: (item: string) => FormattedLine[] = (item) => [{ level: 0, text: this.inline(item) }]
  ): FormattedLine[] {
    const items = this.splitTopLevel(inner, ',').filter((item) => item.trim())
    const lines: FormattedLine[] = [{ level, text: `${prefix} (` }]

    items.forEach((item, index) => {
      const comma = index < items.length - 1 ? ',' : ''
      const itemLines = this.appendToLastFormattedLine(formatItem(item), comma)
      lines.push(...itemLines.map((line) => ({ level: level + 1 + line.level, text: line.text })))
    })

    lines.push({ level, text: suffix ? `) ${suffix}` : ')' })
    return lines
  }

  private formatSplitClauses(sql: string, pattern: RegExp): FormattedLine[] {
    return this.splitBeforeTopLevel(sql, pattern).map((part, index) => ({
      level: index === 0 ? 0 : 1,
      text: this.inline(part)
    }))
  }

  private formatLeadingQuery(sql: string, prefixPattern: RegExp, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] {
    const prefix = sql.match(prefixPattern)?.[0] || ''
    const query = sql.slice(prefix.length).trim()

    return [
      { level: 0, text: this.inline(prefix) },
      ...this.textLines(this.formatQueryStatement(query, options, 0), 1)
    ]
  }

  private formatConditionLines(condition: string, level: number): FormattedLine[] {
    return this.breakLogicalOperators(this.inline(condition))
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line, index) => ({ level: index === 0 ? level : level + 1, text: this.inline(line) }))
  }

  private formatRoutine(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] | null {
    const asIndex = this.findCreateBodyAsIndex(sql)
    if (asIndex === -1) return null

    const header = sql.slice(0, asIndex).trim()
    const body = sql.slice(asIndex + 2).trim()
    const lines: FormattedLine[] = [
      ...this.formatRoutineHeader(header),
      { level: 0, text: sql.slice(asIndex, asIndex + 2) }
    ]

    if (/^BEGIN\b/i.test(body)) {
      lines.push(...this.formatProceduralBlock(body, options))
    } else if (body) {
      lines.push(...this.textLines(this.formatStatementText(body, options), options.indentCreateBody ? 1 : 0))
    }

    return lines
  }

  private formatRoutineHeader(header: string): FormattedLine[] {
    const clausePattern = /^(RETURNS|LANGUAGE|SQL\s+SECURITY|READS\s+SQL\s+DATA|DEFAULT\s+SCHEMA|DETERMINISTIC)\b/i
    const firstClause = this.findTopLevelPattern(header, clausePattern)
    const signatureEnd = firstClause ? firstClause.index : header.length
    const lines = this.formatRoutineSignature(header.slice(0, signatureEnd).trim())

    for (const clause of this.splitBeforeTopLevel(header.slice(signatureEnd), clausePattern)) {
      const tableReturn = clause.match(/^RETURNS\s+TABLE\s*\(/i)
      const closeIndex = tableReturn ? this.findMatchingParenthesis(clause, tableReturn[0].length - 1) : -1

      if (tableReturn && closeIndex !== -1) {
        lines.push(...this.formatParenthesizedItems(
          this.inline(clause.slice(0, tableReturn[0].length - 1)),
          clause.slice(tableReturn[0].length, closeIndex),
          this.inline(clause.slice(closeIndex + 1)),
          0
        ))
      } else {
        lines.push({ level: 0, text: this.inline(clause) })
      }
    }

    return lines
  }

  private formatRoutineSignature(signature: string): FormattedLine[] {
    const openIndex = signature.indexOf('(')
    const closeIndex = openIndex === -1 ? -1 : this.findMatchingParenthesis(signature, openIndex)
    if (closeIndex === -1) return [{ level: 0, text: this.inline(signature) }]

    const name = this.inline(signature.slice(0, openIndex))
    const inner = signature.slice(openIndex + 1, closeIndex)
    const suffix = this.inline(signature.slice(closeIndex + 1))
    if (!inner.trim()) return [{ level: 0, text: `${name}()${suffix ? ` ${suffix}` : ''}` }]

    return this.formatParenthesizedItems(name, inner, suffix, 0)
  }

  private formatTrigger(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] | null {
    const begin = this.findTopLevelPattern(sql, /^BEGIN\b/i)
    if (!begin) return null

    let header = sql.slice(0, begin.index).trim()
    const asMatch = header.match(/\s+(AS)$/i)
    if (asMatch) {
      header = header.slice(0, -asMatch[0].length).trim()
    }

    const lines: FormattedLine[] = []
    const parts = this.splitBeforeTopLevel(header, /^(BEFORE|AFTER|INSTEAD\s+OF|ON|REFERENCING|FOR\s+EACH)\b/i)

    parts.forEach((part, index) => {
      const referencing = part.match(/^REFERENCING\b/i)
      if (!referencing) {
        lines.push({ level: index === 0 ? 0 : 1, text: this.inline(part) })
        return
      }

      const items = this.splitTopLevel(part.slice(referencing[0].length).trim(), ',')
      lines.push({ level: 1, text: referencing[0] })
      items.forEach((item, itemIndex) => {
        lines.push({ level: 2, text: `${this.inline(item)}${itemIndex < items.length - 1 ? ',' : ''}` })
      })
    })

    if (asMatch) {
      lines.push({ level: 0, text: asMatch[1] })
    }

    lines.push(...this.formatProceduralBlock(sql.slice(begin.index), options))
    return lines
  }

  private formatDoBlock(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] | null {
    const begin = this.findTopLevelPattern(sql, /^BEGIN\b/i)
    if (!begin) return null

    return [
      { level: 0, text: this.inline(sql.slice(0, begin.index)) },
      ...this.formatProceduralBlock(sql.slice(begin.index), options)
    ]
  }

  private formatProceduralBlock(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] {
    const lines: FormattedLine[] = []
    let level = 0

    for (const piece of this.splitProceduralStatements(sql)) {
      let rest = piece.text.trim()

      while (rest) {
        const { comments, body } = this.takeLeadingComments(rest)
        comments.forEach((comment) => lines.push({ level, text: comment }))
        rest = body
        if (!rest) break

        const control = this.matchControlHeader(rest)
        if (!control) {
          const formatted = this.formatStatementText(rest, options)
          lines.push(...this.textLines(`${formatted}${piece.terminated ? ';' : ''}`, level))
          break
        }

        if (control.kind === 'close') {
          level = Math.max(0, level - 1)
        }

        const headerLevel = control.kind === 'branch' ? Math.max(0, level - 1) : level
        const headerLines = control.kind === 'close' && !control.rest && piece.terminated
          ? this.appendToLastFormattedLine(control.lines, ';')
          : control.lines
        lines.push(...headerLines.map((line) => ({ level: headerLevel + line.level, text: line.text })))

        if (control.kind === 'open') {
          level++
        }

        rest = control.rest
      }
    }

    return lines
  }

  private splitProceduralStatements(sql: string): SqlStatement[] {
    const statements: SqlStatement[] = []
    let level = 0
    let current = ''

    for (const char of sql) {
      if (char === '(') level++
      if (char === ')') level = Math.max(0, level - 1)

      if (char === ';' && level === 0) {
        if (current.trim()) {
          statements.push({ text: current.trim(), terminated: true })
        }
        current = ''
        continue
      }

      current += char
    }

    if (current.trim()) {
      statements.push({ text: current.trim(), terminated: false })
    }

    return statements
  }

  private matchControlHeader(sql: string): ControlHeader | null {
    const conditional = sql.match(/^(IF|ELSEIF)\b/i)
    if (conditional) {
      const then = this.findTopLevelPattern(sql, /^THEN\b/i, conditional[0].length)
      if (!then) return null

      const end = then.index + then.text.length
      return {
        kind: conditional[1].toUpperCase() === 'IF' ? 'open' : 'branch',
        lines: this.formatConditionLines(sql.slice(0, end), 0),
        rest: sql.slice(end).trim()
      }
    }

    const elseMatch = sql.match(/^ELSE\b/i)
    if (elseMatch) {
      return { kind: 'branch', lines: [{ level: 0, text: elseMatch[0] }], rest: sql.slice(elseMatch[0].length).trim() }
    }

    const endMatch = sql.match(/^END(?:\s+(?:IF|FOR|WHILE|LOOP|CASE))?\b/i)
    if (endMatch) {
      return {
        kind: 'close',
        lines: [{ level: 0, text: endMatch[0].replace(/\s+/g, ' ') }],
        rest: sql.slice(endMatch[0].length).trim()
      }
    }

    const loop = sql.match(/^(FOR|WHILE)\b/i)
    if (loop) {
      const doMatch = this.findTopLevelPattern(sql, /^DO\b/i, loop[0].length)
      if (!doMatch) return null

      const end = doMatch.index + doMatch.text.length
      return { kind: 'open', lines: this.formatConditionLines(sql.slice(0, end), 0), rest: sql.slice(end).trim() }
    }

    const opener = sql.match(/^(?:LOOP|BEGIN(?:\s+AUTONOMOUS\s+TRANSACTION)?)\b(?!\s+(?:TRAN|TRANSACTION|WORK)\b)/i)
    if (opener) {
      return {
        kind: 'open',
        lines: [{ level: 0, text: opener[0].replace(/\s+/g, ' ') }],
        rest: sql.slice(opener[0].length).trim()
      }
    }

    if (/^DECLARE\b/i.test(sql) && this.findTopLevelPattern(sql, /^HANDLER\b/i)) {
      const begin = this.findTopLevelPattern(sql, /^BEGIN\b/i)
      if (begin) {
        return {
          kind: 'line',
          lines: [{ level: 0, text: this.inline(sql.slice(0, begin.index)) }],
          rest: sql.slice(begin.index).trim()
        }
      }
    }

    return null
  }

  private formatTableDefinition(sql: string): FormattedLine[] | null {
    const openIndex = sql.indexOf('(')
    const closeIndex = openIndex === -1 ? -1 : this.findMatchingParenthesis(sql, openIndex)
    if (closeIndex === -1) return null

    const inner = sql.slice(openIndex + 1, closeIndex)
    if (/^\s*(SELECT|WITH)\b/i.test(inner)) return null

    return this.formatParenthesizedItems(
      this.inline(sql.slice(0, openIndex)),
      inner,
      this.inline(sql.slice(closeIndex + 1)),
      0,
      (item) => this.formatColumnDefinition(item)
    )
  }

  private formatColumnDefinition(definition: string): FormattedLine[] {
    const text = this.inline(definition)
    const constraint = text.match(/^CONSTRAINT\s+\S+/i)
    if (!constraint) return [{ level: 0, text }]

    const parts = this.splitBeforeTopLevel(
      text.slice(constraint[0].length),
      /^(PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|REFERENCES|ON\s+(?:DELETE|UPDATE))\b/i
    )

    return [
      { level: 0, text: constraint[0] },
      ...parts.map((part) => ({ level: 1, text: this.inline(part) }))
    ]
  }

  private formatSequence(sql: string): FormattedLine[] {
    return this.formatSplitClauses(
      sql,
      /^(START\s+WITH|INCREMENT\s+BY|NO\s+(?:MINVALUE|MAXVALUE|CYCLE|CACHE)|MINVALUE|MAXVALUE|CYCLE|CACHE|RESET\s+BY|OWNED\s+BY)\b/i
    )
  }

  private formatIndex(sql: string): FormattedLine[] | null {
    const on = this.findTopLevelPattern(sql, /^ON\b/i)
    if (!on) return null

    const target = sql.slice(on.index).trim()
    const openIndex = target.indexOf('(')
    const closeIndex = openIndex === -1 ? -1 : this.findMatchingParenthesis(target, openIndex)
    const lines: FormattedLine[] = [{ level: 0, text: this.inline(sql.slice(0, on.index)) }]

    if (closeIndex === -1) {
      lines.push({ level: 1, text: this.inline(target) })
      return lines
    }

    const prefix = this.inline(target.slice(0, openIndex))
    const inner = target.slice(openIndex + 1, closeIndex)
    const suffix = this.inline(target.slice(closeIndex + 1))

    if (this.splitTopLevel(inner, ',').length > 1) {
      lines.push(...this.formatParenthesizedItems(prefix, inner, suffix, 1))
    } else {
      lines.push({ level: 1, text: `${prefix} (${this.inline(inner)})${suffix ? ` ${suffix}` : ''}` })
    }

    return lines
  }

  private formatAlterTable(sql: string): FormattedLine[] | null {
    const match = sql.match(/^(ALTER\s+TABLE\s+\S+)\s+([\s\S]+)$/i)
    if (!match) return null

    const lines: FormattedLine[] = [{ level: 0, text: this.inline(match[1]) }]
    const action = match[2].trim()
    const listAction = action.match(/^(ADD|ALTER)\s*\(/i)
    const constraint = action.match(/^ADD\s+CONSTRAINT\s+\S+/i)

    if (listAction) {
      const openIndex = listAction[0].length - 1
      const closeIndex = this.findMatchingParenthesis(action, openIndex)
      if (closeIndex === -1) return null

      lines.push(...this.formatParenthesizedItems(
        listAction[1],
        action.slice(openIndex + 1, closeIndex),
        this.inline(action.slice(closeIndex + 1)),
        1,
        (item) => this.formatColumnDefinition(item)
      ))
    } else if (constraint) {
      lines.push({ level: 1, text: this.inline(constraint[0]) })
      this.splitBeforeTopLevel(
        action.slice(constraint[0].length),
        /^(PRIMARY\s+KEY|UNIQUE|CHECK|FOREIGN\s+KEY|REFERENCES|ON\s+(?:DELETE|UPDATE))\b/i
      ).forEach((part) => lines.push({ level: 2, text: this.inline(part) }))
    } else {
      lines.push({ level: 1, text: this.inline(action) })
    }

    return lines
  }

  private formatGrant(sql: string): FormattedLine[] | null {
    const match = sql.match(/^(GRANT|REVOKE)\s+([\s\S]+)$/i)
    if (!match) return null

    const rest = match[2]
    const on = this.findTopLevelPattern(rest, /^ON\b/i)
    const target = this.findTopLevelPattern(rest, /^(TO|FROM)\b/i, on ? on.index + on.text.length : 0)
    const option = this.findTopLevelPattern(rest, /^WITH\s+(?:GRANT|ADMIN)\s+OPTION\b/i, target ? target.index : 0)
    const privilegesEnd = on?.index ?? target?.index ?? rest.length
    const lines: FormattedLine[] = [
      { level: 0, text: match[1] },
      { level: 1, text: this.inline(rest.slice(0, privilegesEnd)) }
    ]

    if (on) {
      const objectText = rest.slice(on.index + on.text.length, target?.index ?? option?.index ?? rest.length).trim()
      const objectType = objectText.match(/^(SCHEMA|TABLE|VIEW|PROCEDURE|FUNCTION|SEQUENCE|TYPE|TRIGGER|DATABASE)\s+(?=\S)/i)
      lines.push(
        { level: 0, text: objectType ? `${on.text} ${objectType[1]}` : on.text },
        { level: 1, text: this.inline(objectType ? objectText.slice(objectType[0].length) : objectText) }
      )
    }

    if (target) {
      lines.push(
        { level: 0, text: target.text },
        { level: 1, text: this.inline(rest.slice(target.index + target.text.length, option?.index ?? rest.length)) }
      )
    }

    if (option) {
      lines.push({ level: 0, text: this.inline(rest.slice(option.index)) })
    }

    return lines
  }

  private formatCall(sql: string): FormattedLine[] {
    const openIndex = sql.indexOf('(')
    const closeIndex = openIndex === -1 ? -1 : this.findMatchingParenthesis(sql, openIndex)
    if (closeIndex === -1) return [{ level: 0, text: this.inline(sql) }]

    const name = this.inline(sql.slice(0, openIndex))
    const inner = sql.slice(openIndex + 1, closeIndex)
    const suffix = this.inline(sql.slice(closeIndex + 1))

    if (this.splitTopLevel(inner, ',').filter((item) => item.trim()).length >= 2) {
      return this.formatParenthesizedItems(name, inner, suffix, 0)
    }

    return [{ level: 0, text: `${name} (${this.inline(inner)})${suffix ? ` ${suffix}` : ''}` }]
  }

  private formatMerge(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] | null {
    const into = sql.match(/^MERGE\s+INTO\b/i)
    if (!into) return null

    const using = this.findTopLevelPattern(sql, /^USING\b/i, into[0].length)
    const on = using ? this.findTopLevelPattern(sql, /^ON\b/i, using.index + using.text.length) : null
    if (!using || !on) return null

    const firstWhen = this.findTopLevelPattern(sql, /^WHEN\b/i, on.index + on.text.length)
    const lines: FormattedLine[] = [
      { level: 0, text: this.inline(into[0]) },
      { level: 1, text: this.inline(sql.slice(into[0].length, using.index)) }
    ]

    const source = sql.slice(using.index + using.text.length, on.index).trim()
    const sourceClose = source.startsWith('(') ? this.findMatchingParenthesis(source, 0) : -1
    if (sourceClose !== -1) {
      const suffix = this.inline(source.slice(sourceClose + 1))
      lines.push(
        { level: 0, text: `${using.text} (` },
        ...this.textLines(this.formatStatementText(source.slice(1, sourceClose), options), 1),
        { level: 0, text: suffix ? `) ${suffix}` : ')' }
      )
    } else {
      lines.push({ level: 0, text: using.text }, { level: 1, text: this.inline(source) })
    }

    const condition = sql.slice(on.index + on.text.length, firstWhen?.index ?? sql.length).trim()
    if (condition.startsWith('(') && this.findMatchingParenthesis(condition, 0) === condition.length - 1) {
      lines.push(
        { level: 0, text: `${on.text} (` },
        ...this.formatConditionLines(condition.slice(1, -1), 1),
        { level: 0, text: ')' }
      )
    } else {
      lines.push(...this.formatConditionLines(`${on.text} ${condition}`, 0))
    }

    if (!firstWhen) return lines

    for (const clause of this.splitBeforeTopLevel(sql.slice(firstWhen.index), /^WHEN\b/i)) {
      const then = this.findTopLevelPattern(clause, /^THEN\b/i)
      if (!then) {
        lines.push({ level: 0, text: this.inline(clause) })
        continue
      }

      const headerEnd = then.index + then.text.length
      lines.push({ level: 0, text: this.inline(clause.slice(0, headerEnd)) })
      lines.push(...this.formatMergeAction(clause.slice(headerEnd).trim(), 1))
    }

    return lines
  }

  private formatMergeAction(action: string, level: number): FormattedLine[] {
    const update = action.match(/^UPDATE\s+SET\b/i)
    if (update) {
      const assignments = this.splitTopLevel(action.slice(update[0].length).trim(), ',')
      return [
        { level, text: this.inline(update[0]) },
        ...assignments.map((assignment, index) => ({
          level: level + 1,
          text: `${this.inline(assignment)}${index < assignments.length - 1 ? ',' : ''}`
        }))
      ]
    }

    const insert = action.match(/^INSERT\b/i)
    if (!insert) return [{ level, text: this.inline(action) }]

    const lines: FormattedLine[] = []
    let rest = action.slice(insert[0].length).trim()

    if (rest.startsWith('(')) {
      const closeIndex = this.findMatchingParenthesis(rest, 0)
      lines.push(...this.formatParenthesizedItems(insert[0], rest.slice(1, closeIndex), '', level))
      rest = rest.slice(closeIndex + 1).trim()
    } else {
      lines.push({ level, text: insert[0] })
    }

    const values = rest.match(/^VALUES\s*\(/i)
    if (values) {
      const openIndex = values[0].length - 1
      const closeIndex = this.findMatchingParenthesis(rest, openIndex)
      lines.push(...this.formatParenthesizedItems(
        this.inline(rest.slice(0, openIndex)),
        rest.slice(openIndex + 1, closeIndex),
        this.inline(rest.slice(closeIndex + 1)),
        level
      ))
    } else if (rest) {
      lines.push({ level, text: this.inline(rest) })
    }

    return lines
  }

  private formatInsert(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] | null {
    const match = sql.match(/^(INSERT\s+INTO|INSERT|UPSERT|REPLACE\s+INTO|REPLACE)\s+([^\s(]+)\s*/i)
    if (!match) return null

    const head = `${match[1].replace(/\s+/g, ' ')} ${match[2]}`
    const lines: FormattedLine[] = []
    let rest = sql.slice(match[0].length).trim()

    if (rest.startsWith('(') && !/^\(\s*(SELECT|WITH)\b/i.test(rest)) {
      const closeIndex = this.findMatchingParenthesis(rest, 0)
      if (closeIndex === -1) return null

      const inner = rest.slice(1, closeIndex)
      if (this.splitTopLevel(inner, ',').length > 1) {
        lines.push(...this.formatParenthesizedItems(head, inner, '', 0))
      } else {
        lines.push({ level: 0, text: `${head} (${this.inline(inner)})` })
      }
      rest = rest.slice(closeIndex + 1).trim()
    } else {
      lines.push({ level: 0, text: head })
    }

    const primaryKey = rest.match(/\s*\bWITH\s+PRIMARY\s+KEY\s*$/i)
    if (primaryKey) {
      rest = rest.slice(0, primaryKey.index).trim()
    }

    if (rest) {
      lines.push(...this.textLines(this.formatQueryStatement(rest, options, 0), 0))
    }

    if (primaryKey) {
      lines.push({ level: 0, text: this.inline(primaryKey[0]) })
    }

    return lines
  }

  private formatDeclare(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] {
    const forMatch = this.findTopLevelPattern(sql, /^FOR\b/i)
    const afterFor = forMatch ? sql.slice(forMatch.index + forMatch.text.length).trim() : ''

    if (forMatch && /\bCURSOR\b/i.test(sql.slice(0, forMatch.index)) && /^(SELECT|WITH)\b/i.test(afterFor)) {
      return [
        { level: 0, text: this.inline(sql.slice(0, forMatch.index + forMatch.text.length)) },
        ...this.textLines(this.formatQueryStatement(afterFor, options, 0), 1)
      ]
    }

    return [{ level: 0, text: this.inline(sql) }]
  }

  private formatAssignment(sql: string, options: ResolvedSqlCodeFormatterOptions): FormattedLine[] {
    const operatorIndex = sql.indexOf(':=')
    const target = this.inline(sql.slice(0, operatorIndex))
    const expression = sql.slice(operatorIndex + 2).trim()

    if (/^(SELECT|WITH)\b/i.test(expression)) {
      return [
        { level: 0, text: `${target} :=` },
        ...this.textLines(this.formatQueryStatement(expression, options, 0), 1)
      ]
    }

    const operands = this.splitTopLevelOperator(expression, '||')
    if (operands.length > 1 && this.displayLength(`${target} := ${expression}`) > this.concatenationMaxLength) {
      return [
        { level: 0, text: `${target} :=` },
        ...operands.map((operand, index) => ({
          level: 1,
          text: `${this.inline(operand)}${index < operands.length - 1 ? ' ||' : ''}`
        }))
      ]
    }

    const formatted = this.formatParenthesizedLists(`${target} := ${expression}`, options, true)
    return this.textLines(this.normalizeLines(formatted, options, 0), 0)
  }

  private splitTopLevelOperator(value: string, operator: string): string[] {
    const parts: string[] = []
    let level = 0
    let start = 0

    for (let index = 0; index < value.length; index++) {
      const char = value[index]
      if (char === '(') level++
      if (char === ')') level = Math.max(0, level - 1)

      if (level === 0 && value.startsWith(operator, index)) {
        parts.push(value.slice(start, index).trim())
        start = index + operator.length
        index += operator.length - 1
      }
    }

    parts.push(value.slice(start).trim())
    return parts.filter(Boolean)
  }

  private findTopLevelPattern(
    sql: string,
    pattern: RegExp,
    startIndex: number = 0
  ): { index: number; text: string } | null {
    let level = 0
    let caseDepth = 0

    for (let index = startIndex; index < sql.length; index++) {
      const char = sql[index]

      if (char === '(') {
        level++
        continue
      }

      if (char === ')') {
        level = Math.max(0, level - 1)
        continue
      }

      if (level > 0) continue

      const word = this.readWordAt(sql, index)
      if (!word) continue

      if (caseDepth === 0) {
        const match = sql.slice(index).match(pattern)
        if (match && match.index === 0) {
          return { index, text: match[0] }
        }
      }

      const upperWord = word.toUpperCase()
      if (upperWord === 'CASE') {
        caseDepth++
      } else if (upperWord === 'END' && caseDepth > 0) {
        caseDepth--
      }

      index += word.length - 1
    }

    return null
  }

  private splitBeforeTopLevel(sql: string, pattern: RegExp): string[] {
    const parts: string[] = []
    let start = 0
    let searchFrom = 0

    while (searchFrom < sql.length) {
      const match = this.findTopLevelPattern(sql, pattern, searchFrom)
      if (!match) break

      if (match.index > start && sql.slice(start, match.index).trim()) {
        parts.push(sql.slice(start, match.index).trim())
        start = match.index
      }

      searchFrom = match.index + match.text.length
    }

    parts.push(sql.slice(start).trim())
    return parts.filter(Boolean)
  }

  private formatCreateOrAlterStatement(sql: string, options: ResolvedSqlCodeFormatterOptions): string | null {
    if (!/^(CREATE|ALTER)\b/i.test(sql)) return null
    if (!/\b(VIEW|PROCEDURE|PROC|FUNCTION)\b/i.test(sql)) return null

    const asIndex = this.findCreateBodyAsIndex(sql)
    if (asIndex === -1) return null

    const header = sql.slice(0, asIndex).trim()
    const body = sql.slice(asIndex + 2).trim()
    if (!body) return `${header} AS`

    const bodyBaseLevel = options.indentCreateBody && !/^BEGIN\b/i.test(body)
      ? 1
      : 0

    return [
      `${header} AS`,
      this.formatQueryStatement(body, options, bodyBaseLevel)
    ].join('\n')
  }

  private findCreateBodyAsIndex(sql: string): number {
    const asIndexes = this.findTopLevelWordIndexes(sql, 'as', 0)
    const bodyStartPattern = /^(BEGIN|RETURN|SELECT|WITH|DECLARE|SET|INSERT|UPDATE|DELETE|IF|EXEC|EXECUTE|CALL)\b/i

    for (const asIndex of asIndexes) {
      const afterAs = sql.slice(asIndex + 2).trim()
      if (bodyStartPattern.test(afterAs)) {
        return asIndex
      }
    }

    return asIndexes[asIndexes.length - 1] ?? -1
  }

  private formatQueryStatement(sql: string, options: ResolvedSqlCodeFormatterOptions, baseLevel: number): string {
    let formatted = this.formatParenthesizedLists(sql, options)
    formatted = this.formatDmlLists(formatted, options)
    formatted = this.formatSelectLists(formatted, options)
    formatted = this.formatClauseLists(formatted, options)
    formatted = this.separateCommonTableExpressions(formatted)
    formatted = this.breakClauses(formatted)

    return this.normalizeLines(formatted, options, baseLevel)
  }

  private formatSelectLists(sql: string, options: ResolvedSqlCodeFormatterOptions): string {
    let result = ''
    let cursor = 0

    while (cursor < sql.length) {
      const selectIndex = this.findNextWord(sql, 'select', cursor)
      if (selectIndex === -1) {
        result += sql.slice(cursor)
        break
      }

      const fromIndex = this.findTopLevelWord(sql, 'from', selectIndex + 6)
      if (fromIndex === -1) {
        result += sql.slice(cursor)
        break
      }

      result += sql.slice(cursor, selectIndex)

      const selectKeyword = sql.slice(selectIndex, selectIndex + 6)
      const selectText = this.formatSelectLists(sql.slice(selectIndex + 6, fromIndex), options).trim()
      const intoIndex = this.findTopLevelWord(selectText, 'into', 0)
      const columnText = intoIndex === -1 ? selectText : selectText.slice(0, intoIndex).trim()
      const columns = this.splitTopLevel(columnText, ',')
        .map((column) => this.breakLongArithmeticExpression(column))

      result += `${selectKeyword}\n${this.formatCommaList(columns, options).join('\n')}\n`

      if (intoIndex !== -1) {
        const variables = this.splitTopLevel(selectText.slice(intoIndex + 4).trim(), ',')
        result += `${selectText.slice(intoIndex, intoIndex + 4)}\n${this.formatCommaList(variables, options).join('\n')}\n`
      }
      cursor = fromIndex
    }

    return result
  }

  private formatClauseLists(sql: string, options: ResolvedSqlCodeFormatterOptions): string {
    const pattern = /\b(GROUP|ORDER)\s+BY\b/gi
    let result = ''
    let cursor = 0
    let match: RegExpExecArray | null

    while ((match = pattern.exec(sql))) {
      const clauseIndex = match.index
      if (clauseIndex < cursor || this.isInsideWindowSpecification(sql, clauseIndex)) continue

      const contentStart = clauseIndex + match[0].length
      const boundaries = match[1].toUpperCase() === 'GROUP'
        ? ['having', 'order', 'limit', 'offset', 'fetch', 'union', 'except', 'intersect', 'returning']
        : ['limit', 'offset', 'fetch', 'for', 'union', 'except', 'intersect', 'returning']
      const contentEnd = this.findClauseEnd(sql, contentStart, boundaries)
      const rawContent = sql.slice(contentStart, contentEnd)
      const trailingWhitespace = rawContent.match(/\s*$/)?.[0] || ''
      const values = this.splitTopLevel(rawContent.trim(), ',')

      result += sql.slice(cursor, clauseIndex)
      result += `${match[0].replace(/\s+/g, ' ')}\n`
      result += this.formatCommaList(values, options).join('\n')
      result += trailingWhitespace
      cursor = contentEnd
      pattern.lastIndex = contentEnd
    }

    return result + sql.slice(cursor)
  }

  private findClauseEnd(sql: string, startIndex: number, boundaries: string[]): number {
    let level = 0

    for (let index = startIndex; index < sql.length; index++) {
      const char = sql[index]

      if (char === '(') {
        level++
        continue
      }

      if (char === ')') {
        if (level === 0) return index
        level--
        continue
      }

      if (level > 0) continue
      if (char === ';') return index
      if (boundaries.some((word) => this.isWordAt(sql, word, index))) return index
    }

    return sql.length
  }

  private isInsideWindowSpecification(sql: string, index: number): boolean {
    let level = 0

    for (let cursor = index - 1; cursor >= 0; cursor--) {
      const char = sql[cursor]

      if (char === ')') {
        level++
      } else if (char === '(') {
        if (level === 0) {
          return ['OVER', 'GROUP'].includes(this.getPreviousWord(sql.slice(0, cursor)))
        }
        level--
      }
    }

    return false
  }

  private separateCommonTableExpressions(sql: string): string {
    let result = sql
    const pattern = /\bWITH\b/gi
    let match: RegExpExecArray | null

    while ((match = pattern.exec(result))) {
      const before = result.slice(0, match.index).trimEnd()
      if (before && !before.endsWith('(')) continue

      result = `${result.slice(0, match.index)}${this.separateCommonTableExpressionsAt(result.slice(match.index))}`
      pattern.lastIndex = match.index + match[0].length
    }

    return result
  }

  private separateCommonTableExpressionsAt(sql: string): string {
    let result = ''
    let level = 0

    for (let index = 0; index < sql.length; index++) {
      const char = sql[index]
      result += char

      if (char === '(') {
        level++
        continue
      }

      if (char !== ')') continue

      if (level === 0) {
        return result + sql.slice(index + 1)
      }

      level--
      if (level > 0) continue

      const rest = sql.slice(index + 1)
      const commaMatch = rest.match(/^\s*,\s*/)
      if (commaMatch) {
        result += `,\n${this.blankLineMarker}\n`
        index += commaMatch[0].length
        continue
      }

      const statementMatch = rest.match(/^\s*(?=(?:SELECT|INSERT|UPDATE|DELETE|MERGE)\b)/i)
      if (statementMatch) {
        result += `\n${this.blankLineMarker}\n`
        result += rest.slice(statementMatch[0].length)
        break
      }
    }

    return result
  }

  private formatDmlLists(sql: string, options: ResolvedSqlCodeFormatterOptions): string {
    return this.formatStatementSegments(sql, /\bUPDATE\b[^;]*(?:;|$)/gi, (segment) => {
      const setIndex = this.findTopLevelWord(segment, 'set', 0)
      if (setIndex === -1) return segment

      const assignmentStart = setIndex + 3
      const assignmentEnd = this.findFirstTopLevelBoundary(
        segment,
        ['from', 'where', 'returning'],
        assignmentStart
      )
      const assignments = this.splitTopLevel(
        segment.slice(assignmentStart, assignmentEnd).trim(),
        ','
      )

      if (assignments.length < 2) return segment

      return [
        segment.slice(0, setIndex).trimEnd(),
        'SET',
        this.formatCommaList(assignments, options).join('\n'),
        segment.slice(assignmentEnd).trimStart()
      ].filter(Boolean).join('\n')
    }, options)
  }

  private formatStatementSegments(
    sql: string,
    pattern: RegExp,
    formatter: (segment: string) => string,
    options: ResolvedSqlCodeFormatterOptions
  ): string {
    const updated = sql.replace(pattern, (segment) => formatter(segment))

    return updated.replace(/\bVALUES\b[\s\S]*?(?=;|\bRETURNING\b|$)/gi, (valuesClause) => {
      const valuesIndex = this.findTopLevelWord(valuesClause, 'values', 0)
      if (valuesIndex === -1) return valuesClause

      const values = this.splitTopLevel(valuesClause.slice(valuesIndex + 6).trim(), ',')
      if (values.length < 2 || !values.every((value) => value.trim().startsWith('('))) {
        return valuesClause
      }

      return `${valuesClause.slice(0, valuesIndex + 6)}\n${this.formatCommaList(values, options).join('\n')}`
    })
  }

  private formatParenthesizedLists(
    sql: string,
    options: ResolvedSqlCodeFormatterOptions,
    inheritedSelectList: boolean = false,
    insideBrokenCall: boolean = false
  ): string {
    let result = ''
    let inSelectList = inheritedSelectList
    let inCaseCondition = false

    for (let index = 0; index < sql.length; index++) {
      const char = sql[index]

      if (char !== '(') {
        const word = this.readWordAt(sql, index)
        if (word) {
          const upperWord = word.toUpperCase()

          if (upperWord === 'SELECT') {
            inSelectList = true
            inCaseCondition = false
          } else if (['FROM', 'WHERE', 'GROUP', 'ORDER', 'HAVING', 'JOIN', 'ON', 'SET', 'VALUES', 'INTO', 'UNION', 'LIMIT'].includes(upperWord)) {
            inSelectList = false
          } else if (upperWord === 'WHEN') {
            inCaseCondition = true
          } else if (['THEN', 'ELSE', 'END'].includes(upperWord)) {
            inCaseCondition = false
          }

          result += word
          index += word.length - 1
          continue
        }

        if (char === ';') {
          inSelectList = false
          inCaseCondition = false
        }

        result += char
        continue
      }

      const closingIndex = this.findMatchingParenthesis(sql, index)
      if (closingIndex === -1) {
        result += sql.slice(index)
        break
      }

      const rawContent = sql.slice(index + 1, closingIndex)
      const previousWord = this.getPreviousWord(result)
      const isSubquery = /^\s*(SELECT|WITH)\b/i.test(rawContent)
      const isWindowSpecification = previousWord === 'OVER'
      const isFunctionCall = !isSubquery &&
        this.isWordCharacter(result[result.length - 1]) &&
        !this.nonFunctionWords.has(previousWord)
      const selectExpression = !isSubquery && inSelectList && !inCaseCondition
      const rawBreaksSelectFunction = isFunctionCall &&
        selectExpression &&
        this.shouldBreakSelectFunction(result, rawContent, this.splitTopLevel(rawContent, ','))
      const childInsideBrokenCall = isFunctionCall
        ? rawBreaksSelectFunction
        : insideBrokenCall && !isSubquery
      const content = this.formatParenthesizedLists(rawContent, options, selectExpression, childInsideBrokenCall)

      if (!isFunctionCall && this.isFullyWrapped(rawContent)) {
        const wrapperPrefix = this.spacedParenthesisWords.has(previousWord) && !this.endsWithWhitespace(result) ? ' ' : ''
        result += `${wrapperPrefix}(${content.trim()})`
        index = closingIndex
        continue
      }

      const values = this.splitTopLevel(content, ',')
      const insertColumnList = /\bINSERT\s+INTO\s+\S+\s*$/i.test(this.tail(result))
      const keywordList = ['IN', 'VALUES'].includes(previousWord)
      const containsLineComment = this.hasTopLevelLineComment(content)
      const complexGrouping = this.displayLength(content) > this.arithmeticBreakMinLength && (
        this.hasTopLevelLogicalOperator(content) ||
        this.hasTopLevelArithmeticOperator(content)
      )
      const breaksSelectFunction = isFunctionCall &&
        selectExpression &&
        (rawBreaksSelectFunction || content.includes('\n'))
      const breaksGrouping = !isFunctionCall &&
        !isSubquery &&
        selectExpression &&
        insideBrokenCall &&
        this.hasTopLevelOperator(content, ['+', '-', '*', '/'])
      const shouldBreak = isSubquery ||
        (isWindowSpecification && Boolean(content.trim())) ||
        breaksSelectFunction ||
        breaksGrouping ||
        values.length >= 3 ||
        ((keywordList || insertColumnList) && values.length > 1) ||
        containsLineComment ||
        complexGrouping
      const needsLeadingSpace = insertColumnList || this.spacedParenthesisWords.has(previousWord)
      const prefix = needsLeadingSpace && !this.endsWithWhitespace(result) ? ' ' : ''

      if (shouldBreak) {
        const formattedContent = values.length > 1 && !isSubquery && !isWindowSpecification
          ? this.formatCommaList(values, options).join('\n')
          : isSubquery || isWindowSpecification
            ? content.trim()
            : this.breakLongArithmeticExpression(content)
        result += `${prefix}(\n${formattedContent}\n)`
      } else {
        result += `${prefix}(${content.trim()})`
      }

      index = closingIndex
    }

    return result
  }

  private shouldBreakSelectFunction(precedingSql: string, content: string, values: string[]): boolean {
    const functionName = this.getTrailingName(precedingSql)

    return values.length >= 3 ||
      /\bCASE\b/i.test(content) ||
      this.hasTopLevelOperator(content, ['+', '-', '*', '/']) ||
      this.displayLength(`${functionName}(${content.trim()})`) > this.selectFunctionMaxLength
  }

  private hasTopLevelLineComment(value: string): boolean {
    const marker = '__DBOLT_SQL_LINE_COMMENT_'
    let level = 0

    for (let index = 0; index < value.length; index++) {
      const char = value[index]

      if (char === '(') {
        level++
      } else if (char === ')') {
        level = Math.max(0, level - 1)
      } else if (level === 0 && char === '_' && value.startsWith(marker, index)) {
        return true
      }
    }

    return false
  }

  private isFullyWrapped(value: string): boolean {
    const trimmed = value.trim()
    return trimmed.startsWith('(') && this.findMatchingParenthesis(trimmed, 0) === trimmed.length - 1
  }

  private readWordAt(sql: string, index: number): string | null {
    if (this.isWordCharacter(sql[index - 1])) return null

    return sql.slice(index).match(/^[A-Za-z_][A-Za-z0-9_$#]*/)?.[0] || null
  }

  private displayLength(value: string): number {
    return value.replace(this.protectedValuePattern, (_, index) => this.protectedValues[Number(index)] || '').length
  }

  private findMatchingParenthesis(sql: string, openingIndex: number): number {
    let level = 0

    for (let index = openingIndex; index < sql.length; index++) {
      if (sql[index] === '(') {
        level++
      } else if (sql[index] === ')') {
        level--
        if (level === 0) return index
      }
    }

    return -1
  }

  private getPreviousWord(value: string): string {
    let end = value.length
    while (end > 0 && /\s/.test(value[end - 1])) end--

    let start = end
    while (start > 0 && this.isWordCharacter(value[start - 1])) start--

    return value.slice(start, end).replace(/^[^A-Za-z_]+/, '').toUpperCase()
  }

  private getTrailingName(value: string): string {
    let start = value.length
    while (start > 0 && /[A-Za-z0-9_$#.]/.test(value[start - 1])) start--

    return value.slice(start)
  }

  private endsWithWhitespace(value: string): boolean {
    return /\s/.test(value[value.length - 1] || '')
  }

  private tail(value: string, length: number = 200): string {
    return value.length > length ? value.slice(-length) : value
  }

  private formatCommaList(values: string[], options: ResolvedSqlCodeFormatterOptions): string[] {
    const entries = this.toCommaListEntries(values)

    return entries.map((entry, index) => {
      const needsComma = index < entries.length - 1
      const comma = needsComma ? ',' : ''
      const trailingComment = entry.trailingComment ? ` ${entry.trailingComment}` : ''
      let value = entry.value

      if (options.commaStyle === 'leading' && needsComma) {
        value = entry.trailingComment
          ? this.appendToLastLine(value, trailingComment)
          : value
      } else {
        value = this.appendToLastLine(value, `${comma}${trailingComment}`)
      }

      if (options.commaStyle === 'leading' && index > 0) {
        value = `, ${value}`
      }

      return entry.leadingComments.length
        ? `${entry.leadingComments.join('\n')}\n${value}`
        : value
    })
  }

  private toCommaListEntries(values: string[]): CommaListEntry[] {
    const entries = values.map((value): CommaListEntry => ({
      value: value.trim(),
      leadingComments: []
    }))

    for (let index = 1; index < entries.length; index++) {
      const lines = entries[index].value.split('\n').map((line) => line.trim()).filter(Boolean)
      const comments: string[] = []

      while (lines.length && this.lineCommentPattern.test(lines[0])) {
        comments.push(lines.shift() || '')
      }

      if (!comments.length) continue

      entries[index - 1].trailingComment = comments.shift()
      entries[index].leadingComments = comments
      entries[index].value = lines.join('\n')
    }

    return entries.filter((entry) => entry.value || entry.leadingComments.length)
  }

  private appendToLastLine(value: string, suffix: string): string {
    if (!suffix) return value

    const lines = value.split('\n')
    const lastIndex = lines.length - 1
    lines[lastIndex] = `${lines[lastIndex]}${suffix}`

    return lines.join('\n')
  }

  private breakLongArithmeticExpression(value: string): string {
    if (
      value.includes('\n') ||
      /\bCASE\b/i.test(value) ||
      this.displayLength(value.trim()) < this.arithmeticBreakMinLength ||
      !this.hasTopLevelArithmeticOperator(value)
    ) {
      return value.trim()
    }

    let level = 0

    for (let index = 0; index < value.length; index++) {
      const char = value[index]
      if (char === '(') {
        level++
        continue
      }
      if (char === ')') {
        level = Math.max(0, level - 1)
        continue
      }

      if (
        level === 0 &&
        ['+', '-'].includes(char) &&
        /\s/.test(value[index - 1] || '') &&
        /\s/.test(value[index + 1] || '')
      ) {
        return `${value.slice(0, index).trimEnd()}\n${value.slice(index).trimStart()}`
      }
    }

    return value.trim()
  }

  private hasTopLevelArithmeticOperator(value: string): boolean {
    return this.hasTopLevelOperator(value, ['+', '-'])
  }

  private hasTopLevelOperator(value: string, operators: string[]): boolean {
    let level = 0

    for (let index = 0; index < value.length; index++) {
      const char = value[index]
      if (char === '(') level++
      if (char === ')') level = Math.max(0, level - 1)
      if (
        level === 0 &&
        operators.includes(char) &&
        /\s/.test(value[index - 1] || '') &&
        /\s/.test(value[index + 1] || '')
      ) {
        return true
      }
    }

    return false
  }

  private hasTopLevelLogicalOperator(value: string): boolean {
    return this.findTopLevelWord(value, 'and', 0) !== -1 ||
      this.findTopLevelWord(value, 'or', 0) !== -1
  }

  private breakClauses(sql: string): string {
    const clauses = sql
      .replace(/\s*\b(BEGIN)\b\s*/gi, '\n$1\n')
      .replace(/\s*\b(END)\b/gi, '\n$1')
      .replace(/\b(DELETE)\s+(FROM)\b\s*/gi, '$1 $2\n')
      .replace(/(?<!\bDELETE)\s+(FROM)\b\s*/gi, '\n$1\n')
      .replace(/\s+(WHERE)\b\s*/gi, '\n$1\n')
      .replace(/\s+(GROUP\s+BY)\b/gi, '\n$1')
      .replace(/\s+(ORDER\s+BY)\b/gi, '\n$1')
      .replace(/\s+(HAVING)\b\s*/gi, '\n$1\n')
      .replace(/\s+(LIMIT)\b/gi, '\n$1')
      .replace(/\s+(OFFSET)\b/gi, '\n$1')
      .replace(/\s+(RETURNING)\b/gi, '\n$1')
      .replace(/\s+(VALUES)\b/gi, '\n$1')
      .replace(/\s+(SET)\b\s*/gi, '\n$1\n')
      .replace(
        /\s+(UNION(?:\s+ALL)?|INTERSECT|EXCEPT|MINUS)\s*(?=SELECT\b|WITH\b|\()/gi,
        `\n${this.blankLineMarker}\n$1\n${this.blankLineMarker}\n`
      )
      .replace(/\s+((?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?|FULL(?:\s+OUTER)?|CROSS)?\s*JOIN)\b/gi, '\n$1')
      .replace(/\s+(WHEN|ELSE|ELSEIF)\b/gi, '\n$1')
      .replace(/\b(THEN)\s+(?=(?:SELECT|INSERT|UPDATE|DELETE|BEGIN|SET|CALL|RETURN)\b)/gi, '$1\n')
      .replace(/\b(ELSE)\s+(?=(?:SELECT|INSERT|UPDATE|DELETE|BEGIN|SET|CALL|RETURN)\b)/gi, '$1\n')
      .replace(/;/g, ';\n')
      .replace(/\b(AND|OR|IN|WHEN|IF|WHILE|VALUES|AS|OVER|EXISTS|NOT|ON|THEN|ELSE)\(/gi, '$1 (')

    return this.breakCaseThen(this.breakLogicalOperators(clauses))
  }

  private breakCaseThen(sql: string): string {
    const pieces: string[] = []
    const wordPattern = /[A-Za-z_][A-Za-z0-9_$#]*/y
    let caseLevel = 0
    let lineStart = 0

    for (let index = 0; index < sql.length;) {
      if (sql[index] === '\n') {
        lineStart = index + 1
      }

      wordPattern.lastIndex = index
      const wordMatch = this.isWordCharacter(sql[index - 1]) ? null : wordPattern.exec(sql)
      if (!wordMatch) {
        pieces.push(sql[index])
        index++
        continue
      }

      const word = wordMatch[0]
      const upperWord = word.toUpperCase()
      if (upperWord === 'CASE') {
        caseLevel++
      } else if (upperWord === 'END' && caseLevel > 0) {
        caseLevel--
      } else if (upperWord === 'THEN' && caseLevel > 0) {
        const currentLine = sql.slice(lineStart, index).trim()
        const value = this.readRestOfLine(sql, index + word.length)

        if (!/^WHEN\b/i.test(currentLine) || !this.fitsInlineCaseBranch(currentLine, word, value)) {
          this.trimPiecesEnd(pieces)
          pieces.push('\n', word)
          index += word.length
          continue
        }
      } else if (upperWord === 'ELSE' && caseLevel > 0) {
        const value = this.readRestOfLine(sql, index + word.length)

        if (value && !/^\S+$/.test(value)) {
          pieces.push(word, '\n')
          index += word.length
          while (sql[index] === ' ') index++
          continue
        }
      }

      pieces.push(word)
      index += word.length
    }

    return pieces.join('')
  }

  private trimPiecesEnd(pieces: string[]): void {
    while (pieces.length) {
      const trimmed = pieces[pieces.length - 1].trimEnd()

      if (trimmed) {
        pieces[pieces.length - 1] = trimmed
        return
      }

      pieces.pop()
    }
  }

  private readRestOfLine(sql: string, startIndex: number): string {
    const lineEnd = sql.indexOf('\n', startIndex)
    return sql.slice(startIndex, lineEnd === -1 ? sql.length : lineEnd).trim()
  }

  private fitsInlineCaseBranch(condition: string, thenKeyword: string, value: string): boolean {
    const balanced = this.countCharacter(value, '(') === this.countCharacter(value, ')')

    return balanced &&
      Boolean(value) &&
      this.displayLength(`${condition} ${thenKeyword} ${value}`) <= this.inlineCaseBranchMaxLength
  }

  private breakLogicalOperators(sql: string): string {
    const pieces: string[] = []
    const wordPattern = /[A-Za-z_][A-Za-z0-9_$#]*/y
    let level = 0
    const betweenLevels = new Set<number>()
    const pendingJoinLevels = new Set<number>()

    for (let index = 0; index < sql.length;) {
      const char = sql[index]
      if (char === '(') {
        level++
        pieces.push(char)
        index++
        continue
      }
      if (char === ')') {
        betweenLevels.delete(level)
        pendingJoinLevels.delete(level)
        level = Math.max(0, level - 1)
        pieces.push(char)
        index++
        continue
      }

      wordPattern.lastIndex = index
      const wordMatch = this.isWordCharacter(sql[index - 1]) ? null : wordPattern.exec(sql)
      if (!wordMatch) {
        pieces.push(char)
        index++
        continue
      }

      const word = wordMatch[0]
      const upperWord = word.toUpperCase()
      if (upperWord === 'JOIN') {
        pendingJoinLevels.add(level)
      } else if (upperWord === 'ON' && pendingJoinLevels.has(level)) {
        pendingJoinLevels.delete(level)
        this.trimPiecesEnd(pieces)
        pieces.push('\n', word)
        index += word.length
        continue
      } else if (upperWord === 'BETWEEN') {
        betweenLevels.add(level)
      } else if (upperWord === 'AND' && betweenLevels.has(level)) {
        betweenLevels.delete(level)
      } else if (upperWord === 'AND' || upperWord === 'OR') {
        this.trimPiecesEnd(pieces)
        pieces.push('\n', word)
        index += word.length
        continue
      }

      pieces.push(word)
      index += word.length
    }

    return pieces.join('')
  }

  private normalizeLines(sql: string, options: ResolvedSqlCodeFormatterOptions, baseLevel: number): string {
    const indentUnit = ' '.repeat(options.indentSize)
    const lines = sql
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
    const blocks: SqlBlockType[] = []
    const contexts: IndentContext[] = [{
      openerLevel: baseLevel,
      contentLevel: baseLevel,
      blockDepth: 0,
      outerSection: null
    }]
    let section: SqlSection = null
    let inCaseCondition = false
    let inIfCondition = false

    return lines
      .map((rawLine) => {
        if (rawLine === this.blankLineMarker) return ''

        const line = this.normalizeLineSpacing(rawLine)
        const leadingClosingParentheses = line.match(/^\)+/)?.[0].length || 0
        const closedContext = this.popIndentContexts(contexts, leadingClosingParentheses)
        if (closedContext) {
          section = closedContext.outerSection
        }

        const closedBlock = this.closeBlockForLine(line, blocks)
        const context = contexts[contexts.length - 1]
        const ownBlocks = Math.max(0, blocks.length - context.blockDepth)
        const isElseLine = /^(ELSE|ELSEIF)\b/i.test(line)
        const blockLevel = Math.max(0, ownBlocks - (isElseLine && ownBlocks > 0 && blocks.at(-1) === 'if' ? 1 : 0))
        const level = closedContext
          ? closedContext.openerLevel
          : context.contentLevel + blockLevel + this.getLineExtraLevel(
            line,
            section,
            blocks,
            closedBlock,
            inCaseCondition && ownBlocks > 0,
            inIfCondition,
            contexts.length > 1
          )
        const formattedLine = `${indentUnit.repeat(level)}${line}`

        section = this.resolveNextSection(line, section)
        this.openBlocksForLine(line, blocks)

        const netParentheses = this.countCharacter(line, '(') -
          (this.countCharacter(line, ')') - leadingClosingParentheses)
        if (netParentheses > 0) {
          for (let index = 0; index < netParentheses; index++) {
            contexts.push({
              openerLevel: level,
              contentLevel: index === netParentheses - 1 ? level + 1 : level,
              blockDepth: blocks.length,
              outerSection: section
            })
          }
          section = null
        } else if (netParentheses < 0) {
          const innerClosedContext = this.popIndentContexts(contexts, -netParentheses)
          if (innerClosedContext) {
            section = innerClosedContext.outerSection
          }
        }

        if (/^WHEN\b/i.test(line)) {
          inCaseCondition = !/\bTHEN\b/i.test(line)
        } else if (/^ELSE$/i.test(line) && blocks.at(-1) === 'case') {
          inCaseCondition = true
        } else if (/^(THEN|ELSE|END)\b/i.test(line)) {
          inCaseCondition = false
        }

        if (/^IF\b/i.test(line) && !/\bTHEN\s*$/i.test(line)) {
          inIfCondition = true
        } else if (/\bTHEN\s*$/i.test(line)) {
          inIfCondition = false
        }

        if (line.endsWith(';')) {
          section = null
        }

        return formattedLine
      })
      .join('\n')
      .trimEnd()
  }

  private popIndentContexts(contexts: IndentContext[], count: number): IndentContext | null {
    let closedContext: IndentContext | null = null

    for (let index = 0; index < count && contexts.length > 1; index++) {
      closedContext = contexts.pop() || null
    }

    return closedContext
  }

  private normalizeLineSpacing(line: string): string {
    return line
      .replace(/\b(AND|OR|IN|WHEN|IF|WHILE|VALUES|AS|OVER|EXISTS|NOT|ON|THEN|ELSE|KEY|UNIQUE|CHECK|TABLE|DROP)\(/gi, '$1 (')
      .replace(/(\s[+\-*/%=<>|]+)\(/g, '$1 (')
      .replace(/(__DBOLT_SQL_FMT_(\d+)__)\(/g, (match, placeholder: string, index: string) => (
        this.isQuotedIdentifier(Number(index)) ? `${placeholder} (` : match
      ))
      .replace(/\s+,/g, ',')
      .replace(/\s+;/g, ';')
  }

  private isQuotedIdentifier(index: number): boolean {
    return /^["`[]/.test(this.protectedValues[index] || '')
  }

  private closeBlockForLine(line: string, blocks: SqlBlockType[]): SqlBlockType | null {
    if (!/^END\b/i.test(line)) return null

    const requestedType: SqlBlockType | null = /^END\s+IF\b/i.test(line)
      ? 'if'
      : /^END\s+(LOOP|WHILE|FOR)\b/i.test(line)
        ? 'loop'
        : null

    if (!blocks.length) return null
    if (!requestedType) return blocks.pop() || null

    for (let index = blocks.length - 1; index >= 0; index--) {
      if (blocks[index] !== requestedType) continue

      blocks.splice(index, 1)
      return requestedType
    }

    return blocks.pop() || null
  }

  private openBlocksForLine(line: string, blocks: SqlBlockType[]): void {
    if (/^BEGIN\b/i.test(line)) {
      blocks.push('begin')
      return
    }

    if (/\bCASE\s*$/i.test(line)) {
      blocks.push('case')
      return
    }

    if (
      /\bTHEN\s*$/i.test(line) &&
      !/^ELSEIF\b/i.test(line) &&
      blocks.at(-1) !== 'case'
    ) {
      blocks.push('if')
      return
    }

    if (/^(LOOP|WHILE|FOR)\b/i.test(line)) {
      blocks.push('loop')
    }
  }

  private getLineExtraLevel(
    line: string,
    section: SqlSection,
    blocks: SqlBlockType[],
    closedBlock: SqlBlockType | null,
    inCaseCondition: boolean,
    inIfCondition: boolean,
    insideParentheses: boolean
  ): number {
    if (closedBlock && closedBlock !== 'case') return 0
    if (/^(?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?|FULL(?:\s+OUTER)?|CROSS)?\s*JOIN\b/i.test(line)) {
      return section === 'from' || section === 'join' ? 1 : 0
    }
    if (this.isTopLevelClauseLine(line) || /^SELECT\b/i.test(line) || /^SET$/i.test(line)) return 0
    if (/^ON\b/i.test(line)) return section === 'join' ? 2 : 1

    let level = section ? 1 : 0

    if (section === 'join' && /^(AND|OR)\b/i.test(line)) {
      level++
    }

    if (
      inCaseCondition &&
      blocks.at(-1) === 'case' &&
      !/^WHEN\b/i.test(line)
    ) {
      level++
    }

    if (inIfCondition && /^(AND|OR)\b/i.test(line)) {
      level++
    }

    if (/^[+\-*/]\s+/.test(line) && (section || insideParentheses)) {
      level++
    }

    return level
  }

  private resolveNextSection(line: string, current: SqlSection): SqlSection {
    if (/^SELECT\b/i.test(line)) return 'select'
    if (/^(FROM|DELETE\s+FROM)$/i.test(line)) return 'from'
    if (/^((GROUP|ORDER)\s+BY|INTO)$/i.test(line)) return 'list'
    if (/^SET$/i.test(line)) return 'set'
    if (/^(WHERE|HAVING)$/i.test(line)) return 'predicate'
    if (/^ON\b/i.test(line)) return 'join'
    if (/^(?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?|FULL(?:\s+OUTER)?|CROSS)?\s*JOIN\b/i.test(line)) return 'join'

    if (/^(GROUP\s+BY|LIMIT|OFFSET|RETURNING|VALUES|UNION|INTERSECT|EXCEPT|MINUS)\b/i.test(line)) {
      return null
    }

    return current
  }

  private isTopLevelClauseLine(line: string): boolean {
    return /^INTO$/i.test(line) ||
      /^(FROM|WHERE|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|RETURNING|VALUES|SET|UNION|INTERSECT|EXCEPT|MINUS|(?:INNER|LEFT(?:\s+OUTER)?|RIGHT(?:\s+OUTER)?|FULL(?:\s+OUTER)?|CROSS)?\s*JOIN)\b/i.test(line)
  }

  private countCharacter(value: string, character: string): number {
    return Array.from(value).filter((item) => item === character).length
  }

  private splitStatements(sql: string): SqlStatement[] {
    if (this.isRoutineDefinition(sql) && !/\bBEGIN\b/i.test(sql)) {
      return [this.toSingleStatement(sql)]
    }

    const statements: SqlStatement[] = []
    let level = 0
    let blockDepth = 0
    let atStatementStart = true
    let current = ''

    for (let index = 0; index < sql.length; index++) {
      const char = sql[index]
      if (char === '(') {
        level++
      } else if (char === ')') {
        level = Math.max(0, level - 1)
      }

      const word = level === 0 ? this.readWordAt(sql, index) : null
      if (word) {
        const upperWord = word.toUpperCase()
        let consumed = word

        if (upperWord === 'END') {
          blockDepth = Math.max(0, blockDepth - 1)
          consumed = sql.slice(index).match(/^END(?:\s+(?:IF|FOR|WHILE|LOOP|CASE)\b)?/i)?.[0] || word
        } else if (
          (upperWord === 'BEGIN' && !/^BEGIN\s+(?:TRAN|TRANSACTION|WORK)\b/i.test(sql.slice(index))) ||
          upperWord === 'CASE' ||
          (atStatementStart && ['IF', 'FOR', 'WHILE', 'LOOP'].includes(upperWord))
        ) {
          blockDepth++
        }

        atStatementStart = ['BEGIN', 'THEN', 'ELSE', 'DO', 'LOOP'].includes(upperWord)
        current += consumed
        index += consumed.length - 1
        continue
      }

      if (char === ';' && level === 0 && blockDepth > 0) {
        atStatementStart = true
        current += char
        continue
      }

      if (char === ';' && level === 0) {
        atStatementStart = true
        if (current.trim()) {
          const trailingCommentMatch = sql.slice(index + 1).match(
            /^[ \t]*(__DBOLT_SQL_LINE_COMMENT_\d+__)(?=\n|$)/
          )
          statements.push({
            text: current.trim(),
            terminated: true,
            trailingComment: trailingCommentMatch?.[1]
          })
          if (trailingCommentMatch) {
            index += trailingCommentMatch[0].length
          }
        }
        current = ''
        continue
      }

      current += char
    }

    if (current.trim()) {
      statements.push({ text: current.trim(), terminated: false })
    }

    return statements
  }

  private isRoutineDefinition(sql: string): boolean {
    return /^(CREATE|ALTER)\b[\s\S]*\b(PROCEDURE|PROC|FUNCTION)\b/i.test(sql.trim())
  }

  private toSingleStatement(sql: string): SqlStatement {
    const trimmed = sql.trim()
    const terminated = trimmed.endsWith(';')

    return {
      text: terminated ? trimmed.slice(0, -1).trim() : trimmed,
      terminated
    }
  }

  private splitTopLevel(value: string, delimiter: string): string[] {
    const parts: string[] = []
    let level = 0
    let current = ''

    for (const char of value) {
      if (char === '(') {
        level++
      } else if (char === ')') {
        level = Math.max(0, level - 1)
      }

      if (char === delimiter && level === 0) {
        parts.push(current.trim())
        current = ''
        continue
      }

      current += char
    }

    if (current.trim()) {
      parts.push(current.trim())
    }

    return parts.length ? parts : [value.trim()]
  }

  private findNextWord(sql: string, word: string, startIndex: number): number {
    const pattern = new RegExp(`\\b${word}\\b`, 'ig')
    pattern.lastIndex = startIndex
    const match = pattern.exec(sql)

    return match?.index ?? -1
  }

  private findTopLevelWord(sql: string, word: string, startIndex: number): number {
    return this.findTopLevelWordIndexes(sql, word, startIndex, true)[0] ?? -1
  }

  private findTopLevelWordIndexes(
    sql: string,
    word: string,
    startIndex: number,
    firstOnly: boolean = false
  ): number[] {
    const indexes: number[] = []
    let level = 0
    const normalizedWord = word.toLowerCase()

    for (let index = startIndex; index < sql.length; index++) {
      const char = sql[index]

      if (char === '(') {
        level++
        continue
      }

      if (char === ')') {
        level = Math.max(0, level - 1)
        continue
      }

      if (level === 0 && this.isWordAt(sql, normalizedWord, index)) {
        indexes.push(index)
        if (firstOnly) break
      }
    }

    return indexes
  }

  private findFirstTopLevelBoundary(sql: string, words: string[], startIndex: number): number {
    const indexes = words
      .map((word) => this.findTopLevelWord(sql, word, startIndex))
      .filter((index) => index !== -1)

    return indexes.length ? Math.min(...indexes) : sql.length
  }

  private isWordAt(sql: string, word: string, index: number): boolean {
    const candidate = sql.slice(index, index + word.length).toLowerCase()
    if (candidate !== word) return false

    return !this.isWordCharacter(sql[index - 1]) && !this.isWordCharacter(sql[index + word.length])
  }

  private isWordCharacter(value?: string): boolean {
    return Boolean(value && /[A-Za-z0-9_$#]/.test(value))
  }
}
