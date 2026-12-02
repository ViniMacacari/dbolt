import { AfterViewInit, Component, ElementRef, HostListener, Input, Output, EventEmitter, ViewChild, OnChanges, OnDestroy, SimpleChanges, ViewEncapsulation } from '@angular/core'
import { CommonModule } from '@angular/common'
import { AgGridAngular } from 'ag-grid-angular'
import { ColDef, GridApi, GridReadyEvent, RowClickedEvent } from 'ag-grid-community'
import { registerGridModules } from '../../../utils/ag-grid-modules'
import { ToastComponent } from '../../toast/toast.component'
import { AppLanguageService } from '../../../services/language/app-language.service'
import {
  DatabaseObjectGroup,
  getEngineObjectGroups,
  isDatabaseObjectGroup
} from '../../../utils/database-object-groups'
import { fadeIn, fadeInOut } from '../../../animations/dbolt-animations'

registerGridModules()

type ObjectGroup = DatabaseObjectGroup
type ObjectRow = Record<string, any>

interface ObjectGroupConfig {
  labelKey: string
  singularKey: string
  emptyMessageKey: string
  icon: string
}

const OBJECT_TYPE_LABEL_KEYS: Record<string, string> = {
  table: 'dbInfo.table',
  view: 'dbInfo.view',
  materialized_view: 'dbInfo.materializedView',
  procedure: 'dbInfo.procedure',
  function: 'dbInfo.function',
  package: 'dbInfo.package',
  trigger: 'dbInfo.trigger',
  sequence: 'dbInfo.sequence',
  synonym: 'dbInfo.synonym',
  type: 'dbInfo.typeObject',
  domain: 'dbInfo.domain',
  event: 'dbInfo.event',
  index: 'dbInfo.index'
}

const GROUPS_WITH_TABLE_COLUMN: ObjectGroup[] = ['indexes', 'triggers']

