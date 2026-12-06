import type { ProviderInfo } from "@flowforge/shared";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Providers and their models. The API caches the lists, so this refetches rarely. */
export function useProviders() {
  return useQuery({
    queryKey: ["providers"],
    queryFn: api.listProviders,
    staleTime: 5 * 60_000,
  });
}

/** The model to use after switching to `provider`: the current one if it offers it, else its default. */
export function modelFor(provider: ProviderInfo, currentModel: string): string {
  if (provider.models.includes(currentModel)) return currentModel;
  return provider.defaultModel || currentModel;
}
