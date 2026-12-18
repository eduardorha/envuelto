import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '../prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface DuplicateVariableEntry {
  projectId: string;
  projectName: string;
  projectSlug: string;
  environment: string;
  key: string;
}

export interface DuplicateVariableGroup {
  groupNumber: number;
  projectCount: number;
  variableCount: number;
  entries: DuplicateVariableEntry[];
}

export interface DuplicateVariableReport {
  environment: string;
  workspaceId: string;
  search: string;
  page: number;
  pageSize: number;
  totalGroups: number;
  totalPages: number;
  groups: DuplicateVariableGroup[];
}

interface DuplicateVariableRow {
  groupFingerprint: string;
  projectCount: number;
  variableCount: number;
  totalGroups: number;
  projectId: string;
  projectName: string;
  projectSlug: string;
  environment: string;
  key: string;
}

@Injectable()
export class DuplicateVariablesService {
  private readonly maxPageSize = 100;

  constructor(private readonly prisma: PrismaService) {}

  async list(
    environment: string,
    search = '',
    page = 1,
    pageSize = 50,
    workspaceId = '',
    excludeProtected = false,
  ): Promise<DuplicateVariableReport> {
    const selectedEnvironment = this.parseEnvironment(environment);
    const selectedWorkspaceId = workspaceId.trim();
    const normalizedSearch = search.trim().slice(0, 100);
    const currentPage = Number.isInteger(page) && page > 0 ? page : 1;
    const currentPageSize = Number.isInteger(pageSize) && pageSize > 0
      ? Math.min(pageSize, this.maxPageSize)
      : 50;
    const offset = (currentPage - 1) * currentPageSize;
    const searchPattern = `%${normalizedSearch}%`;
    const workspaceCondition = selectedWorkspaceId
      ? Prisma.sql`AND p."workspaceId" = ${selectedWorkspaceId}`
      : Prisma.empty;
    const searchCondition = normalizedSearch
      ? Prisma.sql`AND (p."name" LIKE ${searchPattern} OR p."slug" LIKE ${searchPattern} OR ev."key" LIKE ${searchPattern})`
      : Prisma.empty;
    const protectionCondition = excludeProtected ? Prisma.sql`AND e."isProtected" = 0` : Prisma.empty;
    const matchingGroupCondition = normalizedSearch
      ? Prisma.sql`WHERE "fingerprint" IN (SELECT "fingerprint" FROM matching_fingerprints)`
      : Prisma.empty;

    const rows = await this.prisma.$queryRaw<DuplicateVariableRow[]>(Prisma.sql`
      WITH matching_fingerprints AS (
        SELECT DISTINCT ev."valueFingerprint" AS "fingerprint"
        FROM "EnvironmentVariable" ev
        INNER JOIN "Environment" e ON e."id" = ev."environmentId"
        INNER JOIN "Project" p ON p."id" = e."projectId"
        WHERE e."name" = ${selectedEnvironment}
          AND ev."valueFingerprint" IS NOT NULL
          ${workspaceCondition}
          ${protectionCondition}
          ${searchCondition}
      ),
      all_eligible AS (
        SELECT
          ev."valueFingerprint" AS "fingerprint",
          ev."key" AS "key",
          e."name" AS "environment",
          p."id" AS "projectId",
          p."name" AS "projectName",
          p."slug" AS "projectSlug"
        FROM "EnvironmentVariable" ev
        INNER JOIN "Environment" e ON e."id" = ev."environmentId"
        INNER JOIN "Project" p ON p."id" = e."projectId"
        WHERE e."name" = ${selectedEnvironment}
          AND ev."valueFingerprint" IS NOT NULL
          ${workspaceCondition}
          ${protectionCondition}
      ),
      eligible AS (
        SELECT * FROM all_eligible
        ${matchingGroupCondition}
      ),
      grouped AS (
        SELECT
          "fingerprint",
          COUNT(DISTINCT "projectId") AS "projectCount",
          COUNT(*) AS "variableCount",
          MIN("projectName") AS "sortProjectName",
          MIN("key") AS "sortKey"
        FROM eligible
        GROUP BY "fingerprint"
        HAVING COUNT(DISTINCT "key") >= 2
           AND COUNT(DISTINCT "projectId") >= 2
      ),
      paged_groups AS (
        SELECT
          grouped.*,
          COUNT(*) OVER() AS "totalGroups"
        FROM grouped
        ORDER BY "sortProjectName", "sortKey", "fingerprint"
        LIMIT ${currentPageSize}
        OFFSET ${offset}
      )
      SELECT
        pg."fingerprint" AS "groupFingerprint",
        pg."projectCount",
        pg."variableCount",
        pg."totalGroups",
        eligible."projectId",
        eligible."projectName",
        eligible."projectSlug",
        eligible."environment",
        eligible."key"
      FROM paged_groups pg
      INNER JOIN eligible ON eligible."fingerprint" = pg."fingerprint"
      ORDER BY pg."sortProjectName", pg."sortKey", pg."fingerprint", eligible."projectName", eligible."projectSlug", eligible."key"
    `);

    const totalGroups = Number(rows[0]?.totalGroups ?? 0);
    const groups = new Map<string, DuplicateVariableGroup>();
    for (const row of rows) {
      let group = groups.get(row.groupFingerprint);
      if (!group) {
        group = {
          groupNumber: offset + groups.size + 1,
          projectCount: Number(row.projectCount),
          variableCount: Number(row.variableCount),
          entries: [],
        };
        groups.set(row.groupFingerprint, group);
      }
      group.entries.push({
        projectId: row.projectId,
        projectName: row.projectName,
        projectSlug: row.projectSlug,
        environment: row.environment,
        key: row.key,
      });
    }

    return {
      environment: selectedEnvironment,
      workspaceId: selectedWorkspaceId,
      search: normalizedSearch,
      page: currentPage,
      pageSize: currentPageSize,
      totalGroups,
      totalPages: Math.ceil(totalGroups / currentPageSize),
      groups: [...groups.values()],
    };
  }

  parseEnvironment(value: string): string {
    const normalized = value?.trim().toLowerCase();
    if (!normalized || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(normalized)) {
      throw new BadRequestException('Invalid environment');
    }
    return normalized;
  }
}
