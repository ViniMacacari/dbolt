import { Component, EventEmitter, Output, Input, ViewChild } from '@angular/core'
import { CommonModule } from '@angular/common'
import { FormsModule } from '@angular/forms'
import { InternalApiService } from '../../../services/requests/internal-api.service'
import { InputListComponent } from "../../elements/input-list/input-list.component"
import { ToastComponent } from "../../toast/toast.component"
import { YesNoModalComponent } from '../yes-no-modal/yes-no-modal.component'
import { QuerySaveService, SavedQuery, SavedQueryVersion } from '../../../services/query-save/query-save.service'
import {
  QueryLibraryBreadcrumbPart,
  QueryLibraryNavigatorService,
  QueryLibraryView
} from '../../../services/query-library/query-library-navigator.service'
import {
  QueryCompareTarget,
  QueryCompareTargetService
} from '../../../services/query-compare-target/query-compare-target.service'
import { AppLanguageService } from '../../../services/language/app-language.service'
import { DatabaseLogoService } from '../../../services/database-logo/database-logo.service'
import { expandCollapse, fadeIn, listStagger } from '../../../animations/dbolt-animations'

@Component({
  selector: 'app-load-query',
  standalone: true,
  imports: [CommonModule, FormsModule, ToastComponent, InputListComponent, YesNoModalComponent],
  templateUrl: './load-query.component.html',
  styleUrl: './load-query.component.scss',
  animations: [expandCollapse, fadeIn, listStagger]
})
export class LoadQueryComponent {
  @Output() close = new EventEmitter<void>()
  @Output() open = new EventEmitter<any>()
  @Output() compare = new EventEmitter<any>()
  @Input() data: any = {}
  @ViewChild('database') databaseInput!: InputListComponent
  @ViewChild('version') versionInput!: InputListComponent
  @ViewChild(ToastComponent) toast!: ToastComponent

  dataList: any = []
  queryName: string = ''
  queries: SavedQuery[] = []
  originalQueries: SavedQuery[] = []
  folders: string[] = []
  versionsByQueryId: Record<number, SavedQueryVersion[]> = {}
  compareTargets: QueryCompareTarget[] = []
  expandedHistoryQueryId: number | null = null
  showDeleteConfirm: boolean = false
  pendingDeleteQuery: SavedQuery | null = null
  currentFolderPath: string = ''
  viewRevision: number = 0
  view: QueryLibraryView = {
    folders: [],
    queries: [],
    breadcrumbParts: [],
    currentFolderLabel: '',
    hasVisibleItems: false
  }
  private _sgbd: string = ''

  constructor(
    private IAPI: InternalApiService,
    private querySave: QuerySaveService,
    private navigator: QueryLibraryNavigatorService,
    private compareTarget: QueryCompareTargetService,
    private language: AppLanguageService,
    readonly databaseLogo: DatabaseLogoService
  ) { }

  async ngOnInit(): Promise<void> {
    try {
      this.originalQueries = await this.querySave.loadQueries()
      this.folders = await this.querySave.loadFolders()
      this.applyFilters()

      const result: any = await this.IAPI.get('/api/databases/avaliable')
      this.dataList = result.map((item: { id: number, database: string, versions: any[] }) => ({
        id: item.id,
        name: item.database,
        versions: item.versions
      }))
    } catch (error: any) {
      this.toast.showToast(error.error, 'red')
    }
  }

  onClose() {
    this.close.emit()
  }

  validateQueryName(value: string): void {
    this.queryName = value
    this.applyFilters()
  }

  onDatabaseSelected(item: { [key: string]: string | number } | null): void {
    this._sgbd = item ? item?.['name'] as string : ''
    this.applyFilters()
  }

  applyFilters(): void {
    const isQuerySearchActive = this.queryName.trim().length > 0

    this.view = this.navigator.buildView(this.originalQueries, this.folders, this.currentFolderPath, {
      database: this._sgbd,
      queryName: this.queryName
    }, {
      searchAcrossFolders: isQuerySearchActive
    })
    this.queries = this.view.queries
    this.viewRevision++
  }

  async loadQuery(query: SavedQuery): Promise<void> {
    this.open.emit(query)
  }

  requestDeleteQuery(query: SavedQuery, event: MouseEvent): void {
    event.stopPropagation()
    this.pendingDeleteQuery = query
    this.showDeleteConfirm = true
  }

  cancelDeleteQuery(): void {
    this.pendingDeleteQuery = null
    this.showDeleteConfirm = false
  }

  async confirmDeleteQuery(): Promise<void> {
    if (!this.pendingDeleteQuery) return

    const query = this.pendingDeleteQuery
    this.pendingDeleteQuery = null
    this.showDeleteConfirm = false

    try {
      await this.querySave.deleteQuery(query.id)
      this.originalQueries = this.originalQueries.filter((item: { id: number }) => item.id !== query.id)
      this.compareTargets = this.compareTargets.filter(target => target.query.id !== query.id)
      this.applyFilters()
      this.toast.showToast(this.t('loadQuery.deletedSuccess'), 'green')
    } catch (error: any) {
      this.toast.showToast(error?.error || error?.message || this.t('loadQuery.deleteFailed'), 'red')
    }
  }

  toggleCurrentQueryCompare(query: SavedQuery, event: MouseEvent): void {
    event.stopPropagation()
    this.toggleCompareTarget(this.compareTarget.createQueryTarget(query))
  }

  toggleVersionCompare(query: SavedQuery, version: SavedQueryVersion, event: MouseEvent): void {
    event.stopPropagation()
    this.toggleCompareTarget(this.compareTarget.createVersionTarget(query, version))
  }

  isCurrentQuerySelected(query: SavedQuery): boolean {
    return this.isCompareTargetSelected(`query-${query.id}`)
  }

