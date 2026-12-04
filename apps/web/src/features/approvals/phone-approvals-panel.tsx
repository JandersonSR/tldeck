// Phone approvals status (owner reactions on a private channel): state, channel, pending and the latest items.
import { Smartphone } from 'lucide-react';
import { Mono, Pill, type Tone } from '@/components/common';
import { useApprovals } from '@/hooks/use-approvals';
import { ago } from '@/lib/format';
import { k, t } from '@/lib/i18n';

const STATE: Record<'on' | 'off' | 'error', { label: string; tone: Tone }> = {
  on: { label: k('on'), tone: 'success' }, off: { label: k('off'), tone: 'neutral' }, error: { label: k('error'), tone: 'danger' },
};
const KIND: Record<string, string> = { needs: k('Needs you'), merge_ready: k('Merge ready') };
const STATUS: Record<string, string> = {
  pending: k('pending'), acted: k('acted'), stale: k('stale'), expired: k('expired'), info: k('notice'),
};

export function PhoneApprovalsPanel() {
  const { data } = useApprovals();
  if (!data) return null;
  const channelSet = !data.reason?.includes('OFFICE_APPROVALS_CHANNEL_ID');
  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-2 text-sm font-semibold">
        <Smartphone className="size-4" />{t('Phone approvals')}
        <Pill tone={STATE[data.state].tone}>{t(STATE[data.state].label)}</Pill>
      </h2>
      <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
        <span>{t('Channel configured')}: {channelSet ? t('yes') : t('no')}</span>
        <span>{t('Pending')}: <Mono>{data.pending}</Mono></span>
        {data.reason && <span>{data.reason}</span>}
      </div>
      {data.recent.length > 0 && (
        <ul className="rounded-md border">
          {data.recent.map((r, i) => (
            <li key={i} className="flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs last:border-b-0">
              <Pill>{t(KIND[r.kind] ?? r.kind)}</Pill>
              <span>{t(STATUS[r.status] ?? r.status)}{r.action ? ` · ${r.action}` : ''}</span>
              <span className="ml-auto text-muted-foreground">{ago(Date.parse(r.createdAt))}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{t("Only the owner's reactions count. Merging is never possible from the phone.")}</p>
    </section>
  );
}
