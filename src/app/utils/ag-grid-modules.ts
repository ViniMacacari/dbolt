import { isDevMode } from '@angular/core'
import { AllCommunityModule, Module, ModuleRegistry, ValidationModule } from 'ag-grid-community'

let registered = false

export function getGridModules(includeValidation = isDevMode()): Module[] {
  if (includeValidation) return [AllCommunityModule]

  return (AllCommunityModule.dependsOn ?? []).filter((module) => module !== ValidationModule)
}

export function registerGridModules(): void {
  if (registered) return

  ModuleRegistry.registerModules(getGridModules())
  registered = true
}