  isVersionSelected(query: SavedQuery, version: SavedQueryVersion): boolean {
    return this.isCompareTargetSelected(`query-${query.id}-version-${version.id}`)
  }

  compareSelected(): void {
    if (this.compareTargets.length !== 2) {
      this.toast.showToast(this.t('loadQuery.selectTwoToCompare'), 'red')
      return
    }

    this.compare.emit({
      left: this.compareTargets[0],
      right: this.compareTargets[1]
    })
  }

  clearCompareSelection(): void {
    this.compareTargets = []
  }

  async toggleHistory(query: SavedQuery, event: MouseEvent): Promise<void> {
    event.stopPropagation()

    if (this.expandedHistoryQueryId === query.id) {
      this.expandedHistoryQueryId = null
      return
    }

    this.expandedHistoryQueryId = query.id

    if (this.versionsByQueryId[query.id]) {
      return
    }

    try {
      this.versionsByQueryId[query.id] = await this.querySave.loadVersions(query.id)
    } catch (error: any) {
      this.toast.showToast(error?.error || error?.message || this.t('loadQuery.historyLoadFailed'), 'red')
    }
  }

  async restoreVersion(query: SavedQuery, version: SavedQueryVersion, event: MouseEvent): Promise<void> {
    event.stopPropagation()

    try {
      const restoredQuery = await this.querySave.restoreVersion(query.id, version.id)
      this.replaceQuery(restoredQuery)
      this.versionsByQueryId[query.id] = await this.querySave.loadVersions(query.id)
      this.toast.showToast(this.t('loadQuery.restoreSuccess'), 'green')
    } catch (error: any) {
      this.toast.showToast(error?.error || error?.message || this.t('loadQuery.restoreFailed'), 'red')
    }
  }

  openVersionCopy(query: SavedQuery, version: SavedQueryVersion, event: MouseEvent): void {
    event.stopPropagation()
    this.open.emit({
      name: this.t('queryLibrary.versionName', { name: query.name, version: version.id }),
      type: 'sql',
      sql: version.sql,
      dbSchema: version.dbSchema || query.dbSchema,
      folderPath: query.folderPath || '',
      versioningEnabled: false,
      persisted: false
    })
  }

  formatQueryPath(query: SavedQuery): string {
    return this.querySave.formatQueryPath(query)
  }

  getQueryDisplayName(query: SavedQuery): string {
    return this.queryName.trim() && query.folderPath
      ? this.formatQueryPath(query)
      : query.name
  }

  formatDate(value?: string): string {
    return this.querySave.formatDate(value)
  }

  getQueryVersions(query: SavedQuery): SavedQueryVersion[] {
    return this.versionsByQueryId[query.id] || []
  }

  openFolder(folderName: string): void {
    this.currentFolderPath = this.navigator.enterFolder(this.currentFolderPath, folderName)
    this.expandedHistoryQueryId = null
    this.applyFilters()
  }

  goBack(): void {
    if (!this.currentFolderPath) return

    this.currentFolderPath = this.navigator.parentFolder(this.currentFolderPath)
    this.expandedHistoryQueryId = null
    this.applyFilters()
  }

  goRoot(): void {
    this.currentFolderPath = ''
    this.expandedHistoryQueryId = null
    this.applyFilters()
  }

  get currentFolderLabel(): string {
    return this.currentFolderPath ? this.view.currentFolderLabel : this.t('queryLibrary.root')
  }

  get breadcrumbParts(): QueryLibraryBreadcrumbPart[] {
    return this.view.breadcrumbParts
  }

  openBreadcrumb(path: string): void {
    this.currentFolderPath = path
    this.expandedHistoryQueryId = null
    this.applyFilters()
  }

  getVisibleFolders(): string[] {
    return this.view.folders
  }

  hasVisibleItems(): boolean {
    return this.view.hasVisibleItems
  }

  private replaceQuery(query: SavedQuery): void {
    this.originalQueries = this.originalQueries.map(item => item.id === query.id ? query : item)
    this.applyFilters()
  }

  private toggleCompareTarget(target: QueryCompareTarget): void {
    const existingIndex = this.compareTargets.findIndex(item => item.id === target.id)

    if (existingIndex >= 0) {
      this.compareTargets = this.compareTargets.filter(item => item.id !== target.id)
      return
    }

    if (this.compareTargets.length >= 2) {
      this.compareTargets = [this.compareTargets[1], target]
      this.toast.showToast(this.t('loadQuery.selectionUpdated'), 'green')
      return
    }

    this.compareTargets = [...this.compareTargets, target]
  }

  private isCompareTargetSelected(targetId: string): boolean {
    return this.compareTargets.some(target => target.id === targetId)
  }

  savedVersionsLabel(count: number): string {
    return this.t(count === 1 ? 'loadQuery.savedVersionSingular' : 'loadQuery.savedVersionPlural', { count })
  }

  compareActionLabel(isSelected: boolean): string {
    return this.t(isSelected ? 'loadQuery.selected' : 'loadQuery.compare')
  }

  versionLabel(versionId: number): string {
    return this.t('queryLibrary.version', { version: versionId })
  }

  targetLabel(target: QueryCompareTarget): string {
    if (target.version) {
      return this.t('queryLibrary.versionName', {
        name: target.query.name,
        version: target.version.id
      })
    }

    return target.label
  }

  get deleteConfirmMessage(): string {
    return this.t('loadQuery.deleteConfirmMessage', {
      name: this.pendingDeleteQuery?.name || this.t('loadQuery.thisQuery')
    })
  }

  t(key: string, params: Record<string, string | number> = {}): string {
    return this.language.translate(key, params)
  }
}
