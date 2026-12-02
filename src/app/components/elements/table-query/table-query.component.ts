import {
  Component,
  Input,
  AfterViewInit,
  OnDestroy,
  ViewChild,
  ElementRef,
  HostListener,
  ViewEncapsulation,
  SimpleChanges,
  ChangeDetectorRef,
  EventEmitter,
  Output,
  NgZone
} from '@angular/core'
import { CommonModule } from '@angular/common'
import { AgGridAngular } from 'ag-grid-angular'
import { ColDef, IDatasource } from 'ag-grid-community'
import { registerGridModules } from '../../../utils/ag-grid-modules'
import { buildTypedColumnDefs } from '../../../utils/grid-column-formatting'
import { InternalApiService } from '../../../services/requests/internal-api.service'
import { ConnectionContextService } from '../../../services/connection-context/connection-context.service'
import { RunQueryService } from '../../../services/db-query/run-query.service'
import { QueryResultGridDataSourceService } from '../../../services/query-result-grid/query-result-grid-data-source.service'
import { GridFilterSyncService } from '../../../services/query-result-grid/grid-filter-sync.service'
import {
  QueryResultExportPayload,
  QueryResultExportService
} from '../../../services/query-result-export/query-result-export.service'
import { KeyboardShortcutService } from '../../../services/keyboard-shortcuts/keyboard-shortcut.service'
import { AppLanguageService } from '../../../services/language/app-language.service'
import { ExportQueryComponent } from '../../modal/export-query/export-query.component'
import { fadeIn, fadeInOut, popInOut } from '../../../animations/dbolt-animations'

registerGridModules()

type EditableColumnKind = 'string' | 'integer' | 'decimal' | 'boolean' | 'date'

interface EditableColumnMeta {
  name: string
  resultField: string
  type: string
  kind: EditableColumnKind
  primaryKey: boolean
}

interface EditableTableTarget {
  tableName: string
  qualifiedName: string
}

interface CellSelectionPoint {
  rowId: number
  field: string
}

interface CellSelectionContextMenu {
  x: number
  y: number
}

@Component({
  selector: 'app-table-query',
  standalone: true,
  imports: [CommonModule, AgGridAngular, ExportQueryComponent],
  templateUrl: './table-query.component.html',
  styleUrls: ['./table-query.component.scss'],
  encapsulation: ViewEncapsulation.None,
  animations: [fadeIn, fadeInOut, popInOut]
})
export class TableQueryComponent implements AfterViewInit, OnDestroy {
  private readonly rowIndexColumnId = '__dbolt_row_index__'
  private readonly infiniteRowThreshold = 5000
  private _query: any[] = []
  private scrollTop = 0

  @Input() calcWidth: number = 300
  @Input() rowLimit: number = 50
  @Input() totalRows: number | null = null
  @Input() isSelectResult: boolean = false
  @Input() resultHeight: number = 300
  @Input() isExpanded: boolean = false
  @Input() isLoading: boolean = false
  @Input() isLoadingMore: boolean = false
  @Input() errorMessage: string = ''
  @Input() executionTimeMs: number | null = null
  @Input() columns: string[] = []
  @Input() executedSql: string = ''
  @Input() dbContext: any
  @Input() resultTitle: string = ''
  @Input() showResultResize: boolean = true
  @Input() showResultExpand: boolean = true
  @Input() showResultClose: boolean = true
  @Input() canCancelQuery: boolean = false
  @Input() emitFilterModelChanges: boolean = false
  @Input() filterOnApplyOnly: boolean = false
  @Input() directRowActions: boolean = false

  @Input()
  set filterModel(value: any) {
    const normalizedFilterModel = value || {}
    if (this.gridFilterSync.sameFilterModel(normalizedFilterModel, this.appliedFilterModel)) return

    this.appliedFilterModel = normalizedFilterModel
    this.queueFilterModelSync()
  }
  get filterModel(): any {
    return this.appliedFilterModel
  }

  @Output() newValuesQuery = new EventEmitter<void>()
  @Output() closeResult = new EventEmitter<void>()
  @Output() rowLimitChange = new EventEmitter<number>()
  @Output() refreshQuery = new EventEmitter<void>()
  @Output() resultHeightChange = new EventEmitter<number>()
  @Output() toggleExpanded = new EventEmitter<void>()
  @Output() filterModelChange = new EventEmitter<any>()
  @Output() cancelQuery = new EventEmitter<void>()

  @ViewChild('tableWrapper') tableWrapper!: ElementRef<HTMLDivElement>
  @ViewChild('agGrid') agGrid!: AgGridAngular
  @ViewChild('agGrid', { read: ElementRef })
  set agGridElementRef(element: ElementRef<HTMLElement> | undefined) {
    const nextElement = element?.nativeElement || null
    if (this.gridHostElement === nextElement) return

    this.unbindGridContextMenuListener()
    this.gridHostElement = nextElement

    if (!nextElement) return

    const listener = (event: Event) => {
      this.zone.run(() => this.onGridNativeContextMenu(event as MouseEvent))
    }

    nextElement.addEventListener('contextmenu', listener, true)
    this.removeGridContextMenuListener = () => {
      nextElement.removeEventListener('contextmenu', listener, true)
    }
  }

  isElementVisible = false
  private resizeTimeout: any
  private isResizing = false
  private initialMouseY = 0
  private initialHeight = 0
  private initialTop = 0
  private initialBottom = 0
  private lastScrollTop = 0
  private loadMoreRequestPending = false
  private rowData: any = []
  private columnSignature = ''
  private viewportRefreshTimeout: any
  private displayRowIds = new WeakMap<any, number>()
  private editMetadataSignature = ''
  private editableColumnsByField = new Map<string, EditableColumnMeta>()
  private resultColumnsByField = new Map<string, EditableColumnMeta>()
  private pendingUpdates = new Map<number, Map<string, any>>()
  private pendingDeletes = new Set<number>()
  private pendingInserts = new Map<number, Map<string, any>>()
  private selectedRows = new Set<number>()
  private appliedFilterModel: any = {}
  private isApplyingFilterModel = false
  private filterModelSyncFrame: number | null = null
  private isRebuildingColumns = false
  private columnRebuildFrame: number | null = null
  private editableTable: EditableTableTarget | null = null
  private nextInsertRowId = -1
  private selectedCellKeys = new Set<string>()
  private selectionAnchor: CellSelectionPoint | null = null
  private selectionEnd: CellSelectionPoint | null = null
  private rowSelectionAnchorId: number | null = null
  private isSelectingCells = false
  private gridHostElement: HTMLElement | null = null
  private removeGridContextMenuListener: (() => void) | null = null
  private selectedFullRowIds: number[] = []
  private shortcutDisposers: Array<() => void> = []

  scrollTimeout: any

  columnDefs: ColDef[] = []
  displayRows: any[] = []
  gridDataSource: IDatasource | undefined = undefined
  useInfiniteRowModel = false
  readonly infiniteCacheBlockSize = 250
  readonly infiniteMaxBlocksInCache = 8
  readonly infiniteBlockLoadDebounceMillis = 25
  readonly resultRowHeight = 28
  readonly resultHeaderHeight = 32
  selectedFullRowCount = 0
  canSelectAllLoadedRows = false
  editingEnabled = false
  editMetadataLoading = false
  editCapabilityMessage = ''
  editErrorMessage = ''
  copyErrorMessage = ''
  cellSelectionMenu: CellSelectionContextMenu | null = null
  showExportModal = false
  isApplyingEdits = false
  private readonly clientDefaultColDef: ColDef = {
    sortable: true,
    filter: true,
    resizable: true
  }
  private readonly infiniteDefaultColDef: ColDef = {
    sortable: false,
    filter: false,
    resizable: true
  }
  defaultColDef: ColDef = this.clientDefaultColDef
  rowClassRules = {
    'dbolt-row-delete-preview': (params: any) => this.pendingDeletes.has(this.getRowId(params.data)),
    'dbolt-row-insert-preview': (params: any) => this.isInsertRow(this.getRowId(params.data))
  }

  constructor(
    private zone: NgZone,
    private cdr: ChangeDetectorRef,
    private IAPI: InternalApiService,
    private connectionContext: ConnectionContextService,
    private runQuery: RunQueryService,
    private gridDataSourceService: QueryResultGridDataSourceService,
    private resultExport: QueryResultExportService,
    private keyboardShortcuts: KeyboardShortcutService,
    private language: AppLanguageService,
    private gridFilterSync: GridFilterSyncService
  ) { }

