import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useState, type PropsWithChildren } from 'react'
import { BrowserRouter } from 'react-router-dom'
import { ErrorBoundary } from '../shared/ui/ErrorBoundary'
import { StaleAssetsNotice } from '../shared/ui/StaleAssetsNotice'

export function AppProviders({ children }: PropsWithChildren) {
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
      mutations: { retry: 0 },
    },
  }))
  return <ErrorBoundary><QueryClientProvider client={queryClient}>
    <StaleAssetsNotice />
    <BrowserRouter>{children}</BrowserRouter>
  </QueryClientProvider></ErrorBoundary>
}
