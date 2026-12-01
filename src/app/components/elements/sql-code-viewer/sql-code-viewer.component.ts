import { AfterViewInit, Component, ElementRef, Input, NgZone, OnChanges, OnDestroy, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import * as monaco from 'monaco-editor'
import { Subscription } from 'rxjs'
import { AppSettingsService } from '../../../services/app-settings/app-settings.service'
import { AppThemeService } from '../../../services/theme/app-theme.service'
import { AppLanguageService } from '../../../services/language/app-language.service'
import { SqlMonacoThemeService } from '../../../services/code-editor/sql-monaco-theme.service'
import { SqlCodeFormatterService } from '../../../services/code-formatting/sql-code-formatter.service'

export type SqlCodeViewMode = 'formatted' | 'original'

@Component({
  selector: 'app-sql-code-viewer',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './sql-code-viewer.component.html',
  styleUrl: './sql-code-viewer.component.scss'
})
export class SqlCodeViewerComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() sql: string = ''
  @Input() isLoading: boolean = false
  @Input() errorMessage: string = ''
  @Input() loadingMessage: string = ''
  @Input() emptyMessage: string = ''

  @ViewChild('viewerContainer') viewerContainer?: ElementRef<HTMLDivElement>

  viewMode: SqlCodeViewMode = 'formatted'
  copied: boolean = false
  lineCount: number = 0

  private editor?: monaco.editor.IStandaloneCodeEditor
  private visibilityObserver?: IntersectionObserver
  private wasHidden = false
  private copiedTimer?: ReturnType<typeof setTimeout>
  private formattedCache: { source: string; signature: string; value: string } | null = null
  private readonly subscriptions = new Subscription()

  constructor(
    private appSettings: AppSettingsService,
    private appTheme: AppThemeService,
    private language: AppLanguageService,
    private sqlMonacoTheme: SqlMonacoThemeService,
    private sqlFormatter: SqlCodeFormatterService,
    private zone: NgZone
  ) {
    this.subscriptions.add(this.appSettings.settingsChanges$.subscribe(() => {
      this.applyTheme()
      this.refreshContent()
    }))
    this.subscriptions.add(this.appTheme.themeChanges$.subscribe(() => this.applyTheme()))
  }

  get hasContent(): boolean {
    return Boolean(this.sql?.trim())
  }

  get showEditor(): boolean {
    return !this.isLoading && !this.errorMessage && this.hasContent
  }

  ngAfterViewInit(): void {
    this.createEditor()
    this.observeVisibility()
  }

  ngOnChanges(): void {
    this.refreshContent()
  }

  ngOnDestroy(): void {
    clearTimeout(this.copiedTimer)
    this.subscriptions.unsubscribe()
    this.visibilityObserver?.disconnect()
    this.editor?.getModel()?.dispose()
    this.editor?.dispose()
  }

  setViewMode(mode: SqlCodeViewMode): void {
    if (this.viewMode === mode) return

    this.viewMode = mode
    this.refreshContent(true)
  }

  async copyAll(): Promise<void> {
    if (!this.showEditor) return

    const text = this.editor?.getValue() ?? this.resolveDisplayedSql()

    try {
      await navigator.clipboard.writeText(text)
    } catch {
      this.copyWithSelection(text)
    }

    this.copied = true
    clearTimeout(this.copiedTimer)
    this.copiedTimer = setTimeout(() => {
      this.copied = false
    }, 1600)
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }

  private createEditor(): void {
    const container = this.viewerContainer?.nativeElement
    if (!container || this.editor) return

    this.sqlMonacoTheme.prepare()

    this.zone.runOutsideAngular(() => {
      this.editor = monaco.editor.create(container, {
        value: this.resolveDisplayedSql(),
        language: 'sql',
        theme: this.sqlMonacoTheme.themeName,
        readOnly: true,
        domReadOnly: false,
        automaticLayout: true,
        minimap: { enabled: false },
        lineNumbers: 'on',
        glyphMargin: false,
        folding: true,
        lineDecorationsWidth: 16,
        lineNumbersMinChars: 3,
        renderLineHighlight: 'line',
        renderLineHighlightOnlyWhenFocus: true,
        overviewRulerLanes: 0,
        renderWhitespace: 'none',
        stickyScroll: { enabled: false },
        fontFamily: 'Nunito',
        roundedSelection: false,
        selectionHighlight: true,
        occurrencesHighlight: 'singleFile',
        scrollBeyondLastLine: false,
        contextmenu: true,
        wordWrap: 'off',
        scrollbar: {
          vertical: 'auto',
          horizontal: 'auto'
        }
      })
    })

    this.updateLineCount()
  }

  private observeVisibility(): void {
    const container = this.viewerContainer?.nativeElement
    if (!container || typeof IntersectionObserver === 'undefined') return

    this.visibilityObserver = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting)

      if (!visible) {
        this.wasHidden = true
        return
      }

      if (this.wasHidden) {
        this.wasHidden = false
        this.rerenderPreservingView()
      }
    })

    this.visibilityObserver.observe(container)
  }

  private rerenderPreservingView(): void {
    const model = this.editor?.getModel()
    if (!this.editor || !model) return

    const viewState = this.editor.saveViewState()
    model.setValue(model.getValue())
    this.editor.layout()

    if (viewState) {
      this.editor.restoreViewState(viewState)
    }
  }

  private refreshContent(resetScroll: boolean = false): void {
    const model = this.editor?.getModel()
    if (!this.editor || !model) {
      this.lineCount = this.countLines(this.resolveDisplayedSql())
      return
    }

    const value = this.resolveDisplayedSql()
    if (model.getValue() !== value) {
      model.setValue(value)
    }

    if (resetScroll) {
      this.editor.setScrollPosition({ scrollTop: 0, scrollLeft: 0 })
    }

    this.updateLineCount()
  }

  private resolveDisplayedSql(): string {
    const source = this.sql || ''
    if (this.viewMode === 'original' || !source.trim()) return source

    const options = {
      indentSize: this.appSettings.getSqlFormatterIndentSize(),
      uppercaseKeywords: this.appSettings.shouldUppercaseSqlFormatterKeywords(),
      commaStyle: this.appSettings.getSqlFormatterCommaStyle(),
      blankLineBetweenStatements: this.appSettings.shouldAddBlankLineBetweenSqlStatements(),
      indentCreateBody: this.appSettings.shouldIndentSqlCreateBody()
    }
    const signature = JSON.stringify(options)

    if (this.formattedCache?.source === source && this.formattedCache.signature === signature) {
      return this.formattedCache.value
    }

    let value = source

    try {
      value = this.sqlFormatter.format(source, options)
    } catch (error: unknown) {
      console.warn('Could not format the SQL definition.', error)
    }

    this.formattedCache = { source, signature, value }
    return value
  }

  private applyTheme(): void {
    if (!this.editor) return

    this.sqlMonacoTheme.applyTheme()
  }

  private updateLineCount(): void {
    this.lineCount = this.editor?.getModel()?.getLineCount() ?? 0
  }

  private countLines(value: string): number {
    return value ? value.split(/\r\n|\r|\n/).length : 0
  }

  private copyWithSelection(text: string): void {
    const textarea = document.createElement('textarea')
    textarea.value = text
    textarea.setAttribute('readonly', '')
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    document.execCommand('copy')
    textarea.remove()
  }
}
