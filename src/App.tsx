import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { RouterProvider } from '@tanstack/react-router';
import { Toaster } from 'sonner';
import { PortfolioProvider } from './state/PortfolioProvider.tsx';
import { router } from './router.tsx';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      retry: 1,
    },
  },
});

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <PortfolioProvider>
        <RouterProvider router={router} />
        <Toaster position="bottom-right" richColors />
      </PortfolioProvider>
    </QueryClientProvider>
  );
}
