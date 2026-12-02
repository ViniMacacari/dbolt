import { TestBed } from '@angular/core/testing';

import { ConnectionsService } from './connections.service';
import { InternalApiService } from '../requests/internal-api.service';
import { CacheManagerService } from '../cache/cache-manager.service';

describe('ConnectionsService', () => {
  let service: ConnectionsService;
  let api: jasmine.SpyObj<InternalApiService>;

  const savedConnections = [
    { id: 1, name: 'Alpha', database: 'Postgres', version: 'v9', host: 'a', port: 5432, user: 'u', password: 'p' },
    { id: 2, name: 'Beta', database: 'MySQL', version: 'v5', host: 'b', port: 3306, user: 'u', password: 'p' },
    { id: 3, name: 'Gamma', database: 'SQLite', version: 'v3', host: 'c', port: 0, user: '', password: '' }
  ];

  beforeEach(async () => {
    api = jasmine.createSpyObj<InternalApiService>('InternalApiService', ['get', 'put']);
    api.get.and.resolveTo(savedConnections as any);
    api.put.and.resolveTo({ success: true } as any);

    TestBed.configureTestingModule({
      providers: [
        ConnectionsService,
        CacheManagerService,
        { provide: InternalApiService, useValue: api }
      ]
    });
    service = TestBed.inject(ConnectionsService);
    await service.loadConnections(true);
  });

  it('reorders the cached connections and saves the new order', async () => {
    await service.reorderConnections([3, 1, 2]);

    expect(service.getCachedConnections().map((connection) => connection.id)).toEqual([3, 1, 2]);
    expect(api.put).toHaveBeenCalledWith('/api/connections/order', { ids: [3, 1, 2] });
  });

  it('restores the saved order when the new order cannot be saved', async () => {
    api.put.and.rejectWith(new Error('disk full'));

    await expectAsync(service.reorderConnections([2, 3, 1])).toBeRejectedWithError('disk full');

    expect(service.getCachedConnections().map((connection) => connection.id)).toEqual([1, 2, 3]);
  });
});
