import type { Customer, PonArea, PonGroup } from '../types/portal';
import {
  getCustomerDueAmount,
  getEffectiveCustomerStatus,
  sortCustomersByExpiryAsc,
} from './billing.js';

export const DEFAULT_PON_SEEDS: Array<{ id: string; name: string; description: string }> = [
  { id: 'pon-1', name: 'PON-1', description: 'OLT Port 1' },
  { id: 'pon-2', name: 'PON-2', description: 'OLT Port 2' },
  { id: 'pon-3', name: 'PON-3', description: 'OLT Port 3' },
  { id: 'pon-4', name: 'PON-4', description: 'OLT Port 4' },
];

export function createDefaultPonGroups(createdAt: string = new Date().toISOString()): PonGroup[] {
  return DEFAULT_PON_SEEDS.map((seed) => ({
    id: seed.id,
    name: seed.name,
    description: seed.description,
    createdAt,
  }));
}

export function getAreasForPon(areas: PonArea[], ponId: string): PonArea[] {
  return areas.filter((a) => a.ponId === ponId);
}

/**
 * Resolves a customer's effective PON ID:
 * 1. Direct customer.ponId if it matches an existing PON.
 * 2. Fallback: if the customer's area string uniquely matches an Area belonging to a PON.
 */
export function resolveCustomerPonId(
  customer: Pick<Customer, 'ponId' | 'area'>,
  pons: PonGroup[],
  areas: PonArea[]
): string | null {
  const ponSet = new Set(pons.map((p) => p.id));
  if (customer.ponId && ponSet.has(customer.ponId)) {
    return customer.ponId;
  }
  const areaNorm = String(customer.area || '').trim().toLowerCase();
  if (!areaNorm) return null;

  const matchingAreas = areas.filter(
    (a) => a.name.trim().toLowerCase() === areaNorm && ponSet.has(a.ponId)
  );
  if (matchingAreas.length === 1) {
    return matchingAreas[0].ponId;
  }
  return null;
}

export interface AreaSummary {
  area: PonArea;
  customerCount: number;
  activeCount: number;
  dueCount: number;
  expiredCount: number;
  totalBill: number;
  totalDue: number;
}

export interface PonSummary {
  pon: PonGroup;
  areas: AreaSummary[];
  customerCount: number;
  activeCount: number;
  dueCount: number;
  expiredCount: number;
  totalBill: number;
  totalDue: number;
}

export interface PonOverviewSummary {
  ponSummaries: PonSummary[];
  unassignedCount: number;
  unassignedDue: number;
  totalAssignedCount: number;
  totalAreasCount: number;
}

export function summarizePonGroups(
  pons: PonGroup[],
  areas: PonArea[],
  customers: Customer[],
  referenceDate: string
): PonOverviewSummary {
  const areaStatsMap = new Map<
    string,
    {
      customerCount: number;
      activeCount: number;
      dueCount: number;
      expiredCount: number;
      totalBill: number;
      totalDue: number;
    }
  >();

  const ponStatsMap = new Map<
    string,
    {
      customerCount: number;
      activeCount: number;
      dueCount: number;
      expiredCount: number;
      totalBill: number;
      totalDue: number;
    }
  >();

  for (const pon of pons) {
    ponStatsMap.set(pon.id, {
      customerCount: 0,
      activeCount: 0,
      dueCount: 0,
      expiredCount: 0,
      totalBill: 0,
      totalDue: 0,
    });
  }

  for (const area of areas) {
    areaStatsMap.set(area.id, {
      customerCount: 0,
      activeCount: 0,
      dueCount: 0,
      expiredCount: 0,
      totalBill: 0,
      totalDue: 0,
    });
  }

  let unassignedCount = 0;
  let unassignedDue = 0;
  let totalAssignedCount = 0;

  for (const c of customers) {
    const resolvedPonId = resolveCustomerPonId(c, pons, areas);
    const due = getCustomerDueAmount(c);
    const bill = Math.max(0, Math.round(c.netBill || 0));
    const effectiveStatus = getEffectiveCustomerStatus(c, referenceDate);
    const isExpired = effectiveStatus === 'Expired';
    const isActive = effectiveStatus === 'Active' || effectiveStatus === 'Expiring Soon';

    if (!resolvedPonId) {
      unassignedCount += 1;
      unassignedDue += due;
      continue;
    }

    totalAssignedCount += 1;
    const pStat = ponStatsMap.get(resolvedPonId);
    if (pStat) {
      pStat.customerCount += 1;
      if (isActive) pStat.activeCount += 1;
      if (due > 0) pStat.dueCount += 1;
      if (isExpired) pStat.expiredCount += 1;
      pStat.totalBill += bill;
      pStat.totalDue += due;
    }

    const areaNorm = String(c.area || '').trim().toLowerCase();
    if (areaNorm) {
      const matchedArea = areas.find(
        (a) => a.ponId === resolvedPonId && a.name.trim().toLowerCase() === areaNorm
      );
      if (matchedArea) {
        const aStat = areaStatsMap.get(matchedArea.id);
        if (aStat) {
          aStat.customerCount += 1;
          if (isActive) aStat.activeCount += 1;
          if (due > 0) aStat.dueCount += 1;
          if (isExpired) aStat.expiredCount += 1;
          aStat.totalBill += bill;
          aStat.totalDue += due;
        }
      }
    }
  }

  const ponSummaries: PonSummary[] = pons.map((pon) => {
    const pStat = ponStatsMap.get(pon.id)!;
    const ponAreas = getAreasForPon(areas, pon.id).map((area) => {
      const aStat = areaStatsMap.get(area.id)!;
      return {
        area,
        ...aStat,
      };
    });
    return {
      pon,
      areas: ponAreas,
      ...pStat,
    };
  });

  return {
    ponSummaries,
    unassignedCount,
    unassignedDue,
    totalAssignedCount,
    totalAreasCount: areas.length,
  };
}

