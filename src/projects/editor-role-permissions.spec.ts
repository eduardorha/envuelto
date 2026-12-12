import 'reflect-metadata';
import { ROLES_KEY } from '../auth/auth.guards';
import { UserRole } from '../prisma/client';
import { EnvironmentsController } from '../environments/environments.controller';
import { ProjectsController } from './projects.controller';
import { WorkspacesController } from '../workspaces/workspaces.controller';

describe('editor creation permissions', () => {
  it('allows EDITOR to open and submit the project creation form', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.newProject)).toEqual([
      UserRole.ADMIN,
      UserRole.EDITOR,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.create)).toEqual([
      UserRole.ADMIN,
      UserRole.EDITOR,
    ]);
  });

  it('keeps project settings restricted to ADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.settings)).toEqual([
      UserRole.ADMIN,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, ProjectsController.prototype.updateProject)).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('allows EDITOR to open and submit the workspace creation form', () => {
    expect(Reflect.getMetadata(ROLES_KEY, WorkspacesController.prototype.newWorkspace)).toEqual([
      UserRole.ADMIN,
      UserRole.EDITOR,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, WorkspacesController.prototype.create)).toEqual([
      UserRole.ADMIN,
      UserRole.EDITOR,
    ]);
  });

  it('keeps workspace editing restricted to ADMIN', () => {
    expect(Reflect.getMetadata(ROLES_KEY, WorkspacesController.prototype.edit)).toEqual([
      UserRole.ADMIN,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, WorkspacesController.prototype.update)).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('allows only ADMIN to create workspace environments', () => {
    expect(Reflect.getMetadata(ROLES_KEY, WorkspacesController.prototype.createEnvironment)).toEqual([
      UserRole.ADMIN,
    ]);
  });

  it('allows only ADMIN to create project environments', () => {
    expect(Reflect.getMetadata(ROLES_KEY, EnvironmentsController.prototype.createPage)).toEqual([
      UserRole.ADMIN,
    ]);
    expect(Reflect.getMetadata(ROLES_KEY, EnvironmentsController.prototype.create)).toEqual([
      UserRole.ADMIN,
    ]);
  });
});