  @Input()
  set query(value: any[]) {
    this.saveScrollPosition()
    this._query = value || []
    this.showExportModal = false
    this.editingEnabled = false
    this.resetCellSelection()
    this.resetEditPreview()
    this.rebuildDisplayRows(false)
    this.syncGridRowModel()
    this.updateColumns()
    this.refreshEditCapability()
    this.queueViewportRefresh()
  }
  get query(): any[] {
    return this._query
  }

  @HostListener('window:resize')
  onResize() {
    clearTimeout(this.resizeTimeout)
    this.resizeTimeout = setTimeout(() => this.adjustTableWrapperSize(), 100)
  }

  @HostListener('document:mouseup')
  onDocumentMouseUp(): void {
    this.isSelectingCells = false
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    const target = event.target as HTMLElement
    if (!target.closest('.cell-selection-menu')) {
      this.cellSelectionMenu = null
    }
  }

  ngAfterViewInit(): void {
    this.isElementVisible = true
    this.adjustTableWrapperSize()
    this.updateColumns()
    this.registerKeyboardShortcuts()
    this.cdr.detectChanges()
  }

  ngOnDestroy(): void {
    if (this.filterModelSyncFrame !== null) window.cancelAnimationFrame(this.filterModelSyncFrame)
    if (this.columnRebuildFrame !== null) window.cancelAnimationFrame(this.columnRebuildFrame)
    this.unregisterKeyboardShortcuts()
    this.unbindGridContextMenuListener()
    this.releaseData()
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['isLoadingMore'] && changes['isLoadingMore'].currentValue === false) {
      this.loadMoreRequestPending = false
    }

    if (changes['calcWidth'] || changes['resultHeight']) {
      this.adjustTableWrapperSize()
    }

    if (changes['columns']) {
      this.updateColumns()
    }

    if (changes['executedSql'] || changes['dbContext'] || changes['isSelectResult']) {
      this.showExportModal = false
      this.resetEditPreview()
      this.syncGridRowModel()
      this.refreshEditCapability()
      this.updateColumns()
    }