export type PonSelection = 'all' | 'unassigned' | string;

export function formatTjLabel(raw?: string | null): string | null {
  const cleaned = String(raw ?? '').trim();
  if (!cleaned) return null;
  const match = /^tj[\s\-:#]*(.+)$/i.exec(cleaned);
  if (match) {
    const suffix = match[1].trim();
    return suffix ? `TJ-${suffix}` : 'TJ';
  }
  return `TJ-${cleaned}`;
}

export interface CustomerLocationTagParts {
  ponId: string | null;
  ponName: string | null;
  areaName: string | null;
  tjLabel: string | null;
}

export function getCustomerLocationTagParts(
  customer: Pick<Customer, 'ponId' | 'area' | 'tjNumber'>,
  pons: PonGroup[] = [],
  areas: PonArea[] = []
): CustomerLocationTagParts {
  const ponId = resolveCustomerPonId(customer, pons, areas);
  const ponName = ponId ? pons.find((p) => p.id === ponId)?.name || null : null;
  const areaName = String(customer.area || '').trim() || null;
  const tjLabel = formatTjLabel(customer.tjNumber);
  return { ponId, ponName, areaName, tjLabel };
}

export function formatCustomerLocationTag(
  customer: Pick<Customer, 'ponId' | 'area' | 'tjNumber'>,
  pons: PonGroup[] = [],
  areas: PonArea[] = []
): string | null {
  const { ponName, areaName, tjLabel } = getCustomerLocationTagParts(customer, pons, areas);
  const parts = [ponName, areaName, tjLabel].filter(Boolean);
  return parts.length > 0 ? parts.join(' · ') : null;
}

export function filterCustomersByPonAndArea(params: {
  customers: Customer[];
  pons: PonGroup[];
  areas: PonArea[];
  selectedPonId: PonSelection;
  selectedAreaName: string;
  searchQuery?: string;
}): Customer[] {
  const { customers, pons, areas, selectedPonId, selectedAreaName, searchQuery = '' } = params;
  const q = searchQuery.trim().toLowerCase();
  const areaFilterNorm = selectedAreaName.trim().toLowerCase();
  const ponNameById = new Map<string, string>();
  for (const p of pons) {
    ponNameById.set(p.id, p.name);
  }

  const filtered = customers.filter((c) => {
    const resolvedPon = resolveCustomerPonId(c, pons, areas);
    if (selectedPonId === 'unassigned') {
      if (resolvedPon !== null) return false;
    } else if (selectedPonId !== 'all') {
      if (resolvedPon !== selectedPonId) return false;
    }

    if (areaFilterNorm && areaFilterNorm !== 'all') {
      const custAreaNorm = String(c.area || '').trim().toLowerCase();
      if (custAreaNorm !== areaFilterNorm) return false;
    }

    if (q) {
      const resolvedPonName = resolvedPon ? ponNameById.get(resolvedPon) || '' : '';
      const rawTj = String(c.tjNumber || '').toLowerCase();
      const formattedTj = (formatTjLabel(c.tjNumber) || '').toLowerCase();
      const matchesQuery =
        c.custId.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.mobile.toLowerCase().includes(q) ||
        c.packageName.toLowerCase().includes(q) ||
        String(c.area || '').toLowerCase().includes(q) ||
        resolvedPonName.toLowerCase().includes(q) ||
        rawTj.includes(q) ||
        formattedTj.includes(q);
      if (!matchesQuery) return false;
    }

    return true;
  });

  return sortCustomersByExpiryAsc(filtered);
}
