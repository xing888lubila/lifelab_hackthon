import { useCallback } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { request } from './api'

export type TourName = 'home' | 'galaxy' | 'mission'
type TourHistory = {seen: TourName[]}
const empty: TourName[] = []

export function useTourHistory(userId: string) {
  const cache = useQueryClient()
  const key = ['tutorials', userId]
  const history = useQuery({
    queryKey: key,
    queryFn: ({signal}) => request<TourHistory>('/auth/tutorials', {signal}),
    enabled: Boolean(userId),
    staleTime: 60_000,
  })

  const remember = useCallback((tour: TourName) => {
    cache.setQueryData<TourHistory>(['tutorials', userId], previous => ({
      seen: [...new Set([...(previous?.seen ?? []), tour])],
    }))
    // Locally remembered progress is reconciled on the next successful history read.
    void request('/auth/tutorials/' + tour, {method: 'PUT'}).catch(() => {})
  }, [cache, userId])
  return {loaded: history.isSuccess, seen: history.data?.seen ?? empty, remember}
}
