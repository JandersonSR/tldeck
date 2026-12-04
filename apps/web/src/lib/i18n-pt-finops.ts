// Portuguese texts of the finops package.
export const PT_FINOPS: Record<string, string> = {
  'AI cost comes from deck runs and the office. Cloud billing is read-only and opt-in. Costs are by source, never per person.':
    'O custo de IA vem das execuções do deck e do escritório. O billing de nuvem é só leitura e opcional. Custos são por fonte, nunca por pessoa.',
  '{n}% of the budget': '{n}% do orçamento',
  'Projected': 'Projeção',
  'Budget': 'Orçamento',
  'Not set': 'Não definido',
  'Last 6 months': 'Últimos 6 meses',
  'Manual': 'Manual',
  'OK': 'OK',
  'Not available': 'Indisponível',
  'Reviews': 'Reviews',
  'Tasks': 'Tarefas',
  'Evals': 'Avaliações',
  'Office': 'Escritório',
  'Cloud billing is off. Set FINOPS_CLOUD_BILLING=on to read it; manual costs still count.':
    'O billing de nuvem está desligado. Defina FINOPS_CLOUD_BILLING=on para lê-lo; custos manuais continuam contando.',
  'No cloud cost lines': 'Nenhuma linha de custo de nuvem',
  'Turn on FINOPS_CLOUD_BILLING or add FINOPS_MANUAL_COSTS (for example heroku=12.5).':
    'Ligue FINOPS_CLOUD_BILLING ou adicione FINOPS_MANUAL_COSTS (por exemplo heroku=12.5).',
  'Source': 'Fonte',
  'Month to date': 'Mês até hoje',
  'State': 'Estado',
  'Costs in other currencies are listed but not summed.': 'Custos em outras moedas são listados, mas não somados.',
};
export const SERVER_PT_FINOPS: Record<string, string> = {
  'Add the billing:read scope to the DigitalOcean token': 'Adicione o escopo billing:read ao token da DigitalOcean',
  'Give the service principal the Cost Management Reader role': 'Dê ao service principal o papel Cost Management Reader',
  'This subscription type is not supported by the cost API': 'Este tipo de assinatura não é suportado pela API de custos',
};
