import { ComponentFixture, TestBed } from '@angular/core/testing';

import { ConnectionComponent } from './connection.component';
import { InternalApiService } from '../../../services/requests/internal-api.service';
import { ConnectionsService } from '../../../services/resolve-connections/connections.service';
import { DatabaseVersionService } from '../../../services/database-version/database-version.service';
import { DatabaseFilePickerService } from '../../../services/database-file/database-file-picker.service';

describe('ConnectionComponent', () => {
  let component: ConnectionComponent;
  let fixture: ComponentFixture<ConnectionComponent>;
  let api: jasmine.SpyObj<InternalApiService>;
  let connections: jasmine.SpyObj<ConnectionsService>;
  let databaseVersion: jasmine.SpyObj<DatabaseVersionService>;
  let filePicker: jasmine.SpyObj<DatabaseFilePickerService>;

  const availableDatabases = [
    { id: 5, database: 'SQLite', versions: [{ name: 'v3' }], active: true },
    { id: 2, database: 'Postgres', versions: [{ name: 'v9' }], active: true },
    { id: 4, database: 'SqlServer', versions: [{ name: 'default-version' }, { name: '2008' }], active: true }
  ];

  beforeEach(async () => {
    api = jasmine.createSpyObj<InternalApiService>('InternalApiService', ['get', 'post']);
    api.get.and.callFake(async (url: string) => (url.includes('list-databases-and-schemas')
      ? { success: true, data: [{ database: 'sales', schemas: ['audit', 'public'] }] }
      : availableDatabases) as any);
    api.post.and.resolveTo({ success: true } as any);

    connections = jasmine.createSpyObj<ConnectionsService>('ConnectionsService', ['createConnection', 'updateConnection']);
    connections.createConnection.and.resolveTo({} as any);

    databaseVersion = jasmine.createSpyObj<DatabaseVersionService>('DatabaseVersionService', ['detectDatabaseVersion'], {
      unknownVersion: 'Unknown database version'
    });
    databaseVersion.detectDatabaseVersion.and.resolveTo('16.2');

    filePicker = jasmine.createSpyObj<DatabaseFilePickerService>('DatabaseFilePickerService', ['isAvailable', 'choose']);
    filePicker.isAvailable.and.returnValue(true);

    await TestBed.configureTestingModule({
      imports: [ConnectionComponent],
      providers: [
        { provide: InternalApiService, useValue: api },
        { provide: ConnectionsService, useValue: connections },
        { provide: DatabaseVersionService, useValue: databaseVersion },
        { provide: DatabaseFilePickerService, useValue: filePicker }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ConnectionComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    await fixture.whenStable();
  });

  function selectEngine(name: string): void {
    const engine = component.engines.find((item) => item.name === name);
    component.selectEngine(engine!);
    fixture.detectChanges();
  }

  it('lists server databases before local files and opens the details step with the default port', () => {
    expect(component.engines.map((engine) => engine.name)).toEqual(['Postgres', 'SqlServer', 'SQLite']);

    selectEngine('Postgres');

    expect(component.step).toBe('details');
    expect(component.sgbdVersion).toBe('v9');
    expect(component.connectionConfig.port).toBe(5432);
    expect(component.versionOptions.length).toBe(1);
  });

  it('offers a version choice only when the database has more than one driver version', () => {
    selectEngine('SqlServer');

    expect(component.versionOptions).toEqual(['default-version', '2008']);
    expect(component.getVersionLabel('default-version')).not.toBe('default-version');
  });

  it('suggests the connection name from the host until the user types one', () => {
    selectEngine('Postgres');

    component.connectionConfig.host = 'localhost';
    component.onConfigChanged();
    expect(component.connectionName).toBe('PostgreSQL');

    component.connectionConfig.host = 'reports.example.com';
    component.onConfigChanged();
    expect(component.connectionName).toBe('reports.example.com');

    component.onNameChanged('Reports');
    component.connectionConfig.host = 'other-host';
    component.onConfigChanged();
    expect(component.connectionName).toBe('Reports');
  });

  it('fills a local database file from the native file picker', async () => {
    filePicker.choose.and.resolveTo('C:/data/inventory.sqlite');
    selectEngine('SQLite');

    await component.pickFile('host');

    expect(filePicker.choose).toHaveBeenCalledWith('sqlite', '');
    expect(component.connectionConfig.host).toBe('C:/data/inventory.sqlite');
    expect(component.connectionName).toBe('inventory');
    expect(component.canSave).toBeTrue();
  });

  it('reuses a successful test when saving unchanged details', async () => {
    selectEngine('Postgres');
    component.connectionConfig.host = 'localhost';
    component.connectionConfig.user = 'app';
    component.connectionConfig.password = 'secret';
    component.onConfigChanged();

    expect(await component.testConnection()).toBeTrue();
    expect(component.testStatus).toBe('success');

    await component.save();

    expect(api.post).toHaveBeenCalledTimes(1);
    expect(connections.createConnection).toHaveBeenCalledWith(jasmine.objectContaining({
      name: 'PostgreSQL',
      database: 'Postgres',
      version: 'v9',
      databaseVersion: '16.2',
      host: 'localhost',
      port: 5432,
      user: 'app'
    }));
  });

  it('invalidates the last test when a connection field changes', async () => {
    selectEngine('Postgres');
    component.connectionConfig.host = 'localhost';
    component.connectionConfig.user = 'app';
    component.connectionConfig.password = 'secret';
    component.onConfigChanged();
    await component.testConnection();

    component.connectionConfig.port = 6543;
    component.onConfigChanged();

    expect(component.testStatus).toBe('idle');
  });

  it('asks for a default database and schema before adding a server connection', async () => {
    selectEngine('Postgres');
    component.connectionConfig.host = 'localhost';
    component.connectionConfig.user = 'app';
    component.connectionConfig.password = 'secret';
    component.onConfigChanged();

    await component.submitPrimary();
    expect(component.step).toBe('defaults');
    expect(component.canFinish).toBeTrue();

    await component.onDefaultTargetToggled(true);
    expect(component.targetsStatus).toBe('loaded');
    expect(component.defaultDatabase).toBe('sales');
    expect(component.defaultSchema).toBe('public');

    await component.save();

    expect(connections.createConnection).toHaveBeenCalledWith(jasmine.objectContaining({
      defaultDatabase: 'sales',
      defaultSchema: 'public'
    }));
    expect(api.post).toHaveBeenCalledWith(jasmine.stringMatching('/disconnect'), jasmine.anything());
  });

  it('saves local file connections without the default target step', async () => {
    selectEngine('SQLite');
    component.onFileSelected('host', 'C:/data/inventory.sqlite');

    await component.submitPrimary();

    expect(component.step).toBe('details');
    expect(connections.createConnection).toHaveBeenCalled();
  });

  it('clears the saved default target when the user turns it off', async () => {
    fixture = TestBed.createComponent(ConnectionComponent);
    component = fixture.componentInstance;
    component.connection = {
      id: 7,
      name: 'Sales',
      database: 'Postgres',
      version: 'v9',
      host: 'localhost',
      port: 5432,
      user: 'app',
      password: 'secret',
      defaultDatabase: 'sales',
      defaultSchema: 'public'
    };
    connections.updateConnection.and.resolveTo({} as any);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(component.useDefaultTarget).toBeTrue();

    await component.submitPrimary();
    await component.onDefaultTargetToggled(false);
    await component.save();

    expect(connections.updateConnection).toHaveBeenCalledWith(7, jasmine.objectContaining({
      defaultDatabase: undefined,
      defaultSchema: undefined
    }));
  });

  it('shows the test error inline instead of saving', async () => {
    api.post.and.resolveTo({ success: false, error: 'password authentication failed' } as any);
    selectEngine('Postgres');
    component.connectionConfig.host = 'localhost';
    component.connectionConfig.user = 'app';
    component.connectionConfig.password = 'wrong';
    component.onConfigChanged();

    await component.save();

    expect(component.testStatus).toBe('error');
    expect(component.testMessage).toBe('password authentication failed');
    expect(connections.createConnection).not.toHaveBeenCalled();
  });
});