@Component({
  selector: 'app-db-info',
  standalone: true,
  imports: [CommonModule, ToastComponent, AgGridAngular],
  templateUrl: './db-info.component.html',
  styleUrl: './db-info.component.scss',
  encapsulation: ViewEncapsulation.None,
  animations: [fadeIn, fadeInOut]
})
export class DbInfoComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() data: any
  @Output() sqlContentChange = new EventEmitter<string>()
  @Output() savedName = new EventEmitter<string>()
  @Output() moreInfo = new EventEmitter<any>()
  @Output() diagramRequested = new EventEmitter<any>()
  @Input() widthTable: number = 300
  @Input() tabInfo: any

  @ViewChild('gridWrapper') gridWrapper!: ElementRef<HTMLDivElement>
  @ViewChild(ToastComponent) toast!: ToastComponent

  activeRows: ObjectRow[] = []
  activeGroup: ObjectGroup = 'tables'
  gridHeight: string = '100%'

  columnDefs: ColDef[] = []
  defaultColDef: ColDef = {
    sortable: true,
    filter: true,
    resizable: true
  }

  private gridApi?: GridApi
  private isRestoringGridState = false
  readonly groupConfig: Record<ObjectGroup, ObjectGroupConfig> = {
    tables: {
      labelKey: 'dbInfo.tables',
      singularKey: 'dbInfo.table',
      emptyMessageKey: 'dbInfo.noTablesFound',
      icon: 'icons/table.png'
    },
    views: {
      labelKey: 'dbInfo.views',
      singularKey: 'dbInfo.view',
      emptyMessageKey: 'dbInfo.noViewsFound',
      icon: 'icons/view.png'
    },
    materializedViews: {
      labelKey: 'dbInfo.materializedViews',
      singularKey: 'dbInfo.materializedView',
      emptyMessageKey: 'dbInfo.noMaterializedViewsFound',
      icon: 'icons/view.png'
    },
    procedures: {
      labelKey: 'dbInfo.procedures',
      singularKey: 'dbInfo.procedure',
      emptyMessageKey: 'dbInfo.noProceduresFound',
      icon: 'icons/procedure.png'
    },
    functions: {
      labelKey: 'dbInfo.functions',
      singularKey: 'dbInfo.function',
      emptyMessageKey: 'dbInfo.noFunctionsFound',
      icon: 'icons/code.png'
    },
    packages: {
      labelKey: 'dbInfo.packages',
      singularKey: 'dbInfo.package',
      emptyMessageKey: 'dbInfo.noPackagesFound',
      icon: 'icons/folder-code.png'
    },
    triggers: {
      labelKey: 'dbInfo.triggers',
      singularKey: 'dbInfo.trigger',
      emptyMessageKey: 'dbInfo.noTriggersFound',
      icon: 'icons/run.png'
    },
    sequences: {
      labelKey: 'dbInfo.sequences',
      singularKey: 'dbInfo.sequence',
      emptyMessageKey: 'dbInfo.noSequencesFound',
      icon: 'icons/int.png'
    },
    synonyms: {
      labelKey: 'dbInfo.synonyms',
      singularKey: 'dbInfo.synonym',
      emptyMessageKey: 'dbInfo.noSynonymsFound',
      icon: 'icons/schema.png'
    },
    types: {
      labelKey: 'dbInfo.types',
      singularKey: 'dbInfo.typeObject',
      emptyMessageKey: 'dbInfo.noTypesFound',
      icon: 'icons/code-block.png'
    },
    events: {
      labelKey: 'dbInfo.events',
      singularKey: 'dbInfo.event',
      emptyMessageKey: 'dbInfo.noEventsFound',
      icon: 'icons/history.png'
    },
    indexes: {
      labelKey: 'dbInfo.indexes',
      singularKey: 'dbInfo.index',
      emptyMessageKey: 'dbInfo.noIndexesFound',
      icon: 'icons/index.png'
    }
  }

  constructor(private language: AppLanguageService) { }

  ngOnInit(): void {
    this.restoreDbInfoState()
    this.updateColumns()
    this.refreshActiveRows()
  }

  ngAfterViewInit(): void {
    this.queueGridResize()
  }

  ngOnDestroy(): void {
    this.persistDbInfoState()
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (
      (changes['data'] && !changes['data'].firstChange) ||
      (changes['tabInfo'] && !changes['tabInfo'].firstChange)
    ) {
      this.restoreDbInfoState()
      this.updateColumns()
      this.refreshActiveRows()
      this.queueGridResize()
    }
  }

  @HostListener('window:resize')
  onResize(): void {
    this.queueGridResize()
  }

  get visibleGroups(): ObjectGroup[] {
    const sgbd = this.data?.connection?.sgbd || this.tabInfo?.dbInfo?.sgbd
    return getEngineObjectGroups(sgbd, this.data || {})
  }

  selectGroup(group: ObjectGroup): void {
    if (group === this.activeGroup) return

    this.setActiveGroup(group)
  }

  getGroupCount(group: ObjectGroup): number {
    return this.getRows(group).length
  }

  trackGroup(_index: number, group: ObjectGroup): ObjectGroup {
    return group
  }

  onGridReady(event: GridReadyEvent): void {
    this.gridApi = event.api
    this.restoreGridState()
    this.queueGridResize()
  }

  onGridStateChanged(): void {
    if (this.isRestoringGridState) return

    this.persistDbInfoState()
  }

  onRowClicked(event: RowClickedEvent<ObjectRow>): void {
    if (event.data) {
      this.tableInfo(event.data)
    }
  }

  tableInfo(tabInfo: ObjectRow): void {
    if (!tabInfo['name']) {
      return
    }

    const context = this.data?.connection || this.tabInfo?.dbInfo

    this.moreInfo.emit({
      ...tabInfo,
      info: context,
      context
    })
  }

  openDiagram(): void {
    this.diagramRequested.emit({
      scope: 'schema',
      context: this.data?.connection || this.tabInfo?.dbInfo
    })
  }

  get emptyMessage(): string {
    return this.t(this.groupConfig[this.activeGroup].emptyMessageKey)
  }

  get isLoading(): boolean {
    return Boolean(this.data?.loading)
  }

  get errorMessage(): string {
    return this.data?.errorMessage || ''
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }

  private setActiveGroup(group: ObjectGroup): void {
    this.persistDbInfoState()

    this.activeGroup = group

    this.updateColumns()
    this.refreshActiveRows()
    this.persistDbInfoState()
    this.queueGridResize()
  }

  private refreshActiveRows(): void {
    this.activeRows = this.getRows(this.activeGroup).map((row, index) => this.normalizeObjectRow(row, index))
    this.gridApi?.setGridOption('columnDefs', this.columnDefs)
    this.gridApi?.setGridOption('rowData', this.activeRows)
    this.restoreGridState()
  }

  private restoreDbInfoState(): void {
    const dbInfoState = this.tabInfo?.dbInfoState
    const group = dbInfoState?.activeGroup as ObjectGroup | undefined

    if (isDatabaseObjectGroup(group)) {
      this.activeGroup = group
    }
  }

  private persistDbInfoState(): void {
    if (!this.tabInfo) return

    const existingState = this.tabInfo.dbInfoState || {}
    const gridStates = {
      ...(existingState.gridStates || {})
    }

    if (this.gridApi) {
      gridStates[this.activeGroup] = {
        filterModel: this.gridApi.getFilterModel(),
        columnState: this.gridApi.getColumnState()
      }
    }

    this.tabInfo.dbInfoState = {
      ...existingState,
      activeGroup: this.activeGroup,
      gridStates
    }
  }

  private restoreGridState(): void {
    if (!this.gridApi) return

    const gridState = this.tabInfo?.dbInfoState?.gridStates?.[this.activeGroup]

    this.isRestoringGridState = true

    setTimeout(() => {
      if (gridState?.columnState?.length) {
        this.gridApi?.applyColumnState({
          state: gridState.columnState,
          applyOrder: true
        })
      }

      this.gridApi?.setFilterModel(gridState?.filterModel || null)

      this.isRestoringGridState = false
      this.queueGridResize()
    }, 0)
  }

  private getRows(group: ObjectGroup): ObjectRow[] {
    return this.data?.[group] || []
  }

  private normalizeObjectRow(row: ObjectRow, index: number): ObjectRow {
    const name = this.readString(row, ['name', 'NAME', 'table_name', 'TABLE_NAME', 'index_name', 'INDEX_NAME'])
    const table = this.readString(row, ['table', 'TABLE', 'table_name', 'TABLE_NAME'])
    const indexType = this.readString(row, ['index_type', 'INDEX_TYPE', 'type_desc', 'TYPE_DESC'])

    return {
      ...row,
      id: row['id'] || [this.activeGroup, table, name || index].filter(Boolean).join(':'),
      name,
      objectType: this.getObjectTypeLabel(row),
      table,
      index_type: indexType
    }
  }

  private getObjectTypeLabel(row: ObjectRow): string {
    const type = String(row['type'] || row['TYPE'] || '').toLowerCase()
    return this.t(OBJECT_TYPE_LABEL_KEYS[type] || this.groupConfig[this.activeGroup].singularKey)
  }

  private readString(row: ObjectRow, keys: string[]): string {
    for (const key of keys) {
      const value = row[key]
      if (value !== undefined && value !== null && String(value).trim() !== '') {
        return String(value)
      }
    }

    return ''
  }

  private updateColumns(): void {
    const columns: ColDef[] = [
      {
        headerName: this.t('dbInfo.name'),
        field: 'name',
        flex: 1,
        minWidth: 260,
        tooltipField: 'name'
      },
      {
        headerName: this.t('dbInfo.type'),
        field: 'objectType',
        width: 140
      }
    ]

    if (GROUPS_WITH_TABLE_COLUMN.includes(this.activeGroup)) {
      columns.splice(1, 0, {
        headerName: this.t('dbInfo.tableColumn'),
        field: 'table',
        flex: 1,
        minWidth: 220,
        tooltipField: 'table'
      })
    }

    if (this.activeGroup === 'indexes') {
      columns.push({
        headerName: this.t('dbInfo.indexType'),
        field: 'index_type',
        width: 180
      })
    }

    this.columnDefs = columns
  }

  private queueGridResize(): void {
    requestAnimationFrame(() => this.syncGridHeight())
  }

  private syncGridHeight(): void {
    if (!this.gridWrapper?.nativeElement) {
      return
    }

    const wrapper = this.gridWrapper.nativeElement
    const content = wrapper.closest('.user-content') as HTMLElement | null
    const wrapperTop = wrapper.getBoundingClientRect().top
    const bottom = content?.getBoundingClientRect().bottom ?? window.innerHeight
    const availableHeight = Math.max(260, Math.floor(bottom - wrapperTop))

    this.gridHeight = `${availableHeight}px`
    wrapper.style.height = this.gridHeight
  }
}