    if (changes['filterOnApplyOnly']) {
      this.syncGridRowModel()
    }
  }

  adjustTableWrapperSize() {
    // Keep AG Grid virtualisation intact. The browser updates the fixed viewport size.
  }

  onScroll(event: Event) {
    const wrapper = this.tableWrapper.nativeElement

    const currentScrollTop = Math.floor(wrapper.scrollTop)
    const currentScrollLeft = Math.floor(wrapper.scrollLeft)

    if (currentScrollTop === this.lastScrollTop) {
      return
    }

    const scrollHeight = Math.ceil(wrapper.scrollHeight)
    const clientHeight = Math.ceil(wrapper.clientHeight)

    const buffer = 10
    const isScrollingDown = currentScrollTop > this.lastScrollTop

    clearTimeout(this.scrollTimeout)

    this.scrollTimeout = setTimeout(() => {
      const isAtTop = currentScrollTop <= buffer
      const isAtBottom = currentScrollTop + clientHeight >= scrollHeight - buffer

      if (isAtTop) {
        console.log('Scrolled to the top')
      }

      if (isAtBottom && isScrollingDown) {
        console.log('Scrolled to the bottom')
        this.newValues()
      }

      this.lastScrollTop = currentScrollTop
    }, 100)
  }

  startResize(event: MouseEvent) {
    event.preventDefault()
    this.isResizing = true
    this.initialMouseY = event.clientY
    this.initialHeight = this.resultHeight

    document.addEventListener('mousemove', this.resize)
    document.addEventListener('mouseup', this.stopResize)
  }

  resize = (event: MouseEvent) => {
    if (!this.isResizing) return

    const deltaY = this.initialMouseY - event.clientY

    const newHeight = Math.max(this.initialHeight + deltaY, 100)

    this.resultHeightChange.emit(newHeight)
  }

  stopResize = () => {
    this.isResizing = false

    document.removeEventListener('mousemove', this.resize)
    document.removeEventListener('mouseup', this.stopResize)
  }

  getKeys(row: any): string[] {
    return row ? Object.keys(row) : []
  }

  getValues(row: any): any[] {
    return row ? Object.values(row) : []
  }

  newValues() {
    if (this.isLoadingMore || this.loadMoreRequestPending || !this.canLoadMore()) return

    this.loadMoreRequestPending = true
    this.saveScrollPosition()
    this.newValuesQuery.emit()
  }

  onRowLimitInput(event: Event): void {
    if (this.editingEnabled) return

    const value = Number((event.target as HTMLInputElement).value)
    if (!Number.isFinite(value)) return

    this.rowLimitChange.emit(Math.max(1, Math.floor(value)))
  }

  onGridFilterChanged(event?: any): void {
    if (!this.emitFilterModelChanges) return
    if (!this.gridFilterSync.isUserFilterChange(event, {
      isApplyingFilterModel: this.isApplyingFilterModel,
      isRebuildingColumns: this.isRebuildingColumns
    })) return

    const filterModel = this.agGrid?.api?.getFilterModel() || {}
    this.appliedFilterModel = filterModel
    this.filterModelChange.emit(filterModel)
  }

  private queueFilterModelSync(): void {
    if (!this.emitFilterModelChanges || this.filterModelSyncFrame !== null) return

    this.filterModelSyncFrame = window.requestAnimationFrame(() => {
      this.filterModelSyncFrame = null
      this.applyFilterModelToGrid()
    })
  }

  private applyFilterModelToGrid(): void {
    const gridApi = this.agGrid?.api
    if (!gridApi) return

    const currentFilterModel = gridApi.getFilterModel() || {}
    if (this.gridFilterSync.sameFilterModel(currentFilterModel, this.appliedFilterModel)) return

    this.isApplyingFilterModel = true
    try {
      gridApi.setFilterModel(this.appliedFilterModel)
    } finally {
      window.requestAnimationFrame(() => {
        this.isApplyingFilterModel = false
      })
    }
  }

  onColumnHeaderClicked(event: any): void {
    if (event?.column?.getColId?.() !== this.rowIndexColumnId) return

    this.selectAllRows()
  }

  applyRowLimit(): void {
    if (this.editingEnabled) return
    this.refreshQuery.emit()
  }

  reloadRows(): void {
    if (this.editingEnabled || this.isLoading || this.isLoadingMore || this.isApplyingEdits) return
    this.refreshQuery.emit()
  }

  toggleResultSize(): void {
    this.toggleExpanded.emit()
  }

  close(): void {
    this.closeResult.emit()
  }

  getRowsSummary(): string {
    const loadedRows = this.query.length

    if (this.totalRows !== null && this.totalRows !== undefined && loadedRows < this.totalRows) {
      return this.t('results.rowsLoadedOf', {
        loaded: this.formatRowCount(loadedRows),
        total: this.formatRowCount(this.totalRows)
      })
    }

    return this.t('results.rows', { count: this.formatRowCount(loadedRows) })
  }

  getResultTitle(): string {
    return this.resultTitle || this.t('results.title')
  }

  getPendingChangesSummary(): string {
    const count = this.getPendingChangeCount()
    return this.t(count === 1 ? 'results.pendingSingular' : 'results.pendingPlural', { count })
  }

  getToggleResultTitle(): string {
    return this.isExpanded ? this.t('results.restore') : this.t('results.expand')
  }

  getLoadingStatus(): string {
    if (this.isApplyingEdits) return this.t('results.applyingChanges')
    if (this.isLoadingMore) return this.t('results.loadingRows')

    return this.t('results.executingQuery')
  }

  getExecutionTimeSummary(): string {
    if (this.executionTimeMs === null || this.executionTimeMs === undefined) return ''

    if (this.executionTimeMs < 1000) {
      return `${Math.max(1, Math.round(this.executionTimeMs))} ms`
    }

    return `${(this.executionTimeMs / 1000).toFixed(2)} s`
  }

  releaseData(): void {
    const gridApi = this.agGrid?.api
    if (gridApi && !gridApi.isDestroyed()) {
      gridApi.setGridOption('datasource', undefined)
      gridApi.setGridOption('rowData', [])
    }
    this._query = []
    this.displayRows = []
    this.gridDataSource = undefined
    this.rowData = []
    this.displayRowIds = new WeakMap<any, number>()
    this.pendingUpdates.clear()
    this.pendingDeletes.clear()
    this.pendingInserts.clear()
    this.selectedRows.clear()
    this.editableColumnsByField.clear()
    this.resultColumnsByField.clear()
    this.selectedCellKeys.clear()
    this.rowSelectionAnchorId = null
    this.selectedFullRowIds = []
    this.selectedFullRowCount = 0
    this.canSelectAllLoadedRows = false
    this.cellSelectionMenu = null
  }

  onGridCellMouseDown(event: any): void {
    const mouseEvent = event.event as MouseEvent
    if (mouseEvent?.button !== 0 || !event.data) return
    if (this.isTextEditingTarget(mouseEvent.target)) return

    if (this.isRowIndexColumnEvent(event)) {
      mouseEvent.preventDefault()
      this.copyErrorMessage = ''
      this.cellSelectionMenu = null
      this.selectEntireRow(
        event.data,
        mouseEvent.ctrlKey || mouseEvent.metaKey,
        mouseEvent.shiftKey
      )
      return
    }

    const field = event.colDef?.field
    if (!field) return

    const point = this.getSelectionPoint(event.data, field)
    if (!point) return

    this.copyErrorMessage = ''
    this.cellSelectionMenu = null
    if (mouseEvent.ctrlKey || mouseEvent.metaKey) {
      mouseEvent.preventDefault()
      this.toggleSingleCellSelection(point)
      return
    }

    this.isSelectingCells = true
    this.rowSelectionAnchorId = null
    this.selectionAnchor = point
    this.selectionEnd = point
    this.updateSelectedCells()
    this.refreshVisibleGrid()
  }

  onGridCellMouseOver(event: any): void {
    if (!this.isSelectingCells) return

    const field = event.colDef?.field
    const point = field && event.data ? this.getSelectionPoint(event.data, field) : null
    if (!point) return
    if (this.selectionEnd?.rowId === point.rowId && this.selectionEnd?.field === point.field) return

    this.selectionEnd = point
    this.updateSelectedCells()
    this.refreshVisibleGrid()
  }

  onGridCellContextMenu(event: any): void {
    const mouseEvent = event.event as MouseEvent
    const field = event.colDef?.field
    if (!mouseEvent || !field || !event.data) return

    this.openCellSelectionMenu(event.data, field, mouseEvent)
  }

  onGridNativeContextMenu(event: MouseEvent): void {
    const headerContext = this.getNativeHeaderContext(event)
    if (headerContext) {
      this.openHeaderSelectionMenu(headerContext.field, event)
      return
    }

    const context = this.getNativeCellContext(event)
    if (!context) return

    this.openCellSelectionMenu(context.row, context.field, event)
  }

  async copySelectedData(): Promise<void> {
    await this.runSelectionExport((payload) => this.resultExport.copyData(payload))
  }

  async copySelectedTable(): Promise<void> {
    await this.runSelectionExport((payload) => this.resultExport.copyTable(payload))
  }

  exportSelectedXlsx(): void {
    const payload = this.getSelectionPayload()
    if (!payload) return

    this.resultExport.exportXlsx(payload, 'query-result-selection.xlsx')
    this.cellSelectionMenu = null
  }

  exportSelectedCsv(): void {
    const payload = this.getSelectionPayload()
    if (!payload) return

    this.resultExport.exportCsv(payload, 'query-result-selection.csv')
    this.cellSelectionMenu = null
  }

  canExportQueryResult(): boolean {
    return this.isSelectResult &&
      !this.editingEnabled &&
      !this.errorMessage &&
      !this.isLoading &&
      !this.isLoadingMore &&
      !!this.executedSql?.trim() &&
      this.getExportableColumns().length > 0
  }

  openExportModal(): void {
    if (!this.canExportQueryResult()) return
    this.cellSelectionMenu = null
    this.showExportModal = true
  }

  closeExportModal(): void {
    this.showExportModal = false
  }

  getExportableColumns(): string[] {
    return this.getVisibleFields()
  }

  async copyQueryError(event: MouseEvent): Promise<void> {
    event.stopPropagation()
    if (!this.errorMessage) return

    try {
      this.copyErrorMessage = ''
      await this.resultExport.copyText(this.errorMessage)
    } catch (error: any) {
      console.error(error)
      this.copyErrorMessage = error?.message || this.t('results.copyQueryErrorFailed')
    }
  }

  canStartEditing(): boolean {
    return this.isSelectResult &&
      !this.editMetadataLoading &&
      !!this.editableTable &&
      this.resultColumnsByField.size > 0
  }

  startEditing(): void {
    if (!this.canStartEditing()) return

    this.editingEnabled = true
    this.editErrorMessage = ''
    this.rebuildDisplayRows(true)
    this.resetCellSelection()
    this.syncGridRowModel()
    this.updateColumns()
  }

  cancelEditing(): void {
    this.editingEnabled = false
    this.resetEditPreview()
    this.rebuildDisplayRows(false)
    this.syncGridRowModel()
    this.updateColumns()
    this.refreshVisibleGrid(true)
  }

  markSelectedRowsForDelete(): void {
    if (!this.editingEnabled || this.selectedRows.size === 0) return

    this.selectedRows.forEach((rowId) => {
      if (this.isInsertRow(rowId)) {
        this.removeInsertedRow(rowId)
        return
      }

      this.pendingDeletes.add(rowId)
      this.pendingUpdates.delete(rowId)
    })
    this.selectedRows.clear()
    this.refreshVisibleGrid(true)
  }

  canUseDirectRowActions(): boolean {
    return this.directRowActions && this.canStartEditing()
  }

  getDirectDeleteCount(): number {
    return this.editingEnabled ? this.selectedRows.size : this.selectedFullRowIds.length
  }

  addRowDirect(): void {
    if (!this.canUseDirectRowActions()) return

    if (!this.editingEnabled) this.startEditing()
    this.addRow()
  }

  deleteSelectedRowsDirect(): void {
    if (!this.canUseDirectRowActions()) return

    const rowIds = this.editingEnabled
      ? Array.from(this.selectedRows)
      : [...this.selectedFullRowIds]
    if (rowIds.length === 0) return

    if (!this.editingEnabled) {
      this.startEditing()
      rowIds.forEach((rowId) => this.selectedRows.add(rowId))
    }

    this.markSelectedRowsForDelete()
  }

  addRow(): void {
    if (!this.editingEnabled || !this.editableTable || this.resultColumnsByField.size === 0) return

    const rowId = this.nextInsertRowId--
    const newRow = this.getVisibleFields().reduce((row: any, field) => {
      row[field] = null
      return row
    }, {})

    this.displayRowIds.set(newRow, rowId)
    this.pendingInserts.set(rowId, new Map<string, any>())
    this.displayRows = [...this.displayRows, newRow]
    this.refreshSelectionSummary()
    this.scrollTop = Number.MAX_SAFE_INTEGER
    this.updateColumns()

    window.requestAnimationFrame(() => {
      const rowIndex = this.displayRows.length - 1
      const firstEditableField = this.getVisibleFields().find((field) => this.resultColumnsByField.has(field))

      this.agGrid?.api?.ensureIndexVisible(rowIndex, 'bottom')
      this.agGrid?.api?.refreshCells({ force: true })

      if (firstEditableField) {
        this.agGrid?.api?.startEditingCell({ rowIndex, colKey: firstEditableField })
      }
    })
  }

  hasPendingChanges(): boolean {
    return this.pendingDeletes.size > 0 || this.pendingUpdates.size > 0 || this.pendingInserts.size > 0
  }

  getPendingChangeCount(): number {
    return this.pendingDeletes.size + this.pendingUpdates.size + this.pendingInserts.size
  }

  getSelectedRowCount(): number {
    return this.selectedRows.size
  }

  hasSelectedFullRows(): boolean {
    return this.selectedFullRowCount > 0
  }

  getSelectedFullRowCount(): number {
    return this.selectedFullRowCount
  }

  selectAllRows(): void {
    const fields = this.getVisibleFields()
    const rowIds = this.getDisplayRowIds()
    if (fields.length === 0 || rowIds.length === 0) return

    this.copyErrorMessage = ''
    this.cellSelectionMenu = null
    this.selectedCellKeys.clear()

    rowIds.forEach((rowId) => {
      fields.forEach((field) => this.selectedCellKeys.add(this.cellKey(rowId, field)))
    })

    this.selectionAnchor = { rowId: rowIds[0], field: fields[0] }
    this.selectionEnd = { rowId: rowIds[rowIds.length - 1], field: fields[fields.length - 1] }
    this.rowSelectionAnchorId = rowIds[0]
    this.selectedFullRowIds = rowIds
    this.selectedFullRowCount = rowIds.length
    this.canSelectAllLoadedRows = false
    this.isSelectingCells = false
    this.refreshVisibleGrid()
  }

  async applyPendingChanges(): Promise<void> {
    if (!this.editingEnabled || !this.hasPendingChanges() || !this.editableTable || this.isApplyingEdits) return

    this.isApplyingEdits = true
    this.editErrorMessage = ''

    try {
      const statements = this.buildPendingStatements()

      for (const statement of statements) {
        await this.runQuery.runSQL(statement, null, this.dbContext)
      }

      this.editingEnabled = false
      this.resetEditPreview()
      this.refreshQuery.emit()
    } catch (error: any) {
      console.error(error)
      this.editErrorMessage = error?.error || error?.message || this.t('results.applyChangesFailed')
    } finally {
      this.isApplyingEdits = false
    }
  }

  refreshVisibleGrid(redrawRows = false): void {
    window.requestAnimationFrame(() => {
      this.agGrid?.api?.refreshCells({ force: false })
      if (redrawRows) {
        this.agGrid?.api?.redrawRows()
      }
    })
  }

  onBodyScroll(event: any) {
    if (this.isLoadingMore || !this.canLoadMore()) return

    const bodyViewport = this.getBodyViewport()

    if (bodyViewport) {
      const scrollTop = bodyViewport.scrollTop
      const scrollHeight = bodyViewport.scrollHeight
      const clientHeight = bodyViewport.clientHeight
      const isScrollingDown = scrollTop > this.lastScrollTop
      this.scrollTop = scrollTop

      const tolerance = 5

      if (isScrollingDown && scrollTop + clientHeight >= scrollHeight - tolerance) {
        this.newValues()
      }

      this.lastScrollTop = scrollTop
    }
  }

  saveScrollPosition() {
    const bodyViewport = this.getBodyViewport()
    if (bodyViewport) {
      this.scrollTop = bodyViewport.scrollTop
    }
  }

  restoreScrollPosition() {
    const bodyViewport = this.getBodyViewport()
    if (bodyViewport) {
      bodyViewport.scrollTop = this.scrollTop
    }
  }

  private openCellSelectionMenu(row: any, field: string, event: MouseEvent): void {
    if (!row || !field) return

    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()

    const point = this.getSelectionPoint(row, field)
    if (!point) return

    if (!this.isCellSelectedByPoint(point)) {
      this.selectionAnchor = point
      this.selectionEnd = point
      this.updateSelectedCells()
      this.refreshVisibleGrid()
    }

    this.cellSelectionMenu = {
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 190)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 145))
    }
  }

  private openHeaderSelectionMenu(field: string | null, event: MouseEvent): void {
    const fields = field ? [field] : this.getVisibleFields()
    const rowIds = this.getDisplayRowIds()
    if (fields.length === 0 || rowIds.length === 0) return

    event.preventDefault()
    event.stopPropagation()
    event.stopImmediatePropagation()

    this.copyErrorMessage = ''
    this.selectedCellKeys.clear()
    rowIds.forEach((rowId) => {
      fields.forEach((selectedField) => this.selectedCellKeys.add(this.cellKey(rowId, selectedField)))
    })

    this.selectionAnchor = { rowId: rowIds[0], field: fields[0] }
    this.selectionEnd = { rowId: rowIds[rowIds.length - 1], field: fields[fields.length - 1] }
    this.isSelectingCells = false
    this.refreshSelectionSummary()
    this.refreshVisibleGrid()

    this.cellSelectionMenu = {
      x: Math.max(8, Math.min(event.clientX, window.innerWidth - 190)),
      y: Math.max(8, Math.min(event.clientY, window.innerHeight - 145))
    }
  }

  private getNativeHeaderContext(event: MouseEvent): { field: string | null } | null {
    const target = event.target as HTMLElement | null
    const headerElement = target?.closest('.ag-header-cell[col-id]') as HTMLElement | null
    const colId = headerElement?.getAttribute('col-id')
    if (!colId) return null

    if (colId === this.rowIndexColumnId) {
      return { field: null }
    }

    return this.getVisibleFields().includes(colId)
      ? { field: colId }
      : null
  }

  private getNativeCellContext(event: MouseEvent): { row: any, field: string } | null {
    const target = event.target as HTMLElement | null
    const cellElement = target?.closest('.ag-cell[col-id]') as HTMLElement | null
    const rowElement = cellElement?.closest('.ag-row') as HTMLElement | null
    const field = cellElement?.getAttribute('col-id') || ''
    const rowIndex = Number(rowElement?.getAttribute('row-index'))

    if (!cellElement || !rowElement || !field || !Number.isFinite(rowIndex)) return null
    if (!this.getVisibleFields().includes(field)) return null

    const displayedRow = this.agGrid?.api?.getDisplayedRowAtIndex(rowIndex)
    if (!displayedRow?.data) return null

    return {
      row: displayedRow.data,
      field
    }
  }

  private unbindGridContextMenuListener(): void {
    this.removeGridContextMenuListener?.()
    this.removeGridContextMenuListener = null
  }

  private registerKeyboardShortcuts(): void {
    this.unregisterKeyboardShortcuts()

    this.shortcutDisposers.push(
      this.keyboardShortcuts.register({
        key: 'c',
        ctrlOrMeta: true,
        priority: 80,
        isEnabled: () => this.isElementVisible,
        isInContext: (event) =>
          this.isEventInsideTable(event) &&
          !this.isTextEditingTarget(event.target) &&
          !this.hasTextSelection(),
        handler: () => {
          const payload = this.getSelectionPayload()
          if (!payload || payload.rows.length === 0) return false

          void this.copySelectedData()
          return true
        }
      }),
      this.keyboardShortcuts.register({
        key: 'Escape',
        priority: 80,
        isEnabled: () => this.isElementVisible && (this.isSelectingCells || !!this.cellSelectionMenu),
        isInContext: (event) => this.isEventInsideTable(event) || !!this.cellSelectionMenu,
        handler: () => {
          this.cellSelectionMenu = null
          this.isSelectingCells = false
          return true
        }
      })
    )
  }

  private unregisterKeyboardShortcuts(): void {
    this.shortcutDisposers.forEach((dispose) => dispose())
    this.shortcutDisposers = []
  }

  private async runSelectionExport(action: (payload: QueryResultExportPayload) => Promise<void>): Promise<void> {
    const payload = this.getSelectionPayload()
    if (!payload) return

    await this.runPayloadExport(payload, action)
  }

  private async runPayloadExport(
    payload: QueryResultExportPayload,
    action: (payload: QueryResultExportPayload) => Promise<void>
  ): Promise<void> {
    if (payload.rows.length === 0 || payload.columns.length === 0) return

    try {
      this.copyErrorMessage = ''
      await action(payload)
      this.cellSelectionMenu = null
    } catch (error: any) {
      console.error(error)
      this.copyErrorMessage = error?.message || this.t('results.copySelectedCellsFailed')
    }
  }

  private getSelectionPayload(): QueryResultExportPayload | null {
    if (this.selectedCellKeys.size === 0) return null

    const fields = this.getSelectedFields()
    const rowIds = this.getSelectedRowIds()
    if (fields.length === 0 || rowIds.length === 0) return null

    return {
      columns: fields,
      rows: rowIds.map((rowId) => {
        const row = this.getDisplayRowById(rowId)
        return fields.map((field) =>
          this.selectedCellKeys.has(this.cellKey(rowId, field))
            ? this.getFormattedCellValue(row, field)
            : ''
        )
      })
    }
  }

  private getFormattedCellValue(row: any, field: string): any {
    const value = row?.[field]
    const columnDef = this.columnDefs.find((definition) => definition.field === field)
    const formatter = columnDef?.valueFormatter
    if (typeof formatter !== 'function') return value

    try {
      return formatter({
        value,
        data: row,
        colDef: columnDef
      } as any)
    } catch {
      return value
    }
  }

  private getSelectionPoint(row: any, field: string): CellSelectionPoint | null {
    const rowId = this.getRowId(row)
    if (!Number.isFinite(rowId) || !this.getVisibleFields().includes(field)) return null

    return { rowId, field }
  }

  private updateSelectedCells(): void {
    this.selectedCellKeys.clear()
    if (!this.selectionAnchor || !this.selectionEnd) {
      this.refreshSelectionSummary()
      return
    }

    const rowIds = this.getDisplayRowIds()
    const fields = this.getVisibleFields()
    const anchorRowIndex = rowIds.indexOf(this.selectionAnchor.rowId)
    const endRowIndex = rowIds.indexOf(this.selectionEnd.rowId)
    const anchorFieldIndex = fields.indexOf(this.selectionAnchor.field)
    const endFieldIndex = fields.indexOf(this.selectionEnd.field)

    if (anchorRowIndex < 0 || endRowIndex < 0 || anchorFieldIndex < 0 || endFieldIndex < 0) {
      this.refreshSelectionSummary()
      return
    }

    const rowStart = Math.min(anchorRowIndex, endRowIndex)
    const rowEnd = Math.max(anchorRowIndex, endRowIndex)
    const fieldStart = Math.min(anchorFieldIndex, endFieldIndex)
    const fieldEnd = Math.max(anchorFieldIndex, endFieldIndex)

    rowIds.slice(rowStart, rowEnd + 1).forEach((rowId) => {
      fields.slice(fieldStart, fieldEnd + 1).forEach((field) => {
        this.selectedCellKeys.add(this.cellKey(rowId, field))
      })
    })

    this.refreshSelectionSummary()
  }

  private getSelectedFields(): string[] {
    return this.getVisibleFields().filter((field) =>
      this.getDisplayRowIds().some((rowId) => this.selectedCellKeys.has(this.cellKey(rowId, field)))
    )
  }

  private getSelectedRowIds(): number[] {
    return this.getDisplayRowIds().filter((rowId) =>
      this.getVisibleFields().some((field) => this.selectedCellKeys.has(this.cellKey(rowId, field)))
    )
  }

  private getDisplayRowIds(): number[] {
    return this.displayRows
      .map((row) => this.getRowId(row))
      .filter((rowId) => Number.isFinite(rowId))
  }

  private getDisplayRowById(rowId: number): any {
    return this.displayRows.find((row) => this.getRowId(row) === rowId)
  }

  private isCellSelected(row: any, field: string): boolean {
    return this.selectedCellKeys.has(this.cellKey(this.getRowId(row), field))
  }

  private isRowFullySelected(row: any): boolean {
    const rowId = this.getRowId(row)
    const fields = this.getVisibleFields()

    return Number.isFinite(rowId) &&
      fields.length > 0 &&
      fields.every((field) => this.selectedCellKeys.has(this.cellKey(rowId, field)))
  }

  private isSelectionAnchor(row: any, field: string): boolean {
    return this.selectionAnchor?.rowId === this.getRowId(row) && this.selectionAnchor?.field === field
  }

  private isCellSelectedByPoint(point: CellSelectionPoint): boolean {
    return this.selectedCellKeys.has(this.cellKey(point.rowId, point.field))
  }

  private resetCellSelection(): void {
    this.selectedCellKeys.clear()
    this.selectionAnchor = null
    this.selectionEnd = null
    this.rowSelectionAnchorId = null
    this.isSelectingCells = false
    this.cellSelectionMenu = null
    this.copyErrorMessage = ''
    this.selectedFullRowIds = []
    this.selectedFullRowCount = 0
    this.canSelectAllLoadedRows = false
  }

  private cellKey(rowId: number, field: string): string {
    return `${rowId}\u001F${field}`
  }

  private toggleSingleCellSelection(point: CellSelectionPoint): void {
    const key = this.cellKey(point.rowId, point.field)
    const removingCell = this.selectedCellKeys.has(key)

    if (removingCell) {
      this.selectedCellKeys.delete(key)
    } else {
      this.selectedCellKeys.add(key)
    }

    if (!removingCell) {
      this.selectionAnchor = point
      this.selectionEnd = point
    } else if (
      (
        this.selectionAnchor?.rowId === point.rowId &&
        this.selectionAnchor?.field === point.field
      ) || (
        this.selectionEnd?.rowId === point.rowId &&
        this.selectionEnd?.field === point.field
      )
    ) {
      const replacement = this.getFirstSelectedCellPoint()
      this.selectionAnchor = replacement
      this.selectionEnd = replacement
    }

    this.rowSelectionAnchorId = null
    this.isSelectingCells = false
    this.refreshSelectionSummary()
    this.refreshVisibleGrid()
  }

  private getFirstSelectedCellPoint(): CellSelectionPoint | null {
    const fields = this.getVisibleFields()

    for (const rowId of this.getGridOrderedRowIds()) {
      for (const field of fields) {
        if (this.selectedCellKeys.has(this.cellKey(rowId, field))) {
          return { rowId, field }
        }
      }
    }

    return null
  }

  private selectEntireRow(row: any, additive = false, range = false): void {
    const rowId = this.getRowId(row)
    const fields = this.getVisibleFields()
    if (!Number.isFinite(rowId) || fields.length === 0) return

    if (range && this.rowSelectionAnchorId !== null) {
      this.selectEntireRowRange(this.rowSelectionAnchorId, rowId, additive)
      return
    }

    const rowWasSelected = this.isRowFullySelected(row)
    if (!additive) {
      this.selectedCellKeys.clear()
    }

    if (additive && rowWasSelected) {
      fields.forEach((field) => this.selectedCellKeys.delete(this.cellKey(rowId, field)))
      if (this.selectedCellKeys.size === 0) {
        this.selectionAnchor = null
        this.selectionEnd = null
      }
    } else {
      fields.forEach((field) => this.selectedCellKeys.add(this.cellKey(rowId, field)))
      this.selectionAnchor = { rowId, field: fields[0] }
      this.selectionEnd = { rowId, field: fields[fields.length - 1] }
    }

    this.rowSelectionAnchorId = rowId
    this.isSelectingCells = false
    this.refreshSelectionSummary()
    this.refreshVisibleGrid()
  }

  private selectEntireRowRange(anchorRowId: number, targetRowId: number, additive: boolean): void {
    const fields = this.getVisibleFields()
    const rowIds = this.getGridOrderedRowIds()
    const anchorIndex = rowIds.indexOf(anchorRowId)
    const targetIndex = rowIds.indexOf(targetRowId)

    if (fields.length === 0 || anchorIndex < 0 || targetIndex < 0) {
      const targetRow = this.getDisplayRowById(targetRowId)
      if (targetRow) this.selectEntireRow(targetRow, additive, false)
      return
    }

    if (!additive) {
      this.selectedCellKeys.clear()
    }

    const startIndex = Math.min(anchorIndex, targetIndex)
    const endIndex = Math.max(anchorIndex, targetIndex)
    rowIds.slice(startIndex, endIndex + 1).forEach((rowId) => {
      fields.forEach((field) => this.selectedCellKeys.add(this.cellKey(rowId, field)))
    })

    this.selectionAnchor = { rowId: anchorRowId, field: fields[0] }
    this.selectionEnd = { rowId: targetRowId, field: fields[fields.length - 1] }
    this.isSelectingCells = false
    this.refreshSelectionSummary()
    this.refreshVisibleGrid()
  }

  private getGridOrderedRowIds(): number[] {
    const rowIds: number[] = []
    this.agGrid?.api?.forEachNodeAfterFilterAndSort((node: any) => {
      const rowId = this.getRowId(node.data)
      if (Number.isFinite(rowId)) rowIds.push(rowId)
    })

    return rowIds.length > 0 ? rowIds : this.getDisplayRowIds()
  }

  private getSelectedFullRowIds(): number[] {
    return this.selectedFullRowIds
  }

  private refreshSelectionSummary(): void {
    const fields = this.getVisibleFields()
    if (fields.length === 0 || this.selectedCellKeys.size === 0) {
      this.selectedFullRowIds = []
      this.selectedFullRowCount = 0
      this.canSelectAllLoadedRows = false
      return
    }

    this.selectedFullRowIds = this.getDisplayRowIds().filter((rowId) =>
      fields.every((field) => this.selectedCellKeys.has(this.cellKey(rowId, field)))
    )
    this.selectedFullRowCount = this.selectedFullRowIds.length
    this.canSelectAllLoadedRows = this.selectedFullRowCount > 0 &&
      this.selectedFullRowCount < this.displayRows.length
  }

  private isRowIndexColumnEvent(event: any): boolean {
    return event?.column?.getColId?.() === this.rowIndexColumnId ||
      (
        event?.colDef?.headerName === '#' &&
        !event?.colDef?.field
      )
  }

  private isEventInsideTable(event: Event): boolean {
    const target = event.target as Node | null
    return !!target && !!this.tableWrapper?.nativeElement?.contains(target)
  }

  private hasTextSelection(): boolean {
    return (window.getSelection()?.toString() || '').length > 0
  }

  private isTextEditingTarget(target: EventTarget | null): boolean {
    const element = target as HTMLElement | null
    if (!element) return false

    const tagName = element.tagName?.toLowerCase()
    return tagName === 'input' ||
      tagName === 'textarea' ||
      element.isContentEditable ||
      !!element.closest('.ag-cell-inline-editing')
  }

  private updateColumns() {
    const normalizedColumns = this.columns.filter((column) => String(column || '').trim() !== '')

    if (this.query.length === 0) {
      const signature = [
        normalizedColumns.join('\u001F'),
        this.editingEnabled ? 'editing' : 'readonly',
        this.editableColumnsByField.size
      ].join('\u001E')
      if (signature === this.columnSignature) return

      this.columnSignature = signature

      if (!this.keepsColumnDefsForEmptyResult(normalizedColumns)) {
        this.setColumnDefs(this.decorateColumnDefs(this.buildEmptyResultColumnDefs(normalizedColumns)))
      }

      this.queueFilterModelSync()
      return
    }

    const signature = [
      Object.keys(this.query[0]).join('\u001F'),
      this.editingEnabled ? 'editing' : 'readonly',
      Array.from(this.editableColumnsByField.keys()).join('\u001F'),
      this.pendingDeletes.size
    ].join('\u001E')
    if (signature === this.columnSignature) return

    this.columnSignature = signature
    this.setColumnDefs(this.decorateColumnDefs(buildTypedColumnDefs(this.query, 90)))
  }

  private setColumnDefs(columnDefs: ColDef[]): void {
    this.columnDefs = columnDefs
    this.isRebuildingColumns = true

    if (this.columnRebuildFrame !== null) window.cancelAnimationFrame(this.columnRebuildFrame)
    this.columnRebuildFrame = window.requestAnimationFrame(() => {
      this.columnRebuildFrame = null
      this.isRebuildingColumns = false
    })
  }

  private keepsColumnDefsForEmptyResult(columns: string[]): boolean {
    const currentFields = this.columnDefs
      .map((columnDef) => columnDef.field)
      .filter((field): field is string => Boolean(field))

    return this.gridFilterSync.keepsColumnDefs(currentFields, columns)
  }

  private buildEmptyResultColumnDefs(columns: string[]): ColDef[] {
    if (columns.length === 0) return []

    return [
      {
        colId: this.rowIndexColumnId,
        headerName: '#',
        valueGetter: 'node.rowIndex + 1',
        pinned: 'left',
        filter: false,
        sortable: false,
        resizable: false,
        suppressMovable: true,
        width: 90
      },
      ...columns.map((column) => ({
        field: column,
        headerName: column.trim()
      }))
    ]
  }

  private decorateColumnDefs(columnDefs: ColDef[]): ColDef[] {
    const decoratedColumns = columnDefs.map((columnDef) => {
      const field = columnDef.field
      if (!field) {
        return this.decorateIndexColumnDef(columnDef)
      }

      const existingCellClass = columnDef.cellClass
      const existingClassRules = columnDef.cellClassRules || {}

      return {
        ...columnDef,
        editable: (params: any) => this.editingEnabled && !!this.getEditableMetaForCell(params.data, field),
        valueSetter: (params: any) => this.setEditableCellValue(params, field),
        cellClass: existingCellClass,
        cellClassRules: {
          ...existingClassRules,
          'dbolt-cell-edited': (params: any) => this.isCellEdited(params.data, field),
          'dbolt-cell-selected': (params: any) => this.isCellSelected(params.data, field),
          'dbolt-cell-selection-anchor': (params: any) => this.isSelectionAnchor(params.data, field),
          'dbolt-cell-readonly': (params: any) => this.editingEnabled && !this.getEditableMetaForCell(params.data, field)
        },
        tooltipValueGetter: (params: any) => {
          const editableMeta = this.getEditableMetaForCell(params.data, field)
          if (!this.editingEnabled) return this.formatCellTitleValue(params.value)
          if (!editableMeta) return this.t('results.readOnlyInEditor')
          return `${this.formatCellTitleValue(params.value)}\n${this.t('results.typeTooltip', { type: editableMeta.type })}`
        }
      }
    })

    if (!this.editingEnabled) {
      return decoratedColumns
    }

    return [
      this.buildSelectionColumnDef(),
      ...decoratedColumns
    ]
  }

  private formatCellTitleValue(value: any): string {
    if (value === null || value === undefined) return '[NULL]'

    if (typeof value === 'object') {
      try {
        return JSON.stringify(value)
      } catch {
        return String(value)
      }
    }

    return String(value)
  }

  private decorateIndexColumnDef(columnDef: ColDef): ColDef {
    if (columnDef.headerName !== '#') return columnDef

    return {
      ...columnDef,
      colId: this.rowIndexColumnId,
      sortable: false,
      filter: false,
      resizable: false,
      suppressMovable: true,
      headerClass: ['dbolt-row-index-header'],
      headerTooltip: this.t('results.selectAllLoadedRows'),
      cellClass: ['dbolt-row-index-cell'],
      cellClassRules: {
        ...(columnDef.cellClassRules || {}),
        'dbolt-row-index-selected': (params: any) => this.isRowFullySelected(params.data)
      },
      tooltipValueGetter: () => this.t('results.selectRow')
    }
  }

  private buildSelectionColumnDef(): ColDef {
    return {
      headerName: '',
      pinned: 'left',
      width: 46,
      minWidth: 46,
      maxWidth: 46,
      sortable: false,
      filter: false,
      resizable: false,
      suppressMovable: true,
      cellClass: ['dbolt-row-selector-cell'],
      cellRenderer: (params: any) => {
        const rowId = this.getRowId(params.data)
        const input = document.createElement('input')
        input.type = 'checkbox'
        input.checked = this.selectedRows.has(rowId)
        input.disabled = this.pendingDeletes.has(rowId) && !this.isInsertRow(rowId)
        input.title = input.disabled ? this.t('results.pendingDelete') : this.t('results.selectRow')
        input.addEventListener('click', (event) => {
          event.stopPropagation()
          this.toggleSelectedRow(rowId, input.checked)
        })

        return input
      }
    }
  }

  private async refreshEditCapability(): Promise<void> {
    this.editErrorMessage = ''

    if (!this.isSelectResult || !this.executedSql || !this.dbContext?.sgbd || !this.dbContext?.version) {
      this.clearEditMetadata()
      this.editCapabilityMessage = ''
      this.editMetadataSignature = ''
      return
    }

    const target = this.resolveEditableTableTarget(this.executedSql)
    if (!target) {
      this.clearEditMetadata()
      this.editCapabilityMessage = this.t('results.editingSimpleSelectOnly')
      this.editMetadataSignature = ''
      return
    }

    const visibleFields = this.getVisibleFields()
    if (visibleFields.length === 0) {
      this.clearEditMetadata()
      this.editCapabilityMessage = ''
      this.editMetadataSignature = ''
      return
    }

    const signature = [
      this.dbContext.sgbd,
      this.dbContext.version,
      this.dbContext.connectionKey,
      target.tableName,
      visibleFields.join('\u001F')
    ].join('\u001E')

    if (signature === this.editMetadataSignature) return
    this.editMetadataSignature = signature
    this.clearEditMetadata()
    this.editMetadataLoading = true
    this.editCapabilityMessage = this.t('results.loadingEditMetadata')

    try {
      const queryString = this.connectionContext.toQueryString(this.dbContext)
      const tableName = encodeURIComponent(target.tableName)
      const [columnsResponse, keysResponse]: any[] = await Promise.all([
        this.IAPI.get(`/api/${this.dbContext.sgbd}/${this.dbContext.version}/table-columns/${tableName}${queryString}`),
        this.IAPI.get(`/api/${this.dbContext.sgbd}/${this.dbContext.version}/table-keys/${tableName}${queryString}`)
      ])

      if (signature !== this.editMetadataSignature) return

      if (!columnsResponse?.success) {
        throw new Error(columnsResponse?.message || columnsResponse?.error || this.t('results.loadColumnsFailed'))
      }

      if (!keysResponse?.success) {
        throw new Error(keysResponse?.message || keysResponse?.error || this.t('results.loadKeysFailed'))
      }

      const columnMetas = this.buildEditableColumnMetas(columnsResponse.data || [], keysResponse.data || [], visibleFields)
      const primaryKeys = columnMetas.filter((column) => column.primaryKey)
      const missingPrimaryKeys = this.getPrimaryKeyNames(keysResponse.data || [])
        .filter((primaryKey) => !columnMetas.some((column) => column.primaryKey && this.sameIdentifier(column.name, primaryKey)))

      if (primaryKeys.length === 0 || missingPrimaryKeys.length > 0) {
        this.editCapabilityMessage = this.t('results.includePrimaryKeys')
        this.updateColumns()
        return
      }

      const editableColumns = columnMetas.filter((column) => !column.primaryKey)
      this.editableTable = target
      columnMetas.forEach((column) => this.resultColumnsByField.set(column.resultField, column))
      editableColumns.forEach((column) => this.editableColumnsByField.set(column.resultField, column))
      this.editCapabilityMessage = editableColumns.length === 0
        ? this.t('results.readOnlyRows')
        : ''
      this.updateColumns()
    } catch (error: any) {
      console.error(error)
      this.editMetadataSignature = ''
      this.editableTable = null
      this.editableColumnsByField.clear()
      this.resultColumnsByField.clear()
      this.editCapabilityMessage = error?.error || error?.message || this.t('results.prepareEditingFailed')
      this.updateColumns()
    } finally {
      if (signature === this.editMetadataSignature) {
        this.editMetadataLoading = false
      }
    }
  }

  private clearEditMetadata(): void {
    this.editableColumnsByField.clear()
    this.resultColumnsByField.clear()
    this.editableTable = null
    this.editingEnabled = false
  }

  private buildEditableColumnMetas(columns: any[], keys: any[], visibleFields: string[]): EditableColumnMeta[] {
    const primaryKeys = this.getPrimaryKeyNames(keys)

    return columns
      .map((column: any) => {
        const name = String(column.name || column.NAME || '').trim()
        if (!name) return null

        const resultField = visibleFields.find((field) => this.sameIdentifier(field, name))
        if (!resultField) return null

        const type = String(column.type || column.TYPE || '').trim()
        const kind = this.getEditableColumnKind(type)
        if (!kind) return null

        return {
          name,
          resultField,
          type,
          kind,
          primaryKey: primaryKeys.some((primaryKey) => this.sameIdentifier(primaryKey, name))
        }
      })
      .filter(Boolean) as EditableColumnMeta[]
  }

  private getPrimaryKeyNames(keys: any[]): string[] {
    return keys
      .filter((key) => String(key.type || key.TYPE || '').toUpperCase() === 'PRIMARY KEY')
      .map((key) => String(key.column_name || key.COLUMN_NAME || '').trim())
      .filter((column) => column.length > 0)
  }

  private getEditableColumnKind(type: string): EditableColumnKind | null {
    const normalizedType = type.toLowerCase()

    if (/\b(blob|binary|varbinary|bytea|image)\b/.test(normalizedType)) return null
    if (/\b(bool|boolean|bit)\b/.test(normalizedType)) return 'boolean'
    if (/\b(tinyint|smallint|integer|int|bigint|serial|bigserial)\b/.test(normalizedType)) return 'integer'
    if (/\b(decimal|numeric|number|float|double|real|money|smallmoney|dec|smalldecimal)\b/.test(normalizedType)) return 'decimal'
    if (/\b(date|time|timestamp|datetime)\b/.test(normalizedType)) return 'date'

    return 'string'
  }

  private setEditableCellValue(params: any, field: string): boolean {
    const meta = this.getEditableMetaForCell(params.data, field)
    if (!this.editingEnabled || !meta) return false

    const rowId = this.getRowId(params.data)
    if (this.pendingDeletes.has(rowId)) return false

    const parsed = this.parseEditableValue(params.newValue, meta)
    if (!parsed.valid) {
      this.editErrorMessage = parsed.message || this.t('results.invalidValue', { column: field })
      return false
    }

    this.editErrorMessage = ''
    params.data[field] = parsed.value

    if (this.isInsertRow(rowId)) {
      this.pendingInserts.get(rowId)?.set(field, parsed.value)
      window.requestAnimationFrame(() => this.agGrid?.api?.refreshCells({ force: false }))
      return true
    }

    const originalValue = this.query[rowId]?.[field]
    let rowUpdates = this.pendingUpdates.get(rowId)
    if (!rowUpdates) {
      rowUpdates = new Map<string, any>()
      this.pendingUpdates.set(rowId, rowUpdates)
    }

    if (this.valuesMatch(originalValue, parsed.value, meta)) {
      rowUpdates.delete(field)
    } else {
      rowUpdates.set(field, parsed.value)
    }

    if (rowUpdates.size === 0) {
      this.pendingUpdates.delete(rowId)
    }

    window.requestAnimationFrame(() => this.agGrid?.api?.refreshCells({ force: false }))
    return true
  }

  private getEditableMetaForCell(row: any, field: string): EditableColumnMeta | null {
    if (this.isInsertRow(this.getRowId(row))) {
      return this.resultColumnsByField.get(field) || null
    }

    return this.editableColumnsByField.get(field) || null
  }

  private parseEditableValue(value: any, meta: EditableColumnMeta): { valid: boolean, value?: any, message?: string } {
    if (value === null || value === undefined) {
      return { valid: true, value: null }
    }

    const rawValue = String(value).trim()
    if (rawValue.toLowerCase() === 'null') {
      return { valid: true, value: null }
    }

    if (meta.kind === 'integer') {
      if (!/^-?\d+$/.test(rawValue)) {
        return { valid: false, message: this.t('results.integerExpected', { column: meta.name }) }
      }

      const parsed = Number(rawValue)
      return Number.isSafeInteger(parsed)
        ? { valid: true, value: parsed }
        : { valid: false, message: this.t('results.integerRange', { column: meta.name }) }
    }

    if (meta.kind === 'decimal') {
      const normalizedValue = rawValue.replace(',', '.')
      if (!/^-?\d+(\.\d+)?$/.test(normalizedValue)) {
        return { valid: false, message: this.t('results.numericExpected', { column: meta.name }) }
      }

      const parsed = Number(normalizedValue)
      return Number.isFinite(parsed)
        ? { valid: true, value: parsed }
        : { valid: false, message: this.t('results.numericExpected', { column: meta.name }) }
    }

    if (meta.kind === 'boolean') {
      const normalizedValue = rawValue.toLowerCase()
      if (['true', '1', 'yes', 'y'].includes(normalizedValue)) return { valid: true, value: true }
      if (['false', '0', 'no', 'n'].includes(normalizedValue)) return { valid: true, value: false }

      return { valid: false, message: this.t('results.booleanExpected', { column: meta.name }) }
    }

    if (meta.kind === 'date' && rawValue && Number.isNaN(Date.parse(rawValue))) {
      return { valid: false, message: this.t('results.dateExpected', { column: meta.name }) }
    }

    return { valid: true, value: rawValue }
  }

  private buildPendingStatements(): string[] {
    const statements: string[] = []
    const tableName = this.editableTable?.qualifiedName
    if (!tableName) return statements

    this.pendingInserts.forEach((values) => {
      statements.push(this.buildInsertStatement(tableName, values))
    })

    this.pendingUpdates.forEach((updates, rowId) => {
      if (updates.size === 0 || this.pendingDeletes.has(rowId)) return

      const assignments = Array.from(updates.entries())
        .map(([field, value]) => {
          const meta = this.editableColumnsByField.get(field)
          if (!meta) return null

          return `${this.quoteIdentifier(meta.name)} = ${this.toSqlLiteral(value, meta)}`
        })
        .filter(Boolean)

      if (assignments.length === 0) return

      statements.push(`UPDATE ${tableName} SET ${assignments.join(', ')} WHERE ${this.buildPrimaryKeyWhere(rowId)}`)
    })

    this.pendingDeletes.forEach((rowId) => {
      statements.push(`DELETE FROM ${tableName} WHERE ${this.buildPrimaryKeyWhere(rowId)}`)
    })

    return statements
  }

  private buildInsertStatement(tableName: string, values: Map<string, any>): string {
    const columns = Array.from(values.entries())
      .map(([field, value]) => {
        const meta = this.resultColumnsByField.get(field)
        if (!meta) return null

        return {
          column: this.quoteIdentifier(meta.name),
          value: this.toSqlLiteral(value, meta)
        }
      })
      .filter(Boolean) as Array<{ column: string, value: string }>

    if (columns.length === 0) {
      const firstColumn = Array.from(this.resultColumnsByField.values())[0]
      if (this.dbContext?.sgbd === 'Oracle' && firstColumn) {
        return `INSERT INTO ${tableName} (${this.quoteIdentifier(firstColumn.name)}) VALUES (DEFAULT)`
      }

      return this.isMySqlFamily()
        ? `INSERT INTO ${tableName} () VALUES ()`
        : `INSERT INTO ${tableName} DEFAULT VALUES`
    }

    return `INSERT INTO ${tableName} (${columns.map((item) => item.column).join(', ')}) VALUES (${columns.map((item) => item.value).join(', ')})`
  }

  private buildPrimaryKeyWhere(rowId: number): string {
    const row = this.query[rowId]
    const primaryKeyColumns = this.getPrimaryKeyMetas()

    return primaryKeyColumns
      .map((meta) => {
        const value = row?.[meta.resultField]
        if (value === null || value === undefined) {
          return `${this.quoteIdentifier(meta.name)} IS NULL`
        }

        return `${this.quoteIdentifier(meta.name)} = ${this.toSqlLiteral(value, meta)}`
      })
      .join(' AND ')
  }

  private getPrimaryKeyMetas(): EditableColumnMeta[] {
    const fields = this.getVisibleFields()
    const visibleMetas = fields
      .map((field) => this.getColumnMetaForField(field))
      .filter(Boolean) as EditableColumnMeta[]

    return visibleMetas.filter((meta) => meta.primaryKey)
  }

  private getColumnMetaForField(field: string): EditableColumnMeta | null {
    const directMeta = this.resultColumnsByField.get(field)
    if (directMeta) return directMeta

    const resultFields = Array.from(this.resultColumnsByField.values())
    return resultFields.find((meta) => this.sameIdentifier(meta.resultField, field)) || null
  }

  private toTimestampLiteral(value: any, sgbd: 'Oracle' | 'Firebird'): string {
    const date = value instanceof Date ? value : new Date(String(value))
    if (Number.isNaN(date.getTime())) {
      return `'${String(value).replace(/'/g, "''")}'`
    }

    const pad = (part: number, size = 2) => String(part).padStart(size, '0')
    const formatted = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ` +
      `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`

    return sgbd === 'Oracle'
      ? `TO_TIMESTAMP('${formatted}', 'YYYY-MM-DD HH24:MI:SS.FF3')`
      : `CAST('${formatted}' AS TIMESTAMP)`
  }

  private toSqlLiteral(value: any, meta: EditableColumnMeta): string {
    if (value === null || value === undefined) return 'NULL'

    if (meta.kind === 'integer' || meta.kind === 'decimal') {
      return String(value)
    }

    if (meta.kind === 'date' && (this.dbContext?.sgbd === 'Oracle' || this.dbContext?.sgbd === 'Firebird')) {
      return this.toTimestampLiteral(value, this.dbContext.sgbd)
    }

    if (meta.kind === 'boolean') {
      if (this.dbContext?.sgbd === 'SqlServer' || this.dbContext?.sgbd === 'Oracle') {
        return value ? '1' : '0'
      }

      return value ? 'TRUE' : 'FALSE'
    }

    return `'${String(value).replace(/'/g, "''")}'`
  }

  private isCellEdited(row: any, field: string): boolean {
    const rowId = this.getRowId(row)

    return this.pendingUpdates.get(rowId)?.has(field) ||
      this.pendingInserts.get(rowId)?.has(field) ||
      false
  }

  private toggleSelectedRow(rowId: number, selected: boolean): void {
    if (!Number.isFinite(rowId)) return

    if (selected) {
      this.selectedRows.add(rowId)
    } else {
      this.selectedRows.delete(rowId)
    }

    this.refreshVisibleGrid()
  }

  private rebuildDisplayRows(copyRows: boolean = false): void {
    this.displayRowIds = new WeakMap<any, number>()
    this.displayRows = copyRows
      ? this.query.map((row, index) => {
        const displayRow = { ...row }
        this.displayRowIds.set(displayRow, index)
        return displayRow
      })
      : this.query

    if (!copyRows) {
      this.displayRows.forEach((row, index) => this.displayRowIds.set(row, index))
    }

    this.refreshSelectionSummary()
  }

  private resetEditPreview(): void {
    this.pendingUpdates.clear()
    this.pendingDeletes.clear()
    this.pendingInserts.clear()
    this.selectedRows.clear()
    this.nextInsertRowId = -1
    this.editErrorMessage = ''
  }

  private removeInsertedRow(rowId: number): void {
    this.pendingInserts.delete(rowId)
    this.displayRows = this.displayRows.filter((row) => this.getRowId(row) !== rowId)
    this.refreshSelectionSummary()
  }

  private syncGridRowModel(): void {
    this.useInfiniteRowModel = this.shouldUseInfiniteRowModel()
    const baseDefaultColDef = this.useInfiniteRowModel
      ? this.infiniteDefaultColDef
      : this.clientDefaultColDef

    this.defaultColDef = this.withFilterApplyConfig(baseDefaultColDef)
    this.gridDataSource = this.useInfiniteRowModel
      ? this.gridDataSourceService.create(this.displayRows)
      : undefined
  }

  private shouldUseInfiniteRowModel(): boolean {
    return this.isSelectResult &&
      !this.editingEnabled &&
      !this.emitFilterModelChanges &&
      this.query.length >= this.infiniteRowThreshold
  }

  private withFilterApplyConfig(defaultColDef: ColDef): ColDef {
    if (!this.filterOnApplyOnly || !defaultColDef.filter) {
      return defaultColDef
    }

    return {
      ...defaultColDef,
      filterParams: {
        ...(defaultColDef.filterParams || {}),
        buttons: ['apply', 'reset'],
        closeOnApply: true
      },
      floatingFilter: false
    }
  }

  private getVisibleFields(): string[] {
    if (this.query.length > 0) {
      return Object.keys(this.query[0])
    }

    return this.columns.filter((column) => String(column || '').trim() !== '')
  }

  private getRowId(row: any): number {
    if (!row) return Number.NaN

    return this.displayRowIds.get(row) ?? Number.NaN
  }

  private isInsertRow(rowId: number): boolean {
    return Number.isFinite(rowId) && rowId < 0 && this.pendingInserts.has(rowId)
  }

  private valuesMatch(left: any, right: any, meta: EditableColumnMeta): boolean {
    if ((left === null || left === undefined) && (right === null || right === undefined)) return true

    if (meta.kind === 'integer' || meta.kind === 'decimal') {
      return Number(left) === Number(right)
    }

    if (meta.kind === 'boolean') {
      return this.normalizeBoolean(left) === this.normalizeBoolean(right)
    }

    return String(left ?? '') === String(right ?? '')
  }

  private normalizeBoolean(value: any): boolean | null {
    if (value === null || value === undefined) return null
    if (typeof value === 'boolean') return value

    const normalizedValue = String(value).trim().toLowerCase()
    if (['true', '1', 'yes', 'y'].includes(normalizedValue)) return true
    if (['false', '0', 'no', 'n'].includes(normalizedValue)) return false

    return null
  }

  private resolveEditableTableTarget(sql: string): EditableTableTarget | null {
    const normalizedSql = this.stripSqlComments(sql).trim().replace(/;+\s*$/g, '')
    if (!/^select\b/i.test(normalizedSql)) return null
    if (normalizedSql.includes(';')) return null

    if (/\b(distinct|join|union|intersect|except|group\s+by|having)\b/i.test(normalizedSql)) {
      return null
    }

    const fromMatch = normalizedSql.match(/\bfrom\s+(.+?)(?:\s+where\b|\s+order\s+by\b|\s+limit\b|\s+offset\b|\s+fetch\b|$)/i)
    const fromSource = fromMatch?.[1]?.trim()
    if (!fromSource || fromSource.startsWith('(') || fromSource.includes(',')) return null

    const sourceParts = fromSource.split(/\s+/)
    const tableExpression = sourceParts[0]
    const identifierParts = this.parseIdentifierParts(tableExpression)
    const tableName = identifierParts[identifierParts.length - 1]
    if (!tableName) return null

    return {
      tableName,
      qualifiedName: identifierParts.map((part) => this.quoteIdentifier(part)).join('.')
    }
  }

  private parseIdentifierParts(identifier: string): string[] {
    return identifier
      .split('.')
      .map((part) => part.trim())
      .map((part) => part.replace(/^\[|\]$/g, '').replace(/^"|"$/g, '').replace(/^`|`$/g, ''))
      .filter((part) => part.length > 0)
  }

  private stripSqlComments(sql: string): string {
    return (sql || '')
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/--[^\n\r]*/g, ' ')
  }

  private sameIdentifier(left: string, right: string): boolean {
    return String(left || '').trim().toLowerCase() === String(right || '').trim().toLowerCase()
  }

  private isMySqlFamily(): boolean {
    return this.dbContext?.sgbd === 'MySQL' || this.dbContext?.sgbd === 'MariaDB'
  }

  private quoteIdentifier(identifier: string): string {
    const value = String(identifier || '')

    if (this.isMySqlFamily()) {
      return `\`${value.replace(/`/g, '``')}\``
    }

    if (this.dbContext?.sgbd === 'SqlServer') {
      return `[${value.replace(/]/g, ']]')}]`
    }

    return `"${value.replace(/"/g, '""')}"`
  }

  private getBodyViewport(): HTMLElement | null {
    return this.tableWrapper?.nativeElement.querySelector('.ag-body-viewport')
  }

  private queueViewportRefresh(): void {
    clearTimeout(this.viewportRefreshTimeout)

    this.viewportRefreshTimeout = setTimeout(() => {
      this.restoreScrollPosition()

      window.requestAnimationFrame(() => {
        this.agGrid?.api?.refreshCells({ force: false })
        this.restoreScrollPosition()
      })
    })
  }

  private canLoadMore(): boolean {
    if (!this.isSelectResult || this.editingEnabled) return false
    if (this.totalRows === null || this.totalRows === undefined) return false

    return this.query.length < this.totalRows
  }

  private formatRowCount(value: number): string {
    const locale = this.language.getCurrentLanguage() === 'pt-BR' ? 'pt-BR' : 'en-US'
    return Number(value || 0).toLocaleString(locale)
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }
}
