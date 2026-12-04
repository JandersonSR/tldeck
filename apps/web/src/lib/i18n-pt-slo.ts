// Portuguese texts of the SLO package.
export const PT_SLO: Record<string, string> = {
  'Prometheus query': 'Consulta Prometheus',
  'Incident log': 'Registro de incidentes',
  'Infrastructure events': 'Eventos de infraestrutura',
  '{objective}% in {days} days': '{objective}% em {days} dias',
  'Consider a release freeze': 'Considere congelar releases',
  'Not measured': 'Não medido',
  '{n}% of the budget used': '{n}% do orçamento usado',
  'Burn rate (24 h)': 'Taxa de queima (24 h)',
  'Bad time or requests': 'Tempo ou requisições ruins',
  'Linked incidents': 'Incidentes ligados',
  'Error budget = 100% minus the objective. A burn rate above 1x spends it faster than the window allows. Measures the service, never people.':
    'Orçamento de erro = 100% menos o objetivo. Uma taxa de queima acima de 1x o gasta mais rápido do que a janela permite. Mede o serviço, nunca pessoas.',
  'SLOs not configured': 'SLOs não configurados',
  'Point SLO_FILE to a definitions file (see docs/slo.example.json) to follow the error budget.':
    'Aponte SLO_FILE para um arquivo de definições (veja docs/slo.example.json) para acompanhar o orçamento de erro.',
  'No SLOs defined': 'Nenhum SLO definido',
  'The definitions file has no SLOs yet.': 'O arquivo de definições ainda não tem SLOs.',
  'SLOs': 'SLOs',
  'Burning budget': 'Queimando orçamento',
  'burn rate above 1x': 'taxa de queima acima de 1x',
  'Budget used up': 'Orçamento esgotado',
  'Freeze signal': 'Sinal de congelamento',
  'at {n}% of the budget': 'a partir de {n}% do orçamento',
};
export const SERVER_PT_SLO: Record<string, string> = {
  'SLO file is not valid JSON': 'O arquivo de SLOs não é um JSON válido',
  'SLO file is not readable': 'O arquivo de SLOs não pode ser lido',
  'no Prometheus or Grafana configured for this SLO': 'nenhum Prometheus ou Grafana configurado para este SLO',
};
