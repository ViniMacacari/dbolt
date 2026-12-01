import { Injectable } from '@angular/core'
import * as monaco from 'monaco-editor'
import { AppSettingsService, SqlHighlightColors, SqlHighlightMode } from '../app-settings/app-settings.service'
import { AppThemeService } from '../theme/app-theme.service'
import { AppThemePaletteService } from '../theme/app-theme-palette.service'

let sqlTokenizerConfigured = false

@Injectable({
  providedIn: 'root'
})
export class SqlMonacoThemeService {
  readonly themeName = 'dbolt-sql-configurable'

  constructor(
    private appSettings: AppSettingsService,
    private appTheme: AppThemeService,
    private themePalette: AppThemePaletteService
  ) { }

  prepare(colors: SqlHighlightColors = this.appSettings.getSqlHighlightColors()): void {
    this.configureSqlLanguage()
    this.defineTheme(colors)
  }

  applyTheme(colors: SqlHighlightColors = this.appSettings.getSqlHighlightColors()): void {
    this.defineTheme(colors)
    monaco.editor.setTheme(this.themeName)
  }

  configureSqlLanguage(): void {
    if (sqlTokenizerConfigured) return

    monaco.languages.setMonarchTokensProvider('sql', {
      ignoreCase: true,
      defaultToken: 'identifier.column',
      keywords: [
        'add', 'all', 'alter', 'and', 'any', 'as', 'asc', 'authorization', 'backup', 'begin',
        'between', 'break', 'by', 'cascade', 'case', 'check', 'close', 'clustered',
        'collate', 'column', 'commit', 'constraint', 'continue', 'create', 'cross', 'current',
        'current_date', 'current_time', 'current_timestamp', 'cursor', 'database', 'declare',
        'default', 'delete', 'desc', 'distinct', 'drop', 'else', 'end', 'escape', 'except',
        'exec', 'execute', 'exists', 'fetch', 'for', 'foreign', 'from', 'full', 'go', 'grant',
        'group', 'having', 'if', 'in', 'index', 'inner', 'insert', 'intersect', 'into', 'is',
        'join', 'key', 'left', 'like', 'limit', 'not', 'null', 'offset', 'on', 'open', 'or',
        'order', 'outer', 'over', 'primary', 'procedure', 'references', 'right', 'rollback',
        'rownum', 'schema', 'select', 'set', 'table', 'then', 'to', 'top', 'transaction',
        'truncate', 'union', 'unique', 'update', 'use', 'values', 'view', 'when', 'where',
        'while', 'with', 'true', 'false'
      ],
      types: [
        'bigint', 'binary', 'bit', 'blob', 'boolean', 'char', 'clob', 'date', 'datetime',
        'datetime2', 'decimal', 'double', 'float', 'image', 'int', 'integer', 'json',
        'longtext', 'money', 'nchar', 'ntext', 'numeric', 'nvarchar', 'real', 'serial',
        'smallint', 'smallmoney', 'text', 'time', 'timestamp', 'tinyint', 'uniqueidentifier',
        'uuid', 'varbinary', 'varchar', 'xml'
      ],
      sqlIdentifier: /(?:[A-Za-z_$#][A-Za-z0-9_$#]*|`(?:``|[^`])*`|"(?:""|[^"])*"|\[(?:\]\]|[^\]])*\])/,
      tokenizer: {
        root: [
          [/--.*$/, 'comment'],
          [/\/\*/, 'comment', '@comment'],
          [/'(?:''|[^'])*'/, 'string'],
          [/(@sqlIdentifier)(\.)(@sqlIdentifier)(\.)(@sqlIdentifier)/, [
            'identifier.qualifier', 'delimiter', 'identifier.qualifier', 'delimiter', 'identifier.column'
          ]],
          [/(@sqlIdentifier)(\.)(@sqlIdentifier)(?=\s*\()/, [
            'identifier.qualifier', 'delimiter', 'function'
          ]],
          [/(@sqlIdentifier)(\.)(@sqlIdentifier)/, [
            'identifier.qualifier', 'delimiter', 'identifier.column'
          ]],
          [/"(?:""|[^"])*"/, 'identifier.column'],
          [/`(?:``|[^`])*`/, 'identifier.column'],
          [/\[(?:\]\]|[^\]])*\]/, 'identifier.column'],
          [/\b\d+(?:\.\d+)?\b/, 'number'],
          [/@[a-zA-Z_][\w$#]*/, 'variable'],
          [/(with)(\s+)([a-zA-Z_][\w$#]*)/, ['keyword', 'white', 'identifier.cte']],
          [/(from|join|update|into)\b/, { token: 'keyword', next: '@tableReference' }],
          [/(as)(\s+)([a-zA-Z_][\w$#]*)/, ['keyword', 'white', {
            cases: {
              '@types': 'type',
              '@default': 'identifier.columnAlias'
            }
          }]],
          [/[a-zA-Z_][\w$#]*(?=\s*\()/, {
            cases: {
              '@keywords': 'keyword',
              '@types': 'type',
              '@default': 'function'
            }
          }],
          [/[a-zA-Z_][\w$#]*/, {
            cases: {
              '@keywords': 'keyword',
              '@types': 'type',
              '@default': 'identifier.column'
            }
          }],
          [/[<>!~?:&|+\-*\/%^=]+/, 'operator'],
          [/[;,.]/, 'delimiter'],
          [/[()]/, 'delimiter']
        ],
        tableReference: [
          [/[ \t]+/, 'white'],
          [/--.*$/, 'comment'],
          [/\/\*/, 'comment', '@comment'],
          [/\(/, { token: 'delimiter', switchTo: '@derivedTable' }],
          [/@sqlIdentifier/, { token: 'identifier.table', switchTo: '@tableReferenceSuffix' }],
          [/./, { token: '@rematch', next: '@pop' }]
        ],
        tableReferenceSuffix: [
          [/[ \t]+/, 'white'],
          [/--.*$/, 'comment'],
          [/\/\*/, 'comment', '@comment'],
          [/\./, { token: 'delimiter', switchTo: '@tableReference' }],
          [/,/, { token: 'delimiter', switchTo: '@tableReference' }],
          [/@sqlIdentifier/, {
            cases: {
              'as': { token: 'keyword', switchTo: '@tableAlias' },
              '@keywords': { token: '@rematch', next: '@pop' },
              '@types': { token: '@rematch', next: '@pop' },
              '@default': { token: 'identifier.tableAlias', switchTo: '@tableReferenceEnd' }
            }
          }],
          [/./, { token: '@rematch', next: '@pop' }]
        ],
        derivedTable: [
          [/\(/, { token: 'delimiter', next: '@derivedTableNested' }],
          [/\)/, { token: 'delimiter', switchTo: '@tableAlias' }],
          { include: '@root' }
        ],
        derivedTableNested: [
          [/\(/, { token: 'delimiter', next: '@push' }],
          [/\)/, { token: 'delimiter', next: '@pop' }],
          { include: '@root' }
        ],
        tableAlias: [
          [/[ \t]+/, 'white'],
          [/--.*$/, 'comment'],
          [/\/\*/, 'comment', '@comment'],
          [/(as)\b/, 'keyword'],
          [/@sqlIdentifier/, { token: 'identifier.tableAlias', switchTo: '@tableReferenceEnd' }],
          [/./, { token: '@rematch', next: '@pop' }]
        ],
        tableReferenceEnd: [
          [/[ \t]+/, 'white'],
          [/--.*$/, 'comment'],
          [/\/\*/, 'comment', '@comment'],
          [/,/, { token: 'delimiter', switchTo: '@tableReference' }],
          [/./, { token: '@rematch', next: '@pop' }]
        ],
        comment: [
          [/[^/*]+/, 'comment'],
          [/\*\//, 'comment', '@pop'],
          [/[/*]/, 'comment']
        ]
      }
    })

    sqlTokenizerConfigured = true
  }

  defineTheme(colors: SqlHighlightColors = this.appSettings.getSqlHighlightColors()): void {
    const normalizedColors = this.appSettings.normalizeSqlHighlightColors(colors)
    const theme = this.appTheme.getTheme()
    const themeColors = this.themePalette.resolveHighlightColors(theme, normalizedColors)
    const palette = this.themePalette.getEditorPalette(theme)

    monaco.editor.defineTheme(this.themeName, {
      base: palette.monacoBase,
      inherit: false,
      rules: this.buildSqlTokenRules(themeColors, this.appSettings.getSqlHighlightMode()),
      colors: {
        ...palette.surfaceColors,
        ...this.themePalette.getEditorChromeColors(theme),
        'editor.foreground': themeColors.identifier,
        'editorError.foreground': '#f14c4c',
        'editorError.border': '#00000000'
      }
    })
  }

  private buildSqlTokenRules(
    colors: SqlHighlightColors,
    mode: SqlHighlightMode
  ): monaco.editor.ITokenThemeRule[] {
    const rules: monaco.editor.ITokenThemeRule[] = []
    const addRule = (token: string, color: string, fontStyle?: string) => {
      rules.push(
        { token, foreground: this.toMonacoColor(color), fontStyle },
        { token: `${token}.sql`, foreground: this.toMonacoColor(color), fontStyle }
      )
    }

    addRule('keyword', colors.keyword, 'bold')
    addRule('function', colors.function, 'bold')
    addRule('identifier', colors.identifier)
    addRule('string', colors.string)
    addRule('number', colors.number)
    addRule('comment', colors.comment, 'italic')
    addRule('operator', colors.operator, 'bold')
    addRule('type', colors.type)
    addRule('variable', colors.variable)
    addRule('delimiter', colors.delimiter)

    if (mode === 'vibrant') {
      addRule('identifier.cte', colors.variable)
      addRule('identifier.table', colors.variable)
      addRule('identifier.tableAlias', colors.variable, 'italic')
      addRule('identifier.qualifier', colors.variable, 'italic')
      addRule('identifier.column', colors.identifier)
      addRule('identifier.columnAlias', colors.identifier, 'italic')
    }

    return rules
  }

  private toMonacoColor(color: string): string {
    return color.replace('#', '')
  }
}
