// "Catalog" screen: service catalog (owners are teams, never people) and dependency health.
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { usePref } from '@/lib/prefs';
import { t } from '@/lib/i18n';
import { DepsPanel } from '@/features/deps/deps-panel';
import { ServicesPanel } from './services-panel';

type CatalogTab = 'services' | 'deps';

export function CatalogView() {
  const [tab, setTab] = usePref<CatalogTab>('catalog.tab', 'services');
  return (
    <div className="space-y-4">
      <Tabs value={tab} onValueChange={v => setTab(v as CatalogTab)}>
        <TabsList>
          <TabsTrigger value="services">{t('Services')}</TabsTrigger>
          <TabsTrigger value="deps">{t('Dependency health')}</TabsTrigger>
        </TabsList>
      </Tabs>
      {tab === 'services' && <ServicesPanel />}
      {tab === 'deps' && <DepsPanel />}
    </div>
  );
}
