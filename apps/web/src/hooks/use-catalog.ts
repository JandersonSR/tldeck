// Service catalog (read-only): services, owners (teams, never people), runbooks and dependencies.
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';

export interface CatalogOwner { team: string; role?: string; contact?: string }
export interface CatalogService {
  id: string; name: string; repos: string[]; owner: CatalogOwner; runbook?: string;
  tier: 1 | 2 | 3 | 4; dependsOn: string[]; aliases: string[]; slos: string[];
}
export interface CatalogSummary { configured: boolean; error?: string; services: number; repos: number; warnings: string[] }
export interface CatalogData { summary: CatalogSummary; services: CatalogService[] }
export interface CatalogLookupItem { name: string; service?: Pick<CatalogService, 'id' | 'name' | 'owner' | 'runbook' | 'tier'> }

export const useCatalog = () => useQuery({
  queryKey: ['catalog'],
  queryFn: () => api.get<CatalogData>('/api/catalog'),
  refetchInterval: 5 * 60_000,
});

/** One query for a set of service names (max 20); unknown names come back without `service`. */
export const useCatalogLookup = (names: string[]) => {
  const list = [...new Set(names.map(n => n.trim()).filter(Boolean))].slice(0, 20);
  return useQuery({
    queryKey: ['catalog', 'lookup', list.join(',')],
    queryFn: () => api.get<{ items: CatalogLookupItem[] }>(`/api/catalog/lookup?names=${encodeURIComponent(list.join(','))}`),
    enabled: list.length > 0,
    staleTime: 60_000,
  });
};
