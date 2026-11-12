import { skipToken, useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import type { SystemEnumDefinition } from '../api/dictionaryApi'
import type { RhnApi } from '../rhnApi'

/**
 * Items and names of a code-defined system enum. Screens take option lists and labels from here (or from the
 * server-translated `xxxText` response fields) instead of keeping their own Chinese copies of the enum.
 */
export function useSystemEnum(api: Pick<RhnApi['dictionaries'], 'systemEnum'>, code: string) {
  const query = useQuery({
    queryKey: ['system-enum', code],
    queryFn: () => api.systemEnum(code),
    staleTime: Infinity,
  })
  return useMemo(() => {
    const items = (query.data?.items ?? []).slice().sort((left, right) => left.sortOrder - right.sortOrder)
    const names = new Map(items.map((item) => [item.code, item.name]))
    return {
      items,
      options: items.map((item) => ({ value: item.code, label: item.name })),
      name: (value: string) => names.get(value) ?? value,
      ready: query.isSuccess,
      error: query.error,
    }
  }, [query.data, query.error, query.isSuccess])
}

/**
 * Names of a system enum that the surrounding screen already loads with {@link useSystemEnum}, for presentational
 * components that have no API handle. Shares that query's cache and never fetches itself; until the enum is loaded
 * `name()` returns the code.
 */
export function useLoadedSystemEnumName(code: string) {
  const query = useQuery<SystemEnumDefinition>({ queryKey: ['system-enum', code], queryFn: skipToken, staleTime: Infinity })
  return useMemo(() => {
    const names = new Map((query.data?.items ?? []).map((item) => [item.code, item.name]))
    return (value?: string | null) => (value ? names.get(value) ?? value : undefined)
  }, [query.data])
}
