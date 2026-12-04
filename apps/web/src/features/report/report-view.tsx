// Weekly report screen (placeholder of the shared base; the report package fills it in).
export function ReportView({ goTo }: { goTo: (view: 'deploy' | 'metrics' | 'trace' | 'report') => void }) {
  void goTo;
  return null;
}
