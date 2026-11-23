import { useEffect } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { QueryClientProvider } from '@tanstack/react-query'
import { Toaster } from 'sonner'
import { connectEvents, queryClient } from '@/lib/api'
import { useThemeSync } from '@/lib/queries'
import { TooltipProvider } from '@/components/ui/overlays'
import { AppLayout } from '@/layouts/AppLayout'
import { OverviewPage } from '@/features/dashboard/OverviewPage'
import { DocumentsPage } from '@/features/notes-documents/DocumentsPage'
import { DocumentWorkspace } from '@/features/notes-documents/DocumentWorkspace'
import { ConvertPage } from '@/features/convert/ConvertPage'
import { ConversionView } from '@/features/convert/ConversionView'
import { ProjectsPage } from '@/features/data-extraction/ProjectsPage'
import { ProjectWorkspace } from '@/features/data-extraction/ProjectWorkspace'
import { HistoryPage } from '@/features/history/HistoryPage'
import { ExportsPage } from '@/features/exports/ExportsPage'
import { SettingsPage } from '@/features/settings/SettingsPage'

function Shell() {
  useThemeSync()
  useEffect(() => connectEvents(), [])
  return (
    <HashRouter>
      <Routes>
        <Route element={<AppLayout />}>
          <Route index element={<OverviewPage />} />
          <Route path="notes" element={<DocumentsPage />} />
          <Route path="notes/:documentId" element={<DocumentWorkspace />} />
          <Route path="convert" element={<ConvertPage />} />
          <Route path="convert/:documentId" element={<ConversionView />} />
          <Route path="extraction" element={<ProjectsPage />} />
          <Route path="extraction/:projectId" element={<ProjectWorkspace />} />
          <Route path="history" element={<HistoryPage />} />
          <Route path="exports" element={<ExportsPage />} />
          <Route path="settings" element={<Navigate to="/settings/ai" replace />} />
          <Route path="settings/:tab" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider delayDuration={350}>
        <Shell />
        <Toaster position="bottom-center" richColors closeButton theme="system" toastOptions={{ duration: 4000 }} />
      </TooltipProvider>
    </QueryClientProvider>
  )
}
