import { Routes } from '@angular/router'

import { OpenPageComponent } from './pages/open-page/open-page.component'

export const routes: Routes = [
    { path: '', component: OpenPageComponent },
    {
        path: 'help',
        loadComponent: () => import('./pages/help/help.component').then((module) => module.HelpComponent)
    },
    {
        path: 'database-management/:id',
        loadComponent: () => import('./pages/database-manager/database-manager.component')
            .then((module) => module.DatabaseManagerComponent)
    },
]
