import { AllCommunityModule, ValidationModule } from 'ag-grid-community'

import { getGridModules } from './ag-grid-modules'

describe('grid modules', () => {
  it('leaves the validation module out of production builds', () => {
    const modules = getGridModules(false)

    expect(modules).not.toContain(ValidationModule)
    expect(modules).not.toContain(AllCommunityModule)
    expect(modules.length).toBe((AllCommunityModule.dependsOn ?? []).length - 1)
  })

  it('keeps every community module, validation included, while developing', () => {
    expect(getGridModules(true)).toEqual([AllCommunityModule])
  })
})
