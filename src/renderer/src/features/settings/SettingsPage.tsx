import type { ComponentType } from 'react'
import { Navigate, useNavigate, useParams } from 'react-router-dom'
import { Code, HardDrive, Info, SlidersHorizontal, Sparkles, type LucideIcon } from 'lucide-react'
import { useDeveloper } from '@/lib/queries'
import { DeveloperSettings } from './DeveloperSettings'
import { Page } from '@/components/ui/primitives'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/overlays'
import { AISettings } from './AISettings'
import { StorageSettings } from './StorageSettings'
import { GeneralSettings } from './GeneralSettings'
import { AboutSettings } from './AboutSettings'

type Tab = { id: string; label: string; icon: LucideIcon; content: ComponentType }

const TABS: Tab[] = [
  { id: 'ai', label: 'AI Configuration', icon: Sparkles, content: AISettings },
  { id: 'storage', label: 'Storage', icon: HardDrive, content: StorageSettings },
  { id: 'general', label: 'General', icon: SlidersHorizontal, content: GeneralSettings },
  { id: 'about', label: 'About', icon: Info, content: AboutSettings }
]

/** Only listed while developer access is unlocked (Ctrl+Shift+D). */
const DEVELOPER_TAB: Tab = { id: 'developer', label: 'Developer', icon: Code, content: DeveloperSettings }

export function SettingsPage() {
  const { tab } = useParams()
  const navigate = useNavigate()
  const developer = useDeveloper()
  if (tab === 'developer' && developer.isLoading) return null
  const tabs = developer.data?.unlocked ? [...TABS, DEVELOPER_TAB] : TABS
  const current = tabs.find((item) => item.id === tab)
  if (!current) return <Navigate to="/settings/ai" replace />
  const Content = current.content

  return (
    <Page title="Settings" description="AI providers, storage location and application preferences.">
      <div className="mx-auto max-w-3xl">
        <Tabs value={current.id} onValueChange={(next) => navigate(`/settings/${next}`)}>
          <TabsList>
            {tabs.map(({ id, label, icon: Icon }) => (
              <TabsTrigger key={id} value={id}>
                <Icon />
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        <div className="pt-6 pb-4">
          <Content />
        </div>
      </div>
    </Page>
  )
}
