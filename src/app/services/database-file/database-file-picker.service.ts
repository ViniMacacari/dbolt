import { Injectable } from '@angular/core'

import type { DatabaseFileKind } from '../../config/database-engines.config'

@Injectable({
  providedIn: 'root'
})
export class DatabaseFilePickerService {
  isAvailable(): boolean {
    return typeof window !== 'undefined' && typeof window.dboltFileSystem?.chooseDatabaseFile === 'function'
  }

  async choose(kind: DatabaseFileKind, currentPath = ''): Promise<string | null> {
    const chooseDatabaseFile = window.dboltFileSystem?.chooseDatabaseFile
    if (!chooseDatabaseFile) return null

    const result = await chooseDatabaseFile(kind, currentPath || undefined)
    return result.canceled ? null : result.filePath
  }
}
