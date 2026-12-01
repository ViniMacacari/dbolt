import { Injectable } from '@angular/core'
import { InternalApiService } from '../requests/internal-api.service'

export type AppReleaseChannel = 'stable' | 'beta'

export interface AppDetails {
    version: string
    channel: AppReleaseChannel
}

@Injectable({
    providedIn: 'root'
})
export class AppInfoService {
    constructor(
        private IAPI: InternalApiService
    ) { }

    async getAppInfo(): Promise<string> {
        const details = await this.getAppDetails()
        return details.version
    }

    async getAppDetails(): Promise<AppDetails> {
        try {
            const appInfo = await this.IAPI.get<{ version: string, channel?: string }>('/api/app-info')
            return {
                version: appInfo.version,
                channel: appInfo.channel === 'beta' ? 'beta' : 'stable'
            }
        } catch (error) {
            console.warn('Could not load app version:', error)
            return { version: '', channel: 'stable' }
        }
    }
}
