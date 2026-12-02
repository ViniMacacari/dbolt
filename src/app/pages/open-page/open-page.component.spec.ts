import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideRouter } from '@angular/router';

import { OpenPageComponent } from './open-page.component';
import { ConnectionsService } from '../../services/resolve-connections/connections.service';

describe('OpenPageComponent', () => {
  let component: OpenPageComponent;
  let fixture: ComponentFixture<OpenPageComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [OpenPageComponent],
      providers: [provideHttpClient(), provideRouter([])]
    })
    .compileComponents();

    fixture = TestBed.createComponent(OpenPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('moves a connection to its new position and saves the order', async () => {
    const connectionsService = TestBed.inject(ConnectionsService);
    const reorder = spyOn(connectionsService, 'reorderConnections').and.resolveTo();
    component.connections = [{ id: 1 }, { id: 2 }, { id: 3 }];

    await (component as any).moveConnection(0, 2);

    expect(component.connections.map((connection) => connection.id)).toEqual([2, 3, 1]);
    expect(reorder).toHaveBeenCalledWith([2, 3, 1]);
  });

  it('puts the dragged element back so Angular can apply the new order', () => {
    const createList = () => {
      const list = document.createElement('div');
      ['a', 'b', 'c', 'd'].forEach((id) => {
        const item = document.createElement('button');
        item.id = id;
        list.appendChild(item);
      });
      return list;
    };
    const order = (list: HTMLElement) => Array.from(list.children).map((child) => child.id).join('');

    const downward = createList();
    downward.insertBefore(downward.children[0], downward.children[3]);
    expect(order(downward)).toBe('bcad');
    (component as any).restoreDomOrder({ item: downward.querySelector('#a'), from: downward, oldIndex: 0, newIndex: 2 });
    expect(order(downward)).toBe('abcd');

    const upward = createList();
    upward.insertBefore(upward.children[3], upward.children[1]);
    expect(order(upward)).toBe('adbc');
    (component as any).restoreDomOrder({ item: upward.querySelector('#d'), from: upward, oldIndex: 3, newIndex: 1 });
    expect(order(upward)).toBe('abcd');
  });

  it('asks for confirmation before deleting a connection', async () => {
    const connectionsService = TestBed.inject(ConnectionsService);
    const remove = spyOn(connectionsService, 'deleteConnection').and.resolveTo();
    spyOn(connectionsService, 'getCachedConnections').and.returnValue([]);
    const connection = { id: 4, name: 'Reports' };
    const click = new MouseEvent('click');

    component.requestDeleteConnection(connection, click);
    expect(component.pendingDeleteConnection).toBe(connection);
    expect(component.deleteConnectionMessage).toContain('Reports');
    expect(remove).not.toHaveBeenCalled();

    component.cancelDeleteConnection();
    expect(component.pendingDeleteConnection).toBeNull();
    expect(remove).not.toHaveBeenCalled();

    component.requestDeleteConnection(connection, click);
    await component.confirmDeleteConnection();
    expect(remove).toHaveBeenCalledWith(4);
    expect(component.pendingDeleteConnection).toBeNull();
  });

  it('only allows reordering while the list is not filtered', () => {
    component.connectionSearch = '';
    expect(component.canReorderConnections).toBeTrue();

    component.connectionSearch = 'prod';
    expect(component.canReorderConnections).toBeFalse();
  });
});
