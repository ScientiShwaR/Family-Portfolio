import React from 'react';
import {
  Outlet,
  createRootRoute,
  createRoute,
  createRouter,
  useNavigate,
  useRouterState,
} from '@tanstack/react-router';
import { AppShell } from './components/AppShell.tsx';
import { OverviewPage } from './pages/OverviewPage.tsx';
import { PortfolioPage } from './pages/PortfolioPage.tsx';
import { ActivityPage } from './pages/ActivityPage.tsx';
import { IntelligencePage } from './pages/IntelligencePage.tsx';
import { TaxPage } from './pages/TaxPage.tsx';
import { AttentionPage } from './pages/AttentionPage.tsx';
import { DocumentsPage } from './pages/DocumentsPage.tsx';
import { FamilyAccountsPage } from './pages/FamilyAccountsPage.tsx';

const RootLayout: React.FC = () => {
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (s) => s.location.pathname });

  return (
    <AppShell currentPath={pathname} onNavigate={(to) => void navigate({ to })}>
      <Outlet />
    </AppShell>
  );
};

const rootRoute = createRootRoute({
  component: RootLayout,
});

const overviewRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/',
  component: () => {
    const navigate = useNavigate();
    return <OverviewPage onNavigate={(to) => void navigate({ to })} />;
  },
});

const portfolioRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/portfolio',
  component: () => {
    const navigate = useNavigate();
    return <PortfolioPage onNavigate={(to) => void navigate({ to })} />;
  },
});

const activityRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/activity',
  component: ActivityPage,
});

const intelligenceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/intelligence',
  component: IntelligencePage,
});

const taxRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/tax',
  component: TaxPage,
});

const attentionRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/attention',
  component: AttentionPage,
});

const documentsRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/documents',
  component: DocumentsPage,
});

const familyRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/family',
  component: () => {
    const navigate = useNavigate();
    return <FamilyAccountsPage onNavigate={(to) => void navigate({ to })} />;
  },
});

const routeTree = rootRoute.addChildren([
  overviewRoute,
  portfolioRoute,
  activityRoute,
  intelligenceRoute,
  taxRoute,
  attentionRoute,
  documentsRoute,
  familyRoute,
]);

export const router = createRouter({
  routeTree,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}
